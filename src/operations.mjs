// Staff-only workflow composition. All entry points share the same authorization
// and chat/user scope; the underlying store/executor enforce the business rules.
import {createHash,randomBytes} from 'node:crypto';
import {authorized} from './bot.mjs';
import {confirmCard,textMessage,quickAction,withQuick,bookingSelectorCard,postbackAction,mainMenuCard} from './operation-cards.mjs';
import {createBookingFlow} from './booking-flow.mjs';
import {createReadWorkflows,READ_ACTIONS} from './read-workflows.mjs';
import {createMutationWorkflows} from './mutation-workflows.mjs';
import {bookingRef,resolveBooking,resolveCamera} from './rental-domain.mjs';
import {looksLikeOperationalRequest} from './business-query.mjs';
export const scope=source=>createHash('sha256').update(`${source.type}:${source.groupId??''}:${source.userId}`).digest('hex');
const msg=(text,actions=[])=>withQuick(textMessage(text),actions);
const cancelButton=()=>quickAction('ยกเลิก','#ยกเลิก');
const bookingActions=new Set(['book','bookform','createbooking','input','editdraft','book-context','booking-choice','booking-resume']);
const mutationActions=new Set(['pickup','return','edit','amendment','payment','cancelbooking','confirm','canceldraft','editform','paymentmode','editprice']);
const draftActions=new Set(['draft-book','draft-edit','draft-payment','draft-pickup','draft-return','draft-cancel','draft-pick','draft-page']);
const draftVerb={'draft-edit':'amendment','draft-payment':'payment','draft-pickup':'pickup','draft-return':'return','draft-cancel':'cancelbooking'};
const isBookingSession=s=>s?.purpose?.startsWith('booking-')&&s.purpose!=='booking-selector';
const isWorkflow=s=>isBookingSession(s)||s?.purpose?.startsWith('mutation-')||s?.purpose==='draft-selection';
const formCue=/(?:^|\n)\s*(?:ลูกค้า|ชื่อ(?:ลูกค้า)?|เบอร์(?:โทร)?|ติดต่อ|กล้อง|วันที่เช่า|วันรับ|วันคืน|วิธีรับ|วิธีคืน|ราคา|ยอดตกลง|ที่อยู่|รูปแบบการรับกล้อง|รูปแบบการคืนร้าน|สถานที่คืน|สถานที่นัดคืน)\s*[:：]/iu;
const bookingCue=/(?:ฟอร์มรายละเอียดการเช่า|ขอเช่า|จอง(?:กล้อง|คิว)|ลูกค้า.+(?:เช่า|จอง)|(?:เช่า|รับ|คืน)\s*(?:วันที่|วัน(?:นี้|พรุ่งนี้|มะรืน)|[๐-๙0-9]))/iu;
const editCue=/(?:เลื่อน|เปลี่ยน|แก้ไข|วันคืน|วันรับ|วิธีคืน|วิธีรับ|ราคา|(?:รับ|คืน)(?:เอง|ที่ร้าน|พัสดุ)|(?:Grab|EMS|Line Man))/iu;
const payCue=/(?:รับเงินเพิ่ม|ชำระ|จ่าย|ยอด(?:เงิน|สะสม)|บาท)/iu;
const plainNumber=/^[๐-๙0-9]+(?:[.,][๐-๙0-9]+)?(?:\s*บาท)?$/u;
function acceptsGroupText(input,session){
 if(!session?.purpose)return false;
 if(isBookingSession(session))return formCue.test(input)||bookingCue.test(input)||editCue.test(input)||(/(?:^|\s)(?:0[0-9]{8,9}|0[๐-๙]{8,9})(?:$|\s)/u.test(input)&&session.requestedFields?.includes('customerContact'));
 if(session.purpose==='mutation-payment'||session.purpose==='mutation-edit-price')return payCue.test(input)||Boolean(session.mode&&plainNumber.test(input))||(session.purpose==='mutation-edit-price'&&plainNumber.test(input));
 if(session.purpose==='mutation-edit')return editCue.test(input)||formCue.test(input);
 if(session.purpose==='draft-selection')return /^(?:KC-|B-)/i.test(input);
 if(session.purpose==='quote-query'||session.purpose==='availability-query'||session.purpose==='revenue-query')return /(?:[0-9๐-๙]|พรุ่งนี้|มะรืน|วันนี้|เดือน|เสาร์|อาทิตย์|ว่าง|วัน|ราคา)/u.test(input)&&!/(?:กิน|ไปเที่ยว|เล่นเกม)/u.test(input);
 if(session.purpose==='booking-selector')return /^(?:KC-|B-)/i.test(input);
 return false;
}
const fold=v=>String(v??'').normalize('NFC').trim().toLowerCase();
const selectors={pickup:'select-pickup',return:'select-return',edit:'select-edit',amendment:'select-edit',payment:'select-payment',cancelbooking:'select-cancel'};
function seedFrom(input){
 let seed;
 try{seed=JSON.parse(input);}catch{const [camera,startDate,endDate,estimatedAmount,durationDays]=input.split('|').map(x=>x.trim());seed={camera,startDate,endDate,estimatedAmount,durationDays};}
 if(!seed||typeof seed!=='object'||Array.isArray(seed))throw Error('invalid seed');
 const out={};
 for(const k of ['camera','startDate','endDate']){
  if(seed[k]==null||seed[k]==='')continue;
  if(typeof seed[k]!=='string'||seed[k].length>500)throw Error('invalid seed');
  if(k!=='camera'&&!/^\d{4}-\d{2}-\d{2}$/.test(seed[k]))throw Error('invalid date');
  out[k]=seed[k];
 }
 if(seed.estimatedAmount!==null&&seed.estimatedAmount!==undefined&&seed.estimatedAmount!==''){
  const value=Number(seed.estimatedAmount);if(!Number.isFinite(value)||value<0||value>1e6)throw Error('invalid estimate');out.estimatedAmount=value;
 }
 if(seed.durationDays!==null&&seed.durationDays!==undefined&&seed.durationDays!==''){
  const value=Number(seed.durationDays);if(!Number.isSafeInteger(value)||value<1||value>3660)throw Error('invalid duration');out.durationDays=value;
 }
 return out;
}
export function createOperations(config,{store,state,intakeModel,now=()=>new Date(),refFactory=()=>`KC-${randomBytes(4).toString('hex').toUpperCase()}`}={}){
 if(!store||!state)throw Error('Missing operations dependencies');
 const reads=()=>Promise.all([store.listInventory(),store.listBookings()]);
 function stage(src,op,title,rows,warnings=[],oldToken=null,options={}){
  const pending=oldToken?state.replacePending(scope(src),oldToken,op):state.stage(scope(src),op);
  if(!pending)throw Error('ร่างเดิมเปลี่ยนสถานะหรือหมดอายุ กรุณาสร้างร่างใหม่');
  const {token,expiresAt}=pending;
  const actions=typeof options.actions==='function'?options.actions(pending):options.actions;
  const card=confirmCard({title,rows,token,warnings,expiresAt:new Date(expiresAt),...options,actions});
  if(op.kind!=='create'){
   state.setSession(scope(src),{purpose:'mutation-pending',nonce:randomBytes(8).toString('hex'),token,kind:op.kind,bookingId:op.bookingId,card});
  }
  state.setSession(scope(src)+':nav',{foreground:'workflow'});
  return card;
 }
 const booking=createBookingFlow({store,reads,state,now,refFactory,intakeModel,scope,stage});
 const readScope=src=>scope(src)+':read',navScope=src=>scope(src)+':nav';
 const readFlows=createReadWorkflows({reads,store,state,now,scope:readScope,handle,intakeModel});
 const mutation=createMutationWorkflows({store,state,now,scope,stage,reads,intakeModel,readFlows});
 function activeWorkflow(src){const active=state.getSession(scope(src));return isWorkflow(active)?active:null;}
 function foreground(src,kind){state.setSession(navScope(src),{foreground:kind});}
 function cancelSession(src){
  const active=activeWorkflow(src);
  if(active?.token)state.cancel(scope(src),active.token);
  state.clearSession(scope(src));state.clearSession(readScope(src));foreground(src,'menu');
 }
 function resumeButton(active){return postbackAction('ทำรายการต่อ',isBookingSession(active)?'booking-resume':'resume-workflow');}
 function interrupted(src,active){return msg('มีรายการที่ยังดำเนินการไม่เสร็จ เลือกทำรายการเดิมต่อ หรือยกเลิกรายการเดิมก่อนเริ่มใหม่',[resumeButton(active),postbackAction('ยกเลิกรายการเดิม','cancel-workflow'),postbackAction('เมนู','menu')]);}
 async function resume(src,event){
  const active=activeWorkflow(src);
  if(!active)return mainMenuCard();
  state.clearSession(readScope(src));foreground(src,'workflow');
  if(isBookingSession(active))return booking.resume(src);
  if(active.purpose==='mutation-pending'){
   if(state.inspect(scope(src),active.token))return active.card;
   state.clearSession(scope(src));return msg('ร่างหมดอายุหรือบันทึกไปแล้ว',[postbackAction('ดูการจอง','bookingdetails',active.bookingId)]);
  }
  if(active.purpose==='draft-selection')return draftRoute({action:active.kind,input:active.query??'',request:active.request},event);
  if(active.purpose==='mutation-payment'){
   const input=active.mode&&active.mode!=='full'?active.ref+'|'+active.mode:active.ref;
   return mutation.handle({action:active.mode&&active.mode!=='full'?'paymentmode':'payment',input},event);
  }
  if(active.purpose==='mutation-edit')return mutation.handle({action:active.structured?'editform':'edit',input:active.ref},event);
  if(active.purpose==='mutation-edit-price')return mutation.handle({action:'editprice',input:active.token},event);
  return msg('ดำเนินรายการเดิมต่อได้เลย • '+(active.ref??'')+'\nส่งข้อความแก้ไข/ยอดที่ต้องการบันทึก หรือเลือกยกเลิก',[postbackAction('ดูการจอง','bookingdetails',active.ref??''),postbackAction('ยกเลิกรายการ','cancel-workflow')]);
 }
 function readRoute(command,event){
  foreground(event.source,'read');
  return readFlows.handle(command,event);
 }
 async function applyDraft(kind,request,row,event){
   const ref=bookingRef(row),action=draftVerb[kind];
   let input=ref;
   if(action==='amendment'&&request)input+=' '+request;
   if(action==='payment'&&request.trim()){
     const prompt=await mutation.handle({action:'payment',input:ref},event);
     // Use the same selected-payment natural parser as a staff follow-up.
     // Unlike the legacy explicit pipe command, a bare number cannot silently
     // become a cumulative payment.
     return await mutation.handleIncoming({...event,message:{type:'text',text:request}})??prompt;
   }
   return mutation.handle({action,input},event);
 }
 async function draftRoute(command,event){
   const src=event.source,id=scope(src),session=state.getSession(id);
   if(command.action==='draft-book'){
     if(typeof command.request!=='string'||!command.request.trim()||command.request.length>500)return booking.start(src);
     return (await booking.submit(src,command.request,{session:activeWorkflow(src)}))??booking.resume(src);
   }
   let kind=command.action,request=command.request,query=command.input??'',page=1,pickRef=null,nonce=randomBytes(6).toString('hex');
   if(['draft-pick','draft-page'].includes(kind)){
     if(session?.purpose!=='draft-selection')return msg('หมดเวลาการเลือกรายการ กรุณาเริ่มใหม่');
     const [supplied,value]=String(command.input??'').split('|');
     if(supplied!==session.nonce)return msg('รายการนี้ไม่ใช่เมนูที่เลือกอยู่ กรุณาเริ่มใหม่');
     kind=session.kind;request=session.request;query=session.query;nonce=session.nonce;
     if(command.action==='draft-page')page=Math.max(1,Math.min(100,Number(value)||1));else pickRef=value;
   }
   if(!draftVerb[kind]||typeof request!=='string'||request.length>500)return msg('กรุณาเลือกการจองและระบุสิ่งที่ต้องการแก้ไข');
   const [inventory,bookings]=await reads();
   let eligible=bookings.filter(b=>kind==='draft-return'?b.status==='Renting':kind==='draft-pickup'||kind==='draft-cancel'?b.status==='Pending':kind==='draft-edit'?['Pending','Renting'].includes(b.status):b.status!=='Cancelled');
   if(command.action==='draft-pick'){
     const selected=resolveBooking(pickRef,eligible).match;
     if(!selected||!session.candidates.includes(selected.id))return msg('ไม่พบรายการที่เลือก กรุณาเริ่มใหม่');
     state.clearSession(id);return applyDraft(kind,request,selected,event);
   }
   if(query.trim()){
     const exact=resolveBooking(query,eligible);
     if(exact.match){state.clearSession(id);return applyDraft(kind,request,exact.match,event);}
     const camera=resolveCamera(query,inventory).match;
     const customerExact=eligible.filter(b=>fold(b.customer)===fold(query));
     if(customerExact.length===1){state.clearSession(id);return applyDraft(kind,request,customerExact[0],event);}
     eligible=eligible.filter(b=>fold(b.customer).includes(fold(query))||(camera&&b.cameraIds?.includes(camera.id))||b.cameraIds?.some(cid=>fold(inventory.find(c=>c.id===cid)?.name).includes(fold(query))));
   }
   eligible.sort((a,b)=>String(a.startDate??'9999').localeCompare(String(b.startDate??'9999')));
   state.setSession(id,{purpose:'draft-selection',nonce,kind,request,query,candidates:eligible.map(b=>b.id)});
   if(!eligible.length)return msg('ไม่พบการจองที่ตรงกัน ลองส่งชื่อลูกค้าหรือชื่อกล้องอีกครั้ง',[cancelButton()]);
   const offset=(page-1)*6;
   return bookingSelectorCard({title:'เลือกรายการที่ต้องการดำเนินการ',bookings:eligible,inventory,bookingRef,offset,limit:6,
    actionFor:b=>postbackAction('เลือกรายการ','draft-pick',nonce+'|'+bookingRef(b)),quick:[...(page>1?[postbackAction('ก่อนหน้า','draft-page',nonce+'|'+String(page-1))]:[]),...(offset+6<eligible.length?[postbackAction('ถัดไป','draft-page',nonce+'|'+String(page+1))]:[]),cancelButton()]});
 }
 async function handle(command,event){
  const src=event.source,action=command?.action,input=command?.input??'';
  if(!authorized(src,config)||typeof action!=='string'||typeof input!=='string'||input.length>2000)return null;
  const recognized=draftActions.has(action)||bookingActions.has(action)||mutationActions.has(action)||READ_ACTIONS.has(action)||['menu','help','cancelinput','cancel-workflow','resume-workflow','resume-input'].includes(action);
  if(!recognized)return null;
  try{
   const active=activeWorkflow(src),mode=state.getSession(navScope(src))?.foreground;
   if(action==='cancel-workflow'||(action==='cancelinput'&&(mode!=='read'||!state.getSession(readScope(src))))){cancelSession(src);return msg('ยกเลิกรายการแล้ว ยังไม่ได้บันทึก',[postbackAction('เมนู','menu')]);}
   if(action==='cancelinput'){state.clearSession(readScope(src));foreground(src,'menu');return msg('ยกเลิกการรอข้อความแล้ว',active?[resumeButton(active)]:[postbackAction('เมนู','menu')]);}
   if(action==='menu'||action==='help'){
    state.clearSession(readScope(src));foreground(src,'menu');
    if(action==='help')return null;
    return mainMenuCard({resumeDraft:isBookingSession(active),resumeWorkflow:Boolean(active&&!isBookingSession(active))});
   }
   if(action==='resume-workflow'||action==='booking-resume')return resume(src,event);
   if(action==='resume-input'){
    if(!active)return msg('ไม่มีรายการให้ทำต่อ',[postbackAction('เมนู','menu')]);
    if(!input.trim())return resume(src,event);
    foreground(src,'workflow');
    return handleIncoming({...event,botInvoked:true,message:{type:'text',text:input}});
   }
   if(!config.notionReadEnabled)return msg('ยังไม่ได้เชื่อมต่อข้อมูลร้าน');
   const select=selectors[action];
   // No-argument mutation commands show read-only selectors; this is navigation,
   // not replacement of the active draft.
   if(select&&(!input.trim()||(!input.includes('|')&&!input.includes('\n')&&!/^(?:KC-|B-|[a-f0-9]{8}-[a-f0-9]{4}-)/i.test(input.trim())))){
    return await readRoute({action:select,input},event);
   }
   if((draftActions.has(action)||bookingActions.has(action)||mutationActions.has(action))&&!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
   // A staff member may open reads without discarding work. Only a deliberate
   // cancel or continuations can replace an active operation.
   if(draftActions.has(action)){
    if(active&&!(active.purpose==='draft-selection')&&!(action==='draft-book'&&isBookingSession(active)))return interrupted(src,active);
    if(active?.purpose==='draft-selection'&&!['draft-pick','draft-page'].includes(action)&&active.kind!==action)return interrupted(src,active);
    state.clearSession(readScope(src));foreground(src,'workflow');
    return await draftRoute(command,event);
   }
   if(bookingActions.has(action)){
    if(active&&!isBookingSession(active))return interrupted(src,active);
    state.clearSession(readScope(src));foreground(src,'workflow');
    if(action==='booking-choice')return booking.choose(src,input);
    if(action==='book')return active?booking.resume(src):booking.start(src);
    if(action==='bookform')return booking.start(src,{structured:true});
    if(action==='book-context')return active?interrupted(src,active):booking.start(src,{seed:seedFrom(input)});
    if(action==='editdraft'){
     const pos=input.indexOf('\n'),token=(pos<0?input:input.slice(0,pos)).trim();
     if(active?.token&&active.token!==token)return msg('ร่างนี้ไม่ใช่ร่างล่าสุด',[resumeButton(active)]);
     return await booking.edit(src,token,pos<0?'':input.slice(pos+1));
    }
    if(!input.trim())return active?booking.resume(src):booking.start(src);
    // An identical paste reopens the same confirmation. A complete new form
    // cannot silently replace an existing confirmed-ready draft.
    if(active?.token&&input.split(/\r?\n/).filter(line=>formCue.test(line)).length>=3&&createHash('sha256').update(input.normalize('NFC').trim()).digest('hex')!==active.lastInputDigest)return interrupted(src,active);
    return (await booking.submit(src,input,{session:active??undefined}))??(active?await booking.resume(src):null);
   }
   if(mutationActions.has(action)){
    if(action==='confirm'&&active?.token===input.trim()&&(active.processing||active.loading))return msg('กำลังแก้ไขร่างนี้ กรุณารอผลก่อนยืนยัน');
    if(['confirm','canceldraft'].includes(action)){
      if(active?.token&&active.token!==input.trim()&&state.inspect(scope(src),input.trim()))return msg('ร่างนี้ไม่ใช่ร่างล่าสุด กรุณาทำรายการเดิมต่อ',[resumeButton(active)]);
      return await mutation.handle(command,event);
    }
    const [ref]=input.split(/[|\n\s]/);
    const sameMutation=active&&active.purpose?.startsWith('mutation-')&&(
       (action==='editprice'&&input===active.token)||
       (['payment','paymentmode'].includes(action)&&active.purpose==='mutation-payment'&&ref===active.ref)||
       (['edit','editform','amendment'].includes(action)&&active.purpose==='mutation-edit'&&ref===active.ref));
    if(active&&!sameMutation)return interrupted(src,active);
    state.clearSession(readScope(src));foreground(src,'workflow');
    return await mutation.handle(command,event);
   }
   return await readRoute(command,event);
  }catch{
   return msg('ยังดำเนินการไม่ได้ ลองใหม่อีกครั้ง หรือตรวจข้อมูลใน Notion',[postbackAction('ทำรายการต่อ','resume-workflow'),postbackAction('เมนู','menu')]);
  }
 }
 async function handleIncoming(event){
  const src=event.source,text=event.message?.text;
  if(!authorized(src,config)||!config.notionReadEnabled||typeof text!=='string'||!text.trim()||text.trim().startsWith('#'))return null;
  try{
   const active=activeWorkflow(src),readSession=state.getSession(readScope(src)),mode=state.getSession(navScope(src))?.foreground;
   const privateChat=src.type==='user',explicit=event.botInvoked===true;
   if(['ยกเลิก','cancel'].includes(text.trim().toLowerCase())&&(active||readSession)){
    if(mode==='read'&&readSession){state.clearSession(readScope(src));foreground(src,'menu');return msg('ยกเลิกการรอข้อความแล้ว',active?[resumeButton(active)]:[]);}
    cancelSession(src);return msg('ยกเลิกการรอข้อความแล้ว');
   }
   // Read-only navigation and draft state are independent. An operational
   // question can interrupt a draft without being parsed as its correction.
   const operational=looksLikeOperationalRequest(text);
   const question=/(?:ไหม|มั้ย|หรือยัง|เท่าไหร่|เท่าไร|กี่|อะไรบ้าง|which|what|how much|\?)\s*$/iu.test(text.trim())||/^(?:ถาม|เช็ก|ตรวจสอบ|คำนวณ|ดู|ขอ(?:ดู|ทราบ)|check|show|calculate)/iu.test(text.trim());
   if((privateChat||explicit)&&operational&&(!active||mode!=='workflow'||question)&&(!(readSession&&mode==='read')||question)){
    return await readRoute({action:'businessquery',input:text,preferLocal:true},event);
   }
   if(mode==='read'&&readSession&&(privateChat||explicit||acceptsGroupText(text,readSession)))return await readFlows.handleIncoming(event);
   if(active&&(mode==='workflow'||explicit)&&(privateChat||explicit||acceptsGroupText(text,active))){
    if(!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
    if(isBookingSession(active))return await booking.handleIncoming(src,text,active);
    if(active.purpose==='draft-selection')return await draftRoute({action:active.kind,request:active.request,input:text.trim()},event);
    if(active.purpose==='mutation-pending')return msg('มีร่างรอยืนยันอยู่ หากต้องการแก้ไขให้ยกเลิกหรือเลือกทำรายการเดิมต่อ',[resumeButton(active),postbackAction('ยกเลิกรายการ','cancel-workflow')]);
    if(active.purpose?.startsWith('mutation-'))return await mutation.handleIncoming(event);
   }
   if((privateChat||explicit)&&operational)return await readRoute({action:'businessquery',input:text,preferLocal:true},event);
   return null;
  }catch{return msg('ยังดำเนินการไม่ได้ ลองใหม่อีกครั้ง หรือตรวจข้อมูลใน Notion',[cancelButton()]);}
 }
 return {handle,handleIncoming};
}
