// Authorized read-side interactions. Never writes business data, only temporary
// staff/chat-scoped state. All availability/financial calculations use the
// current Notion records and the pure rental domain.
import {randomBytes} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {bangkokDate,normalizeDate} from './extraction.mjs';
import {activeCameras,dateRange,addDays,resolveCamera,bookingRef,resolveBooking,checkAvailability,quote,calendarBookings,revenueSummary,derivePaymentState,returnDueDateFor} from './rental-domain.mjs';
import {
  textMessage,withQuick,quickAction,dateAction,postbackAction,uriAction,
  stockCard,availabilityCard,calendarCard,quoteCard,revenueCard,operationResultCard,noticeCard,filterCard,
  bookingDetailCard,bookingSelectorCard,dailyCard,mainMenuCard,cameraDetailCard,financeMenuCard,formatDate,formatDateRange
} from './operation-cards.mjs';
import {planNaturalBusinessQuery,planNaturalQuote} from './business-query.mjs';
import {detectPromosInText} from './booking-fields.mjs';

export const READ_ACTIONS=new Set([
 'stock','inventorydetail','available','available-context','available-ranges','availabilityhelp',
 'calendar','allbookings','today','quote','quote-context','revenue','revenue-context','bookingdetails','businessquery',
 'select-pickup','select-return','select-payment','select-edit','select-cancel',
 'pick-available-start','pick-available-end','pick-calendar-start','pick-calendar-end',
 'calendar-filter','calendar-search','selector-filter','selector-search','available-filter','conflicts','stock-filter','stock-search','quote-available','finance','read-jump',
]);
export const READ_SESSION_PURPOSES=new Set(['availability-query','quote-query','business-query','picker-available','picker-calendar','booking-selector','revenue-query','calendar-search','stock-search']);
const STOCK_PAGE=10,AVAIL_PAGE=10,BOOKING_PAGE=5;
const msg=(value,actions=[])=>withQuick(textMessage(value),actions);
// Never truncate or silently broaden a scoped query to fit a button.
const action=(label,verb,input='')=>postbackAction(label,verb,input);
const simple=(label,text)=>quickAction(label,text);
const dataText=(v)=>String(v??'').trim();
const fold=s=>dataText(s).normalize('NFC').toLowerCase().replace(/\s+/gu,'');
const active=b=>['Pending','Renting'].includes(b.status);
const usable=b=>b.status!=='Cancelled';
const monetary=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const baht=n=>monetary(n)?'฿'+n.toLocaleString('en-US',{maximumFractionDigits:2}):'ไม่ทราบยอด';
const statusLabel={Pending:'รอรับกล้อง',Renting:'กำลังเช่า',Completed:'เสร็จสิ้น',Cancelled:'ยกเลิก'};
const dateOK=d=>{try{dateRange(d,d);return true;}catch{return false;}};
const validRange=b=>dateOK(b?.startDate)&&dateOK(b?.endDate)&&b.startDate<=b.endDate;
function ref(b){try{return bookingRef(b);}catch{return null;}}
const cameraNames=(b,inventory)=>Array.isArray(b?.cameraIds)?b.cameraIds.map(id=>inventory.find(c=>c.id===id)?.name??'ไม่พบกล้อง').join(' + '):'ไม่พบกล้อง';
function pageUrl(row){
  const url=row?.notionUrl??row?.url;
  if(typeof url==='string'&&/^https:\/\/(?:www\.)?notion\.(?:so|site)\//i.test(url))return url;
  const id=dataText(row?.id).replace(/-/g,'');return /^[0-9a-f]{32}$/i.test(id)?'https://www.notion.so/'+id:null;
}
class ReadInputError extends Error {}
const fail=m=>{throw new ReadInputError(m);};
function parseDay(v,today){
 const s=dataText(v);
 if(['today','วันนี้'].includes(s.toLowerCase()))return today;
 if(['tomorrow','พรุ่งนี้'].includes(s.toLowerCase()))return addDays(today,1);
 if(['มะรืน','วันมะรืน'].includes(s))return addDays(today,2);
 const d=normalizeDate(s);if(!d)fail('วันที่ยังไม่ชัดเจน กรุณาระบุวัน เดือน หรือกดเลือกวัน');
 return d;
}
function weekend(today){
 const dow=new Date(today+'T00:00:00Z').getUTCDay();
 const start=addDays(today,(6-dow+7)%7);
 // On Sunday, the current weekend means yesterday/today, not next Saturday.
 return dow===0?{start:addDays(today,-1),end:today}:{start,end:addDays(start,1)};
}
function splitPage(input){
 const p=dataText(input).split('|').map(s=>s.trim());let page=1;
 const last=p.at(-1);
 if(/^หน้า=\d+$/.test(last??'')){page=Number(last.slice(5));p.pop();}
 if(!Number.isSafeInteger(page)||page<1||page>100)fail('ไม่พบหน้านี้');
 return {p,page};
}
function pageInput(input,page){return dataText(input)+(dataText(input)?' | ':'')+'หน้า='+page;}
function pageActions(verb,input,page,total,limit){
 return [...(page>1?[action('หน้าก่อน',verb,pageInput(input,page-1))]:[]),
  ...(page*limit<total?[action('หน้าถัดไป',verb,pageInput(input,page+1))]:[])];
}
function findCameras(names,inventory,{allowEmpty=false}={}){
 const a=Array.isArray(names)?names:dataText(names).split('+').map(s=>s.trim()).filter(Boolean);
 if(!a.length&&allowEmpty)return [];
 if(!a.length||a.length>5)fail('กรุณาเลือกกล้อง 1–5 ตัว');
 const cams=a.map(name=>{
   const exact=inventory.find(c=>c.id===name);
   if(exact)return exact;
   const {match,candidates}=resolveCamera(name,inventory);
   if(!match)fail(candidates.length?'ชื่อกล้องยังไม่ชัดเจน: '+candidates.slice(0,5).map(c=>c.name).join(', '):'ไม่พบกล้องที่ตรงกับคำค้น');
   return match;
 });
 if(new Set(cams.map(c=>c.id)).size!==cams.length)fail('เลือกกล้องซ้ำกัน');
 return cams;
}
function rangeParts(p,today,defaultDays=1){
 let start,end;
 if(!p[0]){start=today;end=addDays(today,defaultDays-1);}
 else if(['สุดสัปดาห์นี้','เสาร์อาทิตย์นี้','weekend'].includes(p[0])){
   ({start,end}=weekend(today));
 }else if(['7 วันข้างหน้า','7 วัน','7d'].includes(p[0])){start=today;end=addDays(today,6);}
 else if(['30 วันข้างหน้า','30 วัน','30d'].includes(p[0])){start=today;end=addDays(today,29);}
 else{start=parseDay(p[0],today);end=p[1]?parseDay(p[1],today):start;}
 try{return dateRange(start,end);}catch{fail('วันคืนต้องไม่ก่อนวันเริ่มเช่า');}
}
const quoteCommand=(cameras,start,end,days)=>cameras.map(c=>c.name).join(' + ')+(start?' | '+start+' | '+end:days?' | '+days:'');
function seedInput(cameras,{start,end,days,total,basePromo,reviewPromo,returnTo}={}){
 return JSON.stringify({camera:cameras.map(c=>c.name).join(' + '),...(start?{startDate:start,endDate:end}:{}),...(days?{durationDays:days}:{}),...(monetary(total)?{estimatedAmount:total}:{}),...(basePromo?{basePromo}:{}),...(reviewPromo?{reviewPromo}:{}),...(returnTo?{returnTo}:{})});
}
function matchesBooking(b,q,inventory){
 if(!dataText(q))return true;
 const needle=fold(q);
 const exact=resolveBooking(q,[b]).match;
 return Boolean(exact)||fold(b.customer??b.customerName).includes(needle)||fold(cameraNames(b,inventory)).includes(needle);
}
const balanceOf=b=>derivePaymentState(b).outstanding;
function selectorFilter(verb,b,query){
 if(verb==='select-pickup'||verb==='select-cancel')return b.status==='Pending';
 if(verb==='select-return')return b.status==='Renting';
 if(verb==='select-edit')return active(b);
 if(verb==='select-payment')return usable(b)&&(Boolean(query)||derivePaymentState(b).status!=='Paid');
 return true;
}
function handoverDate(b,kind){const value=kind==='pickup'?b.pickupScheduledAt:b.returnScheduledAt;
 // A scheduled timestamp may have a timezone offset. Convert to a Bangkok
 // day rather than extracting UTC text or assuming an arbitrary locale.
 if(typeof value==='string'&&value.includes('T')&&Number.isFinite(Date.parse(value)))return bangkokDate(new Date(value));
 return kind==='pickup'?b.startDate:(returnDueDateFor(b)??b.endDate);
}
function sortPriority(rows,today,kind='pickup'){
 const day=b=>handoverDate(b,kind)??'9999-12-31';
 const rank=b=>day(b)<today?0:day(b)===today?1:2;
 const time=b=>(kind==='pickup'?b.pickupScheduledAt:b.returnScheduledAt)??'';
 return rows.slice().sort((a,b)=>rank(a)-rank(b)||day(a).localeCompare(day(b))||time(a).localeCompare(time(b)));
}
// Today's task groups are mutually exclusive: late contractual custody
// takes precedence over a rescheduled handover appointment for today.
function taskGroups(bookings,day,actualToday=day){
 const pending=bookings.filter(b=>b.status==='Pending'),renting=bookings.filter(b=>b.status==='Renting');
 const overdue=sortPriority(renting.filter(b=>{const due=returnDueDateFor(b)??b.endDate;return dateOK(due)&&due<actualToday;}),actualToday,'return');
 const latePickup=sortPriority(pending.filter(b=>dateOK(b.startDate)&&b.startDate<actualToday),actualToday,'pickup');
 const lateIds=new Set([...overdue,...latePickup].map(b=>b.id));
 const pickups=sortPriority(pending.filter(b=>!lateIds.has(b.id)&&handoverDate(b,'pickup')===day),day,'pickup');
 const returns=sortPriority(renting.filter(b=>!lateIds.has(b.id)&&handoverDate(b,'return')===day),day,'return');
 return {pickups,returns,overdue,latePickup,lateIds};
}
function parseCalendarParts(input){
 const {p,page}=splitPage(input);
 const args={},plain=[];
 for(const x of p){
   const i=x.indexOf('=');
   if(i>0&&['status','camera','customer','query','payment','sort'].includes(x.slice(0,i)))args[x.slice(0,i)]=x.slice(i+1).trim();
   else plain.push(x);
 }
 return {p:plain,page,args};
}
const STATE_PREFIX='f1:';
const PAYMENT_LABELS={all:'ทุกสถานะชำระ',attention:'ต้องตรวจยอดชำระ',outstanding:'ยอดค้างที่ทราบ',unknown:'ยังไม่ทราบยอดชำระ',unpaid:'ยังไม่ชำระ',partial:'ชำระบางส่วน',paid:'ชำระครบแล้ว',exceptional:'ข้อมูลผิดปกติ'};
const BOOKING_STATUS_LABELS={all:'การจองทั้งหมด',active:'กำลังดำเนินการ',pending:'รอรับกล้อง',renting:'กำลังเช่า',completed:'เสร็จสิ้น',cancelled:'ยกเลิก',overdue:'เกินกำหนดคืน',latepickup:'เลยวันรับ'};
const STOCK_STATUS_LABELS={all:'ทุกสถานะคลัง',Available:'พร้อมในคลัง','In Use':'กำลังใช้งาน',Maintenance:'ซ่อมบำรุง'};
const rangeLabels={all:'ทุกช่วงเวลา',today:'วันนี้',tomorrow:'พรุ่งนี้',week:'7 วันข้างหน้า',month:'30 วันข้างหน้า',custom:'ช่วงที่เลือก'};
const boundedString=(v,max=120)=>typeof v==='string'&&v.length<=max?v.trim():undefined;
function validateFilter(raw,kind){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.kind!==kind)fail('ตัวกรองไม่ถูกต้อง กรุณาเลือกใหม่');
 const cameraIds=raw.cameraIds??[];
 if(!Array.isArray(cameraIds)||cameraIds.length>20||cameraIds.some(v=>typeof v!=='string'||!v||v.length>100)||new Set(cameraIds).size!==cameraIds.length)fail('ตัวกรองกล้องไม่ถูกต้อง');
 const page=raw.page??1;if(!Number.isSafeInteger(page)||page<1||page>100)fail('ไม่พบหน้านี้');
 const f={kind,cameraIds,page,sort:['asc','desc'].includes(raw.sort)?raw.sort:'asc'};
 for(const key of ['query','customer'])if(raw[key]!==undefined){const v=boundedString(raw[key]);if(v===undefined)fail('คำค้นไม่ถูกต้อง');if(v)f[key]=v;}
 if(kind==='calendar'){
   if(raw.basis!==undefined){if(!['rental','handover'].includes(raw.basis))fail('ตัวกรองช่วงเวลาไม่ถูกต้อง');f.basis=raw.basis;}
   const status=raw.status??'active',payment=raw.payment??'all';
   if(!Object.hasOwn(BOOKING_STATUS_LABELS,status)||!Object.hasOwn(PAYMENT_LABELS,payment))fail('สถานะตัวกรองไม่ถูกต้อง');
   f.status=status;f.payment=payment;
 }else if(kind==='stock'){
   const status=raw.status??'all',condition=raw.condition??'all';
   if(!Object.hasOwn(STOCK_STATUS_LABELS,status)||!['all','Flawed'].includes(condition))fail('ตัวกรองคลังไม่ถูกต้อง');
   f.status=status;f.condition=condition;
 }else if(kind==='available'){
   const status=raw.status??'all';if(!['all','available','unavailable'].includes(status))fail('ตัวกรองความว่างไม่ถูกต้อง');f.status=status;
 }
 if(kind!=='stock'){
   const start=raw.start??null,end=raw.end??null;
   if(start!==null||end!==null){try{dateRange(start,end);}catch{fail('ช่วงวันที่ในตัวกรองไม่ถูกต้อง');}f.start=start;f.end=end;f.rangeMode=Object.hasOwn(rangeLabels,raw.rangeMode)&&raw.rangeMode!=='all'?raw.rangeMode:'custom';}
   else{f.start=null;f.end=null;f.rangeMode='all';}
 }
 if(raw.taskScope!==undefined){if(!['due-pickup','due-return'].includes(raw.taskScope))fail('ขอบเขตงานไม่ถูกต้อง');f.taskScope=raw.taskScope;}
 if(raw.panel!==undefined){const panel=boundedString(raw.panel,30);if(panel===undefined)fail('เมนูตัวกรองไม่ถูกต้อง');f.panel=panel;}
 return f;
}
function filterDate(f,day,mode){
 const updated={...f,page:1,rangeMode:mode};
 if(mode==='all')return {...updated,start:null,end:null};
 if(mode==='today')return {...updated,start:day,end:day};
 if(mode==='tomorrow')return {...updated,start:addDays(day,1),end:addDays(day,1)};
 if(mode==='week')return {...updated,start:day,end:addDays(day,6)};
 if(mode==='month')return {...updated,start:day,end:addDays(day,29)};
 return updated;
}
function paymentMatches(b,filter){
 const p=derivePaymentState(b);
 if(filter==='all')return true;
 if(filter==='attention')return p.status!=='Paid';
 if(filter==='outstanding')return typeof p.outstanding==='number'&&p.outstanding>0;
 if(filter==='exceptional')return ['Overpaid','Exceptional'].includes(p.status);
 return p.status.toLowerCase()===filter;
}
function statusMatches(b,status,day){
 if(status==='all')return true;if(status==='active')return active(b);
 if(status==='overdue'){const due=returnDueDateFor(b)??b.endDate;return b.status==='Renting'&&dateOK(due)&&due<day;}
 if(status==='latepickup')return b.status==='Pending'&&dateOK(b.startDate)&&b.startDate<day;
 return b.status?.toLowerCase()===status;
}
function stableCameraSet(ids,inventory){
 const found=ids.map(id=>inventory.find(c=>c.id===id));
 if(found.some(c=>!c))fail('กล้องในตัวกรองไม่อยู่ในคลังแล้ว กรุณาเลือกกล้องใหม่');
 return found;
}
const displayCameraSet=(f,inventory)=>f.cameraIds.length?stableCameraSet(f.cameraIds,inventory).map(c=>c.name).join(' + '):'ทุกกล้อง';
function rangeSummary(f){return !f.start?'ทุกช่วงเวลา':(f.rangeMode==='custom'?'':(rangeLabels[f.rangeMode]??'')+' · ')+formatDateRange(f.start,f.end,{duration:true});}
function parseLegacyState(v){return typeof v==='string'&&v.startsWith(STATE_PREFIX);}
function compactFilter(f){return STATE_PREFIX+deflateRawSync(JSON.stringify(f)).toString('base64url');}
function unpackFilter(s){
 const encoded=s.slice(STATE_PREFIX.length);if(!/^[A-Za-z0-9_-]+$/.test(encoded)||encoded.length>1900)fail('ตัวกรองไม่ถูกต้อง');
 try{return JSON.parse(inflateRawSync(Buffer.from(encoded,'base64url'),{maxOutputLength:4096}).toString());}catch{fail('ข้อมูลตัวกรองไม่ถูกต้อง กรุณาเปิดรายการใหม่');}
}

function categoryCameras(category,inventory){
 // Only use real inventory metadata; do not guess a type from brand/model names.
 const needle=fold(category);
 if(!needle)return inventory;
 const map={film:['film','กล้องฟิล์ม','ฟิล์ม','analog','ฟิล์ม35mm'],digital:['digital','กล้องดิจิตอล','ดิจิทัล','ดิจิตอล','digicam'],instant:['instant','instax','โพลารอยด์','อินสแตนท์']};
 const aliases=Object.values(map).find(list=>list.some(a=>fold(a)===needle));
 const words=aliases??[category];
 const matching=inventory.filter(c=>[c.category,c.type,c.cameraType].filter(Boolean).some(v=>words.some(w=>fold(v).includes(fold(w)))));
 return matching;
}

export function createReadWorkflows({reads,store,state,now=()=>new Date(),scope,handle,intakeModel}={}){
 if(typeof reads!=='function')reads=()=>Promise.all([store.listInventory(),store.listBookings()]);
 const activeReads=()=>typeof store?.listActiveBookings==='function'?Promise.all([store.listInventory(),store.listActiveBookings()]):reads();
 const today=()=>bangkokDate(now());
 const get=src=>state.getSession(scope(src));
 const set=(src,data)=>state.setSession(scope(src),data);
 const clear=src=>state.clearSession(scope(src));
 const wait=(src,purpose,extra={})=>set(src,{purpose,...extra});
 // Compact self-contained read state keeps old cards useful even after another
 // workflow. Only unusually long states use a short-lived scoped token.
 const longStates=new Map();
 function encode(f,src,verb=''){
   const compact=compactFilter(f);
   const maxLen=verb?298-('action='+verb+'&input=').length:237;
   if(compact.length<=maxLen)return compact;
   const at=now().getTime();
   for(const [k,v] of longStates)if(v.expires<=at)longStates.delete(k);
   while(longStates.size>=1000)longStates.delete(longStates.keys().next().value);
   const key='t1:'+randomBytes(9).toString('base64url');
   longStates.set(key,{scope:scope(src),f:structuredClone(f),expires:at+15*60000});return key;
 }
 function decodeRaw(input,src){
   let raw;
   if(parseLegacyState(input))raw=unpackFilter(input);
   else if(typeof input==='string'&&input.startsWith('t1:')){
     const item=longStates.get(input);
     if(!item||item.scope!==scope(src)||item.expires<=now().getTime())fail('ตัวกรองนี้หมดอายุ กรุณาเปิดรายการใหม่');
     raw=structuredClone(item.f);
   }else return null;
   return raw;
 }
 function decode(input,src,kind){const raw=decodeRaw(input,src);return raw?validateFilter(raw,kind):null;}
 function filterAction(label,verb,f,src){return action(label,verb,encode(f,src,verb));}
 function filterPages(verb,f,total,limit,src){
   return [...(f.page>1?[filterAction('หน้าก่อน',verb,{...f,page:f.page-1},src)]:[]),...(f.page*limit<total?[filterAction('หน้าถัดไป',verb,{...f,page:f.page+1},src)]:[])];
 }
 function pickerFor(label,verb,f,src){const item=dateAction(label,verb,f.start??today());item.action.data='action='+verb+'&context='+encodeURIComponent(encode(f,src));return item;}
 function contextAction(label,verb,payload,src){
   const direct=action(label,verb,typeof payload==='string'?payload:JSON.stringify(payload));
   if(direct)return direct;
   return action(label,'read-jump',encode({kind:'jump',verb,payload},src,'read-jump'));
 }
 function navigationBack(origin,src){
   if(!origin)return null;
   try{
     if(origin.verb==='today')return action('กลับงานวันนี้','today',origin.input);
     if(origin.verb==='conflicts')return contextAction('กลับคิวที่ชน','conflicts',origin.payload,src);
     if(['calendar','select-pickup','select-return','select-payment','select-edit','select-cancel','bookingdetails'].includes(origin.verb))return filterAction('กลับรายการเดิม',origin.verb,validateFilter(origin.filter,'calendar'),src);
     if(origin.verb==='quote'||origin.verb==='quote-available'||origin.verb==='inventorydetail')return contextAction('กลับรายการเดิม',origin.verb,origin.input,src);
     if(origin.verb==='available')return filterAction('กลับผลเช็กวันว่าง','available',validateFilter(origin.filter,'available'),src);
   }catch{return null;}
   return null;
 }
 async function restoreOrigin(origin,event,notice){
   const back=navigationBack(origin,event.source);
   if(!back)return null;
   const params=new URLSearchParams(back.data);
   const verb=params.get('action');
   if(!READ_ACTIONS.has(verb))return null;
   const response=await handleRead({action:verb,input:params.get('input')??''},event);
   if(!response)return null;
   if(response.type==='flex'&&response.contents?.type==='bubble'&&Array.isArray(response.contents.body?.contents)){
     response.contents.body.contents.unshift({type:'text',text:notice,size:'xs',color:'#16794D',wrap:true,margin:'sm'});
   }else if(response.type==='text')response.text=notice+'\n'+response.text;
   return response;
 }
 const cameraActions=(c,src,filter)=>[contextAction('รายละเอียด','inventorydetail',{cameraId:c.id,...(filter?{filter}: {})},src)];
 const DIRECT_REF_RE=/^(?:KC-|B-|[a-f0-9]{8}-[a-f0-9]{4}-)/i;
 function uniqueDirectTarget(b,bookings,requireDirectFormat=false){
   const id=ref(b);
   if(!id)return null;
   const uniqueRef=!bookings||resolveBooking(id,bookings).match?.id===b?.id;
   if(uniqueRef&&(!requireDirectFormat||DIRECT_REF_RE.test(id)))return id;
   if(typeof b?.id==='string'&&b.id.trim()&&(!requireDirectFormat||DIRECT_REF_RE.test(b.id.trim())))return b.id.trim();
   return null;
 }
 const detailActions=(b,day=today(),origin,src,bookings)=>{
   const id=ref(b);if(!id)return [];
   const directRef=uniqueDirectTarget(b,bookings,true);
   const payload={...(typeof b?.id==='string'&&b.id.trim()?{id:b.id.trim()}:{}),ref:id,...(origin?{returnTo:origin}:{})};
   const result=[];
   const mutation=(label,verb)=>origin||!directRef?contextAction(label,verb,payload,src):action(label,verb,directRef);
   if(b.status==='Pending'&&validRange(b)&&addDays(b.startDate,-1)<=day&&(returnDueDateFor(b)??b.endDate)>=day)result.push(mutation('ส่งมอบกล้อง','pickup'));
   if(b.status==='Renting')result.push(mutation('รับคืนกล้อง','return'));
   if(active(b))result.push(mutation(b.status==='Renting'?'แก้/ต่อเช่า':'แก้ไขการจอง','edit'));
   if(usable(b))result.push(mutation(derivePaymentState(b).status==='Paid'?'แก้ไขยอดชำระ':'บันทึกชำระ','payment'));
   if(b.status==='Pending')result.push(mutation('ยกเลิกการจอง','cancelbooking'));
   return result;
 };
 const listActions=(b,verb,origin,src,bookings)=>{
   const id=ref(b);if(!id)return [];
   const detailTarget=uniqueDirectTarget(b,bookings,false)??b?.id??id;
   const directRef=uniqueDirectTarget(b,bookings,true);
   const payload={...(typeof b?.id==='string'&&b.id.trim()?{id:b.id.trim()}:{}),ref:id,...(origin?{returnTo:origin}:{})};
   const result=[origin?contextAction('รายละเอียด','bookingdetails',payload,src):action('รายละเอียด','bookingdetails',detailTarget)];
   const mutation=(label,verb)=>origin||!directRef?contextAction(label,verb,payload,src):action(label,verb,directRef);
   const target=verb?.replace(/^select-/,'');
   if(target==='pickup'&&b.status==='Pending'&&validRange(b)&&addDays(b.startDate,-1)<=today()&&(returnDueDateFor(b)??b.endDate)>=today())result.push(mutation('ส่งมอบกล้อง','pickup'));
   if(target==='return'&&b.status==='Renting')result.push(mutation('รับคืนกล้อง','return'));
   if(target==='payment'&&usable(b))result.push(mutation('บันทึกชำระ','payment'));
   if(target==='edit'&&active(b))result.push(mutation('แก้ไข','edit'));
   if(target==='cancel'&&b.status==='Pending')result.push(mutation('ยกเลิกการจอง','cancelbooking'));
   return result;
 };
 function calendarState(input,verb,typed,inventory,src){
   const saved=decode(input,src,'calendar');if(saved)return saved;
   const day=today(),{p,page,args}=parseCalendarParts(input),primary=p[0]??'';
   let status=typed.status??args.status??'active',payment=typed.paymentStatus??typed.payment??args.payment??'all';
   const names=typed.cameraNames?.length?typed.cameraNames:args.camera?args.camera.split('+').map(x=>x.trim()).filter(Boolean):[];
   const cameraIds=names.length?findCameras(names,inventory).map(c=>c.id):[];
   const aliases={'กำลังเช่า':'renting','รอรับกล้อง':'pending','เสร็จสิ้น':'completed','เกินกำหนด':'overdue',Renting:'renting',Pending:'pending',Completed:'completed',renting:'renting',pending:'pending',completed:'completed'};
   status=String(aliases[primary]??status).toLowerCase();
   if(status==='booked')status='pending';if(status==='started')status='renting';
   const unqualified=verb==='allbookings'||['ทั้งหมด','all'].includes(primary)||status!=='active'||cameraIds.length||typed.query||typed.customer||args.query||args.customer;
   if(unqualified&&!typed.status&&!args.status&&!aliases[primary])status='all';
   const f={kind:'calendar',cameraIds,page,status,payment,query:typed.query??args.query,customer:typed.customer??args.customer,sort:args.sort==='desc'?'desc':'asc'};
   const dateModes={'วันนี้':'today',today:'today','พรุ่งนี้':'tomorrow',tomorrow:'tomorrow','7 วัน':'week','7 วันข้างหน้า':'week','7d':'week','30 วัน':'month','30 วันข้างหน้า':'month','30d':'month'};
   let range;
   if(dateModes[primary])range=filterDate(f,day,dateModes[primary]);
   else if(primary&&!aliases[primary]&&!['Renting','Pending','Completed','renting','pending','completed','ทั้งหมด','all'].includes(primary)){
     const dates=rangeParts(p,day,30);range={...f,start:dates.start,end:dates.end,rangeMode:'custom'};
   }else if(typed.startDate&&typed.endDate)range={...f,start:typed.startDate,end:typed.endDate,rangeMode:'custom'};
   else range=filterDate(f,day,'all');
   return validateFilter({...range,page},'calendar');
 }
 function scheduleNav(f,src,total){
   const edit=patch=>({...f,...patch,page:1});
   return [...filterPages('calendar',f,total,BOOKING_PAGE,src),
     filterAction('เปลี่ยนช่วงวัน','calendar-filter',{...f,panel:'dates'},src),
     filterAction('ตัวกรอง','calendar-filter',{...f,panel:'menu'},src),
     ...(f.cameraIds.length?[filterAction('ทุกกล้อง','calendar',edit({cameraIds:[]}),src)]:[]),
     filterAction('ค้นหา','calendar-search',f,src)];
 }
 function isOverdueActive(b,day){
   const due=returnDueDateFor(b)??b.endDate; return (b.status==='Renting'&&dateOK(due)&&due<day)||(b.status==='Pending'&&dateOK(b.startDate)&&b.startDate<day);
 }
 function calendarMatches(b,f,inventory,day){
   if(!statusMatches(b,f.status,day)||!paymentMatches(b,f.payment))return false;
   if(f.cameraIds.length&&!b.cameraIds?.some(id=>f.cameraIds.includes(id)))return false;
   if(f.query&&!matchesBooking(b,f.query,inventory))return false;
   if(f.customer&&!fold(b.customer??b.customerName).includes(fold(f.customer)))return false;
   if(f.start){
     if(f.basis==='handover'){const d=handoverDate(b,b.status==='Pending'?'pickup':'return');return dateOK(d)&&d>=f.start&&d<=f.end;}
     if(f.status==='active'&&f.rangeMode==='month'&&!f.basis&&isOverdueActive(b,day))return true;
     return validRange(b)&&b.startDate<=f.end&&b.endDate>=f.start;
   }
   return true;
 }
 function calendarSummary(f,inventory,total,advanced=false){
   return [...(f.cameraIds.length||advanced?[displayCameraSet(f,inventory)]:[]),
     ...(advanced?[(f.basis==='handover'?'อิงวันรับ/คืน · ':'')+rangeSummary(f)]:f.basis==='handover'?['อิงวันรับ/คืน']:[]),
     ...(f.status!=='all'||advanced?[BOOKING_STATUS_LABELS[f.status]]:[]),
     ...(f.payment!=='all'||advanced?[PAYMENT_LABELS[f.payment]]:[]),
     ...(f.query?['ค้นหา: '+f.query]:[]),...(f.customer?['ลูกค้า: '+f.customer]:[]),
     ...(f.sort==='desc'?['ล่าสุดก่อน']:[]),
     ...(advanced&&Number.isSafeInteger(total)?['พบ '+total+' รายการ']:[])];
 }
 function buildSchedule({inventory,bookings,input,verb='calendar',typed={},src}){
   const day=today(),f=calendarState(input,verb,typed,inventory,src);
   stableCameraSet(f.cameraIds,inventory);
   let rows=bookings.filter(b=>calendarMatches(b,f,inventory,day));
   const defaultOverdueFirst=f.status==='active'&&(f.rangeMode==='all'||f.rangeMode==='month')&&!f.basis;
   const cmp=(a,b)=>String(a.startDate??'9999-12-31').localeCompare(String(b.startDate??'9999-12-31'))||String(a.endDate??'9999-12-31').localeCompare(String(b.endDate??'9999-12-31'))||String(a.id).localeCompare(String(b.id));
   rows.sort((a,b)=>(defaultOverdueFirst?Number(!isOverdueActive(a,day))-Number(!isOverdueActive(b,day)):0)||((f.sort==='desc'?-1:1)*cmp(a,b)));
   const invalidCount=bookings.filter(b=>statusMatches(b,f.status,day)&&paymentMatches(b,f.payment)&&active(b)&&(!validRange(b)||!b.cameraIds?.length)&&(!f.cameraIds.length||b.cameraIds?.some(id=>f.cameraIds.includes(id)))&&(!f.query||matchesBooking(b,f.query,inventory))&&(!f.customer||fold(b.customer??b.customerName).includes(fold(f.customer)))).length;
   // If underlying rows changed since the previous page, retain filters and
   // clamp page rather than appearing empty or dropping criteria.
   f.page=Math.max(1,Math.min(f.page,Math.ceil(rows.length/BOOKING_PAGE)||1));
   delete f.panel;
   const title='ตารางเช่า';
   return calendarCard({startDate:f.start,endDate:f.end,bookings:rows,inventory,bookingRef:ref,today:day,
     offset:(f.page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,invalidCount,all:!f.start,title,includeCustomerFields:true,
     filterSummary:calendarSummary(f,inventory,rows.length),emptyText:'ไม่พบการจองตามตัวกรองนี้',
     actionFor:b=>listActions(b,b.status==='Pending'?'select-pickup':b.status==='Renting'?'select-return':null,{verb:'calendar',filter:f},src,bookings),
     quick:scheduleNav(f,src,rows.length)});
 }
 async function calendarFilter(input,event){
   const src=event.source,[inventory,bookings]=await reads();
   const f=decode(input,src,'calendar');if(!f)fail('กรุณาเปิดตารางเช่าก่อน');
   stableCameraSet(f.cameraIds,inventory);
   const panel=f.panel??'menu',edit=patch=>({...f,...patch,page:1,panel:undefined}),hub=()=>filterAction('ตัวกรอง','calendar-filter',{...f,panel:'menu'},src);
   const back=filterAction('กลับตารางเช่า','calendar',{...f,panel:undefined},src);
   let choices=[];
   if(panel==='status')choices=Object.entries(BOOKING_STATUS_LABELS).map(([v,label])=>({action:filterAction(label,'calendar',edit({status:v}),src),active:f.status===v}));
   else if(panel==='payment')choices=Object.entries(PAYMENT_LABELS).map(([v,label])=>({action:filterAction(label,'calendar',edit({payment:v}),src),active:f.payment===v}));
   else if(panel==='dates')choices=['today','tomorrow','week','month','all'].map(mode=>({action:filterAction(rangeLabels[mode],'calendar',filterDate(edit({}),today(),mode),src),active:f.rangeMode===mode})).concat(pickerFor('เลือกช่วงวัน','pick-calendar-start',edit({}),src));
   else if(panel==='sort')choices=[{action:filterAction('วันเริ่มเช่าก่อน','calendar',edit({sort:'asc'}),src),active:f.sort==='asc'},{action:filterAction('ล่าสุดก่อน','calendar',edit({sort:'desc'}),src),active:f.sort==='desc'}];
   else if(panel==='camera'){
      const offset=(f.page-1)*STOCK_PAGE;
      // Explicitly choose one model or add/remove another; no broadening
      // unless staff taps the clear-all action. Camera IDs distinguish units.
      return stockCard({inventory,offset,limit:STOCK_PAGE,filterSummary:[displayCameraSet(f,inventory),'เลือกกล้องสำหรับตารางเช่า'],
        actionFor:c=>[filterAction(f.cameraIds.includes(c.id)?'เอากล้องนี้ออก':'เลือกกล้องนี้','calendar',edit({cameraIds:f.cameraIds.includes(c.id)?f.cameraIds.filter(id=>id!==c.id):[...f.cameraIds,c.id]}),src)],
        quick:[filterAction('ทุกกล้อง','calendar',edit({cameraIds:[]}),src),...filterPages('calendar-filter',{...f,panel:'camera'},inventory.length,STOCK_PAGE,src),hub(),back]});
   }else choices=[filterAction('เลือกกล้อง','calendar-filter',{...f,page:1,panel:'camera'},src),
     filterAction('ช่วงเวลา','calendar-filter',{...f,panel:'dates'},src),filterAction('สถานะจอง','calendar-filter',{...f,panel:'status'},src),
     filterAction('ยอดชำระ','calendar-filter',{...f,panel:'payment'},src),filterAction('การเรียง','calendar-filter',{...f,panel:'sort'},src),filterAction('ค้นหา','calendar-search',edit({}),src),
     ...(f.query?[filterAction('ล้างคำค้น','calendar',edit({query:undefined}),src)]:[]),...(f.customer?[filterAction('ล้างลูกค้า','calendar',edit({customer:undefined}),src)]:[]),
     filterAction('ล้างทั้งหมด','calendar',filterDate({kind:'calendar',cameraIds:[],status:'all',payment:'all',sort:'asc',page:1},today(),'all'),src)];
   const matchedCount=bookings.filter(b=>calendarMatches(b,f,inventory,today())).length;
   const summary=calendarSummary(f,inventory,matchedCount,true);
   return filterCard({title:'ตัวกรองตารางเช่า',subtitle:'ปรับเงื่อนไขการแสดงรายการ',details:summary.map((value,i)=>({label:i===0?'กล้อง':i===1?'ช่วงเวลา':i===summary.length-1?'ผลลัพธ์':'ตัวกรอง',value})),choices,footer:[...(panel!=='menu'?[hub()]:[]),back]});
 }
 async function selector(verb,input,event,context={}){
   const src=event.source;
   const decodedFilter=decode(input,src,'calendar');
   const activeSelector=['select-pickup','select-return','select-edit','select-cancel'].includes(verb)&&(!decodedFilter||['active','pending','renting','overdue','latepickup'].includes(decodedFilter.status));
   const [inventory,bookings]=context.snapshot??await (activeSelector?activeReads():reads()),day=today();
   clear(src);
   let f=decode(input,src,'calendar');
   if(!f){
     const {p,page}=splitPage(input);
     const dateArg=p.find(x=>x.startsWith('date='))?.slice(5)??(context.fromModel&&['select-pickup','select-return'].includes(verb)&&dateOK(p[0])?p[0]:null);
     if(dateArg&&!dateOK(dateArg))fail('วันที่ไม่ถูกต้อง');
     const selectedDate=dateArg&&dateOK(dateArg)?dateArg:null;
     const query=p.filter(Boolean).filter(x=>!x.startsWith('date=')&&x!==selectedDate).join(' | ');
     const defaultStatus={'select-pickup':'pending','select-return':'renting','select-edit':'active','select-cancel':'pending'}[verb]??'all';
     const payment=context.paymentStatus??context.payment??(verb==='select-payment'?context.status:undefined)??(verb==='select-payment'&&!query&&!context.customer?'attention':'all');
     const ids=context.cameraNames?.length?findCameras(context.cameraNames,inventory).map(c=>c.id):[];
     f=validateFilter({kind:'calendar',cameraIds:ids,status:defaultStatus,payment:Object.hasOwn(PAYMENT_LABELS,payment)?payment:'all',query:context.query??query,customer:context.customer,sort:'asc',page,
       start:selectedDate??context.startDate??null,end:selectedDate??context.endDate??null,rangeMode:selectedDate?'custom':undefined},'calendar');
   }
   stableCameraSet(f.cameraIds,inventory);
   let rows=bookings.filter(b=>{
     if(verb==='select-payment'){
       if(!usable(b))return false;
     }else if(verb!=='bookingdetails'&&!selectorFilter(verb,b,f.query))return false;
     return statusMatches(b,f.status,day)&&paymentMatches(b,f.payment)&&(!f.query||matchesBooking(b,f.query,inventory))&&
       (!f.customer||fold(b.customer??b.customerName).includes(fold(f.customer)))&&
       (!f.cameraIds.length||b.cameraIds?.some(id=>f.cameraIds.includes(id)));
   });
   if(f.panel==='late-pickup')rows=rows.filter(b=>dateOK(b.startDate)&&b.startDate<day);
   else if(f.taskScope==='due-pickup'||f.taskScope==='due-return'){const group=taskGroups(bookings,f.start??day,day);const ids=new Set((f.taskScope==='due-pickup'?group.pickups:group.returns).map(b=>b.id));rows=rows.filter(b=>ids.has(b.id));}
   else if(f.start){
     if(['select-pickup','select-return'].includes(verb))rows=rows.filter(b=>{const d=handoverDate(b,verb==='select-return'?'return':'pickup');return dateOK(d)&&d>=f.start&&d<=f.end;});
     else if(verb==='select-payment')rows=rows.filter(b=>dateOK(b.startDate)&&b.startDate>=f.start&&b.startDate<=f.end);
     else rows=rows.filter(b=>validRange(b)&&b.startDate<=f.end&&b.endDate>=f.start);
   }
   if(verb==='select-pickup')rows=sortPriority(rows,day,'pickup');
   else if(verb==='select-return')rows=sortPriority(rows,day,'return');
   else rows=rows.slice().sort((a,b)=>Number(!active(a))-Number(!active(b))||String(a.startDate??'9999-12-31').localeCompare(String(b.startDate??'9999-12-31')));
   if(f.sort==='desc')rows.reverse();
   f.page=Math.max(1,Math.min(f.page,Math.ceil(rows.length/BOOKING_PAGE)||1));
   const titles={'select-pickup':'เลือกส่งมอบกล้อง','select-return':'เลือกรับคืนกล้อง','select-payment':'เลือกการจองสำหรับบันทึกชำระ','select-edit':'เลือกการจองที่ต้องการแก้ไข','select-cancel':'เลือกการจองที่ต้องการยกเลิก',bookingdetails:'ค้นหาการจอง'};
   
   const quick=[...filterPages(verb,f,rows.length,BOOKING_PAGE,src),
     filterAction('ค้นหา','selector-search',{...f,panel:verb},src),
     filterAction('ตัวกรอง','selector-filter',{...f,panel:verb},src)];
   return bookingSelectorCard({title:titles[verb]??'เลือกการจอง',subtitle:'ค้นหาจากชื่อลูกค้าหรือชื่อกล้อง',bookings:rows,inventory,today:day,kind:verb==='select-pickup'?'pickup':verb==='select-return'?'return':verb==='select-payment'?'payment':'schedule',
     filterSummary:[...(f.start?[rangeSummary(f)]:[]),...calendarSummary(f,inventory,rows.length)],emptyText:'ไม่พบการจองตามตัวกรองนี้',
     bookingRef:ref,offset:(f.page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,includeCustomerFields:true,actionFor:b=>listActions(b,verb,{verb,filter:f},src,bookings),quick});
 }
 async function bookingDetails(input,event,typed={}){
   let query=dataText(input),origin=typed.returnTo,exactId=null;
   if(query.startsWith('{')){try{const x=JSON.parse(query);if(typeof x.id==='string'&&x.id.trim())exactId=x.id.trim();if(typeof x.ref==='string')query=x.ref;if(x.returnTo!==undefined)origin=x.returnTo;}catch{}}
   if(!query&&!exactId)return selector('bookingdetails','',event,typed);
   const [inventory,bookings]=typed.snapshot??await reads();
   const resolved=exactId?null:resolveBooking(query,bookings);
   const direct=exactId?(bookings.find(b=>b.id===exactId)??null):resolved.match;
   if(!direct){
     if(!exactId&&resolved?.candidates?.length>1)return selector('bookingdetails',query,event,{snapshot:[inventory,bookings]});
     if(origin||typed.notice)return msg('ไม่พบการจองเดิมจากข้อมูลปัจจุบัน',[navigationBack(origin,event.source),action('ค้นหาการจอง','bookingdetails')]);
     return selector('bookingdetails',query,event,{snapshot:[inventory,bookings]});
   }
   clear(event.source);
   const url=pageUrl(direct);
   return bookingDetailCard({booking:direct,inventory,bookingRef:ref,actions:detailActions(direct,today(),origin,event.source,bookings),notice:typed.notice,notionUrl:url??undefined,includeCustomerFields:true,
     quick:[navigationBack(origin,event.source),...(origin?.verb==='conflicts'?[filterAction('กลับผลเช็กวันว่าง','available',validateFilter(origin.payload.filter,'available'),event.source)]:[]),action('ตารางเช่า','calendar'),action('วันนี้','today')]});
 }
 async function dashboard(input,typed={},src){
   let parsed;try{parsed=JSON.parse(input);}catch{}
   if(parsed?.day&&(!parsed.task||['pickup','return','overdue','pickup-today','return-today'].includes(parsed.task))){typed={...typed,task:parsed.task?.replace('-today',''),todayOnly:parsed.task?.endsWith('-today')===true};input=parsed.day;}
   const day=dataText(input)?parseDay(input,today()):today(),actualToday=today();
   const [inventory,bookings]=typed.snapshot??await activeReads();
   const {pickups,returns,overdue,latePickup,lateIds}=taskGroups(bookings,day,actualToday);
   const attention=bookings.filter(b=>active(b)&&paymentMatches(b,'attention'));
   const future=bookings.filter(b=>active(b)&&!lateIds.has(b.id)&&dateOK(handoverDate(b,b.status==='Pending'?'pickup':'return'))&&handoverDate(b,b.status==='Pending'?'pickup':'return')>day)
    .sort((a,b)=>handoverDate(a,a.status==='Pending'?'pickup':'return').localeCompare(handoverDate(b,b.status==='Pending'?'pickup':'return')));
   const already=new Set(),dedupe=rows=>rows.filter(b=>{if(already.has(b.id))return false;already.add(b.id);return true;});
   const sectionFilter=(status='all',extra={})=>({kind:'calendar',cameraIds:[],page:1,sort:'asc',status,payment:'all',rangeMode:'all',start:null,end:null,...extra});
   const pickupFilter=sectionFilter('pending',{start:day,end:day,rangeMode:'custom',taskScope:'due-pickup'}),returnFilter=sectionFilter('renting',{start:day,end:day,rangeMode:'custom',taskScope:'due-return'});
   const payFilter=sectionFilter('active',{payment:'attention'});
   const section=(title,kind,rows,verb,f)=>({title,kind,bookings:dedupe(rows),actionFor:b=>listActions(b,verb==='calendar'?b.status==='Pending'?'select-pickup':b.status==='Renting'?'select-return':null:verb,{verb:'today',input:JSON.stringify({day,task:typed.todayOnly?typed.task+'-today':typed.task})},src,bookings),viewAllAction:filterAction('ดูทั้งหมด',verb,f,src)});
   const sections=[];
   if(!typed.todayOnly&&(!typed.task||typed.task==='return'||typed.task==='overdue'))sections.push(section('เกินกำหนดคืน','return-overdue',overdue,'calendar',sectionFilter('overdue')));
   if(!typed.task||typed.task==='pickup'||typed.task==='overdue'){
     if(!typed.todayOnly)sections.push(section('เลยวันรับ (ยังไม่ส่งมอบ)','pickup-overdue',latePickup,'select-pickup',sectionFilter('latepickup')));
     if(typed.task!=='overdue')sections.push(section('ส่งมอบกล้อง','pickup',pickups,'select-pickup',pickupFilter));
   }
   if(!typed.task||typed.task==='return')sections.push(section('รับคืนกล้อง','return',returns,'select-return',returnFilter));
   // Payment attention covers all relevant bookings, not today's receipts.
   // A booking already represented in a task section carries its payment
   // badge there, so don't repeat the full row.
   if(!typed.task){
     const nextIds=new Set(future.slice(0,1).map(b=>b.id));
     sections.push(section('ยอดชำระที่ต้องตรวจสอบ · ทุกช่วงเวลา','payment',attention.filter(b=>!nextIds.has(b.id)),'select-payment',payFilter));
     sections.push(section('คิวถัดไป','next',future,'calendar',sectionFilter('active',{basis:'handover',start:addDays(day,1),end:addDays(day,90),rangeMode:'custom'})));
   }
   const logistics=[...new Map((typed.task==='pickup'?pickups:typed.task==='return'?returns:typed.task==='overdue'?[...latePickup,...overdue]:[...pickups,...returns]).map(b=>[b.id,b])).values()].filter(b=>b.status==='Pending'?(!b.pickupScheduledAt||!b.pickupMethod):(!b.returnScheduledAt||!b.returnMethod)).length;
   const actualOverdue=overdue.length+latePickup.length;
   return dailyCard({date:day,today:day,task:typed.task,todayOnly:Boolean(typed.todayOnly),sections,inventory,bookingRef:ref,summary:{pickups:['return','overdue'].includes(typed.task)?0:pickups.length,returns:['pickup','overdue'].includes(typed.task)?0:returns.length,overdue:typed.todayOnly?0:(typed.task==='pickup'?0:overdue.length)+(typed.task==='return'?0:latePickup.length),actualOverdue,latePickup:typed.todayOnly||typed.task==='return'?0:latePickup.length,overdueReturn:typed.todayOnly||typed.task==='pickup'?0:overdue.length,paymentAttention:typed.task?0:attention.length,logistics},actionFor:(b,section)=>section?.actionFor?.(b)??listActions(b,null,null,src,bookings),
     quick:[...(typed.todayOnly&&actualOverdue>0?[action('เกินกำหนด','today',JSON.stringify({day,task:'overdue'}))]:[]),filterAction('ส่งมอบวันนี้','select-pickup',pickupFilter,src),filterAction('รับคืนวันนี้','select-return',returnFilter,src),filterAction('ยอดชำระที่ต้องตรวจ','select-payment',payFilter,src),action('ตารางเช่า','calendar'),action('พรุ่งนี้','today',addDays(day,1))]});
 }
 async function home(event,{resumeDraft=false,resumeWorkflow=false}={}){
   const src=event.source,day=today();
   clear(src);
   try{
     const [inventory,bookings]=await activeReads();
     const {pickups,returns,overdue:overdueReturn,latePickup}=taskGroups(bookings,day);
     const priority=b=>latePickup.includes(b)||overdueReturn.includes(b)?0:handoverDate(b,b.status==='Pending'?'pickup':'return')===day?1:2;
     const candidates=bookings.filter(b=>active(b)&&dateOK(handoverDate(b,b.status==='Pending'?'pickup':'return'))).sort((a,b)=>priority(a)-priority(b)||handoverDate(a,a.status==='Pending'?'pickup':'return').localeCompare(handoverDate(b,b.status==='Pending'?'pickup':'return'))||String(a.status==='Pending'?a.pickupScheduledAt:a.returnScheduledAt).localeCompare(String(b.status==='Pending'?b.pickupScheduledAt:b.returnScheduledAt)));
     const b=candidates[0],kind=b?.status==='Pending'?'pickup':'return';
     const nextTarget=b?(uniqueDirectTarget(b,bookings,false)??b.id??ref(b)):null;
     return mainMenuCard({resumeDraft,resumeWorkflow,today:day,metrics:{pickups:pickups.length,returns:returns.length,overdue:latePickup.length+overdueReturn.length,latePickup:latePickup.length,overdueReturn:overdueReturn.length},inventoryCount:activeCameras(inventory).length,
       nextTask:b?{booking:b,kind,date:handoverDate(b,kind),cameraNames:cameraNames(b,inventory),action:action('รายละเอียด','bookingdetails',nextTarget)}:null,
       metricActions:{pickup:action('ส่งมอบวันนี้','today',JSON.stringify({day,task:'pickup-today'})),return:action('รับคืนวันนี้','today',JSON.stringify({day,task:'return-today'})),overdue:action('เกินกำหนด','today',JSON.stringify({day,task:'overdue'}))}});
   }catch{return mainMenuCard({resumeDraft,resumeWorkflow,metrics:null,inventoryCount:null,nextTask:null,dataUnavailable:true});}
 }
 function availabilityNav(f,src,total=0){
   return [...filterPages('available',f,total,AVAIL_PAGE,src),
     filterAction('ตัวกรอง','available-filter',f,src),
     pickerFor('เลือกช่วงวัน','pick-available-start',f,src),
     filterAction('ถามวันว่าง','available-context',f,src)];
 }
 function availabilityFilter(input,src){
   const f=decode(input,src,'available');if(!f)fail('กรุณาเปิดผลเช็กวันว่างก่อน');
   const day=today(),edit=patch=>({...f,...patch,page:1}),week=weekend(day);
   return filterCard({title:'ตัวกรองวันว่าง',subtitle:'เลือกช่วงวันและสถานะที่ต้องการ',choices:[
     {action:filterAction('วันนี้','available',filterDate(f,day,'today'),src),active:f.rangeMode==='today'},
     {action:filterAction('พรุ่งนี้','available',filterDate(f,day,'tomorrow'),src),active:f.rangeMode==='tomorrow'},
     {action:filterAction('สุดสัปดาห์นี้','available',edit({start:week.start,end:week.end,rangeMode:'custom'}),src),active:f.start===week.start&&f.end===week.end},
     ...(f.cameraIds.length?[filterAction('ทุกกล้อง','available',edit({cameraIds:[]}),src)]:[]),
     {action:filterAction('กล้องที่ว่าง','available',edit({status:'available'}),src),active:f.status==='available'},
     {action:filterAction('กล้องไม่ว่าง','available',edit({status:'unavailable'}),src),active:f.status==='unavailable'},
     {action:filterAction('ทุกสถานะ','available',edit({status:'all'}),src),active:f.status==='all'},
     pickerFor('เลือกช่วงวัน','pick-available-start',f,src),
     filterAction('เปลี่ยนกล้อง','available-context',f,src),
   ],footer:[filterAction('กลับผลเช็กวันว่าง','available',f,src)]});
 }
 function defaultAvailability(ids=[],day=today()){
   return {kind:'available',cameraIds:ids,start:day,end:day,rangeMode:'today',status:'all',sort:'asc',page:1};
 }
 async function showAvailability(input,event,typed={}){
   const src=event.source,day=today(),[inventory,bookings]=typed.snapshot??await activeReads();
   let f=decode(input,src,'available');
   if(!f){
     const {p,page}=splitPage(input);let range,selectedNames=typed.cameraNames??[];
     try{
       range=rangeParts(p,day);
       if(p.length>3)fail('กรุณาระบุช่วงวันที่และชื่อกล้อง');
       if(!selectedNames.length&&p[2])selectedNames=p[2].split('+').map(x=>x.trim()).filter(Boolean);
     }catch(error){
       if(typed.fromModel||dataText(input).includes('|'))throw error;
       const natural=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,defaultIntent:'available',context:typed.context});
       if(natural.issues?.length||!['available','available-ranges'].includes(natural.action))return msg('ยังอ่านวันหรือชื่อกล้องไม่ได้ กรุณาระบุช่วงวันที่ที่ต้องการ หรือเลือกวัน',[pickerFor('เลือกวัน','pick-available-start',defaultAvailability([],day),src),action('ลองใหม่','available-context')]);
       return handleRead({...natural,fromModel:true,snapshot:[inventory,bookings]},event);
     }
     let cameras=selectedNames.length?findCameras(selectedNames,activeCameras(inventory)):activeCameras(inventory);
     if(typed.category){
       cameras=typed.categoryNames?.length?cameras.filter(c=>typed.categoryNames.includes(c.name)):categoryCameras(typed.category,cameras);
       if(!cameras.length)return msg('ยังไม่พบประเภทกล้องนี้จากข้อมูลคลัง กรุณาเลือกชื่อกล้องที่ต้องการ',[action('คลังกล้อง','stock')]);
       selectedNames=cameras.map(c=>c.name);
     }
     f=validateFilter({kind:'available',cameraIds:selectedNames.length?cameras.map(c=>c.id):[],start:range.start,end:range.end,rangeMode:'custom',status:'all',sort:'asc',page},'available');
   }
   if(!f.start){f={...f,start:day,end:day,rangeMode:'today'};}
   const range=dateRange(f.start,f.end),cameras=f.cameraIds.length?stableCameraSet(f.cameraIds,activeCameras(inventory)):activeCameras(inventory);
   const allResults=cameras.map(camera=>({camera,...checkAvailability({camera,startDate:range.start,endDate:range.end,bookings,referenceDate:day})})).sort((a,b)=>Number(b.available)-Number(a.available)||String(a.camera.name).localeCompare(String(b.camera.name)));
   const results=allResults.filter(r=>f.status==='all'||(f.status==='available')===r.available);
   f.page=Math.max(1,Math.min(f.page,Math.ceil(results.length/AVAIL_PAGE)||1));
   clear(src);
   const summary=[...(f.cameraIds.length?[displayCameraSet(f,inventory)]:[]),...(f.status==='available'?['เฉพาะกล้องที่ว่าง']:f.status==='unavailable'?['เฉพาะกล้องไม่ว่าง']:[])];
   return availabilityCard({startDate:range.start,endDate:range.end,results,totals:{available:allResults.filter(r=>r.available).length,unavailable:allResults.filter(r=>!r.available).length},offset:(f.page-1)*AVAIL_PAGE,limit:AVAIL_PAGE,filterSummary:summary,emptyText:'ไม่พบกล้องตามตัวกรองนี้',
     metricActions:{available:filterAction('กล้องที่ว่าง','available',{...f,status:f.status==='available'?'all':'available',page:1},src),unavailable:filterAction('กล้องไม่ว่าง','available',{...f,status:f.status==='unavailable'?'all':'unavailable',page:1},src)},
     actionFor:entry=>entry.available?[
       contextAction('จอง','book-context',seedInput([entry.camera],{start:range.start,end:range.end,days:range.days,returnTo:{verb:'available',filter:f}}),src),
       contextAction('ราคา','quote-available',{cameraIds:[entry.camera.id],startDate:range.start,endDate:range.end,returnTo:{verb:'available',filter:f}},src),
       contextAction('รายละเอียด','inventorydetail',{cameraId:entry.camera.id,availability:f},src)
     ]:[
       ...(entry.conflicts.length?[contextAction('ดูคิว','conflicts',{cameraId:entry.camera.id,filter:f},src)]:[]),
       contextAction('วันว่างถัดไป','available-ranges',{cameraId:entry.camera.id,filter:f},src),
       contextAction('รายละเอียด','inventorydetail',{cameraId:entry.camera.id,availability:f},src)
     ],quick:availabilityNav(f,src,results.length)});
 }
 async function conflicts(input,event){
   const src=event.source;let payload;
   try{payload=JSON.parse(input);}catch{fail('บริบทหมดอายุ กรุณาเช็กวันว่างใหม่');}
   const f=validateFilter(payload?.filter,'available'),[inventory,bookings]=await activeReads();
   const camera=stableCameraSet([payload.cameraId],inventory)[0];
   if(f.cameraIds.length&&!f.cameraIds.includes(camera.id))fail('กล้องไม่ตรงกับการค้นหาเดิม');
   const result=checkAvailability({camera,startDate:f.start,endDate:f.end,bookings,referenceDate:today()});
   const rows=result.conflicts??[],page=Math.max(1,Math.min(Number(payload.page)||1,Math.ceil(rows.length/BOOKING_PAGE)||1));
   const origin={verb:'conflicts',payload:{cameraId:camera.id,filter:f,page}};
   return bookingSelectorCard({title:'คิวชน · '+camera.name,subtitle:formatDateRange(f.start,f.end,{duration:true}),bookings:rows,inventory,bookingRef:ref,offset:(page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,
     filterSummary:[],emptyText:'ขณะนี้ไม่พบคิวที่ชนช่วงที่เลือก กรุณาเช็กวันว่างอีกครั้ง',
     actionFor:b=>listActions(b,null,origin,src,bookings),
     quick:[contextAction('วันว่างถัดไป','available-ranges',{cameraId:camera.id,filter:f},src),...(page>1?[contextAction('หน้าก่อน','conflicts',{...origin.payload,page:page-1},src)]:[]),...(page*BOOKING_PAGE<rows.length?[contextAction('หน้าถัดไป','conflicts',{...origin.payload,page:page+1},src)]:[]),filterAction('กลับผลเช็กวันว่าง','available',f,src)]});
 }
 async function availableRanges(input,event,typed={}){
   const src=event.source;let origin;
   if(dataText(input).startsWith('{')){try{origin=JSON.parse(input);const f=validateFilter(origin.filter,'available');input=origin.cameraId+' | '+f.start+' | '+addDays(f.start,Math.min(dateRange(f.start,f.end).days+29,89))+(origin.page?' | หน้า='+origin.page:'');}catch{fail('บริบทช่วงวันว่างไม่ถูกต้อง');}}
   const {p,page}=splitPage(input),day=today(),[inventory,bookings]=typed.snapshot??await activeReads();
   if(!p[0])return msg('เลือกกล้องที่ต้องการดูช่วงวันว่าง',[action('สต็อกกล้อง','stock')]);
   const cameras=findCameras(p[0],inventory);
   if(cameras.length!==1)fail('เลือกกล้องทีละตัวเพื่อดูช่วงวันว่าง');
   const camera=cameras[0],range=rangeParts(p.slice(1),day,30);
   // Bounded horizon, each day independently checked against the same fresh snapshot.
   if(range.days>90)fail('เลือกช่วงไม่เกิน 90 วันเพื่อดูวันว่าง');
   const slots=[];for(let d=range.start;d<=range.end;d=addDays(d,1)){
     const ok=checkAvailability({camera,startDate:d,endDate:d,bookings,referenceDate:day}).available;
     if(!ok)continue;
     const last=slots.at(-1);
     if(last&&addDays(last.end,1)===d)last.end=d;
     else slots.push({start:d,end:d});
   }
   const f={kind:'available',cameraIds:[camera.id],start:range.start,end:range.end,rangeMode:'custom',status:'all',sort:'asc',page:1};
   clear(event.source);
   const limit=6,window=slots.slice((page-1)*limit,page*limit);
   return operationResultCard({title:'ช่วงที่ว่าง · '+camera.name,rows:[{label:'ตรวจช่วง',value:formatDateRange(range.start,range.end)},...window.map(x=>({label:'ว่าง',value:formatDateRange(x.start,x.end)}))],
     warning:slots.length?undefined:'ไม่พบช่วงว่างจากข้อมูลปัจจุบันในช่วงที่เลือก',
     actions:window.slice(0,3).map(x=>action('เช็ก '+formatDate(x.start),'available',x.start+' | '+x.end+' | '+camera.id)),
     quick:[...(origin?[filterAction('กลับผลเช็กวันว่าง','available',validateFilter(origin.filter,'available'),src),...(page>1?[contextAction('หน้าก่อน','available-ranges',{...origin,page:page-1},src)]:[]),...(page*limit<slots.length?[contextAction('หน้าถัดไป','available-ranges',{...origin,page:page+1},src)]:[])]:pageActions('available-ranges',camera.id+' | '+range.start+' | '+range.end,page,slots.length,limit)),
       filterAction('เลือกช่วงอื่น','available-context',f,event.source),filterAction('ดูกล้องตัวอื่น','available',{...f,cameraIds:[],status:'available',page:1},event.source)]});
 }
 function stockState(input,typed,inventory,src){
   const saved=decode(input,src,'stock');if(saved)return saved;
   const {p,page}=splitPage(input),needle=p[0]??'';
   const map={พร้อม:'Available',ว่าง:'Available',ใช้งาน:'In Use',กำลังใช้งาน:'In Use',ซ่อม:'Maintenance',บำรุงรักษา:'Maintenance'};
   const status=map[needle]??(Object.hasOwn(STOCK_STATUS_LABELS,needle)?needle:'all');
   const condition=['มีตำหนิ','Flawed'].includes(needle)?'Flawed':'all';
   return validateFilter({kind:'stock',cameraIds:typed.cameraNames?.length?findCameras(typed.cameraNames,inventory).map(c=>c.id):[],
     status,condition,page,sort:'asc',query:!typed.cameraNames?.length&&status==='all'&&condition==='all'&&!['ทั้งหมด','all',''].includes(needle)?needle:undefined},'stock');
 }
 function inventoryContext(camera,bookings,day,availabilityToday=checkAvailability({camera,startDate:day,endDate:day,bookings,referenceDate:day})){
   const rows=bookings.filter(b=>active(b)&&validRange(b)&&b.cameraIds?.includes(camera.id)&&b.endDate>=day).sort((a,b)=>a.startDate.localeCompare(b.startDate)||a.endDate.localeCompare(b.endDate));
   const nextBooking=rows[0];
   const future=rows.find(b=>b.startDate>day);
   const overdue=bookings.some(b=>{const due=returnDueDateFor(b)??b.endDate;return b.status==='Renting'&&dateOK(due)&&due<day&&b.cameraIds?.includes(camera.id);});
   const actualRenting=bookings.some(b=>b.status==='Renting'&&b.cameraIds?.includes(camera.id));
   let operationalLabel=overdue?'เกินกำหนดคืน':actualRenting?'มีรายการกำลังเช่า':!availabilityToday.available?'วันนี้ยังไม่ว่าง':future?.startDate===addDays(day,1)?'มีคิวพรุ่งนี้':'วันนี้ว่าง';
   let nextAvailableDate;
   // Search only a short horizon, without claiming certainty for a future
   // physical return. checkAvailability blocks overdue/maintenance/missing data.
   if(!availabilityToday.available||nextBooking){
     const initial=!availabilityToday.available?day:nextBooking?addDays(nextBooking.endDate,1):day,deadline=addDays(day,90);
     for(let d=initial;d<=deadline;d=addDays(d,1)){
       if(checkAvailability({camera,startDate:d,endDate:d,bookings,referenceDate:day}).available){nextAvailableDate=d;break;}
     }
   }
   const availabilityNote=overdue?'มีรายการเกินกำหนด · ยืนยันวันว่างถัดไปไม่ได้':
     !availabilityToday.available&&!nextAvailableDate?'ยังยืนยันช่วงว่างถัดไปไม่ได้จากข้อมูลปัจจุบัน':nextAvailableDate&&nextAvailableDate>day?'ว่างตามคิวที่บันทึกไว้ · ต้องตรวจอีกครั้งก่อนจอง':undefined;
   return {availabilityToday,nextBooking,nextAvailableDate,availabilityNote,operationalLabel,asOfDate:day,physicalStatus:camera.status,actualRenting};
 }
 async function stockFlow(input,event,typed={}){
   const src=event.source,[inventory,bookings]=typed.snapshot??await activeReads(),day=today(),f=stockState(input,typed,inventory,src);
   stableCameraSet(f.cameraIds,inventory);
   let list=activeCameras(inventory).filter(c=>(!f.cameraIds.length||f.cameraIds.includes(c.id))&&(!f.query||fold([c.name,c.condition,c.status,c.owner].join(' ')).includes(fold(f.query)))&&(f.status==='all'||c.status===f.status)&&(f.condition==='all'||c.condition===f.condition));
   list.sort((a,b)=>(f.sort==='desc'?-1:1)*(String(a.name).localeCompare(String(b.name))||String(a.id).localeCompare(String(b.id))));
   f.page=Math.max(1,Math.min(f.page,Math.ceil(list.length/STOCK_PAGE)||1));
   const availabilityTotals={available:0,unavailable:0};
   list=list.map((c,i)=>{const availabilityToday=checkAvailability({camera:c,startDate:day,endDate:day,bookings,referenceDate:day});availabilityTotals[availabilityToday.available?'available':'unavailable']++;return i>=(f.page-1)*STOCK_PAGE&&i<f.page*STOCK_PAGE?({...c,...inventoryContext(c,bookings,day,availabilityToday)}):c;});
   const filterSummary=[...(f.cameraIds.length?[displayCameraSet(f,inventory)]:[]),...(f.status==='all'?[]:[STOCK_STATUS_LABELS[f.status]]),...(f.condition==='all'?[]:['มีตำหนิ']),...(f.query?['ค้นหา: '+f.query]:[]),...(f.sort==='desc'?['ชื่อย้อนกลับ']:[])];
   const edit=patch=>({...f,...patch,page:1,panel:undefined});
   return stockCard({inventory:list,totals:availabilityTotals,offset:(f.page-1)*STOCK_PAGE,limit:STOCK_PAGE,filterSummary,emptyText:'ไม่พบกล้องตามตัวกรองนี้',
     actionFor:c=>cameraActions(c,src,f),quick:[
       ...filterPages('stock',f,list.length,STOCK_PAGE,src),
       filterAction('ค้นหา','stock-search',f,src),filterAction('ตัวกรอง','stock-filter',f,src),
       ...(f.query?[filterAction('ล้างคำค้น','stock',edit({query:undefined}),src)]:[])
     ]});
 }
 function stockFilter(input,src){
   const f=decode(input,src,'stock');if(!f)fail('กรุณาเปิดคลังกล้องก่อน');
   const edit=patch=>({...f,...patch,page:1});
   return filterCard({title:'ตัวกรองคลังกล้อง',subtitle:'เปลี่ยนทีละตัวกรองโดยไม่ล้างตัวอื่น',choices:[
     ...Object.entries(STOCK_STATUS_LABELS).map(([v,label])=>({action:filterAction(label,'stock',edit({status:v}),src),active:f.status===v})),
     {action:filterAction('ทุกสภาพ','stock',edit({condition:'all'}),src),active:f.condition==='all'},
     {action:filterAction('มีตำหนิ','stock',edit({condition:'Flawed'}),src),active:f.condition==='Flawed'},
     {action:filterAction('เรียงชื่อ ก–ฮ','stock',edit({sort:'asc'}),src),active:f.sort==='asc'},
     {action:filterAction('เรียงชื่อย้อนกลับ','stock',edit({sort:'desc'}),src),active:f.sort==='desc'},
     filterAction('ล้างทั้งหมด','stock',{kind:'stock',cameraIds:[],status:'all',condition:'all',sort:'asc',page:1},src),
   ],footer:[filterAction('กลับคลังกล้อง','stock',f,src)]});
 }
 async function inventoryDetail(input,event){
   const src=event.source,[inventory,bookings]=await activeReads(),day=today();let payload,cam;
   try{payload=JSON.parse(input);}catch{payload=null;}
   if(payload&&typeof payload==='object'&&!Array.isArray(payload)&&typeof payload.cameraId==='string')cam=stableCameraSet([payload.cameraId],inventory)[0];
   else cam=findCameras(input,inventory)[0];
   const url=pageUrl(cam),details=inventoryContext(cam,bookings,day),avail=payload?.availability?validateFilter(payload.availability,'available'):null;
   let back=action('คลังกล้อง','stock');
   if(payload?.filter)back=filterAction('กลับคลังกล้อง','stock',validateFilter(payload.filter,'stock'),src);
   if(avail)back=filterAction('กลับผลเช็กวันว่าง','available',avail,src);
   const f={kind:'calendar',cameraIds:[cam.id],status:'all',payment:'all',sort:'asc',page:1,rangeMode:'all',start:null,end:null};
   const availState=avail?{...avail,cameraIds:[cam.id],page:1,status:'all'}:{kind:'available',cameraIds:[cam.id],sort:'asc',page:1,status:'all',rangeMode:'all',start:null,end:null};
   const selectedDates=avail?.start?{start:avail.start,end:avail.end,days:dateRange(avail.start,avail.end).days}:{};
   const quoteRoute=avail?.start?'quote-available':'quote-context';
   const quoteInput=avail?.start?{cameraIds:[cam.id],startDate:avail.start,endDate:avail.end}:cam.id;
   const selectedAvailability=avail?.start?checkAvailability({camera:cam,startDate:avail.start,endDate:avail.end,bookings,referenceDate:day}):null;
   let total;
   if(selectedDates.days){try{total=quote({cameras:[cam],startDate:selectedDates.start,endDate:selectedDates.end}).total;}catch{}}
   const unrentable=['maintenance','broken','testing'].includes(fold(cam.status))||['maintenance','broken','testing'].includes(fold(cam.condition));
   const createButton=contextAction('สร้างการจอง','book-context',seedInput([cam],{...selectedDates,total,returnTo:{verb:'inventorydetail',input:JSON.stringify(payload??{cameraId:cam.id})}}),src);
   return cameraDetailCard({camera:{...cam,...details},...details,notionUrl:url??undefined,
     actions:[filterAction(selectedAvailability&&!selectedAvailability.available?'เปลี่ยนวันที่':'เช็กวันว่าง','available-context',availState,src),filterAction('ดูคิวทั้งหมด','calendar',f,src),
       contextAction('คำนวณราคา',quoteRoute,quoteInput,src),...(!unrentable&&(!selectedAvailability||selectedAvailability.available)?[createButton]:[])],
     quick:[back],...(selectedAvailability?{selectedAvailability,selectedRange:formatDateRange(avail.start,avail.end)}:{})});
 }
 async function quoteFlow(input,event,typed={}){
   const src=event.source;
   const context=typed.context??{};
   if(!dataText(input)){
     wait(src,'quote-query',context);
     return msg(context.cameraNames?.length?'ส่งจำนวนวันหรือช่วงเช่า '+context.cameraNames.join(' + '):'ส่งชื่อกล้องและจำนวนวันหรือช่วงเช่า เช่น Instax Mini 12 เช่า 5 วัน',[action('เลือกกล้อง','stock'),simple('ยกเลิกการค้นหา','#ยกเลิก')]);
   }
   const {p}=splitPage(input);
   const inventory=typed.inventory??typed.snapshot?.[0]??await store.listInventory();
   if(p.length===1&&!typed.fromModel){
     const selected=resolveCamera(p[0],inventory).match;
     if(selected){
       const next={...context,cameraNames:[selected.name]};
       wait(src,'quote-query',next);
       return msg('ส่งจำนวนวันหรือช่วงเช่า '+selected.name,[simple('ยกเลิกการค้นหา','#ยกเลิก')]);
     }
   }
   const detectedPromos=detectPromosInText(input);
   const basePromo=typed.basePromo!==undefined?typed.basePromo:(detectedPromos.basePromo??context.basePromo??null);
   const reviewPromo=typed.reviewPromo!==undefined?typed.reviewPromo:(detectedPromos.reviewPromo??context.reviewPromo??null);
   let cams,result,start,end;
   try{
     if(p.length<2||p.length>3)throw new Error('natural');
     cams=findCameras(p[0],inventory);
     if(p.length===2){
       if(!/^\d{1,4}$/.test(p[1]))throw Error('natural');
       result=quote({cameras:cams,days:Number(p[1]),basePromo,reviewPromo});
     }else{start=parseDay(p[1],today());end=parseDay(p[2],today());result=quote({cameras:cams,startDate:start,endDate:end,basePromo,reviewPromo});}
   }catch(error){
     if(typed.fromModel||dataText(input).includes('|')){if(error instanceof ReadInputError)throw error;fail('กรุณาระบุชื่อกล้องและจำนวนวันเช่าที่ถูกต้อง');}
     const natural=await planNaturalQuote(input,{inventory,now:now(),model:intakeModel,context});
     if(natural.issues?.length||natural.action!=='quote'){
       const explicit=inventory.filter(c=>fold(input).includes(fold(c.name))&&fold(c.name));
       wait(src,'quote-query',{...context,...(explicit.length&&explicit.length<=5?{cameraNames:explicit.map(c=>c.name)}:{})});
       return msg('ส่งข้อมูลอีกครั้ง · ยังไม่ชัดเจน: '+(natural.issues?.join(' · ')||'กรุณาระบุชื่อกล้องและจำนวนวัน/ช่วงวันที่'),[action('เลือกกล้อง','stock'),simple('ยกเลิกการค้นหา','#ยกเลิก')]);
     }
     return handleRead({...natural,fromModel:true,inventory,snapshot:typed.snapshot,returnTo:typed.returnTo},event);
   }
   clear(src);
   const ids=cams.map(c=>c.id);
   const filter={kind:'available',cameraIds:ids,start:start??null,end:end??null,rangeMode:start?'custom':'all',status:'all',sort:'asc',page:1};
   let availabilityNote,verifiedAvailable,conflict=false;
   if(start&&end){
     const bookings=typed.snapshot?.[1]??await store.listBookings();
     const checks=cams.map(camera=>checkAvailability({camera,startDate:start,endDate:end,bookings,referenceDate:today()}));
     verifiedAvailable=checks.every(x=>x.available);conflict=!verifiedAvailable;
     availabilityNote=verifiedAvailable?'ตรวจล่าสุด: ว่างตามช่วงที่เลือก · ยังไม่ได้จอง':'ผลเช็กล่าสุดไม่ว่าง · เปลี่ยนวันหรือกล้อง';
   }
   const bookButton=contextAction('สร้างการจอง','book-context',seedInput(cams,{start,end,days:result.days,total:result.total,...(basePromo?{basePromo}:{}),...(reviewPromo?{reviewPromo}:{}),returnTo:typed.returnTo??{verb:'quote',input:cams.map(c=>c.id).join(' + ')+' | '+(start?start+' | '+end:result.days)}}),src);
   const checkButton=filterAction(conflict?'เปลี่ยนวันหรือกล้อง':'เช็กวันว่าง',start?'available':'available-context',filter,src);
   return quoteCard({...result,startDate:start,endDate:end,verifiedAvailable,availabilityNote,
     actions:verifiedAvailable?[bookButton,checkButton]:conflict?[checkButton]:[checkButton,bookButton],
     quick:[navigationBack(typed.returnTo,src),contextAction('คำนวณใหม่','quote-context',ids.join(' + '),src),action('คลังกล้อง','stock')]});
 }
 async function business(input,event,typed={}){
   const src=event.source;
   const shortcuts=[action('กล้องว่างพรุ่งนี้','businessquery','กล้องว่างพรุ่งนี้'),action('คิววันนี้','today'),action('ยอดรายได้เดือนนี้','revenue'),simple('ยกเลิกการค้นหา','#ยกเลิก')];
   if(!dataText(input)){
     wait(src,'business-query');
     return msg('ส่งคำถาม เช่น พรุ่งนี้มีกล้องอะไรบ้าง หรือวันนี้ต้องส่งกล้องให้ใคร',shortcuts);
   }
   // A deliberately named calculation is an inventory-only task unless dates
   // require an availability check. The same local planner decides, not an
   // ambient intent heuristic. If not fully resolved, use the normal path.
   let inventory,bookings;
   if(/^(?:ช่วย\s*)?(?:คำนวณราคา|คิดค่าเช่า|quote\b|calculate price\b)/iu.test(dataText(input))){
     inventory=await store.listInventory();
     const local=await planNaturalBusinessQuery(input,{inventory,bookings:[],now:now()});
     if(local.action==='quote'&&!local.issues?.length){
       clear(src);return handleRead({...local,fromModel:true,inventory},event);
     }
     bookings=await store.listBookings();
   }else [inventory,bookings]=await reads();
   const result=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel});
   if(result.issues?.length){wait(src,'business-query');return msg('ยังไม่เข้าใจคำถาม: '+result.issues.join(' · '),shortcuts);}
   clear(src);
   if(result.report){
     const r=result.report,metrics={count:' ครั้ง',rentalDays:' วัน',knownEstimate:' บาท',knownPaid:' บาท'};
     const rows=r.rows.map((row,i)=>({label:String(i+1)+'. '+row.cameraName,value:(row[r.metric]===null?'ไม่ทราบ':['knownEstimate','knownPaid'].includes(r.metric)?baht(row[r.metric]):row[r.metric].toLocaleString('en-US',{maximumFractionDigits:2})+metrics[r.metric])+((row.unknownEstimateCount||row.unknownPaymentCount)?' · มีข้อมูลยอดไม่ครบ':'')+(row.unattributedMultiCameraCount?' · มีการเช่าหลายกล้องร่วม':'')}));
     return operationResultCard({title:r.title,rows:[{label:'ช่วง',value:r.period==='all'?'ทั้งหมด':r.period},...rows],warning:'ยอดประมาณการไม่ใช่ยอดชำระจริง · ยอดชำระที่ไม่บันทึกไม่ทราบ ไม่ถือเป็นศูนย์'+(r.metric==='knownEstimate'||r.metric==='knownPaid'?' · ยอดร่วมหลายกล้องไม่นับซ้ำ':''),quick:shortcuts});
   }
   if(result.action?.startsWith('draft-'))return handle(result,event);
   if(!READ_ACTIONS.has(result.action)||result.action==='businessquery')return msg('คำถามนี้ยังไม่รองรับ กรุณาเลือกเมนูที่เกี่ยวข้อง',shortcuts);
   // Preserve structured planner fields, especially customer and camera filters.
   return handleRead({...result,fromModel:true,snapshot:[inventory,bookings]},event);
 }

 async function handleRead(command,event){
   const {action:verb}=command,input=command.input??'',src=event.source;
   if(!READ_ACTIONS.has(verb))return null;
   try{
     if(verb==='read-jump'){
       const data=decodeRaw(input,src);if(data?.kind!=='jump'||!['inventorydetail','quote-available','quote-context','bookingdetails','book-context','conflicts','available-ranges','quote','pickup','return','edit','payment','cancelbooking'].includes(data.verb))fail('บริบทนี้หมดอายุ กรุณาเปิดรายการใหม่');
       const nextInput=typeof data.payload==='string'?data.payload:JSON.stringify(data.payload);
       return ['book-context','pickup','return','edit','payment','cancelbooking'].includes(data.verb)?await handle({action:data.verb,input:nextInput},event):await handleRead({action:data.verb,input:nextInput},event);
     }
     if(verb==='stock'){clear(src);return await stockFlow(input,event,command);}
     if(verb==='stock-filter')return stockFilter(input,src);
     if(verb==='stock-search'){const f=decode(input,src,'stock');if(!f)fail('กรุณาเปิดคลังกล้องก่อน');wait(src,'stock-search',{filter:f});return msg('ส่งชื่อกล้องเพื่อค้นหาในตัวกรองเดิม',[filterAction('กลับคลังกล้อง','stock',f,src),simple('ยกเลิกการค้นหา','#ยกเลิก')]);}
     if(verb==='inventorydetail'){clear(src);return await inventoryDetail(input,event);}
     if(verb==='available-filter')return availabilityFilter(input,src);
     if(verb==='available')return await showAvailability(input,event,command);
     if(verb==='available-context'){
       const inv=await store.listInventory();let f=decode(input,src,'available');
       if(!f){const values=dataText(input)?dataText(input).split('+').map(x=>x.trim()).filter(Boolean):[];const ids=values.length?findCameras(values,inv).map(c=>c.id):[];f=defaultAvailability(ids);}
       const cameras=f.cameraIds.length?stableCameraSet(f.cameraIds,inv).map(c=>c.name):[];
       wait(src,'availability-query',{filter:f,cameraNames:cameras,...(f.start?{startDate:f.start,endDate:f.end}:{})});
       return msg(cameras.length?'ส่งช่วงวันที่ของ '+cameras.join(' + '):'ส่งชื่อกล้องหรือช่วงวันที่',availabilityNav(f,src));
     }
     if(verb==='conflicts'){clear(src);return await conflicts(input,event);}
     if(verb==='available-ranges')return await availableRanges(input,event,command);
     if(verb==='availabilityhelp'){const f=defaultAvailability();wait(src,'availability-query',{filter:f});return msg('ส่งช่วงวันที่หรือชื่อกล้อง เช่น Instax Mini 12 ว่าง 8–10 ม.ค. ไหม',availabilityNav(f,src));}
     if(verb==='pick-available-start'||verb==='pick-calendar-start'){
       const purpose=verb==='pick-available-start'?'picker-available':'picker-calendar',start=parseDay(input,today()),previous=get(src);
       let cameraNames=purpose==='picker-available'?(previous?.cameraNames??[]):[],filter;
       if(command.context){
         const kind=purpose==='picker-available'?'available':'calendar';
         filter=decode(command.context,src,kind);
         if(!filter&&purpose==='picker-available'){
           try{const parsed=typeof command.context==='string'?JSON.parse(command.context):command.context;if(Array.isArray(parsed.cameraNames))cameraNames=findCameras(parsed.cameraNames,await store.listInventory(),{allowEmpty:true}).map(c=>c.name);}catch{fail('ข้อมูลกล้องไม่ชัดเจน กรุณาเลือกใหม่');}
         }
       }
       const nonce=filter?randomBytes(8).toString('base64url'):null;
       wait(src,purpose,{start,cameraNames,...(filter?{filter,nonce}:{})});
       const picker=dateAction('เลือกวันสุดท้าย',purpose==='picker-available'?'pick-available-end':'pick-calendar-end',start);
       if(nonce)picker.action.data+='&context='+nonce;
       return msg('เริ่ม '+formatDate(start)+' · เลือกวันสุดท้าย',[picker,simple('ยกเลิกการค้นหา','#ยกเลิก')]);
     }
     if(verb==='pick-available-end'||verb==='pick-calendar-end'){
       const expected=verb==='pick-available-end'?'picker-available':'picker-calendar',s=get(src);
       if(!s||s.purpose!==expected||(s.nonce&&s.nonce!==command.context))return msg('หมดเวลาการเลือกวันที่หรือมีการเลือกใหม่ กรุณาเริ่มใหม่');
       const end=parseDay(input,today());try{dateRange(s.start,end);}catch{fail('วันสุดท้ายต้องไม่ก่อนวันเริ่ม');}clear(src);
       const inputValue=s.filter?encode({...s.filter,start:s.start,end,rangeMode:'custom',page:1,panel:undefined},src):s.start+' | '+end+(s.cameraNames?.length?' | '+s.cameraNames.join(' + '):'');
       return await handleRead({action:expected==='picker-available'?'available':'calendar',input:inputValue},event);
     }
     if(verb==='calendar-filter')return await calendarFilter(input,event);
     if(verb==='selector-filter'){
       const f=decode(input,src,'calendar'),target=f?.panel;
       if(!f||!['bookingdetails','select-pickup','select-return','select-payment','select-edit','select-cancel'].includes(target))fail('กรุณาเปิดรายการก่อน');
       delete f.panel;const day=today(),edit=patch=>({...f,...patch,page:1});
       const targetChoices=target==='select-pickup'?[
         {action:filterAction('ส่งมอบวันนี้',target,edit({status:'pending',start:day,end:day,rangeMode:'today',taskScope:'due-pickup'}),src),active:f.taskScope==='due-pickup'||(f.status==='pending'&&f.rangeMode==='today')},
         {action:filterAction('เลยวันรับ',target,filterDate(edit({status:'latepickup',taskScope:undefined}),day,'all'),src),active:f.status==='latepickup'},
         {action:filterAction('พรุ่งนี้',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'tomorrow'),src),active:f.status==='pending'&&f.rangeMode==='tomorrow'&&!f.taskScope},
         {action:filterAction('7 วันข้างหน้า',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'week'),src),active:f.status==='pending'&&f.rangeMode==='week'&&!f.taskScope},
         {action:filterAction('รอรับทั้งหมด',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'all'),src),active:f.status==='pending'&&!f.start&&!f.taskScope},
       ]:target==='select-return'?[
         {action:filterAction('รับคืนวันนี้',target,edit({status:'renting',start:day,end:day,rangeMode:'today',taskScope:'due-return'}),src),active:f.taskScope==='due-return'||(f.status==='renting'&&f.rangeMode==='today')},
         {action:filterAction('เกินกำหนดคืน',target,filterDate(edit({status:'overdue',taskScope:undefined}),day,'all'),src),active:f.status==='overdue'},
         {action:filterAction('พรุ่งนี้',target,filterDate(edit({status:'renting',taskScope:undefined}),day,'tomorrow'),src),active:f.status==='renting'&&f.rangeMode==='tomorrow'&&!f.taskScope},
         {action:filterAction('7 วันข้างหน้า',target,filterDate(edit({status:'renting',taskScope:undefined}),day,'week'),src),active:f.status==='renting'&&f.rangeMode==='week'&&!f.taskScope},
         {action:filterAction('กำลังเช่าทั้งหมด',target,filterDate(edit({status:'renting',taskScope:undefined}),day,'all'),src),active:f.status==='renting'&&!f.start&&!f.taskScope},
       ]:target==='select-edit'?[
         {action:filterAction('กำลังดำเนินการ',target,edit({status:'active'}),src),active:f.status==='active'},
         {action:filterAction('รอรับกล้อง',target,edit({status:'pending'}),src),active:f.status==='pending'},
         {action:filterAction('กำลังเช่า',target,edit({status:'renting'}),src),active:f.status==='renting'},
         {action:filterAction('วันนี้',target,filterDate(edit({taskScope:undefined}),day,'today'),src),active:f.rangeMode==='today'},
         {action:filterAction('7 วันข้างหน้า',target,filterDate(edit({taskScope:undefined}),day,'week'),src),active:f.rangeMode==='week'},
         {action:filterAction('ทุกช่วงเวลา',target,filterDate(edit({taskScope:undefined}),day,'all'),src),active:!f.start},
       ]:target==='select-cancel'?[
         {action:filterAction('วันนี้',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'today'),src),active:f.rangeMode==='today'},
         {action:filterAction('พรุ่งนี้',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'tomorrow'),src),active:f.rangeMode==='tomorrow'},
         {action:filterAction('7 วันข้างหน้า',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'week'),src),active:f.rangeMode==='week'},
         {action:filterAction('ทุกช่วงเวลา',target,filterDate(edit({status:'pending',taskScope:undefined}),day,'all'),src),active:!f.start},
       ]:target==='bookingdetails'?[
         ...['active','pending','renting','completed','cancelled','all'].map(status=>({action:filterAction(BOOKING_STATUS_LABELS[status],target,edit({status}),src),active:f.status===status})),
         ...(f.start?[filterAction('ทุกช่วงเวลา',target,{...filterDate(f,day,'all'),taskScope:undefined},src)]:[]),
       ]:[
         ...['attention','outstanding','unknown','unpaid','partial','paid','exceptional','all'].map(payment=>({action:filterAction(PAYMENT_LABELS[payment],target,edit({payment}),src),active:f.payment===payment})),
         ...(f.start?[filterAction('ทุกช่วงเวลา',target,{...filterDate(f,day,'all'),taskScope:undefined},src)]:[]),
       ];
       return filterCard({title:'ตัวกรองรายการ',subtitle:'ปรับเงื่อนไขการค้นหารายการ',choices:[
         ...(f.cameraIds.length?[filterAction('ทุกกล้อง',target,edit({cameraIds:[]}),src)]:[]),
         ...(f.query||f.customer?[filterAction('ล้างคำค้น',target,edit({query:undefined,customer:undefined}),src)]:[]),
         ...targetChoices,
       ],footer:[filterAction('กลับรายการเดิม',target,f,src)]});
     }
     if(verb==='selector-search'){const f=decode(input,src,'calendar');if(!f||!['bookingdetails','select-pickup','select-return','select-payment','select-edit','select-cancel'].includes(f.panel))fail('กรุณาเปิดรายการก่อน');const selectorVerb=f.panel;delete f.panel;wait(src,'booking-selector',{verb:selectorVerb,filter:f});return msg('ส่งชื่อลูกค้าหรือชื่อกล้อง',[filterAction('กลับรายการเดิม',selectorVerb,f,src)]);}
     if(verb==='calendar-search'){
       const f=decode(input,src,'calendar');if(!f)fail('กรุณาเปิดตารางเช่าก่อน');
       wait(src,'calendar-search',{filter:f});
       return msg('ส่งชื่อกล้อง ชื่อลูกค้า หรือรหัสการจอง เพื่อค้นหาในตัวกรองเดิม',[filterAction('กลับตารางเช่า','calendar',f,src),simple('ยกเลิกการค้นหา','#ยกเลิก')]);
     }
     if(verb==='calendar'||verb==='allbookings'){
       clear(src);
       let snapshot=command.snapshot;
       if(!snapshot){
         const decoded=verb==='calendar'?decode(input,src,'calendar'):null;
         let useActive=false;
         if(decoded)useActive=['active','pending','renting','overdue','latepickup'].includes(decoded.status);
         else if(verb==='calendar'){
           const {p,args}=parseCalendarParts(input),primary=p[0]??'';
           const aliases={'กำลังเช่า':'renting','รอรับกล้อง':'pending','เสร็จสิ้น':'completed','เกินกำหนด':'overdue',Renting:'renting',Pending:'pending',Completed:'completed',renting:'renting',pending:'pending',completed:'completed'};
           let st=String(aliases[primary]??command.status??args.status??'active').toLowerCase();
           if(st==='booked')st='pending';if(st==='started')st='renting';
           const unqualified=['ทั้งหมด','all'].includes(primary)||st!=='active'||Boolean(command.cameraNames?.length||args.camera||command.query||command.customer||args.query||args.customer);
           if(unqualified&&!command.status&&!args.status&&!aliases[primary])st='all';
           useActive=['active','pending','renting','overdue','latepickup'].includes(st);
         }
         snapshot=await (useActive?activeReads():reads());
       }
       return buildSchedule({inventory:snapshot[0],bookings:snapshot[1],input,verb,typed:command,src});
     }
     if(verb==='today'){clear(src);return await dashboard(input,command,src);}
     if(verb==='quote-available'){
       let seed;try{seed=JSON.parse(input);}catch{fail('ไม่พบข้อมูลราคาเดิม กรุณาเลือกกล้องใหม่');}
       if(!seed||!Array.isArray(seed.cameraIds)||!seed.cameraIds.length||seed.cameraIds.length>5||!dateOK(seed.startDate)||!dateOK(seed.endDate))fail('ช่วงราคาไม่ถูกต้อง');
       const snapshot=await reads(),cams=stableCameraSet(seed.cameraIds,snapshot[0]);
       return await quoteFlow(cams.map(c=>c.id).join(' + ')+' | '+seed.startDate+' | '+seed.endDate,event,{...command,snapshot,availabilityOrigin:true,returnTo:seed.returnTo});
     }
     if(verb==='quote')return await quoteFlow(input,event,command);
     if(verb==='quote-context'){
       const {p}=splitPage(input),inventory=await store.listInventory(),cams=findCameras(p[0],inventory);
       if(p.length>1)return await quoteFlow(quoteCommand(cams,p[1],p[2]),event);
       return await quoteFlow('',event,{context:{cameraNames:cams.map(c=>c.name)}});
     }
     if(verb==='finance'){
       clear(src);
       const bookings=command.snapshot?.[1]??await store.listBookings();
       let outstandingCount=0,unknownCount=0,exceptionalCount=0;
       for(const b of bookings){
         if(!usable(b))continue;
         const ps=derivePaymentState(b);
         if(typeof ps.outstanding==='number'&&ps.outstanding>0)outstandingCount++;
         if(ps.status==='Unknown')unknownCount++;
         if(['Overpaid','Exceptional'].includes(ps.status))exceptionalCount++;
       }
       const p={kind:'calendar',cameraIds:[],status:'all',payment:'all',start:null,end:null,rangeMode:'all',sort:'asc',page:1};
       return financeMenuCard({
         summary:{outstandingCount,unknownCount,exceptionalCount},
         actions:[filterAction('ค้างชำระ','select-payment',{...p,payment:'outstanding'},src),filterAction('ไม่ทราบยอด','select-payment',{...p,payment:'unknown'},src),filterAction('บันทึกชำระ','select-payment',p,src),action('สรุปรายได้','revenue')],
       });
     }
     if(verb==='revenue-context'){wait(src,'revenue-query');return msg('ส่งเดือนที่ต้องการ เช่น มกราคม 2570 หรือ 2027-01',[action('เดือนนี้','revenue'),action('ทั้งหมด','revenue','all'),simple('ยกเลิกการค้นหา','#ยกเลิก')]);}
     if(verb==='revenue'){
       clear(src);const current=today().slice(0,7),requested=dataText(input)||current,month=['ทั้งหมด','all'].includes(requested)?'all':requested;
       if(month!=='all'&&!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month))fail('กรุณาระบุเดือน เช่น 2027-01');
       const bookings=command.snapshot?.[1]??await store.listBookings(),summary=revenueSummary({bookings,month});
       const start=month==='all'?null:month+'-01',end=start?addDays(start,32):null;
       const actualEnd=end?addDays(end.slice(0,7)+'-01',-1):null;
       const pay={kind:'calendar',cameraIds:[],page:1,sort:'asc',status:'all',payment:'outstanding',start,end:actualEnd,rangeMode:start?'custom':'all'};
       const unknown={...pay,payment:'unknown'};
       return revenueCard({...summary,knownOutstanding:summary.knownOutstanding,unknownOutstandingCount:summary.unknownBalanceCount,
         filterSummary:['ช่วงวันเริ่มเช่า · '+(start?formatDateRange(start,actualEnd):'ทุกช่วงเวลา')],
         actions:[filterAction('ค้างชำระ','select-payment',pay,src),filterAction('ไม่ทราบยอด','select-payment',unknown,src)],
         quick:[action('เดือนนี้','revenue',current),action('เดือนก่อน','revenue',addDays((month==='all'?current:month)+'-01',-1).slice(0,7)),action('ทั้งหมด','revenue','all'),action('เลือกเดือน','revenue-context'),action('การเงิน','finance')]});
     }
     if(verb==='bookingdetails')return await bookingDetails(input,event,command);
     if(verb.startsWith('select-')){
       const q=dataText(input)||dataText(command.customer??command.query);
       return await selector(verb,q,event,command);
     }
     if(verb==='businessquery')return await business(input,event,command);
     return null;
   }catch(error){
     const message=error instanceof ReadInputError?error.message: 'ยังดึงข้อมูลร้านไม่ได้ กรุณาลองอีกครั้ง';
     return msg(message,[action('ลองอีกครั้ง',verb,input),simple('ยกเลิกการค้นหา','#ยกเลิก')]);
   }
 }
 async function handleIncoming(event){
   if(event.activated!==true)return null;
   const src=event.source,input=dataText(event.message?.text),session=get(src);
   if(!input||input.startsWith('#')||session?.passive||!READ_SESSION_PURPOSES.has(session?.purpose))return null;
   // Explicit commands/mentions bypass operations.mjs bare-cancel interception; keep behavior consistent.
   if(['ยกเลิก','cancel'].includes(input.toLowerCase())){return msg('ใช้ #ยกเลิกร่าง หรือกดปุ่มยกเลิกการค้นหา',[simple('ยกเลิกการค้นหา','#ยกเลิก')]);}
   if(session.purpose==='availability-query'){
     const [inventory,bookings]=await reads();

     const planned=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,defaultIntent:'available',context:session});
     if(planned.issues?.length||!['available','available-ranges'].includes(planned.action))return msg('ยังอ่านช่วงวันหรือชื่อกล้องไม่ชัดเจน ส่งข้อมูลอีกครั้ง',availabilityNav(session.filter??defaultAvailability(session.cameraNames?.length?findCameras(session.cameraNames,inventory).map(c=>c.id):[]),src));
     if(planned.action==='available'&&session.filter){
       const {p}=splitPage(planned.input),range=rangeParts(p,today()),names=planned.cameraNames??(p[2]?p[2].split('+').map(v=>v.trim()).filter(Boolean):session.cameraNames??[]);
       const ids=names.length?findCameras(names,inventory).map(c=>c.id):[];
       const filter={...session.filter,cameraIds:ids,start:range.start,end:range.end,rangeMode:'custom',page:1};
       return handleRead({...planned,input:encode(filter,src),fromModel:true,snapshot:[inventory,bookings]},event);
     }
     return handleRead({...planned,fromModel:true,snapshot:[inventory,bookings]},event);
   }
   if(session.purpose==='stock-search'){if(input.length>120)return msg('คำค้นยาวเกินไป');return handleRead({action:'stock',input:encode({...session.filter,query:input,page:1},src)},event);}
   if(session.purpose==='calendar-search'){
     if(input.length>120)return msg('คำค้นยาวเกินไป กรุณาระบุชื่อหรือรหัสที่สั้นลง');
     return handleRead({action:'calendar',input:encode({...session.filter,query:input,page:1},src)},event);
   }
   if(session.purpose==='quote-query')return quoteFlow(input,event,{context:session});
   if(session.purpose==='business-query')return await business(input,event);
   if(session.purpose==='revenue-query'){
     if(/^(?:\d{4}-\d{2}|all|ทั้งหมด)$/.test(input))return handleRead({action:'revenue',input},event);
     const [inventory,bookings]=await reads();
     const plan=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,defaultIntent:'revenue'});
     if(plan.action==='revenue')return handleRead({...plan,fromModel:true,snapshot:[inventory,bookings]},event);
     return msg('ส่งเดือนและปี เช่น 2027-01 หรือ มกราคม 2570',[action('เลือกเดือน','revenue-context')]);
   }
   if(session.purpose==='booking-selector'){if(input.length>120||/^(?:ok|โอเค|ครับ|ค่ะ|จ้า|ขอบคุณ|ได้)$/i.test(input))return null;return selector(session.verb,session.filter?encode({...session.filter,query:input,customer:undefined,page:1},src):input,event);}
   return null;
 }
 return {handle:handleRead,handleIncoming,home,navigationBack,restoreOrigin,detailAction:(label,target,origin,src)=>{const payload=target&&typeof target==='object'?target:{ref:target};return origin?contextAction(label,'bookingdetails',{...payload,returnTo:origin},src):action(label,'bookingdetails',payload.id??payload.ref);}};
}
