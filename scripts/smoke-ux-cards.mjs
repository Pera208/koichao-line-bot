// Validate representative fictional Flex messages against LINE's real validation endpoint.
// Does not send a message, contact a customer, access Notion, or mutate anything.
import {readConfig} from '../src/server.mjs';
import {commands,snapshot,createPreview,findAction} from './preview/fixtures.mjs';
import {
  postbackAction, uriAction, dateAction, quickAction, stockCard, availabilityCard, calendarCard,
  bookingDetailCard, cameraDetailCard, quoteCard, revenueCard, bookingSelectorCard,
  dashboardCard, confirmCard, operationResultCard, mainMenuCard, financeMenuCard, draftCard, noticeCard
} from '../src/operation-cards.mjs';

const camera={id:'fixture-camera-1',name:'Canon FTb (Manual) — ชื่อกล้องยาวสำหรับทดสอบการแสดงผล',pricePerDay:175,status:'Available',condition:'Flawed'};
const free={id:'fixture-camera-2',name:'Instax Mini 12',pricePerDay:150,status:'Available',condition:'Perfect'};
const inventory=[camera,free];
const booking={id:'fixture-booking',ref:'KC-FICTIONAL',cameraIds:[camera.id],customer:'ลูกค้าตัวอย่างที่ชื่อยาวเพื่อทดสอบการตัดบรรทัด',customerContact:'example@example.invalid',address:'ที่อยู่สมมติสำหรับตรวจสอบการแสดงผลข้อความยาว ไม่ใช่ข้อมูลลูกค้าจริง '.repeat(3),returnLocation:'ที่ร้าน (ข้อมูลสมมติ)',startDate:'2027-01-08',endDate:'2027-01-10',pickupScheduledAt:'2027-01-08T10:00:00+07:00',returnScheduledAt:'2027-01-10T18:00:00+07:00',pickupMethod:'In person pickup',returnMethod:'LM / Grab / Flash',quotedAmount:875,amountPaid:350,paymentStatus:'Partial',status:'Pending'};
const another={...booking,id:'fixture-booking-2',ref:'KC-FICTIONAL-2',amountPaid:null,paymentStatus:null};
const range={startDate:booking.startDate,endDate:booking.endDate};
const link=uriAction('เปิดใน Notion','https://example.com/fictional-record');
const details=b=>postbackAction('รายละเอียด','bookingdetails',b.ref);
const pickup=b=>postbackAction('ส่งมอบ','pickup',b.ref);
const bookCam=c=>postbackAction('จองกล้อง','book',c.id);
const quoteCam=c=>postbackAction('คำนวณราคา','quote',c.id);
const actions=[postbackAction('แก้ไขการจอง','edit',booking.ref),postbackAction('ชำระเงิน','payment',booking.ref),link];
const variants=[
  ['menu',mainMenuCard()],
  ['menu_resume',mainMenuCard({resumeDraft:true,resumeWorkflow:true})],
  ['finance_menu',financeMenuCard()],
  ['stock',stockCard({inventory,actionFor:c=>[bookCam(c),quoteCam(c)]})],
  ['stock_context',stockCard({inventory:[{...camera,availabilityToday:false,operationalLabel:'ติดจองวันนี้',nextBooking:booking},{...free,availabilityToday:true,operationalLabel:'ว่างวันนี้'}],actionFor:c=>[bookCam(c),quoteCam(c)],filterSummary:['เฉพาะกล้อง','สถานะ: ทั้งหมด']})],
  ['availability',availabilityCard({...range,results:[{camera:free,available:true},{camera,available:false,conflicts:[booking],reasons:['ช่วงวันที่ทับซ้อนกับรายการจอง Pending/Renting']}],actionFor:e=>[e.available?bookCam(e.camera):details(booking)],quick:[dateAction('เลือกช่วงวัน','pick-available-start',range.startDate),quickAction('พรุ่งนี้','#เช็กกล้องว่าง พรุ่งนี้')]})],
  ['schedule',calendarCard({...range,bookings:[booking,another],inventory,bookingRef:b=>b.ref,includeCustomerFields:true,actionFor:b=>[details(b),pickup(b)]})],
  ['dashboard',dashboardCard({today:range.startDate,sections:[{title:'ส่งมอบกล้อง',kind:'pickup',bookings:[booking]},{title:'รับคืนกล้อง',kind:'return',bookings:[]},{title:'เกินกำหนด',kind:'overdue',bookings:[]},{title:'ค้างชำระ',kind:'payment',bookings:[booking,another]}],inventory,actionFor:details})],
  ['dashboard_empty',dashboardCard({today:range.startDate,sections:[],inventory,summary:{pickups:0,returns:0,overdue:0,paymentAttention:0,logistics:0}})],
  ['selector',bookingSelectorCard({title:'เลือกรายการที่จะชำระ',kind:'payment',bookings:[booking,another],inventory,actionFor:details})],
  ['detail',bookingDetailCard({booking,inventory,actions})],
  ['detail_unknown_payment',bookingDetailCard({booking:another,inventory,actions})],
  ['camera',cameraDetailCard({camera,availabilityToday:false,nextBooking:booking,nextAvailableDate:'2027-01-11',asOfDate:range.startDate,actions:[bookCam(camera),quoteCam(camera),link]})],
  ['quote',quoteCard({verifiedAvailable:true,days:3,total:975,lines:[{cameraName:camera.name,pricePerDay:175,days:3,total:525},{cameraName:free.name,pricePerDay:150,days:3,total:450}],...range,actions:[bookCam(camera)]})],
  ['revenue',revenueCard({month:'2027-01',counts:{pending:2,renting:1,completed:3},bookedEstimate:12500,completedEstimate:8000,recordedPayments:4500,knownOutstanding:1500,unknownPaymentCount:2,unknownEstimateCount:1,unknownOutstandingCount:2})],
  ['draft',draftCard({title:'ร่างการจอง',rows:[{label:'กล้อง',value:camera.name},{label:'ช่วงเช่า',value:'2027-01-08 – 2027-01-10'},{label:'ลูกค้า',value:'ลูกค้าตัวอย่าง'}],includeCustomerFields:true,prompt:'ระบุวันและเวลานัดรับ',warnings:['ยังไม่ได้เลือกวิธีคืน'],actions:[postbackAction('แก้ไขข้อมูล','editdraft','fixture-token')]})],
  ['notice',noticeCard({title:'ยังส่งมอบไม่ได้',kind:'error',message:'ข้อมูลนัดส่งมอบไม่ครบ',details:[{label:'สิ่งที่ขาด',value:'วิธีรับกล้อง'}],actions:[postbackAction('แก้ไขข้อมูล','edit',booking.ref)]})],
  ['create_confirm',confirmCard({title:'ตรวจสอบการจอง',kind:'create',booking,inventory,estimate:{total:525},includeCustomerFields:true,token:'fixture-token',warnings:['ตรวจข้อมูลนัดรับ-คืน','ยอดตกลงเป็นคนละยอดกับประมาณการ'],expiresAt:'2027-01-08T10:45:00+07:00',usePostback:true,actions:[postbackAction('แก้ไขร่าง','editdraft','fixture-token')]})],
  ['edit_confirm',confirmCard({title:'ยืนยันแก้ไขการจอง',kind:'edit',token:'fixture-token',rows:[{label:'กล้อง',value:camera.name},{label:'ยอดตกลงเดิม',value:875}],changes:[{label:'วันคืน',before:'9 ม.ค.',after:'10 ม.ค.'}],expiresAt:'2027-01-08T10:45:00+07:00',usePostback:true})],
  ['cancel_confirm',confirmCard({title:'ยืนยันยกเลิกการจอง',kind:'cancel',token:'fixture-token',rows:[{label:'กล้อง',value:camera.name},{label:'ยอดชำระ',value:350}],warnings:['ยังมียอดรับเงินที่ต้องตรวจสอบ'],usePostback:true})],
  ['payment_confirm',confirmCard({title:'บันทึกการชำระเงิน',kind:'payment',token:'fixture-token',rows:[{label:'ยอดตกลง',value:875},{label:'ชำระก่อนหน้า',value:350},{label:'รับเพิ่ม',value:200},{label:'ชำระสะสมใหม่',value:550},{label:'ค้างชำระ',value:325}],usePostback:true})],
  ['success',operationResultCard({title:'บันทึกการจองแล้ว',rows:[{label:'กล้อง',value:camera.name},{label:'ช่วงเช่า',value:'2027-01-08 – 2027-01-10'}],actions})]
];
// In addition to builder edge cases, validate the actual handler's responses.
for(const name of Object.keys(commands)){
 const {messages}=await snapshot(name);
 if(!messages?.length)throw Error('Missing handler fixture: '+name);
 for(const [i,m] of messages.entries())variants.push(['handler_'+name+'_'+i,m]);
}
const h=createPreview();const first=await h.event(commands.review);
const confirm=findAction(first.replies,'confirm');
for(const [name,result] of [['success',await h.event(confirm)],['replay',await h.event(confirm)]]){
 for(const [i,m] of result.replies.entries())variants.push(['handler_'+name+'_'+i,m]);
}
// Local JSON fixture generation for visual inspection; no external calls.
if(process.argv.includes('--json')){console.log(JSON.stringify(Object.fromEntries(variants)));process.exit(0);}
const cfg=readConfig();
if(!cfg.channelToken){console.error('LINE channel token not configured');process.exit(1);}
let failed=false;
for(let i=0;i<variants.length;i+=5){
 const chunk=variants.slice(i,i+5);
 try{
  const r=await fetch('https://api.line.me/v2/bot/message/validate/reply',{method:'POST',headers:{authorization:'Bearer '+cfg.channelToken,'content-type':'application/json'},body:JSON.stringify({messages:chunk.map(x=>x[1])}),signal:AbortSignal.timeout(12_000)});
  const errors=[];
  if(!r.ok){
   failed=true;
   try{const body=await r.json();for(const detail of body.details??[]){if(typeof detail.property==='string'&&typeof detail.message==='string')errors.push({property:detail.property.slice(0,200),message:detail.message.slice(0,200)});}}catch{}
  }
  console.log(JSON.stringify({variants:chunk.map(x=>x[0]),status:r.status,...(errors.length?{errors}:{})}));
 }catch{failed=true;console.log(JSON.stringify({variants:chunk.map(x=>x[0]),status:'unavailable'}));}
}
if(failed)process.exitCode=1;
