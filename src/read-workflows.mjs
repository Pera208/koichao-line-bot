// Authorized read-side interactions. Never writes business data, only temporary
// staff/chat-scoped state. All availability/financial calculations use the
// current Notion records and the pure rental domain.
import {randomBytes} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {bangkokDate,normalizeDate} from './extraction.mjs';
import {dateRange,addDays,resolveCamera,bookingRef,resolveBooking,checkAvailability,quote,calendarBookings,revenueSummary,derivePaymentState} from './rental-domain.mjs';
import {
  textMessage,withQuick,quickAction,dateAction,postbackAction,uriAction,
  stockCard,availabilityCard,calendarCard,quoteCard,revenueCard,operationResultCard,
  bookingDetailCard,bookingSelectorCard,dailyCard,cameraDetailCard,financeMenuCard,formatDate,formatDateRange
} from './operation-cards.mjs';
import {planNaturalBusinessQuery,planNaturalQuote} from './business-query.mjs';

export const READ_ACTIONS=new Set([
 'stock','inventorydetail','available','available-context','available-ranges','availabilityhelp',
 'calendar','allbookings','today','quote','quote-context','revenue','revenue-context','bookingdetails','businessquery',
 'select-pickup','select-return','select-payment','select-edit','select-cancel',
 'pick-available-start','pick-available-end','pick-calendar-start','pick-calendar-end',
 'calendar-filter','calendar-search','stock-filter','stock-search','quote-available','finance','read-jump',
]);
export const READ_SESSION_PURPOSES=new Set(['availability-query','quote-query','business-query','picker-available','picker-calendar','booking-selector','revenue-query','calendar-search','stock-search']);
const STOCK_PAGE=8,AVAIL_PAGE=6,BOOKING_PAGE=6;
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
function seedInput(cameras,{start,end,days,total}={}){
 return JSON.stringify({camera:cameras.map(c=>c.name).join(' + '),...(start?{startDate:start,endDate:end}:{}),...(days?{durationDays:days}:{}),...(monetary(total)?{estimatedAmount:total}:{})});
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
 return kind==='pickup'?b.startDate:b.endDate;
}
function sortPriority(rows,today,kind='pickup'){
 const day=b=>handoverDate(b,kind)??'9999-12-31';
 const rank=b=>day(b)<today?0:day(b)===today?1:2;
 const time=b=>(kind==='pickup'?b.pickupScheduledAt:b.returnScheduledAt)??'';
 return rows.slice().sort((a,b)=>rank(a)-rank(b)||day(a).localeCompare(day(b))||time(a).localeCompare(time(b)));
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
const PAYMENT_LABELS={all:'ทุกสถานะชำระ',attention:'ยอดชำระที่ต้องตรวจสอบ',outstanding:'ยอดค้างที่ทราบ',unknown:'ยังไม่ทราบยอดชำระ',unpaid:'ยังไม่ชำระ',partial:'ชำระบางส่วน',paid:'ชำระครบแล้ว',exceptional:'ข้อมูลผิดปกติ'};
const BOOKING_STATUS_LABELS={all:'การจองทั้งหมด',active:'รายการที่ยังดำเนินการ',pending:'รอรับกล้อง',renting:'กำลังเช่า',completed:'เสร็จสิ้น',cancelled:'ยกเลิก',overdue:'เกินกำหนด'};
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
 if(status==='overdue')return b.status==='Renting'&&dateOK(b.endDate)&&b.endDate<day;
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
 const today=()=>bangkokDate(now());
 const get=src=>state.getSession(scope(src));
 const set=(src,data)=>state.setSession(scope(src),data);
 const clear=src=>state.clearSession(scope(src));
 const wait=(src,purpose,extra={})=>set(src,{purpose,...extra});
 // Compact self-contained read state keeps old cards useful even after another
 // workflow. Only unusually long states use a short-lived scoped token.
 const longStates=new Map();
 function encode(f,src){
   const compact=compactFilter(f);
   if(compact.length<=237)return compact;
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
 function filterAction(label,verb,f,src){return action(label,verb,encode(f,src));}
 function filterPages(verb,f,total,limit,src){
   return [...(f.page>1?[filterAction('หน้าก่อน',verb,{...f,page:f.page-1},src)]:[]),...(f.page*limit<total?[filterAction('หน้าถัดไป',verb,{...f,page:f.page+1},src)]:[])];
 }
 function pickerFor(label,verb,f,src){const item=dateAction(label,verb,f.start??today());item.action.data='action='+verb+'&context='+encodeURIComponent(encode(f,src));return item;}
 function contextAction(label,verb,payload,src){
   const direct=action(label,verb,typeof payload==='string'?payload:JSON.stringify(payload));
   if(direct)return direct;
   return action(label,'read-jump',encode({kind:'jump',verb,payload},src));
 }
 const cameraActions=(c,src,filter)=>[contextAction('รายละเอียด','inventorydetail',{cameraId:c.id,...(filter?{filter}: {})},src)];
 const detailActions=(b,day=today())=>{
   const id=ref(b);if(!id)return [];
   const result=[];
   if(b.status==='Pending'&&validRange(b)&&b.startDate<=day&&b.endDate>=day)result.push(action('ส่งมอบกล้อง','pickup',id));
   if(b.status==='Renting')result.push(action('รับคืนกล้อง','return',id));
   if(active(b))result.push(action(b.status==='Renting'?'แก้ไข/ต่อเช่า':'แก้ไขการจอง','edit',id));
   if(usable(b))result.push(action(derivePaymentState(b).status==='Paid'?'แก้ไขยอดชำระ':'บันทึกชำระ','payment',id));
   if(b.status==='Pending')result.push(action('ยกเลิกการจอง','cancelbooking',id));
   return result;
 };
 const listActions=(b,verb,origin,src)=>{
   const id=ref(b);if(!id)return [];
   const result=[origin?contextAction('รายละเอียด','bookingdetails',{ref:id,returnTo:origin},src):action('รายละเอียด','bookingdetails',id)];
   const target=verb?.replace(/^select-/,'');
   if(target==='pickup'&&b.status==='Pending'&&validRange(b)&&b.startDate<=today()&&b.endDate>=today())result.push(action('ส่งมอบกล้อง','pickup',id));
   if(target==='return'&&b.status==='Renting')result.push(action('รับคืนกล้อง','return',id));
   if(target==='payment'&&usable(b))result.push(action('บันทึกชำระ','payment',id));
   if(target==='edit'&&active(b))result.push(action('แก้ไข','edit',id));
   if(target==='cancel'&&b.status==='Pending')result.push(action('ยกเลิกการจอง','cancelbooking',id));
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
   else range=filterDate(f,day,unqualified?'all':'month');
   return validateFilter({...range,page},'calendar');
 }
 function scheduleNav(f,src,total){
   const day=today(),edit=(patch)=>({...f,...patch,page:1});
   // Quick replies remain within LINE's limit. The filter panel exposes
   // the full status/payment/sort/camera options, while common actions
   // stay one tap away.
   return [
    ...filterPages('calendar',f,total,BOOKING_PAGE,src),
    ...(f.cameraIds.length?[filterAction('ล้างกล้อง','calendar',edit({cameraIds:[]}),src)]:[]),
    filterAction('30 วัน','calendar',filterDate(f,day,'month'),src),
    filterAction('7 วัน','calendar',filterDate(f,day,'week'),src),
    filterAction('วันนี้','calendar',filterDate(f,day,'today'),src),
    filterAction('กำลังเช่า','calendar',edit({status:'renting'}),src),
    filterAction('ทุกสถานะ','calendar',edit({status:'all'}),src),
    pickerFor('เลือกช่วงวัน','pick-calendar-start',f,src),
    filterAction('ตัวกรอง','calendar-filter',{...f,panel:'menu'},src),
    filterAction('ค้นหา','calendar-search',f,src),
   ];
 }
 function calendarSummary(f,inventory,total){
   return [displayCameraSet(f,inventory),(f.basis==='handover'?'อิงวันรับ/คืน · ':'')+rangeSummary(f),BOOKING_STATUS_LABELS[f.status],PAYMENT_LABELS[f.payment],
     ...(f.query?['ค้นหา: '+f.query]:[]),...(f.customer?['ลูกค้า: '+f.customer]:[]),
     f.sort==='desc'?'ล่าสุดก่อน':'เรียงวันเริ่มเช่า',total+' รายการ'];
 }
 function buildSchedule({inventory,bookings,input,verb='calendar',typed={},src}){
   const day=today(),f=calendarState(input,verb,typed,inventory,src);
   stableCameraSet(f.cameraIds,inventory);
   let rows=bookings.filter(b=>statusMatches(b,f.status,day)&&paymentMatches(b,f.payment));
   if(f.cameraIds.length)rows=rows.filter(b=>b.cameraIds?.some(id=>f.cameraIds.includes(id)));
   if(f.query)rows=rows.filter(b=>matchesBooking(b,f.query,inventory));
   if(f.customer)rows=rows.filter(b=>fold(b.customer??b.customerName).includes(fold(f.customer)));
   if(f.start)rows=rows.filter(b=>f.basis==='handover'?(()=>{const d=handoverDate(b,b.status==='Pending'?'pickup':'return');return dateOK(d)&&d>=f.start&&d<=f.end;})():validRange(b)&&b.startDate<=f.end&&b.endDate>=f.start);
   const cmp=(a,b)=>String(a.startDate??'9999-12-31').localeCompare(String(b.startDate??'9999-12-31'))||String(a.endDate??'9999-12-31').localeCompare(String(b.endDate??'9999-12-31'))||String(a.id).localeCompare(String(b.id));
   rows.sort((a,b)=>(f.sort==='desc'?-1:1)*cmp(a,b));
   const invalidCount=bookings.filter(b=>statusMatches(b,f.status,day)&&paymentMatches(b,f.payment)&&active(b)&&(!validRange(b)||!b.cameraIds?.length)&&(!f.cameraIds.length||b.cameraIds?.some(id=>f.cameraIds.includes(id)))&&(!f.query||matchesBooking(b,f.query,inventory))&&(!f.customer||fold(b.customer??b.customerName).includes(fold(f.customer)))).length;
   // If underlying rows changed since the previous page, retain filters and
   // clamp page rather than appearing empty or dropping criteria.
   f.page=Math.max(1,Math.min(f.page,Math.ceil(rows.length/BOOKING_PAGE)||1));
   delete f.panel;
   const title='ตารางเช่า'+(f.cameraIds.length===1?' — '+stableCameraSet(f.cameraIds,inventory)[0].name:'');
   return calendarCard({startDate:f.start,endDate:f.end,bookings:rows,inventory,bookingRef:ref,
     offset:(f.page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,invalidCount,all:!f.start,title,includeCustomerFields:true,
     filterSummary:calendarSummary(f,inventory,rows.length),emptyText:'ไม่พบการจองตามตัวกรองนี้',
     actionFor:b=>listActions(b,b.status==='Pending'?'select-pickup':b.status==='Renting'?'select-return':null,{verb:'calendar',filter:f},src),
     quick:scheduleNav(f,src,rows.length)});
 }
 async function calendarFilter(input,event){
   const src=event.source,[inventory,bookings]=await reads();
   const f=decode(input,src,'calendar');if(!f)fail('กรุณาเปิดตารางเช่าก่อน');
   stableCameraSet(f.cameraIds,inventory);
   const panel=f.panel??'menu',edit=patch=>({...f,...patch,page:1,panel:undefined}),hub=()=>filterAction('ตัวกรอง','calendar-filter',{...f,panel:'menu'},src);
   const back=filterAction('กลับตารางเช่า','calendar',edit({}),src);
   let choices=[];
   if(panel==='status')choices=Object.entries(BOOKING_STATUS_LABELS).map(([v,label])=>filterAction(label,'calendar',edit({status:v}),src));
   else if(panel==='payment')choices=Object.entries(PAYMENT_LABELS).map(([v,label])=>filterAction(label,'calendar',edit({payment:v}),src));
   else if(panel==='dates')choices=['today','tomorrow','week','month','all'].map(mode=>filterAction(rangeLabels[mode],'calendar',filterDate(edit({}),today(),mode),src)).concat(pickerFor('เลือกช่วงวัน','pick-calendar-start',edit({}),src));
   else if(panel==='sort')choices=[filterAction('วันเริ่มเช่าก่อน','calendar',edit({sort:'asc'}),src),filterAction('ล่าสุดก่อน','calendar',edit({sort:'desc'}),src)];
   else if(panel==='camera'){
      const offset=(f.page-1)*STOCK_PAGE;
      // Explicitly choose one model or add/remove another; no broadening
      // unless staff taps the clear-all action. Camera IDs distinguish units.
      return stockCard({inventory,offset,limit:STOCK_PAGE,filterSummary:[displayCameraSet(f,inventory),'เลือกกล้องสำหรับตารางเช่า'],
        actionFor:c=>[filterAction(f.cameraIds.includes(c.id)?'เอากล้องนี้ออก':'เลือกกล้องนี้','calendar',edit({cameraIds:f.cameraIds.includes(c.id)?f.cameraIds.filter(id=>id!==c.id):[...f.cameraIds,c.id]}),src)],
        quick:[filterAction('ล้างกล้อง','calendar',edit({cameraIds:[]}),src),...filterPages('calendar-filter',{...f,panel:'camera'},inventory.length,STOCK_PAGE,src),hub(),back]});
   }else choices=[filterAction('เลือกกล้อง','calendar-filter',{...f,page:1,panel:'camera'},src),
     filterAction('ช่วงเวลา','calendar-filter',{...f,panel:'dates'},src),filterAction('สถานะจอง','calendar-filter',{...f,panel:'status'},src),
     filterAction('ยอดชำระ','calendar-filter',{...f,panel:'payment'},src),filterAction('การเรียง','calendar-filter',{...f,panel:'sort'},src),filterAction('ค้นหา','calendar-search',edit({}),src),
     ...(f.query?[filterAction('ล้างคำค้น','calendar',edit({query:undefined}),src)]:[]),...(f.customer?[filterAction('ล้างลูกค้า','calendar',edit({customer:undefined}),src)]:[]),
     filterAction('ล้างทั้งหมด','calendar',filterDate({kind:'calendar',cameraIds:[],status:'all',payment:'all',sort:'asc',page:1},today(),'all'),src)];
   const summary=calendarSummary(f,inventory,bookings.filter(b=>statusMatches(b,f.status,today())&&paymentMatches(b,f.payment)&&(!f.cameraIds.length||b.cameraIds?.some(id=>f.cameraIds.includes(id)))&&(!f.start||validRange(b)&&b.startDate<=f.end&&b.endDate>=f.start)&&(!f.query||matchesBooking(b,f.query,inventory))&&(!f.customer||fold(b.customer??b.customerName).includes(fold(f.customer)))).length);
   return operationResultCard({title:'ตัวกรองตารางเช่า',rows:summary.map((value,i)=>({label:i===0?'กล้อง':i===1?'ช่วงเวลา':'ตัวกรอง',value})),quick:[...choices,...(panel!=='menu'?[hub()]:[]),back]});
 }
 async function selector(verb,input,event,context={}){
   const src=event.source,[inventory,bookings]=context.snapshot??await reads(),day=today();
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
   wait(src,'booking-selector',{verb,filter:f});
   const quick=[...filterPages(verb,f,rows.length,BOOKING_PAGE,src),
     ...(f.cameraIds.length?[filterAction('ล้างกล้อง',verb,{...f,cameraIds:[],page:1},src)]:[]),
     ...(f.query||f.customer?[filterAction('ล้างคำค้น',verb,{...f,query:undefined,customer:undefined,page:1},src)]:[]),
     ...(f.start?[filterAction('ทุกช่วงเวลา',verb,filterDate(f,day,'all'),src)]:[]),
     ...(verb==='select-payment'?[filterAction('ยอดค้าง',verb,{...f,payment:'outstanding',page:1},src),filterAction('ยอดไม่ทราบ',verb,{...f,payment:'unknown',page:1},src),filterAction('ทุกสถานะชำระ',verb,{...f,payment:'all',page:1},src)]:[]),
     action('ตารางเช่า','calendar'),action('งานวันนี้','today'),simple('ยกเลิก','#ยกเลิก')];
   return bookingSelectorCard({title:titles[verb]??'เลือกการจอง',subtitle:'ส่งชื่อลูกค้าหรือชื่อกล้องเพื่อค้นหา',bookings:rows,inventory,kind:verb==='select-pickup'?'pickup':verb==='select-return'?'return':verb==='select-payment'?'payment':'schedule',
     filterSummary:calendarSummary(f,inventory,rows.length),emptyText:'ไม่พบการจองตามตัวกรองนี้',
     bookingRef:ref,offset:(f.page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,includeCustomerFields:true,actionFor:b=>listActions(b,verb,{verb,filter:f},src),quick});
 }
 async function bookingDetails(input,event,typed={}){
   let query=dataText(input),origin;
   if(query.startsWith('{')){try{const x=JSON.parse(query);if(typeof x.ref==='string'){query=x.ref;origin=x.returnTo;}}catch{}}
   if(!query)return selector('bookingdetails','',event,typed);
   const [inventory,bookings]=typed.snapshot??await reads();
   const direct=resolveBooking(query,bookings).match;
   if(!direct)return selector('bookingdetails',query,event,{snapshot:[inventory,bookings]});
   clear(event.source);
   const url=pageUrl(direct);
   return bookingDetailCard({booking:direct,inventory,bookingRef:ref,actions:detailActions(direct),notionUrl:url??undefined,includeCustomerFields:true,
     quick:[...(origin&&['calendar','select-pickup','select-return','select-payment','select-edit','select-cancel','bookingdetails'].includes(origin.verb)?[filterAction('กลับรายการเดิม',origin.verb,validateFilter(origin.filter,'calendar'),event.source)]:[]),action('ตารางเช่า','calendar'),action('วันนี้','today')]});
 }
 async function dashboard(input,typed={},src){
   const day=dataText(input)?parseDay(input,today()):today(),actualToday=today();
   const [inventory,bookings]=typed.snapshot??await reads();
   const pending=bookings.filter(b=>b.status==='Pending'),renting=bookings.filter(b=>b.status==='Renting');
   const pickups=sortPriority(pending.filter(b=>handoverDate(b,'pickup')===day),day,'pickup');
   const returns=sortPriority(renting.filter(b=>handoverDate(b,'return')===day),day,'return');
   const overdue=sortPriority(renting.filter(b=>dateOK(b.endDate)&&b.endDate<actualToday),actualToday,'return');
   const latePickup=sortPriority(pending.filter(b=>dateOK(b.startDate)&&b.startDate<actualToday),actualToday,'pickup');
   const attention=bookings.filter(b=>usable(b)&&paymentMatches(b,'attention'));
   const future=bookings.filter(b=>active(b)&&dateOK(handoverDate(b,b.status==='Pending'?'pickup':'return'))&&handoverDate(b,b.status==='Pending'?'pickup':'return')>day)
    .sort((a,b)=>handoverDate(a,a.status==='Pending'?'pickup':'return').localeCompare(handoverDate(b,b.status==='Pending'?'pickup':'return')));
   const already=new Set(),dedupe=rows=>rows.filter(b=>{if(already.has(b.id))return false;already.add(b.id);return true;});
   const sectionFilter=(status='all',extra={})=>({kind:'calendar',cameraIds:[],page:1,sort:'asc',status,payment:'all',rangeMode:'all',start:null,end:null,...extra});
   const pickupFilter=sectionFilter('pending',{start:day,end:day,rangeMode:'custom'}),returnFilter=sectionFilter('renting',{start:day,end:day,rangeMode:'custom'});
   const payFilter=sectionFilter('all',{payment:'attention'});
   const section=(title,kind,rows,verb,f)=>({title,kind,bookings:dedupe(rows),actionFor:b=>listActions(b,verb==='calendar'?b.status==='Pending'?'select-pickup':b.status==='Renting'?'select-return':null:verb),viewAllAction:filterAction('ดูทั้งหมด',verb,f,src)});
   const sections=[];
   if(!typed.task||typed.task==='return')sections.push(section('เกินกำหนดคืน','overdue',overdue,'calendar',sectionFilter('overdue')));
   if(!typed.task||typed.task==='pickup'){
     sections.push(section('เลยวันรับ (ยังไม่ส่งมอบ)','pickup-overdue',latePickup,'select-pickup',sectionFilter('pending',{panel:'late-pickup'})));
     sections.push(section('ส่งมอบกล้อง','pickup',pickups,'select-pickup',pickupFilter));
   }
   if(!typed.task||typed.task==='return')sections.push(section('รับคืนกล้อง','return',returns,'select-return',returnFilter));
   // Payment attention covers all relevant bookings, not today's receipts.
   // A booking already represented in a task section carries its payment
   // badge there, so don't repeat the full row.
   if(!typed.task){
     const nextIds=new Set(future.slice(0,4).map(b=>b.id));
     sections.push(section('ยอดชำระที่ต้องตรวจสอบ · ทุกช่วงเวลา','payment',attention.filter(b=>!nextIds.has(b.id)),'select-payment',payFilter));
     sections.push(section('คิวถัดไป','next',future,'calendar',sectionFilter('active',{basis:'handover',start:addDays(day,1),end:addDays(day,90),rangeMode:'custom'})));
   }
   const logistics=[...new Map([...pickups,...returns].map(b=>[b.id,b])).values()].filter(b=>b.status==='Pending'?(!b.pickupScheduledAt||!b.pickupMethod):(!b.returnScheduledAt||!b.returnMethod)).length;
   return dailyCard({date:day,today:day,sections,inventory,bookingRef:ref,summary:{pickups:pickups.length,returns:returns.length,overdue:overdue.length,latePickup:latePickup.length,paymentAttention:attention.length,logistics},actionFor:(b,section)=>section?.actionFor?.(b)??listActions(b,null),
     quick:[filterAction('ส่งมอบวันนี้','select-pickup',pickupFilter,src),filterAction('รับคืนวันนี้','select-return',returnFilter,src),filterAction('ยอดชำระที่ต้องตรวจ','select-payment',payFilter,src),action('ตารางเช่า','calendar'),action('พรุ่งนี้','today','พรุ่งนี้')]});
 }
 function availabilityNav(f,src,total=0){
   const day=today(),edit=patch=>({...f,...patch,page:1}),week=weekend(day);
   return [
     ...filterPages('available',f,total,AVAIL_PAGE,src),
     ...(f.cameraIds.length?[filterAction('กล้องทั้งหมด','available',edit({cameraIds:[]}),src)]:[]),
     filterAction('วันนี้','available',filterDate(f,day,'today'),src),filterAction('พรุ่งนี้','available',filterDate(f,day,'tomorrow'),src),
     filterAction('สุดสัปดาห์นี้','available',edit({start:week.start,end:week.end,rangeMode:'custom'}),src),
     pickerFor('เลือกช่วงวัน','pick-available-start',f,src),
     filterAction('ว่างเท่านั้น','available',edit({status:'available'}),src),
     filterAction('ไม่ว่าง','available',edit({status:'unavailable'}),src),
     filterAction('ทั้งสองสถานะ','available',edit({status:'all'}),src),
     filterAction('ถามวันว่าง','available-context',f,src),simple('ยกเลิก','#ยกเลิก')
   ];
 }
 function defaultAvailability(ids=[],day=today()){
   return {kind:'available',cameraIds:ids,start:day,end:day,rangeMode:'today',status:'all',sort:'asc',page:1};
 }
 async function showAvailability(input,event,typed={}){
   const src=event.source,day=today(),[inventory,bookings]=typed.snapshot??await reads();
   let f=decode(input,src,'available');
   if(!f){
     const {p,page}=splitPage(input);let range,selectedNames=typed.cameraNames??[];
     try{
       range=rangeParts(p,day);
       if(p.length>3)fail('กรุณาระบุช่วงวันที่และชื่อกล้อง');
       if(!selectedNames.length&&p[2])selectedNames=p[2].split('+').map(x=>x.trim()).filter(Boolean);
     }catch(error){
       if(typed.fromModel||dataText(input).includes('|'))throw error;
       const natural=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,defaultIntent:'available',context:typed.context,preferLocal:typed.preferLocal});
       if(natural.issues?.length||!['available','available-ranges'].includes(natural.action))return msg('ยังอ่านวันหรือชื่อกล้องไม่ได้ กรุณาระบุช่วงวันที่ที่ต้องการ หรือเลือกวัน',[pickerFor('เลือกวัน','pick-available-start',defaultAvailability([],day),src),action('ลองใหม่','available-context')]);
       return handleRead({...natural,fromModel:true,snapshot:[inventory,bookings]},event);
     }
     let cameras=selectedNames.length?findCameras(selectedNames,inventory):inventory;
     if(typed.category){
       cameras=typed.categoryNames?.length?cameras.filter(c=>typed.categoryNames.includes(c.name)):categoryCameras(typed.category,cameras);
       if(!cameras.length)return msg('ยังไม่พบประเภทกล้องนี้จากข้อมูลคลัง กรุณาเลือกชื่อกล้องที่ต้องการ',[action('คลังกล้อง','stock')]);
       selectedNames=cameras.map(c=>c.name);
     }
     f=validateFilter({kind:'available',cameraIds:selectedNames.length?cameras.map(c=>c.id):[],start:range.start,end:range.end,rangeMode:'custom',status:'all',sort:'asc',page},'available');
   }
   if(!f.start){f={...f,start:day,end:day,rangeMode:'today'};}
   const range=dateRange(f.start,f.end),cameras=f.cameraIds.length?stableCameraSet(f.cameraIds,inventory):inventory;
   const allResults=cameras.map(camera=>({camera,...checkAvailability({camera,startDate:range.start,endDate:range.end,bookings,referenceDate:day})})).sort((a,b)=>Number(a.available)-Number(b.available)||String(a.camera.name).localeCompare(String(b.camera.name)));
   const results=allResults.filter(r=>f.status==='all'||(f.status==='available')===r.available);
   f.page=Math.max(1,Math.min(f.page,Math.ceil(results.length/AVAIL_PAGE)||1));
   wait(src,'availability-query',{filter:f,cameraNames:f.cameraIds.length?cameras.map(c=>c.name):[],startDate:range.start,endDate:range.end,passive:true});
   const summary=[displayCameraSet(f,inventory),rangeSummary(f),'ว่าง '+allResults.filter(r=>r.available).length+' ตัว · ไม่ว่าง '+allResults.filter(r=>!r.available).length+' ตัว',f.status==='available'?'แสดงเฉพาะที่ว่าง':f.status==='unavailable'?'แสดงเฉพาะที่ไม่ว่าง':'แสดงทุกสถานะ'];
   return availabilityCard({startDate:range.start,endDate:range.end,results,offset:(f.page-1)*AVAIL_PAGE,limit:AVAIL_PAGE,filterSummary:summary,emptyText:'ไม่พบกล้องตามตัวกรองนี้',
     actionFor:entry=>entry.available?[
       contextAction('จองกล้อง','book-context',seedInput([entry.camera],{start:range.start,end:range.end,days:range.days}),src),
       contextAction('คำนวณราคา','quote-available',{cameraIds:[entry.camera.id],startDate:range.start,endDate:range.end},src),
       contextAction('รายละเอียด','inventorydetail',{cameraId:entry.camera.id,availability:f},src)
     ]:[
       ...entry.conflicts.filter(b=>ref(b)).slice(0,1).map(b=>action('ดูรายการติดจอง','bookingdetails',ref(b))),
       action('ดูวันว่างถัดไป','available-ranges',entry.camera.id+' | '+range.start+' | '+addDays(range.start,Math.min(range.days+29,89))),
       contextAction('รายละเอียด','inventorydetail',{cameraId:entry.camera.id,availability:f},src)
     ],quick:availabilityNav(f,src,results.length)});
 }
 async function availableRanges(input,event,typed={}){
   const {p,page}=splitPage(input),day=today(),[inventory,bookings]=typed.snapshot??await reads();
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
   wait(event.source,'availability-query',{filter:f,cameraNames:[camera.name],startDate:range.start,endDate:range.end,passive:true});
   const limit=6,window=slots.slice((page-1)*limit,page*limit);
   return operationResultCard({title:'ช่วงที่ว่าง · '+camera.name,rows:[{label:'ตรวจช่วง',value:formatDateRange(range.start,range.end)},...window.map(x=>({label:'ว่าง',value:formatDateRange(x.start,x.end)}))],
     warning:slots.length?undefined:'ไม่พบช่วงว่างจากข้อมูลปัจจุบันในช่วงที่เลือก',
     actions:window.slice(0,3).map(x=>action('เช็ก '+formatDate(x.start),'available',x.start+' | '+x.end+' | '+camera.id)),
     quick:[...pageActions('available-ranges',camera.id+' | '+range.start+' | '+range.end,page,slots.length,limit),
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
 function inventoryContext(camera,bookings,day){
   const availabilityToday=checkAvailability({camera,startDate:day,endDate:day,bookings,referenceDate:day});
   const rows=bookings.filter(b=>active(b)&&validRange(b)&&b.cameraIds?.includes(camera.id)&&b.endDate>=day).sort((a,b)=>a.startDate.localeCompare(b.startDate)||a.endDate.localeCompare(b.endDate));
   const nextBooking=rows[0];
   const future=rows.find(b=>b.startDate>day);
   const overdue=bookings.some(b=>b.status==='Renting'&&dateOK(b.endDate)&&b.endDate<day&&b.cameraIds?.includes(camera.id));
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
   const src=event.source,[inventory,bookings]=typed.snapshot??await reads(),day=today(),f=stockState(input,typed,inventory,src);
   stableCameraSet(f.cameraIds,inventory);
   let list=inventory.filter(c=>(!f.cameraIds.length||f.cameraIds.includes(c.id))&&(!f.query||fold([c.name,c.condition,c.status,c.owner].join(' ')).includes(fold(f.query)))&&(f.status==='all'||c.status===f.status)&&(f.condition==='all'||c.condition===f.condition));
   list.sort((a,b)=>(f.sort==='desc'?-1:1)*(String(a.name).localeCompare(String(b.name))||String(a.id).localeCompare(String(b.id))));
   f.page=Math.max(1,Math.min(f.page,Math.ceil(list.length/STOCK_PAGE)||1));
   list=list.map((c,i)=>i>=(f.page-1)*STOCK_PAGE&&i<f.page*STOCK_PAGE?({...c,...inventoryContext(c,bookings,day)}):c);
   const filterSummary=[displayCameraSet(f,inventory),STOCK_STATUS_LABELS[f.status],f.condition==='all'?'ทุกสภาพ':'มีตำหนิ',...(f.query?['ค้นหา: '+f.query]:[]),f.sort==='desc'?'ชื่อย้อนกลับ':'เรียงชื่อ',list.length+' ตัว'];
   const edit=patch=>({...f,...patch,page:1,panel:undefined});
   return stockCard({inventory:list,offset:(f.page-1)*STOCK_PAGE,limit:STOCK_PAGE,filterSummary,emptyText:'ไม่พบกล้องตามตัวกรองนี้',
     actionFor:c=>cameraActions(c,src,f),quick:[
       ...filterPages('stock',f,list.length,STOCK_PAGE,src),
       filterAction('ทุกสถานะ','stock',edit({status:'all'}),src),
       filterAction('พร้อมในคลัง','stock',edit({status:'Available'}),src),
       filterAction('กำลังใช้งาน','stock',edit({status:'In Use'}),src),
       filterAction('ซ่อมบำรุง','stock',edit({status:'Maintenance'}),src),
       filterAction(f.condition==='Flawed'?'ทุกสภาพ':'มีตำหนิ','stock',edit({condition:f.condition==='Flawed'?'all':'Flawed'}),src),
       filterAction('ค้นหา','stock-search',f,src),filterAction('ตัวกรอง','stock-filter',f,src),
       ...(f.query?[filterAction('ล้างคำค้น','stock',edit({query:undefined}),src)]:[])
     ]});
 }
 function stockFilter(input,src){
   const f=decode(input,src,'stock');if(!f)fail('กรุณาเปิดคลังกล้องก่อน');
   const edit=patch=>({...f,...patch,page:1});
   return msg('ตัวกรองคลังกล้อง · เปลี่ยนทีละตัวกรองโดยไม่ล้างตัวอื่น',[
     ...Object.entries(STOCK_STATUS_LABELS).map(([v,label])=>filterAction(label,'stock',edit({status:v}),src)),
     filterAction('ทุกสภาพ','stock',edit({condition:'all'}),src),filterAction('มีตำหนิ','stock',edit({condition:'Flawed'}),src),
     filterAction('เรียงชื่อ ก–ฮ','stock',edit({sort:'asc'}),src),filterAction('เรียงชื่อย้อนกลับ','stock',edit({sort:'desc'}),src),
     filterAction('ล้างทั้งหมด','stock',{kind:'stock',cameraIds:[],status:'all',condition:'all',sort:'asc',page:1},src),
     filterAction('กลับคลังกล้อง','stock',f,src)]);
 }
 async function inventoryDetail(input,event){
   const src=event.source,[inventory,bookings]=await reads(),day=today();let payload,cam;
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
   const createButton=contextAction('สร้างการจอง','book-context',seedInput([cam],{...selectedDates,total}),src);
   return cameraDetailCard({camera:{...cam,...details},...details,notionUrl:url??undefined,
     actions:[filterAction(selectedAvailability&&!selectedAvailability.available?'เปลี่ยนวันที่':'เช็กวันว่าง','available-context',availState,src),filterAction('ดูคิวทั้งหมด','calendar',f,src),
       contextAction('คำนวณราคา',quoteRoute,quoteInput,src),...(!selectedAvailability||selectedAvailability.available?[createButton]:[])],
     quick:[back],...(selectedAvailability?{selectedAvailability,selectedRange:formatDateRange(avail.start,avail.end)}:{})});
 }
 async function quoteFlow(input,event,typed={}){
   const src=event.source;
   let context=typed.context??(get(src)?.purpose==='quote-query'?get(src):{});
   if(!dataText(input)){
     wait(src,'quote-query',context);
     return msg(context.cameraNames?.length?'ต้องการเช่า '+context.cameraNames.join(' + ')+' กี่วัน หรือช่วงวันที่ไหน?':'ระบุชื่อกล้องและจำนวนวันหรือช่วงเช่าได้เลย เช่น Instax Mini 12 เช่า 5 วัน',[action('เลือกกล้อง','stock'),simple('ยกเลิก','#ยกเลิก')]);
   }
   const {p}=splitPage(input);
   const inventory=typed.inventory??typed.snapshot?.[0]??await store.listInventory();
   if(p.length===1&&!typed.fromModel){
     const selected=resolveCamera(p[0],inventory).match;
     if(selected){
       const next={...context,cameraNames:[selected.name]};
       wait(src,'quote-query',next);
       return msg('ต้องการเช่า '+selected.name+' กี่วัน หรือช่วงวันที่ไหน?',[simple('ยกเลิก','#ยกเลิก')]);
     }
   }
   let cams,result,start,end;
   try{
     if(p.length<2||p.length>3)throw new Error('natural');
     cams=findCameras(p[0],inventory);
     if(p.length===2){
       if(!/^\d{1,4}$/.test(p[1]))throw Error('natural');
       result=quote({cameras:cams,days:Number(p[1])});
     }else{start=parseDay(p[1],today());end=parseDay(p[2],today());result=quote({cameras:cams,startDate:start,endDate:end});}
   }catch(error){
     if(typed.fromModel||dataText(input).includes('|')){if(error instanceof ReadInputError)throw error;fail('กรุณาระบุชื่อกล้องและจำนวนวันเช่าที่ถูกต้อง');}
     const natural=await planNaturalQuote(input,{inventory,now:now(),model:intakeModel,context,preferLocal:typed.preferLocal});
     if(natural.issues?.length||natural.action!=='quote'){
       const explicit=inventory.filter(c=>fold(input).includes(fold(c.name))&&fold(c.name));
       wait(src,'quote-query',{...context,...(explicit.length&&explicit.length<=5?{cameraNames:explicit.map(c=>c.name)}:{})});
       return msg('ยังคำนวณไม่ได้: '+(natural.issues?.join(' · ')||'กรุณาระบุชื่อกล้องและจำนวนวัน/ช่วงวันที่'),[action('เลือกกล้อง','stock'),simple('ยกเลิก','#ยกเลิก')]);
     }
     return handleRead({...natural,fromModel:true,inventory},event);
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
   const bookButton=contextAction('สร้างการจอง','book-context',seedInput(cams,{start,end,days:result.days,total:result.total}),src);
   const checkButton=filterAction(conflict?'เปลี่ยนวันหรือกล้อง':'เช็กวันว่าง',start?'available':'available-context',filter,src);
   return quoteCard({...result,startDate:start,endDate:end,verifiedAvailable,availabilityNote,
     actions:verifiedAvailable?[bookButton,checkButton]:conflict?[checkButton]:[checkButton,bookButton],
     quick:[contextAction('คำนวณใหม่','quote-context',ids.join(' + '),src),action('คลังกล้อง','stock')]});
 }
 async function business(input,event,typed={}){
   const src=event.source;
   const shortcuts=[action('กล้องว่างพรุ่งนี้','businessquery','กล้องว่างพรุ่งนี้'),action('คิววันนี้','today'),action('ยอดรายได้เดือนนี้','revenue'),simple('ยกเลิก','#ยกเลิก')];
   if(!dataText(input)){
     wait(src,'business-query');
     return msg('ถามข้อมูลร้านได้เลย เช่น พรุ่งนี้มีกล้องอะไรบ้าง หรือวันนี้ต้องส่งกล้องให้ใคร',shortcuts);
   }
   const [inventory,bookings]=await reads(),result=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,preferLocal:typed.preferLocal});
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
       const data=decodeRaw(input,src);if(data?.kind!=='jump'||!['inventorydetail','quote-available','quote-context','bookingdetails','book-context'].includes(data.verb))fail('บริบทนี้หมดอายุ กรุณาเปิดรายการใหม่');
       const nextInput=typeof data.payload==='string'?data.payload:JSON.stringify(data.payload);
       return data.verb==='book-context'?await handle({action:data.verb,input:nextInput},event):await handleRead({action:data.verb,input:nextInput},event);
     }
     if(verb==='stock')return await stockFlow(input,event,command);
     if(verb==='stock-filter')return stockFilter(input,src);
     if(verb==='stock-search'){const f=decode(input,src,'stock');if(!f)fail('กรุณาเปิดคลังกล้องก่อน');wait(src,'stock-search',{filter:f});return msg('ส่งชื่อกล้องเพื่อค้นหาในตัวกรองเดิม',[filterAction('กลับคลังกล้อง','stock',f,src),simple('ยกเลิก','#ยกเลิก')]);}
     if(verb==='inventorydetail')return await inventoryDetail(input,event);
     if(verb==='available')return await showAvailability(input,event,command);
     if(verb==='available-context'){
       const inv=await store.listInventory();let f=decode(input,src,'available');
       if(!f){const values=dataText(input)?dataText(input).split('+').map(x=>x.trim()).filter(Boolean):[];const ids=values.length?findCameras(values,inv).map(c=>c.id):[];f=defaultAvailability(ids);}
       const cameras=f.cameraIds.length?stableCameraSet(f.cameraIds,inv).map(c=>c.name):[];
       wait(src,'availability-query',{filter:f,cameraNames:cameras,...(f.start?{startDate:f.start,endDate:f.end}:{})});
       return msg(cameras.length?'ต้องการเช็ก '+cameras.join(' + ')+' ช่วงวันไหน?':'ต้องการเช็กกล้องรุ่นไหน หรือช่วงวันไหน?',availabilityNav(f,src));
     }
     if(verb==='available-ranges')return await availableRanges(input,event,command);
     if(verb==='availabilityhelp'){const f=defaultAvailability();wait(src,'availability-query',{filter:f});return msg('ส่งช่วงวันที่หรือชื่อกล้องและช่วงวันที่ เช่น Instax Mini 12 ว่าง 8–10 ม.ค. ไหม',availabilityNav(f,src));}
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
       return msg('เริ่ม '+formatDate(start)+' · เลือกวันสุดท้าย',[picker,simple('ยกเลิก','#ยกเลิก')]);
     }
     if(verb==='pick-available-end'||verb==='pick-calendar-end'){
       const expected=verb==='pick-available-end'?'picker-available':'picker-calendar',s=get(src);
       if(!s||s.purpose!==expected||(s.nonce&&s.nonce!==command.context))return msg('หมดเวลาการเลือกวันที่หรือมีการเลือกใหม่ กรุณาเริ่มใหม่');
       const end=parseDay(input,today());try{dateRange(s.start,end);}catch{fail('วันสุดท้ายต้องไม่ก่อนวันเริ่ม');}clear(src);
       const inputValue=s.filter?encode({...s.filter,start:s.start,end,rangeMode:'custom',page:1,panel:undefined},src):s.start+' | '+end+(s.cameraNames?.length?' | '+s.cameraNames.join(' + '):'');
       return await handleRead({action:expected==='picker-available'?'available':'calendar',input:inputValue},event);
     }
     if(verb==='calendar-filter')return await calendarFilter(input,event);
     if(verb==='calendar-search'){
       const f=decode(input,src,'calendar');if(!f)fail('กรุณาเปิดตารางเช่าก่อน');
       wait(src,'calendar-search',{filter:f});
       return msg('ส่งชื่อกล้อง ชื่อลูกค้า หรือรหัสการจอง เพื่อค้นหาในตัวกรองเดิม',[filterAction('กลับตารางเช่า','calendar',f,src),simple('ยกเลิก','#ยกเลิก')]);
     }
     if(verb==='calendar'||verb==='allbookings'){
       clear(src);const [inventory,bookings]=command.snapshot??await reads();return buildSchedule({inventory,bookings,input,verb,typed:command,src});
     }
     if(verb==='today'){clear(src);return await dashboard(input,command,src);}
     if(verb==='quote-available'){
       let seed;try{seed=JSON.parse(input);}catch{fail('ไม่พบข้อมูลราคาเดิม กรุณาเลือกกล้องใหม่');}
       if(!seed||!Array.isArray(seed.cameraIds)||!seed.cameraIds.length||seed.cameraIds.length>5||!dateOK(seed.startDate)||!dateOK(seed.endDate))fail('ช่วงราคาไม่ถูกต้อง');
       const snapshot=await reads(),cams=stableCameraSet(seed.cameraIds,snapshot[0]);
       return await quoteFlow(cams.map(c=>c.id).join(' + ')+' | '+seed.startDate+' | '+seed.endDate,event,{...command,snapshot,availabilityOrigin:true});
     }
     if(verb==='quote')return await quoteFlow(input,event,command);
     if(verb==='quote-context'){
       const {p}=splitPage(input),inventory=await store.listInventory(),cams=findCameras(p[0],inventory);
       if(p.length>1)return await quoteFlow(quoteCommand(cams,p[1],p[2]),event);
       return await quoteFlow('',event,{context:{cameraNames:cams.map(c=>c.name)}});
     }
     if(verb==='finance'){const p={kind:'calendar',cameraIds:[],status:'all',payment:'all',start:null,end:null,rangeMode:'all',sort:'asc',page:1};return financeMenuCard({actions:[filterAction('ยอดค้างที่ทราบ','select-payment',{...p,payment:'outstanding'},src),filterAction('ตรวจยอดไม่ทราบ','select-payment',{...p,payment:'unknown'},src),filterAction('บันทึก/แก้ยอดชำระ','select-payment',p,src),action('สรุปรายได้','revenue')]});}
     if(verb==='revenue-context'){wait(src,'revenue-query');return msg('ต้องการสรุปเดือนไหน? เช่น มกราคม 2570 หรือ 2027-01',[action('เดือนนี้','revenue'),action('ทั้งหมด','revenue','all'),simple('ยกเลิก','#ยกเลิก')]);}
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
         quick:[action('เดือนนี้','revenue',current),action('เดือนก่อน','revenue',addDays((month==='all'?current:month)+'-01',-1).slice(0,7)),action('ทั้งหมด','revenue','all'),action('เลือกเดือน','revenue-context'),
           filterAction('ยอดค้างที่ทราบ','select-payment',pay,src),filterAction('ยอดไม่ทราบ','select-payment',unknown,src),action('การเงิน','finance')]});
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
     return msg(message,[action('ลองอีกครั้ง',verb,input),simple('ยกเลิก','#ยกเลิก')]);
   }
 }
 async function handleIncoming(event){
   const src=event.source,input=dataText(event.message?.text),session=get(src);
   if(!input||input.startsWith('#')||!READ_SESSION_PURPOSES.has(session?.purpose))return null;
   if(['ยกเลิก','cancel'].includes(input.toLowerCase())){clear(src);return msg('ยกเลิกแล้ว');}
   if(session.purpose==='availability-query'){
     const [inventory,bookings]=await reads();
     if(session.passive&&!/(?:ว่าง|เช่า|วันที่|วันนี้|พรุ่งนี้|มะรืน|สุดสัปดาห์|เสาร์|อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|[๐-๙\d])/.test(input)&&!inventory.some(c=>fold(input).includes(fold(c.name))))return null;
     const planned=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,defaultIntent:'available',context:session});
     if(planned.issues?.length||!['available','available-ranges'].includes(planned.action))return msg('ยังอ่านช่วงวันหรือชื่อกล้องไม่ชัดเจน ลองระบุอีกครั้ง',availabilityNav(session.filter??defaultAvailability(session.cameraNames?.length?findCameras(session.cameraNames,inventory).map(c=>c.id):[]),src));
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
     return msg('กรุณาระบุเดือนและปี เช่น 2027-01 หรือ มกราคม 2570',[action('เลือกเดือน','revenue-context')]);
   }
   if(session.purpose==='booking-selector'){if(input.length>120||/^(?:ok|โอเค|ครับ|ค่ะ|จ้า|ขอบคุณ|ได้)$/i.test(input))return null;return selector(session.verb,session.filter?encode({...session.filter,query:input,customer:undefined,page:1},src):input,event);}
   return null;
 }
 return {handle:handleRead,handleIncoming};
}
