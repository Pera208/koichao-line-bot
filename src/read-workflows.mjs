// Authorized read-side interactions. Never writes business data, only temporary
// staff/chat-scoped state. All availability/financial calculations use the
// current Notion records and the pure rental domain.
import {bangkokDate,normalizeDate} from './extraction.mjs';
import {dateRange,addDays,resolveCamera,bookingRef,resolveBooking,checkAvailability,quote,calendarBookings,revenueSummary} from './rental-domain.mjs';
import {
  textMessage,withQuick,quickAction,dateAction,postbackAction,uriAction,
  stockCard,availabilityCard,calendarCard,quoteCard,revenueCard,operationResultCard,
  bookingDetailCard,bookingSelectorCard,dailyCard,cameraDetailCard,formatDate,formatDateRange
} from './operation-cards.mjs';
import {planNaturalBusinessQuery,planNaturalQuote} from './business-query.mjs';

export const READ_ACTIONS=new Set([
 'stock','inventorydetail','available','available-context','available-ranges','availabilityhelp',
 'calendar','allbookings','today','quote','quote-context','revenue','revenue-context','bookingdetails','businessquery',
 'select-pickup','select-return','select-payment','select-edit','select-cancel',
 'pick-available-start','pick-available-end','pick-calendar-start','pick-calendar-end',
]);
export const READ_SESSION_PURPOSES=new Set(['availability-query','quote-query','business-query','picker-available','picker-calendar','booking-selector','revenue-query']);
const STOCK_PAGE=8,AVAIL_PAGE=6,BOOKING_PAGE=6;
const msg=(value,actions=[])=>withQuick(textMessage(value),actions);
const action=(label,verb,input='')=>{
 const params=new URLSearchParams({action:verb,input});
 if(params.toString().length<=300)return postbackAction(label,verb,input);
 // Rare oversized model names or queries cannot fit LINE's postback data
 // limit. Use a generic workflow entry instead of truncating a booking key.
 const fallback={'book-context':'book','available-context':'available','quote-context':'quote','available-ranges':'available','inventorydetail':'stock'}[verb]??verb;
 return postbackAction(label,fallback,'');
};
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
function balanceOf(b){
 if(!monetary(b.quotedAmount)||!monetary(b.amountPaid))return null;
 if(b.amountPaid>b.quotedAmount)return null;
 return Math.round((b.quotedAmount-b.amountPaid)*100)/100;
}
function selectorFilter(verb,b,query){
 if(verb==='select-pickup'||verb==='select-cancel')return b.status==='Pending';
 if(verb==='select-return')return b.status==='Renting';
 if(verb==='select-edit')return active(b);
 if(verb==='select-payment')return usable(b)&&(Boolean(query)||balanceOf(b)===null||balanceOf(b)>0);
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
   if(i>0&&['status','camera','customer','query'].includes(x.slice(0,i)))args[x.slice(0,i)]=x.slice(i+1).trim();
   else plain.push(x);
 }
 return {p:plain,page,args};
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
 const cameraActions=c=>[
   action('รายละเอียด','inventorydetail',c.name),
 ];
 const detailActions=(b,day=today())=>{
   const id=ref(b);if(!id)return [];
   const result=[];
   if(b.status==='Pending'&&validRange(b)&&b.startDate<=day&&b.endDate>=day)result.push(action('ส่งมอบ','pickup',id));
   if(b.status==='Renting')result.push(action('รับคืน','return',id));
   if(active(b))result.push(action(b.status==='Renting'?'แก้ไข/ต่อเช่า':'แก้ไขการจอง','edit',id));
   if(usable(b)&&(balanceOf(b)!==0))result.push(action('บันทึกชำระ','payment',id));
   if(b.status==='Pending')result.push(action('ยกเลิกการจอง','cancelbooking',id));
   return result;
 };
 const listActions=(b,verb)=>{
   const id=ref(b);if(!id)return [];
   const result=[action('รายละเอียด','bookingdetails',id)];
   const target=verb?.replace(/^select-/,'');
   if(target==='pickup'&&b.status==='Pending'&&validRange(b)&&b.startDate<=today()&&b.endDate>=today())result.push(action('ส่งมอบ','pickup',id));
   if(target==='return'&&b.status==='Renting')result.push(action('รับคืน','return',id));
   if(target==='payment'&&usable(b))result.push(action('บันทึกชำระ','payment',id));
   if(target==='edit'&&active(b))result.push(action('แก้ไข','edit',id));
   if(target==='cancel'&&b.status==='Pending')result.push(action('ยกเลิกการจอง','cancelbooking',id));
   return result;
 };
 const scheduleNav=()=>[
   action('วันนี้','calendar','วันนี้'),action('พรุ่งนี้','calendar','พรุ่งนี้'),
   action('7 วัน','calendar','7 วัน'),action('30 วัน','calendar','30 วัน'),
   action('กำลังเช่า','calendar','กำลังเช่า'),action('เกินกำหนด','calendar','เกินกำหนด'),
   action('ทั้งหมด','allbookings',''),dateAction('เลือกช่วงวัน','pick-calendar-start',today()),
 ];
 function buildSchedule({inventory,bookings,input,verb='calendar',typed={}}){
   const day=today(),{p,page,args}=parseCalendarParts(input);
   const primary=p[0]??'';
   let rows,range,title,all=false;
   let status=typed.status??args.status,query=typed.query??args.query,customer=typed.customer??args.customer;
   let names=typed.cameraNames?.length?typed.cameraNames:args.camera?args.camera.split('+').map(x=>x.trim()).filter(Boolean):[];
   if(['กำลังเช่า','Renting','renting'].includes(primary))status='Renting';
   if(['รอรับกล้อง','Pending','pending'].includes(primary))status='Pending';
   if(['เสร็จสิ้น','Completed','completed'].includes(primary))status='Completed';
   if(verb==='allbookings'||['ทั้งหมด','all'].includes(primary)||status||query||customer||names.length||primary==='เกินกำหนด'){
     all=true;
     const overdue=primary==='เกินกำหนด'||status==='overdue';
     const canonical=overdue?'Renting':({renting:'Renting',pending:'Pending',completed:'Completed',cancelled:'Cancelled',booked:'Pending'}[String(status).toLowerCase()]??status);
     rows=bookings.filter(b=>!canonical||b.status===canonical);
     if(overdue)rows=rows.filter(b=>b.status==='Renting'&&dateOK(b.endDate)&&b.endDate<day);
     if(query)rows=rows.filter(b=>matchesBooking(b,query,inventory));
     if(customer)rows=rows.filter(b=>fold(b.customer??b.customerName).includes(fold(customer)));
     if(names.length){const ids=findCameras(names,inventory).map(c=>c.id);rows=rows.filter(b=>b.cameraIds?.some(id=>ids.includes(id)));}
     // A typed date/status filter should preserve the staff member's requested range.
     if(/^(?:\d{4}-\d{2}-\d{2}|วันนี้|พรุ่งนี้|7 วัน|30 วัน)$/.test(primary)){
       range=rangeParts(p,day);rows=rows.filter(b=>validRange(b)&&b.startDate<=range.end&&b.endDate>=range.start);
     }
     rows.sort((a,b)=>String(a.startDate??'9999-12-31').localeCompare(String(b.startDate??'9999-12-31'))||String(a.endDate??'9999-12-31').localeCompare(String(b.endDate??'9999-12-31')));
     title=overdue?'รายการเกินกำหนด':canonical?statusLabel[canonical]??'ตารางเช่า':'รายการจอง';
   }else{
     range=rangeParts(p,day,30);rows=calendarBookings({bookings,startDate:range.start,endDate:range.end});
     title='ตารางเช่า';
   }
   const invalidCount=bookings.filter(b=>active(b)&&(!validRange(b)||!b.cameraIds?.length)).length;
   const base=[p.join(' | '),...(status&&!args.status?['status='+status]:args.status?['status='+args.status]:[]),
     ...(customer?['customer='+customer]:[]),...(query?['query='+query]:[]),...(names.length?['camera='+names.join(' + ')]:[])].filter(Boolean).join(' | ');
   return calendarCard({startDate:range?.start,endDate:range?.end,bookings:rows,inventory,bookingRef:ref,
     offset:(page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,invalidCount,all,title,includeCustomerFields:true,
     actionFor:b=>listActions(b,b.status==='Pending'?'select-pickup':b.status==='Renting'?'select-return':null),
     quick:[...pageActions(verb,base,page,rows.length,BOOKING_PAGE),...scheduleNav()]});
 }
 async function selector(verb,input,event,context={}){
   const src=event.source,{p,page}=splitPage(input);
   const dateArg=p.find(x=>x.startsWith('date='))?.slice(5)??(context.fromModel&&['select-pickup','select-return'].includes(verb)&&dateOK(p[0])?p[0]:null);
   const selectedDate=dateArg&&dateOK(dateArg)?dateArg:null;
   const query=p.filter(Boolean).filter(x=>!x.startsWith('date=')&&x!==selectedDate).join(' | ');
   const [inventory,bookings]=context.snapshot??await reads();
   let rows=bookings.filter(b=>(verb==='bookingdetails'||selectorFilter(verb,b,query))&&matchesBooking(b,query,inventory));
   if(selectedDate)rows=rows.filter(b=>handoverDate(b,verb==='select-return'?'return':'pickup')===selectedDate);

   if(verb==='select-pickup')rows=sortPriority(rows,today(),'pickup');
   else if(verb==='select-return')rows=sortPriority(rows,today(),'return');
   else rows=rows.slice().sort((a,b)=>Number(!active(a))-Number(!active(b))||String(a.startDate??'9999-12-31').localeCompare(String(b.startDate??'9999-12-31')));
   const titles={'select-pickup':'เลือกส่งมอบกล้อง','select-return':'เลือกรับคืนกล้อง','select-payment':'เลือกการจองสำหรับบันทึกชำระ','select-edit':'เลือกการจองที่ต้องการแก้ไข','select-cancel':'เลือกการจองที่ต้องการยกเลิก',bookingdetails:'ค้นหาการจอง'};
   wait(src,'booking-selector',{verb,selectedDate});
   const base=[query,...(selectedDate?['date='+selectedDate]:[])].filter(Boolean).join(' | ');
   const quick=[...pageActions(verb,base,page,rows.length,BOOKING_PAGE),action('ตารางเช่า','calendar'),action('วันนี้','today'),simple('ยกเลิก','#ยกเลิก')];
   if(!rows.length)return msg('ไม่พบการจองที่ตรงกัน\nลองส่งชื่อลูกค้า ชื่อกล้อง หรือรหัสการจอง',quick);
   return bookingSelectorCard({title:titles[verb]??'เลือกการจอง',subtitle:(selectedDate?formatDate(selectedDate)+' · ':'')+'ส่งชื่อลูกค้าหรือชื่อกล้องเพื่อค้นหา',bookings:rows,inventory,kind:verb==='select-pickup'?'pickup':verb==='select-return'?'return':verb==='select-payment'?'payment':'schedule',
     bookingRef:ref,offset:(page-1)*BOOKING_PAGE,limit:BOOKING_PAGE,includeCustomerFields:true,actionFor:b=>listActions(b,verb),quick});
 }
 async function bookingDetails(input,event,typed={}){
   const query=dataText(input);
   if(!query)return selector('bookingdetails','',event,typed);
   const [inventory,bookings]=typed.snapshot??await reads();
   const direct=resolveBooking(query,bookings).match;
   if(!direct)return selector('bookingdetails',query,event,{snapshot:[inventory,bookings]});
   clear(event.source);
   const url=pageUrl(direct);
   return bookingDetailCard({booking:direct,inventory,bookingRef:ref,actions:detailActions(direct),notionUrl:url??undefined,includeCustomerFields:true,
     quick:[action('ตารางเช่า','calendar'),action('วันนี้','today')]});
 }
 async function dashboard(input,typed={}){
   const day=dataText(input)?parseDay(input,today()):today();
   const [inventory,bookings]=typed.snapshot??await reads();
   const pending=bookings.filter(b=>b.status==='Pending');
   const renting=bookings.filter(b=>b.status==='Renting');
   const pickups=pending.filter(b=>handoverDate(b,'pickup')===day);
   const returns=renting.filter(b=>handoverDate(b,'return')===day);
   const overdue=renting.filter(b=>dateOK(b.endDate)&&b.endDate<day);
   const latePickup=pending.filter(b=>dateOK(b.startDate)&&b.startDate<day);
   const attention=bookings.filter(b=>usable(b)&&(balanceOf(b)>0||(active(b)&&balanceOf(b)===null)));
   const next=bookings.filter(b=>active(b)&&((b.status==='Pending'&&dateOK(b.startDate)&&b.startDate>day)||(b.status==='Renting'&&dateOK(b.endDate)&&b.endDate>day))).sort((a,b)=>String(a.status==='Pending'?a.startDate:a.endDate).localeCompare(String(b.status==='Pending'?b.startDate:b.endDate))).slice(0,4);
   const sections=[
     {title:'ส่งมอบกล้อง',kind:'pickup',bookings:sortPriority(pickups,day,'pickup'),emptyText:'ไม่มีนัดส่งมอบ',actionFor:b=>listActions(b,'select-pickup')},
     {title:'รับคืนกล้อง',kind:'return',bookings:sortPriority(returns,day,'return'),emptyText:'ไม่มีนัดรับคืน',actionFor:b=>listActions(b,'select-return')},
     {title:'เกินกำหนดคืน',kind:'overdue',bookings:overdue,emptyText:'ไม่มีรายการเกินกำหนด',actionFor:b=>listActions(b,'select-return')},
     ...(latePickup.length?[{title:'เลยวันรับ (ยังไม่ส่งมอบ)',kind:'pickup-overdue',bookings:latePickup,actionFor:b=>listActions(b,'select-pickup')}]:[]),
     {title:'ตรวจยอดชำระ / ยอดยังไม่ระบุ',kind:'payment',bookings:attention,emptyText:'ไม่มีรายการที่ต้องติดตาม',actionFor:b=>listActions(b,'select-payment')},
     ...(next.length?[{title:'คิวถัดไป',kind:'next',bookings:next,actionFor:b=>listActions(b,null)}]:[])
   ];
   return dailyCard({date:day,today:day,sections,inventory,bookingRef:ref,actionFor:(b,section)=>section?.actionFor?.(b)??listActions(b,null),
     quick:[action('ส่งมอบ','select-pickup'),action('รับคืน','select-return'),action('บันทึกชำระ','select-payment'),action('ตารางเช่า','calendar'),action('พรุ่งนี้','today','พรุ่งนี้')]});
 }
 function pickerAction(label,intent,initial,names){
   const item=dateAction(label,intent,initial);
   if(names?.length){
     const data=item.action.data+'&context='+encodeURIComponent(JSON.stringify({cameraNames:names}));
     if(data.length<=300)item.action.data=data;
   }
   return item;
 }
 function availabilityNav(names){
   const suffix=names.length?' | ' + names.join(' + '):'',day=today(),week=weekend(day);
   return [
     action('วันนี้','available',day+' | '+day+suffix),action('พรุ่งนี้','available',addDays(day,1)+' | '+addDays(day,1)+suffix),
     action('สุดสัปดาห์นี้','available',week.start+' | '+week.end+suffix),
     pickerAction('เลือกช่วงวัน','pick-available-start',day,names), ...(names.length?[action('กล้องทั้งหมด','available',day+' | '+day)]:[]),
     action('ถามวันว่าง','available-context',names.join(' + ')),simple('ยกเลิก','#ยกเลิก')
   ];
 }
 async function showAvailability(input,event,typed={}){
   const src=event.source,{p,page}=splitPage(input),day=today();
   const [inventory,bookings]=typed.snapshot??await reads();
   // Structured legacy command first. The natural planner is used only when
   // the staff asks informally or chooses a contextual raw-text interaction.
   let range,cameras=[],selectedNames=typed.cameraNames??[];
   try{
     range=rangeParts(p,day);
     if(p.length>3)fail('กรุณาระบุช่วงวันที่และชื่อกล้อง');
     if(!selectedNames.length&&p[2])selectedNames=p[2].split('+').map(x=>x.trim()).filter(Boolean);
   }catch(error){
     if(typed.fromModel||dataText(input).includes('|'))throw error;
     const natural=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel,defaultIntent:'available',context:typed.context});
     if(natural.issues?.length||!['available','available-ranges'].includes(natural.action))return msg('ยังอ่านวันหรือชื่อกล้องไม่ได้ กรุณาระบุช่วงวันที่ที่ต้องการ หรือเลือกวัน',[dateAction('เลือกวัน','pick-available-start',day),action('ลองใหม่','available-context',typed.context?.cameraNames?.join(' + ')??'')]);
     return handleRead({...natural,fromModel:true,snapshot:[inventory,bookings]},event);
   }
   if(selectedNames.length)cameras=findCameras(selectedNames,inventory);else cameras=inventory;
   if(typed.category){
     const filtered=typed.categoryNames?.length?cameras.filter(c=>typed.categoryNames.includes(c.name)):categoryCameras(typed.category,cameras);
     if(!filtered.length)return msg('ยังไม่พบประเภทกล้องนี้จากข้อมูลคลัง กรุณาเลือกชื่อกล้องที่ต้องการ',[action('สต็อกกล้อง','stock')]);
     cameras=filtered;selectedNames=filtered.map(c=>c.name);
   }
   const results=cameras.map(camera=>({camera,...checkAvailability({camera,startDate:range.start,endDate:range.end,bookings,referenceDate:day})})).sort((a,b)=>Number(a.available)-Number(b.available)||String(a.camera.name).localeCompare(String(b.camera.name)));
   wait(src,'availability-query',{cameraNames:selectedNames,startDate:range.start,endDate:range.end,passive:true});
   const base=range.start+' | '+range.end+(selectedNames.length?' | '+selectedNames.join(' + '):'');
   return availabilityCard({startDate:range.start,endDate:range.end,results,offset:(page-1)*AVAIL_PAGE,limit:AVAIL_PAGE,
     actionFor:entry=>entry.available?[
       action('ราคา','quote',quoteCommand([entry.camera],range.start,range.end)),
       action('จอง','book-context',seedInput([entry.camera],{start:range.start,end:range.end,days:range.days})),
     ]:[
       ...entry.conflicts.filter(b=>ref(b)).slice(0,1).map(b=>action('ดูรายการติดจอง','bookingdetails',ref(b))),
       action('ดูวันว่าง','available-ranges',entry.camera.name)
     ],
     quick:[...pageActions('available',base,page,results.length,AVAIL_PAGE),...availabilityNav(selectedNames),
       ...(results.some(r=>!r.available)&&selectedNames.length?[action('ดูกล้องตัวอื่น','available',range.start+' | '+range.end)]:[])]});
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
   wait(event.source,'availability-query',{cameraNames:[camera.name],startDate:range.start,endDate:range.end,passive:true});
   const limit=6,window=slots.slice((page-1)*limit,page*limit);
   return operationResultCard({title:'ช่วงที่ว่าง · '+camera.name,rows:[{label:'ตรวจช่วง',value:formatDateRange(range.start,range.end)},...window.map(x=>({label:'ว่าง',value:formatDateRange(x.start,x.end)}))],
     warning:slots.length?undefined:'ไม่พบช่วงว่างจากข้อมูลปัจจุบันในช่วงที่เลือก',
     actions:window.slice(0,3).map(x=>action('เช็ก '+formatDate(x.start),'available',x.start+' | '+x.end+' | '+camera.name)),
     quick:[...pageActions('available-ranges',camera.name+' | '+range.start+' | '+range.end,page,slots.length,limit),
       action('เลือกช่วงอื่น','available-context',camera.name),action('ดูกล้องตัวอื่น','available',range.start+' | '+range.end)]});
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
     const natural=await planNaturalQuote(input,{inventory,now:now(),model:intakeModel,context});
     if(natural.issues?.length||natural.action!=='quote'){
       const explicit=inventory.filter(c=>fold(input).includes(fold(c.name))&&fold(c.name));
       wait(src,'quote-query',{...context,...(explicit.length&&explicit.length<=5?{cameraNames:explicit.map(c=>c.name)}:{})});
       return msg('ยังคำนวณไม่ได้: '+(natural.issues?.join(' · ')||'กรุณาระบุชื่อกล้องและจำนวนวัน/ช่วงวันที่'),[action('เลือกกล้อง','stock'),simple('ยกเลิก','#ยกเลิก')]);
     }
     return handleRead({...natural,fromModel:true,inventory},event);
   }
   clear(src);
   const names=cams.map(c=>c.name);
   return quoteCard({...result,startDate:start,endDate:end,actions:[
     action('เช็กวันว่าง',start?'available':'available-context',start?start+' | '+end+' | '+names.join(' + '):names.join(' + ')),
     action('จองกล้อง','book-context',seedInput(cams,{start,end,days:result.days,total:result.total}))
   ],quick:[action('คำนวณใหม่','quote-context',names.join(' + ')),action('สต็อกกล้อง','stock')]});
 }
 async function business(input,event){
   const src=event.source;
   const shortcuts=[action('กล้องว่างพรุ่งนี้','businessquery','กล้องว่างพรุ่งนี้'),action('คิววันนี้','today'),action('ยอดรายได้เดือนนี้','revenue'),simple('ยกเลิก','#ยกเลิก')];
   if(!dataText(input)){
     wait(src,'business-query');
     return msg('ถามข้อมูลร้านได้เลย เช่น พรุ่งนี้มีกล้องอะไรบ้าง หรือวันนี้ต้องส่งกล้องให้ใคร',shortcuts);
   }
   const [inventory,bookings]=await reads(),result=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel});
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
     if(verb==='stock'){
       clear(src);const {p,page}=splitPage(input),filter=p[0]??'', [inventory,bookings]=command.snapshot??await reads();
       let list=inventory.map(c=>c.status==='Available'&&bookings.some(b=>b.status==='Renting'&&b.cameraIds?.includes(c.id))?{...c,status:'In Use'}:c);
       if(command.cameraNames?.length)list=list.filter(c=>command.cameraNames.includes(c.name));
       else if(filter&&!['ทั้งหมด','all'].includes(filter.toLowerCase())){
         const f={พร้อม:'Available',ว่าง:'Available',ใช้งาน:'In Use',กำลังใช้งาน:'In Use',ซ่อม:'Maintenance',บำรุงรักษา:'Maintenance',มีตำหนิ:'Flawed'}[filter]??filter;
         list=list.filter(c=>fold([c.name,c.condition,c.status].join(' ')).includes(fold(f)));
       }
       return stockCard({inventory:list,offset:(page-1)*STOCK_PAGE,limit:STOCK_PAGE,actionFor:cameraActions,
         quick:[...pageActions('stock',filter,page,list.length,STOCK_PAGE),action('ทั้งหมด','stock'),action('พร้อมในคลัง','stock','Available'),action('กำลังใช้งาน','stock','In Use'),action('ซ่อมบำรุง','stock','Maintenance'),action('มีตำหนิ','stock','Flawed')]});
     }
     if(verb==='inventorydetail'){
       const inventory=await store.listInventory(),camera=findCameras(input,inventory)[0],url=pageUrl(camera);
       clear(src);
       return cameraDetailCard({camera,notionUrl:url??undefined,actions:[
         action('เช็กวันว่าง','available-context',camera.name),action('คำนวณราคา','quote-context',camera.name),
         action('เริ่มจอง','book-context',seedInput([camera])),action('ดูคิว','calendar','camera='+camera.name)
       ],quick:[action('สต็อกกล้อง','stock')]});
     }
     if(verb==='available')return await showAvailability(input,event,command);
     if(verb==='available-context'){
       const names=dataText(input)?dataText(input).split('+').map(x=>x.trim()).filter(Boolean):[];
       const inv=await store.listInventory();if(names.length)findCameras(names,inv);
       wait(src,'availability-query',{cameraNames:names});
       return msg(names.length?'ต้องการเช็ก '+names.join(' + ')+' ช่วงวันไหน?':'ต้องการเช็กกล้องรุ่นไหน หรือช่วงวันไหน?',availabilityNav(names));
     }
     if(verb==='available-ranges')return await availableRanges(input,event,command);
     if(verb==='availabilityhelp'){wait(src,'availability-query');return msg('ส่งช่วงวันที่หรือชื่อกล้องและช่วงวันที่ เช่น Instax Mini 12 ว่าง 8–10 ม.ค. ไหม',availabilityNav([]));}
     if(verb==='pick-available-start'||verb==='pick-calendar-start'){
       const purpose=verb==='pick-available-start'?'picker-available':'picker-calendar',start=parseDay(input,today()),previous=get(src);
       let cameraNames=purpose==='picker-available'?(previous?.cameraNames??[]):[];
       if(purpose==='picker-available'&&command.context){
         try{const parsed=typeof command.context==='string'?JSON.parse(command.context):command.context;if(Array.isArray(parsed.cameraNames))cameraNames=findCameras(parsed.cameraNames,await store.listInventory(),{allowEmpty:true}).map(c=>c.name);}catch{fail('ข้อมูลกล้องไม่ชัดเจน กรุณาเลือกใหม่');}
       }
       wait(src,purpose,{start,cameraNames});
       return msg('เริ่ม '+formatDate(start)+' · เลือกวันสุดท้าย',[dateAction('เลือกวันสุดท้าย',purpose==='picker-available'?'pick-available-end':'pick-calendar-end',start),simple('ยกเลิก','#ยกเลิก')]);
     }
     if(verb==='pick-available-end'||verb==='pick-calendar-end'){
       const expected=verb==='pick-available-end'?'picker-available':'picker-calendar',s=get(src);
       if(!s||s.purpose!==expected)return msg('หมดเวลาการเลือกวันที่ กรุณาเริ่มใหม่');
       const end=parseDay(input,today());try{dateRange(s.start,end);}catch{fail('วันสุดท้ายต้องไม่ก่อนวันเริ่ม');}clear(src);
       return await handleRead({action:expected==='picker-available'?'available':'calendar',input:s.start+' | '+end+(s.cameraNames?.length?' | '+s.cameraNames.join(' + '):'')},event);
     }
     if(verb==='calendar'||verb==='allbookings'){
       clear(src);const [inventory,bookings]=command.snapshot??await reads();return buildSchedule({inventory,bookings,input,verb,typed:command});
     }
     if(verb==='today'){clear(src);return await dashboard(input,command);}
     if(verb==='quote')return await quoteFlow(input,event,command);
     if(verb==='quote-context'){
       const {p}=splitPage(input),inventory=await store.listInventory(),cams=findCameras(p[0],inventory);
       if(p.length>1)return await quoteFlow(quoteCommand(cams,p[1],p[2]),event);
       return await quoteFlow('',event,{context:{cameraNames:cams.map(c=>c.name)}});
     }
     if(verb==='revenue-context'){wait(src,'revenue-query');return msg('ต้องการสรุปเดือนไหน? เช่น มกราคม 2570 หรือ 2027-01',[action('เดือนนี้','revenue'),action('ทั้งหมด','revenue','all'),simple('ยกเลิก','#ยกเลิก')]);}
     if(verb==='revenue'){
       clear(src);const current=today().slice(0,7),requested=dataText(input)||current,month=['ทั้งหมด','all'].includes(requested)?'all':requested;
       if(month!=='all'&&!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month))fail('กรุณาระบุเดือน เช่น 2027-01');
       const bookings=command.snapshot?.[1]??await store.listBookings(),summary=revenueSummary({bookings,month});
       let outstanding=0,unknownOutstandingCount=0;
       for(const b of bookings.filter(b=>usable(b)&&dateOK(b.startDate)&&(month==='all'||b.startDate.startsWith(month+'-')))){
         const n=balanceOf(b);if(n===null)unknownOutstandingCount++;else outstanding+=Math.round(n*100);
       }
       return revenueCard({...summary,knownOutstanding:outstanding/100,unknownOutstandingCount,
         quick:[action('เดือนนี้','revenue',current),action('เดือนก่อน','revenue',addDays(current+'-01',-1).slice(0,7)),action('ทั้งหมด','revenue','all'),action('เลือกเดือน','revenue-context'),action('รายการค้างชำระ','select-payment')]});
     }
     if(verb==='bookingdetails')return await bookingDetails(input,event,command);
     if(verb.startsWith('select-')){
       const q=dataText(command.customer??command.query??input);
       return await selector(verb,q,event,command);
     }
     if(verb==='businessquery')return await business(input,event);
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
     if(planned.issues?.length||!['available','available-ranges'].includes(planned.action))return msg('ยังอ่านช่วงวันหรือชื่อกล้องไม่ชัดเจน ลองระบุอีกครั้ง',availabilityNav(session.cameraNames??[]));
     return handleRead({...planned,fromModel:true,snapshot:[inventory,bookings]},event);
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
   if(session.purpose==='booking-selector'){if(input.length>120||/^(?:ok|โอเค|ครับ|ค่ะ|จ้า|ขอบคุณ|ได้)$/i.test(input))return null;return selector(session.verb,input+(session.selectedDate?' | date='+session.selectedDate:''),event);}
   return null;
 }
 return {handle:handleRead,handleIncoming};
}
