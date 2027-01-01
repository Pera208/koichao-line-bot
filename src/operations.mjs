// Staff-only workflow composition. All entry points share the same authorization
// and chat/user scope; the underlying store/executor enforce the business rules.
import {createHash,randomBytes} from 'node:crypto';
import {authorized} from './bot.mjs';
import {confirmCard,textMessage,quickAction,withQuick,bookingSelectorCard,postbackAction,mainMenuCard} from './operation-cards.mjs';
import {createBookingFlow} from './booking-flow.mjs';
import {createReadWorkflows,READ_ACTIONS} from './read-workflows.mjs';
import {createMutationWorkflows} from './mutation-workflows.mjs';
import {bookingRef,resolveBooking,resolveCamera} from './rental-domain.mjs';
export const scope=source=>createHash('sha256').update(`${source.type}:${source.groupId??''}:${source.userId}`).digest('hex');
const msg=(text,actions=[])=>withQuick(textMessage(text),actions);
const cancelButton=()=>quickAction('ยกเลิก','#ยกเลิก');
const bookingActions=new Set(['book','bookform','createbooking','input','editdraft','book-context','booking-choice','booking-resume']);
const mutationActions=new Set(['pickup','return','edit','amendment','payment','cancelbooking','confirm','canceldraft','editform','paymentmode','editprice']);
const draftActions=new Set(['draft-book','draft-edit','draft-payment','draft-pickup','draft-return','draft-cancel','draft-pick','draft-page']);
const commonActions=new Set(['menu','help','cancelinput','cancel-workflow','resume-workflow','resume-input']);
const originVerbs=new Set(['calendar','select-pickup','select-return','select-payment','select-edit','select-cancel','bookingdetails','today','conflicts','available','quote','quote-available','inventorydetail']);
function safeOrigin(origin){
 if(!origin||typeof origin!=='object'||Array.isArray(origin)||!originVerbs.has(origin.verb)||JSON.stringify(origin).length>1600)return null;
 if(typeof origin.input==='string')return {verb:origin.verb,input:origin.input.slice(0,1200)};
 if(origin.filter&&typeof origin.filter==='object'&&!Array.isArray(origin.filter))return {verb:origin.verb,filter:origin.filter};
 if(origin.payload&&typeof origin.payload==='object'&&!Array.isArray(origin.payload))return {verb:origin.verb,payload:origin.payload};
 return null;
}
const knownAction=action=>draftActions.has(action)||bookingActions.has(action)||mutationActions.has(action)||READ_ACTIONS.has(action)||commonActions.has(action);
const draftVerb={'draft-edit':'amendment','draft-payment':'payment','draft-pickup':'pickup','draft-return':'return','draft-cancel':'cancelbooking'};
const isBookingSession=s=>s?.purpose?.startsWith('booking-')&&s.purpose!=='booking-selector';
const isWorkflow=s=>isBookingSession(s)||s?.purpose?.startsWith('mutation-')||s?.purpose==='draft-selection';
const formCue=/(?:^|\n)\s*(?:ลูกค้า|ชื่อ(?:ลูกค้า)?|เบอร์(?:โทร)?|ติดต่อ|กล้อง|วันที่เช่า|วันรับ|วันคืน|วิธีรับ|วิธีคืน|ราคา|ยอดตกลง|ที่อยู่|รูปแบบการรับกล้อง|รูปแบบการคืนร้าน|สถานที่คืน|สถานที่นัดคืน)\s*[:：]/iu;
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
 const origin=safeOrigin(seed.returnTo);if(origin)out.returnTo=origin;
 return out;
}
function createEphemeralSessions({ttlMs=15*60*1000,maxEntries=1000,now=()=>Date.now()}={}){
 const sessions=new Map();
 const prune=at=>{for(const [k,v] of sessions)if(v.expiresAt<=at)sessions.delete(k);};
 const read=(key,touch)=>{
  const at=now(),entry=sessions.get(key);
  if(!entry)return null;
  if(entry.expiresAt<=at){sessions.delete(key);return null;}
  if(touch){entry.expiresAt=at+ttlMs;sessions.delete(key);sessions.set(key,entry);}
  return structuredClone(entry.value);
 };
 return {
  getSession:key=>read(key,true),
  peekSession:key=>read(key,false),
  setSession(key,value){
   const at=now();prune(at);
   if(sessions.has(key))sessions.delete(key);
   while(sessions.size>=maxEntries)sessions.delete(sessions.keys().next().value);
   sessions.set(key,{value:structuredClone(value),expiresAt:at+ttlMs});
  },
  clearSession(key){sessions.delete(key);},
 };
}
export function createOperations(config,{store,state,intakeModel,now=()=>new Date(),refFactory=()=>`KC-${randomBytes(4).toString('hex').toUpperCase()}`}={}){
 if(!store||!state)throw Error('Missing operations dependencies');
 const reads=()=>Promise.all([store.listInventory(),store.listBookings()]);
 const navState=createEphemeralSessions({now:()=>now().getTime()});
 const readScope=src=>scope(src)+':read',navScope=src=>scope(src)+':nav';
 function stage(src,op,title,rows,warnings=[],oldToken=null,options={}){
  const pending=oldToken?state.replacePending(scope(src),oldToken,op):state.stage(scope(src),op);
  if(!pending)throw Error('ร่างเดิมเปลี่ยนสถานะหรือหมดอายุ กรุณาสร้างร่างใหม่');
  const {token,expiresAt}=pending;
  const actions=typeof options.actions==='function'?options.actions(pending):options.actions;
  const card=confirmCard({title,rows,token,warnings,expiresAt:new Date(expiresAt),...options,actions});
  if(op.kind!=='create'){
   const prior=state.getSession(scope(src));
   state.setSession(scope(src),{purpose:'mutation-pending',nonce:randomBytes(8).toString('hex'),token,kind:op.kind,bookingId:op.bookingId,card,...((op.returnOrigin??prior?.returnOrigin)?{returnOrigin:op.returnOrigin??prior.returnOrigin}:{})});
  }
  navState.setSession(navScope(src),{foreground:'workflow'});
  return card;
 }
 const booking=createBookingFlow({store,reads,state,now,refFactory,intakeModel,scope,stage});
 const readFlows=createReadWorkflows({reads,store,state:navState,now,scope:readScope,handle,intakeModel});
 const mutation=createMutationWorkflows({store,state,now,scope,stage,reads,intakeModel,readFlows});
 function activeWorkflow(src){const active=state.getSession(scope(src));return isWorkflow(active)?active:null;}
 function foreground(src,kind){navState.setSession(navScope(src),{foreground:kind,nonce:randomBytes(8).toString('hex')});}
 // Postbacks may outlive the workflow shown on their card. Scope both
 // cancel and resume to that exact workflow version; typed commands remain
 // intentional commands against the current workflow. Read cancellation is
 // separate and bound to the read navigation generation.
 const workflowKey=active=>active?.nonce??active?.token??null;
 const workflowControls=new Set(['cancel-workflow','resume-workflow','booking-resume']);
 function bindControls(response,src){
  if(!response||typeof response!=='object')return response;
  const serialized=JSON.stringify(response);
  if(!serialized.includes('#ยกเลิก')&&!serialized.includes('cancel-workflow')&&!serialized.includes('resume-workflow')&&!serialized.includes('booking-resume')&&!serialized.includes('cancelinput'))return response;
  const active=activeWorkflow(src),nav=navState.getSession(navScope(src));
  const wkey=workflowKey(active),nkey=nav?.nonce;
  const output=structuredClone(response);
  function walk(node){
   if(!node||typeof node!=='object')return;
   if(node.type==='message'&&node.text==='#ยกเลิก'){
    const action=nav?.foreground==='workflow'&&wkey?'cancel-workflow':'cancelinput';
    const input=action==='cancel-workflow'?wkey:nkey;
    const replacement=postbackAction(node.label??'ยกเลิก',action,input??'expired');
    if(replacement){for(const key of Object.keys(node))delete node[key];Object.assign(node,replacement);}
   }
   if(node.type==='postback'&&typeof node.data==='string'){
    const params=new URLSearchParams(node.data),action=params.get('action');
    if(workflowControls.has(action)||action==='cancelinput'){
     params.set('input',(action==='cancelinput'?nkey:wkey)??'expired');
     node.data=params.toString();
    }
   }
   for(const value of Object.values(node))walk(value);
  }
  walk(output);return output;
 }
 function terminalNotice(result,active){
   const label={done:'รายการนี้บันทึกไปแล้ว',uncertain:'ผลการบันทึกยังไม่แน่นอน กรุณาตรวจ Notion ก่อนทำซ้ำ',in_progress:'กำลังบันทึก ไม่สามารถยกเลิกได้',expired:'ร่างหมดอายุแล้ว',missing:'ไม่พบร่าง กรุณาตรวจข้อมูลล่าสุดก่อนทำซ้ำ'}[result?.status];
   if(!label)return null;
   const ref=result?.result?.code??active?.bookingId??active?.ref;
   return msg(label,[...(ref?[postbackAction('ตรวจการจองล่าสุด','bookingdetails',ref)]:[]),postbackAction('กลับเมนู','menu')]);
 }
 function cancelSession(src){
  const active=activeWorkflow(src);
  if(!active)return {status:'missing'};
  const outcome=active.token?state.cancel(scope(src),active.token):{status:'cancelled'};
  if(outcome.status!=='in_progress'){
    state.clearSession(scope(src));navState.clearSession(readScope(src));foreground(src,'menu');
  }
  return outcome;
 }
 function resumeButton(active){return postbackAction('ทำรายการต่อ',isBookingSession(active)?'booking-resume':'resume-workflow');}
 function interrupted(src,active){return msg('มีรายการที่ยังดำเนินการไม่เสร็จ เลือกทำรายการเดิมต่อ หรือยกเลิกรายการเดิมก่อนเริ่มใหม่',[resumeButton(active),postbackAction('ยกเลิกรายการเดิม','cancel-workflow'),postbackAction('เมนู','menu')]);}
 async function resume(src,event){
  const active=activeWorkflow(src);
  if(!active)return config.notionReadEnabled?readFlows.home(event):mainMenuCard();
  if(active.token&&!state.inspect(scope(src),active.token)){
   const outcome=state.cancel(scope(src),active.token);
   if(outcome.status!=='in_progress')state.clearSession(scope(src));
   return terminalNotice(outcome,active)??msg('ร่างนี้ถูกยกเลิกแล้ว',[postbackAction('กลับเมนู','menu')]);
  }
  navState.clearSession(readScope(src));foreground(src,'workflow');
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
  return msg('ดำเนินรายการเดิมต่อได้เลย • '+(active.ref??'')+'\nส่งข้อมูล หรือเลือกยกเลิกร่าง',[postbackAction('ดูการจอง','bookingdetails',active.ref??''),postbackAction('ยกเลิกรายการ','cancel-workflow')]);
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
     return await mutation.handleIncoming({...event,activated:true,message:{type:'text',text:request}})??prompt;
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
   if(!eligible.length)return msg('ไม่พบการจอง ส่งชื่อลูกค้าหรือกล้อง',[cancelButton()]);
   const offset=(page-1)*6;
   return bookingSelectorCard({title:'เลือกรายการที่ต้องการดำเนินการ',bookings:eligible,inventory,bookingRef,offset,limit:6,
    actionFor:b=>postbackAction('เลือกรายการ','draft-pick',nonce+'|'+bookingRef(b)),quick:[...(page>1?[postbackAction('ก่อนหน้า','draft-page',nonce+'|'+String(page-1))]:[]),...(offset+6<eligible.length?[postbackAction('ถัดไป','draft-page',nonce+'|'+String(page+1))]:[]),cancelButton()]});
 }
 async function handleCore(command,event){
  const src=event.source,action=command?.action;
  let input=command?.input??'';
  if(event.activated!==true||!authorized(src,config)||typeof action!=='string'||typeof input!=='string'||input.length>2000||!knownAction(action))return null;
  // Context carried by read cards is read-only metadata, never a target
  // override. Consequential routes still validate the selected record.
  if((mutationActions.has(action)||action==='book-context')&&input.startsWith('{')){
    try{
      const data=JSON.parse(input);
      const returnOrigin=safeOrigin(data.returnTo);if(returnOrigin){
        event={...event,returnOrigin};command={...command,readOrigin:returnOrigin};
      }
      if(mutationActions.has(action)&&typeof data.ref==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(data.ref)){input=data.ref;command={...command,input};}
    }catch{}
  }
  try{
   const active=activeWorkflow(src),nav=navState.getSession(navScope(src)),mode=nav?.foreground;
   if((workflowControls.has(action)||action==='cancelinput')&&event.invocation==='postback'){
    const expected=action==='cancelinput'?nav?.nonce:workflowKey(active);
    if(!expected||input!==expected)return msg('ปุ่มนี้หมดอายุหรือไม่ตรงกับรายการปัจจุบัน',active?[resumeButton(active),postbackAction('กลับเมนู','menu')]:[postbackAction('กลับเมนู','menu')]);
   }
   if(action==='cancel-workflow'){
    const outcome=cancelSession(src);
    if(outcome.status!=='cancelled')return terminalNotice(outcome,active)??msg('ยังยกเลิกร่างไม่ได้',[postbackAction('กลับเมนู','menu')]);
    const ref=active?.bookingId??active?.ref;
    if(ref&&!isBookingSession(active)){try{foreground(src,'read');const card=await readFlows.handle({action:'bookingdetails',input:ref,returnTo:safeOrigin(active.returnOrigin),notice:'ยกเลิกร่างแล้ว · ไม่ได้บันทึก'},event);if(card)return card;}catch{}}
    if(active?.returnOrigin&&isBookingSession(active)){try{foreground(src,'read');const restored=await readFlows.restoreOrigin(safeOrigin(active.returnOrigin),event,'ยกเลิกร่างแล้ว · ไม่ได้บันทึก');if(restored)return restored;}catch{}}
    return msg('ยกเลิกร่างแล้ว · ไม่ได้บันทึก',[
      ...(ref&&!isBookingSession(active)?[postbackAction('ดูการจองเดิม','bookingdetails',ref)]:[]),
      ...(active?.returnOrigin&&readFlows.navigationBack?[readFlows.navigationBack(active.returnOrigin,src)].filter(Boolean):[]),
      postbackAction('กลับเมนู','menu')]);
   }
   if(action==='cancelinput'){const waiting=navState.getSession(readScope(src));navState.clearSession(readScope(src));if(mode==='read')foreground(src,'menu');return msg(waiting?'ยกเลิกการค้นหาแล้ว':'ไม่มีการค้นหาที่ค้างอยู่',active?[resumeButton(active),postbackAction('ยกเลิกร่าง','cancel-workflow')]:[postbackAction('กลับเมนู','menu')]);}
   if(action==='menu'||action==='help'){
    navState.clearSession(readScope(src));foreground(src,'menu');
    if(action==='help')return null;
    const options={resumeDraft:Boolean(isBookingSession(active)),resumeWorkflow:Boolean(active&&!isBookingSession(active))};
    return config.notionReadEnabled?await readFlows.home(event,options):mainMenuCard(options);
   }
   if(action==='resume-workflow'||action==='booking-resume')return resume(src,event);
   if(action==='resume-input'){
    const readSession=navState.getSession(readScope(src));
    if(!input.trim())return mode==='read'&&readSession?msg('ส่งข้อมูลที่ต้องการ',[postbackAction('กลับเมนู','menu')]):active?resume(src,event):msg('เลือกเมนูที่ต้องการก่อน',[postbackAction('กลับเมนู','menu')]);
    if(!active&&!readSession)return msg('ยังไม่มีรายการที่รอข้อมูล เลือกเมนูหรือใช้ #ถามร้าน ตามด้วยคำถาม',[postbackAction('กลับเมนู','menu')]);
    return handleIncoming({...event,activated:true,invocation:'explicit-input',message:{type:'text',text:input}});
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
    navState.clearSession(readScope(src));foreground(src,'workflow');
    return await draftRoute(command,event);
   }
   if(bookingActions.has(action)){
    if(active&&!isBookingSession(active))return interrupted(src,active);
    navState.clearSession(readScope(src));foreground(src,'workflow');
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
    if(active?.token&&!(active.purpose==='booking-draft'&&active.explicitEdit)&&input.split(/\r?\n/).filter(line=>formCue.test(line)).length>=3&&createHash('sha256').update(input.normalize('NFC').trim()).digest('hex')!==active.lastInputDigest)return interrupted(src,active);
    return (await booking.submit(src,input,{session:active??undefined}))??(active?await booking.resume(src):null);
   }
   if(mutationActions.has(action)){
    if(action==='confirm'&&active?.token===input.trim()&&(active.processing||active.loading))return msg('กำลังแก้ไขร่างนี้ กรุณารอผลก่อนยืนยัน');
    if(['confirm','canceldraft'].includes(action)){
      if(active&&active.token!==input.trim()&&state.inspect(scope(src),input.trim()))return msg('ร่างนี้ไม่ใช่ร่างล่าสุด กรุณาทำรายการเดิมต่อ',[resumeButton(active)]);
      const cancelled=action==='canceldraft'&&Boolean(state.inspect(scope(src),input.trim()));
      const response=await mutation.handle(command,event);
      if(cancelled)foreground(src,'read');
      return response;
    }
    const [ref]=input.split(/[|\n\s]/);
    const sameMutation=active&&active.purpose?.startsWith('mutation-')&&(
       (action==='editprice'&&input===active.token)||
       (['payment','paymentmode'].includes(action)&&active.purpose==='mutation-payment'&&ref===active.ref)||
       (['edit','editform','amendment'].includes(action)&&active.purpose==='mutation-edit'&&ref===active.ref));
    if(active&&!sameMutation)return interrupted(src,active);
    navState.clearSession(readScope(src));foreground(src,'workflow');
    return await mutation.handle(command,event);
   }
   return await readRoute(command,event);
  }catch{
   return msg('ยังดำเนินการไม่ได้ ลองใหม่อีกครั้ง หรือตรวจข้อมูลใน Notion',[postbackAction('ทำรายการต่อ','resume-workflow'),postbackAction('เมนู','menu')]);
  }
 }
 // Internal text processing is gated independently of the LINE handler.
 // Only explicit submission, a scoped active input, verified reply or mention arrives here.
 async function handleIncomingCore(event){
  const src=event.source,text=event.message?.text;
  if(event.activated!==true||!authorized(src,config)||!config.notionReadEnabled||typeof text!=='string'||!text.trim()||text.trim().startsWith('#'))return null;
  try{
   const active=activeWorkflow(src),readSession=navState.getSession(readScope(src)),mode=navState.getSession(navScope(src))?.foreground;
   if(['ยกเลิก','cancel'].includes(text.trim().toLowerCase())){
    // Bare cancellation is never implicit, even inside deliberate input.
    return msg('ใช้ #ยกเลิกร่าง หรือกดปุ่มยกเลิกร่างเพื่อยกเลิกรายการ',[...(active?[postbackAction('ยกเลิกร่าง','cancel-workflow')]:[]),postbackAction('กลับเมนู','menu')]);
   }
   if(mode==='read'&&readSession)return await readFlows.handleIncoming(event);
   if(active&&mode==='workflow'){
    if(!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
    if(isBookingSession(active))return await booking.handleIncoming(src,text,active);
    if(active.purpose==='draft-selection')return await draftRoute({action:active.kind,request:active.request,input:text.trim()},event);
    if(active.purpose==='mutation-pending')return msg('มีร่างรอยืนยันอยู่ เลือกทำรายการต่อหรือยกเลิกร่าง',[resumeButton(active),postbackAction('ยกเลิกร่าง','cancel-workflow')]);
    if(active.purpose?.startsWith('mutation-'))return await mutation.handleIncoming(event);
   }
   if(event.invocation==='mention')return await readRoute({action:'businessquery',input:text},event);
   return msg('เลือกเมนูหรือกดทำรายการต่อก่อนส่งข้อมูล',[...(active?[resumeButton(active)]:[]),postbackAction('กลับเมนู','menu')]);
  }catch{return msg('ยังดำเนินการไม่ได้ ลองใหม่อีกครั้ง หรือตรวจข้อมูลใน Notion',[postbackAction('ทำรายการต่อ','resume-workflow'),postbackAction('กลับเมนู','menu')]);}
 }
 function inputPromptKey(src){
  if(!authorized(src,config))return null;
  const peek=state.peekSession??state.getSession;
  const nav=navState.peekSession(navScope(src));if(!nav)return null;
  const work=nav.foreground==='workflow'?peek(scope(src)):null;
  const selected=nav.foreground==='read'?navState.peekSession(readScope(src)):isWorkflow(work)?work:null;
  if(!selected||selected.processing||selected.loading||selected.passive)return null;
  const textRead=new Set(['availability-query','quote-query','business-query','revenue-query','calendar-search','stock-search','booking-selector']);
  const textWorkflow=new Set(['booking-input','mutation-edit','mutation-payment','mutation-edit-price','draft-selection']);
  if(nav.foreground==='read'?!textRead.has(selected.purpose):!(textWorkflow.has(selected.purpose)||(selected.purpose==='booking-draft'&&selected.explicitEdit)))return null;
  return createHash('sha256').update(JSON.stringify([nav,selected])).digest('hex');
 }
 async function handle(command,event){const response=await handleCore(command,event);return response?bindControls(response,event.source):response;}
 async function handleIncoming(event){const response=await handleIncomingCore(event);return response?bindControls(response,event.source):response;}
 return {handle,handleIncoming,inputPromptKey,isRecognizedAction:knownAction};
}
