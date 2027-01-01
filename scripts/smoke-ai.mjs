// Live Gemini verification with fictional data. No Notion or LINE calls.
import {readConfig} from '../src/server.mjs';
import {parseBookingIntake,createIntakeModel} from '../src/booking-intake.mjs';
import {planNaturalAmendment} from '../src/amendment-intent.mjs';
import {planNaturalBusinessQuery,planNaturalQuote} from '../src/business-query.mjs';
const config=readConfig(),now=new Date('2026-12-31T14:00:00Z'),actualModel=createIntakeModel(config);
let calls=0,successfulCalls=0;const model=async(...args)=>{calls++;const result=await actualModel(...args);successfulCalls++;return result;};
const inventory=[{id:'fake-cam-1',name:'Instax Mini 12',status:'Available',condition:'Good',pricePerDay:100},{id:'fake-cam-2',name:'OtherCam',status:'Available',condition:'Good',pricePerDay:150},{id:'fake-cam-3',name:'Canon A2300',status:'Available',condition:'Good',pricePerDay:125},{id:'fake-cam-4',name:'Canon FTb (Manual)',status:'Available',condition:'Good',pricePerDay:100}];
const booking={id:'fake-booking',cameraIds:['fake-cam-1'],startDate:'2027-01-05',endDate:'2027-01-07',status:'Pending',quotedAmount:300,amountPaid:null,pickupMethod:'In person pickup',returnMethod:'EMS'};
const bookings=[booking,{...booking,id:'fake-booking-2',cameraIds:['fake-cam-2'],status:'Completed',quotedAmount:450,amountPaid:400}];
let failures=0;
async function check(test,fn,{requireModel=true}={}){const began=Date.now(),before=calls,successBefore=successfulCalls;try{const r=await fn(),actualCalls=calls-before,actualSuccess=successfulCalls-successBefore;const ok=r.ok&&(requireModel?actualSuccess>0:actualCalls===0);if(!ok)failures++;console.log(JSON.stringify({test,...r,ok,actualCalls,actualSuccess,elapsedMs:Date.now()-began}));}catch{failures++;console.log(JSON.stringify({test,ok:false,actualCalls:calls-before,actualSuccess:successfulCalls-successBefore,elapsedMs:Date.now()-began}));}}
await check('pasted_customer_template',async()=>{
 const input='ฟอร์มรายละเอียดการเช่ากล้อง\nกรุณากรอกข้อมูล\nชื่อ : Fictional Person\nเบอร์โทร : 080-123-4567\nกล้อง : instax mini 12\nวันที่เช่า : 1 jan - 5 jan\nรูปแบบการรับกล้อง : grab\nวัน / เวลารับกล้อง : 1 jan 10 am\nที่อยู่จัดส่ง / สถานที่นัดรับ : Fictional pickup\nรูปแบบการคืนร้าน : grab\nวัน / เวลาส่งคืน : 5 jan 6 pm\nสถานที่นัดคืน : Fictional return';
 const r=await parseBookingIntake(input,{inventory,now,model}),f=r.fields;
 return {ok:r.usedModel===true&&!r.issues.length&&f.customer==='Fictional Person'&&f.customerContact==='080-123-4567'&&f.address==='Fictional pickup'&&f.returnLocation==='Fictional return'&&f.camera==='Instax Mini 12'&&f.startDate==='2027-01-01'&&f.endDate==='2027-01-05'&&f.pickupMethod==='LM / Grab / Flash'&&f.returnMethod==='LM / Grab / Flash'&&f.pickupScheduledAt==='2027-01-01T10:00:00+07:00'&&f.returnScheduledAt==='2027-01-05T18:00:00+07:00',usedModel:r.usedModel,issueCount:r.issues.length};
});
await check('natural_availability',async()=>{
 const r=await planNaturalBusinessQuery('กล้องว่างพรุ่งนี้',{inventory,bookings,now,model});
 return {ok:!r.issues.length&&r.action==='available'&&r.input==='2027-01-01 | 2027-01-01',usedModel:false};
},{requireModel:false});
await check('natural_amendment',async()=>{
 const r=await planNaturalAmendment('จริงๆ คืนวันที่ 8 มกราคม 2570 และเปลี่ยนเป็นคืนผ่าน Grab',{inventory,booking,now,model});
 return {ok:!r.localFallback&&!r.issues.length&&!Object.hasOwn(r.fields,'startDate')&&r.fields.endDate==='2027-01-08'&&r.fields.returnMethod==='LM / Grab / Flash',usedModel:!r.localFallback};
});
await check('abbreviated_thai_booking',async()=>{
 const r=await parseBookingIntake('ลูกค้า TEST ขอเช่า Canon FTb วันที่ 8-9 ม.ค. 2570 รับเองคืนเองที่ร้าน',{inventory,now,model});
 return {ok:r.usedModel===true&&!r.issues.length&&r.fields.camera==='Canon FTb (Manual)'&&r.fields.customer==='TEST'&&r.fields.startDate==='2027-01-08'&&r.fields.endDate==='2027-01-09'&&r.fields.pickupMethod==='In person pickup'&&r.fields.returnMethod==='In person pickup',usedModel:r.usedModel,issueCount:r.issues.length};
});
await check('natural_quote',async()=>{
 const r=await planNaturalQuote('Instax Mini 12 เช่า 5 วันเท่าไหร่',{inventory,now,model});
 return {ok:r.action==='quote'&&!r.issues.length&&r.input.includes('Instax Mini 12')&&r.input.includes('5'),usedModel:false};
},{requireModel:false});
await check('thai_word_duration',async()=>{
 const r=await planNaturalQuote('A2300 สามวัน',{inventory,now,model});
 return {ok:r.action==='quote'&&!r.issues.length&&r.input.includes('Canon A2300')&&r.input.includes('3'),usedModel:false};
},{requireModel:false});
await check('compact_availability',async()=>{
 const r=await planNaturalBusinessQuery('A2300 ว่าง 8-10 ม.ค. 2570 ไหม',{inventory,bookings,now,model});
 return {ok:r.action==='available'&&!r.issues.length&&r.startDate==='2027-01-08'&&r.endDate==='2027-01-10'&&r.cameraNames?.includes('Canon A2300'),usedModel:false};
},{requireModel:false});
await check('local_contextual_method',async()=>{
 const r=await parseBookingIntake('EMS',{inventory,now,model,existingFields:{pickupMethod:'LM / Grab / Flash'},requestedFields:['returnMethod']});
 return {ok:r.handledLocally&&!r.issues.length&&r.fields.returnMethod==='EMS',usedModel:r.usedModel};
},{requireModel:false});
await check('local_private_question',async()=>{
 const r=await planNaturalBusinessQuery('กล้องว่างพรุ่งนี้',{inventory,bookings,now,model});
 return {ok:!r.issues.length&&r.action==='available'&&r.input==='2027-01-01 | 2027-01-01'};
},{requireModel:false});
await check('provider_semantic_query',async()=>{
 const r=await planNaturalBusinessQuery('อยากรู้ว่ารุ่นไหนว่างในวันพรุ่งนี้',{inventory,bookings,now,model,forceModel:true});
 return {ok:r.action==='available'&&!r.issues.length&&r.startDate==='2027-01-01'};
});
if(failures)process.exitCode=1;
