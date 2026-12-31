// Staff-only workflow composition. All entry points share the same authorization
// and chat/user scope; the underlying store/executor enforce the business rules.
import {createHash,randomBytes} from 'node:crypto';
import {authorized} from './bot.mjs';
import {confirmCard,textMessage,quickAction,withQuick,bookingSelectorCard,postbackAction} from './operation-cards.mjs';
import {createBookingFlow} from './booking-flow.mjs';
import {createReadWorkflows,READ_ACTIONS} from './read-workflows.mjs';
import {createMutationWorkflows} from './mutation-workflows.mjs';
import {bookingRef,resolveBooking,resolveCamera} from './rental-domain.mjs';
export const scope=source=>createHash('sha256').update(`${source.type}:${source.groupId??''}:${source.userId}`).digest('hex');
const msg=(text,actions=[])=>withQuick(textMessage(text),actions);
const cancelButton=()=>quickAction('ยกเลิก','#ยกเลิก');
const bookingActions=new Set(['book','bookform','createbooking','input','editdraft','book-context']);
const mutationActions=new Set(['pickup','return','edit','amendment','payment','cancelbooking','confirm','canceldraft','editform','paymentmode','editprice']);
const draftActions=new Set(['draft-book','draft-edit','draft-payment','draft-pickup','draft-return','draft-cancel','draft-pick','draft-page']);
const draftVerb={'draft-edit':'amendment','draft-payment':'payment','draft-pickup':'pickup','draft-return':'return','draft-cancel':'cancelbooking'};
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
  return confirmCard({title,rows,token,warnings,expiresAt:new Date(expiresAt),...options,actions});
 }
 const booking=createBookingFlow({store,reads,state,now,refFactory,intakeModel,scope,stage});
 const readFlows=createReadWorkflows({reads,store,state,now,scope,handle,intakeModel});
 const mutation=createMutationWorkflows({store,state,now,scope,stage,reads,intakeModel,readFlows});
 function cancelSession(src){
  const active=state.getSession(scope(src));
  if(active?.token)state.cancel(scope(src),active.token);
  state.clearSession(scope(src));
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
     return booking.submit(src,command.request);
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
  const recognized=draftActions.has(action)||bookingActions.has(action)||mutationActions.has(action)||READ_ACTIONS.has(action)||['menu','help','cancelinput'].includes(action);
  if(!recognized)return null;
  try{
   const active=state.getSession(scope(src));
   if(action==='cancelinput'){cancelSession(src);return msg('ยกเลิกการรอข้อความแล้ว');}
   if(action==='menu'||action==='help'){state.clearSession(scope(src));return null;}
   if(!config.notionReadEnabled)return msg('ยังไม่ได้เชื่อมต่อข้อมูลร้าน');
   const select=selectors[action];
   // A no-argument mutation command is a read-only booking selector.
   if(select&&!input.trim()){
    state.clearSession(scope(src));return await readFlows.handle({action:select,input:''},event);
   }
   if(select&&input.trim()&&!input.includes('|')&&!input.includes('\n')&&!/^(?:KC-|B-|[a-f0-9]{8}-[a-f0-9]{4}-)/i.test(input.trim())){
    state.clearSession(scope(src));return await readFlows.handle({action:select,input},event);
   }
   if((draftActions.has(action)||bookingActions.has(action)||mutationActions.has(action))&&!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
   if(draftActions.has(action))return await draftRoute(command,event);
   if(bookingActions.has(action)){
    if(action==='book'||action==='bookform')return await booking.start(src,{structured:action==='bookform'});
    if(action==='book-context')return await booking.start(src,{seed:seedFrom(input)});
    if(action==='editdraft'){
     const pos=input.indexOf('\n'),token=(pos<0?input:input.slice(0,pos)).trim();
     return await booking.edit(src,token,pos<0?'':input.slice(pos+1));
    }
    return input.trim()?await booking.submit(src,input):await booking.start(src);
   }
   if(mutationActions.has(action)){
    if(action==='confirm'&&active?.token===input.trim()&&(active.processing||active.loading))return msg('กำลังแก้ไขร่างนี้ กรุณารอผลก่อนยืนยัน');
    // Preserve sessions for confirmation, revision and their own form buttons.
    if(!['confirm','canceldraft','editprice','paymentmode','editform'].includes(action))state.clearSession(scope(src));
    return await mutation.handle(command,event);
   }
   // Date picking and contextual read actions need their own existing session.
   if(!['pick-available-start','pick-available-end','pick-calendar-start','pick-calendar-end'].includes(action))state.clearSession(scope(src));
   return await readFlows.handle(command,event);
  }catch{
   return msg('ยังดำเนินการไม่ได้ ลองใหม่อีกครั้ง หรือตรวจข้อมูลใน Notion',[cancelButton()]);
  }
 }
 async function handleIncoming(event){
  const src=event.source,text=event.message?.text;
  if(!authorized(src,config)||!config.notionReadEnabled||typeof text!=='string'||!text.trim()||text.trim().startsWith('#'))return null;
  try{
   const session=state.getSession(scope(src));
   if(!session)return null;
   if(['ยกเลิก','cancel'].includes(text.trim().toLowerCase())){cancelSession(src);return msg('ยกเลิกการรอข้อความแล้ว');}
   if(session.purpose?.startsWith('booking-')&&session.purpose!=='booking-selector'){
    if(!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
    return await booking.handleIncoming(src,text,session);
   }
   if(session.purpose==='draft-selection'){
    if(!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
    return await draftRoute({action:session.kind,request:session.request,input:text.trim()},event);
   }
   if(session.purpose?.startsWith('mutation-')){
    if(!config.notionWriteEnabled)return msg('ยังไม่เปิดบันทึกข้อมูลร้าน');
    return await mutation.handleIncoming(event);
   }
   return await readFlows.handleIncoming(event);
  }catch{return msg('ยังดำเนินการไม่ได้ ลองใหม่อีกครั้ง หรือตรวจข้อมูลใน Notion',[cancelButton()]);}
 }
 return {handle,handleIncoming};
}
