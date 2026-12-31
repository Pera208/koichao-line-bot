import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBookingIntake} from '../src/booking-intake.mjs';
const now=new Date('2026-12-31T14:00:00Z'),inventory=[{name:'Instax Mini 12',id:'fake-id'},{name:'Instax Mini 9',id:'fake-id-2'}];
const msg='ฟอร์มรายละเอียดการเช่ากล้อง\nรบกวนลูกค้ากรอกข้อมูลให้ครบ\nชื่อ : Fictional Person\nเบอร์โทร : 080-123-4567\nกล้อง : instax mini 12\nวันที่เช่า : 1 jan - 5 jan\nรูปแบบการรับกล้อง : grab\nวัน / เวลารับกล้อง : 1 jan 10 am\nที่อยู่จัดส่ง / สถานที่นัดรับ : Fictional pickup\nรูปแบบการคืนร้าน : grab\nวัน / เวลาส่งคืน : 5 jan 6 pm\nสถานที่นัดคืน ( สำหรับลูกค้านัดรับ ) : Fictional return';
const expected={customer:'Fictional Person',customerContact:'080-123-4567',address:'Fictional pickup',returnLocation:'Fictional return',cameras:['instax mini 12'],startDate:'2027-01-01',endDate:'2027-01-05',pickupMethod:'Line Man / Grab',returnMethod:'Line Man / Grab',quotedAmount:null,pickupScheduledAt:'2027-01-01T10:00:00+07:00',returnScheduledAt:'2027-01-05T18:00:00+07:00'};
test('actual-style pasted customer template reaches model as natural Thai without masking',async()=>{
 const r=await parseBookingIntake(msg,{inventory,now,model:async(input,prompt)=>{
   assert.equal(input,msg);assert(!input.includes('fake-id'));
   for(const s of ['กล้อง : instax mini 12','วันที่เช่า : 1 jan - 5 jan','รูปแบบการรับกล้อง : grab','วัน / เวลาส่งคืน : 5 jan 6 pm'])assert(input.includes(s));
   assert(prompt.includes('2026-12-31'));assert(prompt.includes('literal camera-model names exactly as written'));assert(!prompt.includes('CAMERA_n'));return expected;
 }});
 assert(r.usedModel);assert.deepEqual(r.issues,[]);
 assert.equal(r.fields.customer,'Fictional Person');assert.equal(r.fields.customerContact,'080-123-4567');
 assert.equal(r.fields.address,'Fictional pickup');assert.equal(r.fields.returnLocation,'Fictional return');
 assert.equal(r.fields.camera,'Instax Mini 12');assert.equal(r.fields.startDate,'2027-01-01');assert.equal(r.fields.returnScheduledAt,'2027-01-05T18:00:00+07:00');
});
test('same explicit customer template still works on provider overload',async()=>{
 const r=await parseBookingIntake(msg,{inventory,now,model:async()=>{throw new Error('LLM HTTP 503');}});
 assert.equal(r.usedModel,false);assert.deepEqual(r.issues,[]);assert.equal(r.fields.endDate,'2027-01-05');assert.equal(r.fields.pickupScheduledAt,'2027-01-01T10:00:00+07:00');assert(r.warnings[0].includes('AI ไม่พร้อม'));
});
test('model cannot invent camera, dates, price or scheduled time',async()=>{
 const r=await parseBookingIntake(msg,{inventory,now,model:async()=>({...expected,cameras:['Instax Mini 9'],startDate:'2027-02-01',quotedAmount:900,returnScheduledAt:'2027-01-05T15:00:00+07:00'})});
 assert(!r.fields.camera);assert(!r.fields.startDate);assert(!r.fields.quotedAmount);assert(!r.fields.returnScheduledAt);assert(r.issues.length>=4);
});
