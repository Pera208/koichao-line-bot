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

test('compact Thai booking observed in LINE is accepted by matching a shared month/year',async()=>{
 const inventory=[{id:'canon',name:'Canon FTb (Manual)'}];
 const input='ลูกค้า TEST-CHATGPT (ทดสอบระบบ) ขอเช่า Canon FTb วันที่ 8-9 ม.ค. 2570 รับเองคืนเองที่ร้าน';
 const r=await parseBookingIntake(input,{inventory,now,model:async(text,prompt)=>{
  assert.equal(text,input);assert(prompt.includes('8-9 ม.ค. 2570'));return {customer:'TEST-CHATGPT',cameras:['Canon FTb'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'In person pickup'};
 }});
 assert.deepEqual(r.issues,[]);assert.equal(r.fields.camera,'Canon FTb (Manual)');assert.equal(r.fields.startDate,'2027-01-08');assert.equal(r.fields.endDate,'2027-01-09');
});
test('partial booking and missing-field follow-up retain the original literal input and return only supplied changes',async()=>{
 const partialInput='ลูกค้าชื่อแพรว ขอเช่า Instax Mini 12 วันที่ 8-10 ม.ค. รับ Grab';
 const partial=await parseBookingIntake(partialInput,{inventory,now,model:async()=>({customer:'แพรว',cameras:['Instax Mini 12'],startDate:'2027-01-08',endDate:'2027-01-10',pickupMethod:'Line Man / Grab'})});
 assert.deepEqual(partial.issues,[]);assert.equal(partial.fields.returnMethod,undefined);
 const answer=await parseBookingIntake('EMS',{inventory,now,existingFields:partial.fields,requestedFields:['returnMethod'],model:async(text,prompt)=>{
  assert.equal(text,'EMS');assert(prompt.includes('Requested fields: ["returnMethod"]'));assert(!prompt.includes('แพรว'));
  return {returnMethod:'EMS',customer:'แพรว',cameras:['Instax Mini 12'],startDate:'2027-01-08',endDate:'2027-01-10',pickupMethod:'Line Man / Grab'};
 }});
 assert.deepEqual(answer.fields,{returnMethod:'EMS'});assert.deepEqual(answer.issues,[]);
});
test('corrections support changing one field, numeric quoted amount, camera and customer name without copying other draft fields',async()=>{
 const existingFields={customer:'แพว',camera:'Instax Mini 12',startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'EMS',returnMethod:'EMS',quotedAmount:'200'};
 for(const [text,raw,wanted] of [
  ['วันคืนเป็น 10 ม.ค.',{endDate:'2027-01-10'},{endDate:'2027-01-10'}],
  ['เปลี่ยนเป็น Instax Mini 9',{camera:'Instax Mini 9'},{camera:'Instax Mini 9'}],
  ['ราคาตกลง 500 บาท',{quotedAmount:500},{quotedAmount:'500'}],
  ['รับเอง',{pickupMethod:'In person pickup'},{pickupMethod:'In person pickup'}],
  ['ชื่อลูกค้าสะกดว่าแพรว',{customer:'แพรว'},{customer:'แพรว'}],
  ['เพิ่มเบอร์โทร 080-000-0000',{customerContact:'080-000-0000'},{customerContact:'080-000-0000'}]
 ]){
  const r=await parseBookingIntake(text,{inventory,now,existingFields,model:async()=>raw});
  assert.deepEqual(r.issues,[],text);assert.deepEqual(r.fields,wanted,text);
 }
});
test('two natural handover times are independently recognized and time-only corrections use selected date',async()=>{
 const r=await parseBookingIntake('รับ 8 ม.ค. 10 โมง คืน 9 ม.ค. 6 โมงเย็น',{inventory,now,model:async()=>({startDate:'2027-01-08',endDate:'2027-01-09',pickupScheduledAt:'2027-01-08T10:00:00+07:00',returnScheduledAt:'2027-01-09T18:00:00+07:00'})});
 assert.deepEqual(r.issues,[]);assert.equal(r.fields.returnScheduledAt,'2027-01-09T18:00:00+07:00');
 const amended=await parseBookingIntake('เวลานัดรับเป็นบ่ายสอง',{inventory,now,existingFields:{startDate:'2027-01-08',endDate:'2027-01-09'},model:async()=>({pickupScheduledAt:'2027-01-08T14:00:00+07:00'})});
 assert.deepEqual(amended.issues,[]);assert.deepEqual(amended.fields,{pickupScheduledAt:'2027-01-08T14:00:00+07:00'});
});
test('model swaps, missing date evidence, ambiguous dates and per-day prices do not become writes',async()=>{
 const swap=await parseBookingIntake('รับ Grab คืน EMS',{inventory,now,model:async()=>({pickupMethod:'EMS',returnMethod:'Line Man / Grab'})});
 assert.deepEqual(swap.fields,{});assert(swap.fieldIssues.pickupMethod);assert(swap.fieldIssues.returnMethod);
 const date=await parseBookingIntake('เช่า Instax Mini 12',{inventory,now,model:async()=>({cameras:['Instax Mini 12'],startDate:'2027-01-08',endDate:'2027-01-09'})});
 assert.equal(date.fields.camera,'Instax Mini 12');assert(!date.fields.startDate);assert(!date.fields.endDate);
 const ambiguous=await parseBookingIntake('วันคืน 8 หรือ 9 ม.ค.',{inventory,now,model:async()=>({endDate:'2027-01-09'})});
 assert(!ambiguous.fields.endDate);assert(ambiguous.fieldIssues.endDate);
 const rate=await parseBookingIntake('Instax Mini 12 ราคา 175 บาท/วัน',{inventory,now,model:async()=>({cameras:['Instax Mini 12'],quotedAmount:175})});
 assert(!rate.fields.quotedAmount);
});
test('model overload on a single missing return method still accepts an explicit bare answer',async()=>{
 const r=await parseBookingIntake('EMS',{inventory,now,existingFields:{pickupMethod:'Line Man / Grab'},requestedFields:['returnMethod'],model:async()=>{throw new Error('503')}});
 assert.deepEqual(r.fields,{returnMethod:'EMS'});assert.equal(r.usedModel,false);assert.deepEqual(r.issues,[]);
});
