import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBookingIntake} from '../src/booking-intake.mjs';
const now=new Date('2026-12-31T14:00:00Z'),inventory=[{name:'Instax Mini 12',id:'fake-id'},{name:'Instax Mini 9',id:'fake-id-2'}];
const msg='ฟอร์มรายละเอียดการเช่ากล้อง\nรบกวนลูกค้ากรอกข้อมูลให้ครบ\nชื่อ : Fictional Person\nเบอร์โทร : 080-123-4567\nกล้อง : instax mini 12\nวันที่เช่า : 1 jan - 5 jan\nรูปแบบการรับกล้อง : grab\nวัน / เวลารับกล้อง : 1 jan 10 am\nที่อยู่จัดส่ง / สถานที่นัดรับ : Fictional pickup\nรูปแบบการคืนร้าน : grab\nวัน / เวลาส่งคืน : 5 jan 6 pm\nสถานที่นัดคืน ( สำหรับลูกค้านัดรับ ) : Fictional return';
const expected={customer:'Fictional Person',customerContact:'080-123-4567',address:'Fictional pickup',returnLocation:'Fictional return',cameras:['instax mini 12'],startDate:'2027-01-01',endDate:'2027-01-05',pickupMethod:'LM / Grab / Flash',returnMethod:'LM / Grab / Flash',quotedAmount:null,pickupScheduledAt:'2027-01-01T10:00:00+07:00',returnScheduledAt:'2027-01-05T18:00:00+07:00'};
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
 const partial=await parseBookingIntake(partialInput,{inventory,now,model:async()=>({customer:'แพรว',cameras:['Instax Mini 12'],startDate:'2027-01-08',endDate:'2027-01-10',pickupMethod:'LM / Grab / Flash'})});
 assert.deepEqual(partial.issues,[]);assert.equal(partial.fields.returnMethod,undefined);
 const answer=await parseBookingIntake('EMS',{inventory,now,existingFields:partial.fields,requestedFields:['returnMethod'],model:async(text,prompt)=>{
  assert.equal(text,'EMS');assert(prompt.includes('Requested fields: ["returnMethod"]'));assert(!prompt.includes('แพรว'));
  return {returnMethod:'EMS',customer:'แพรว',cameras:['Instax Mini 12'],startDate:'2027-01-08',endDate:'2027-01-10',pickupMethod:'LM / Grab / Flash'};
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
 const swap=await parseBookingIntake('รับ Grab คืน EMS',{inventory,now,model:async()=>({pickupMethod:'EMS',returnMethod:'LM / Grab / Flash'})});
 assert.deepEqual(swap.fields,{});assert(swap.fieldIssues.pickupMethod);assert(swap.fieldIssues.returnMethod);
 const date=await parseBookingIntake('เช่า Instax Mini 12',{inventory,now,model:async()=>({cameras:['Instax Mini 12'],startDate:'2027-01-08',endDate:'2027-01-09'})});
 assert.equal(date.fields.camera,'Instax Mini 12');assert(!date.fields.startDate);assert(!date.fields.endDate);
 const ambiguous=await parseBookingIntake('วันคืน 8 หรือ 9 ม.ค.',{inventory,now,model:async()=>({endDate:'2027-01-09'})});
 assert(!ambiguous.fields.endDate);assert(ambiguous.fieldIssues.endDate);
 const rate=await parseBookingIntake('Instax Mini 12 ราคา 175 บาท/วัน',{inventory,now,model:async()=>({cameras:['Instax Mini 12'],quotedAmount:175})});
 assert(!rate.fields.quotedAmount);
});
test('model overload on a single missing return method still accepts an explicit bare answer',async()=>{
 const r=await parseBookingIntake('EMS',{inventory,now,existingFields:{pickupMethod:'LM / Grab / Flash'},requestedFields:['returnMethod'],model:async()=>{throw new Error('503')}});
 assert.deepEqual(r.fields,{returnMethod:'EMS'});assert.equal(r.usedModel,false);assert.deepEqual(r.issues,[]);
});

test('exact contextual replies avoid AI calls, including optional selected time and partial date',async()=>{
 const existingFields={camera:'Instax Mini 12',startDate:'2027-01-31',endDate:'2027-02-02'};
 let calls=0;
 for(const [text,requestedFields,wanted] of [
  ['คืนเองที่ร้าน',['returnMethod'],{returnMethod:'In person pickup'}],
  ['Grab',['pickupMethod'],{pickupMethod:'LM / Grab / Flash'}],
  ['Flash Express',['returnMethod'],{returnMethod:'LM / Grab / Flash'}],
  ['แฟลช',['pickupMethod'],{pickupMethod:'LM / Grab / Flash'}],
  ['วิธีคืน: EMS',['customer','returnMethod'],{returnMethod:'EMS'}],
  ['6',['endDate'],{endDate:'2027-02-06'}],
  ['500 บาท',['quotedAmount'],{quotedAmount:'500'}],
  ['14:30',['pickupScheduledAt'],{pickupScheduledAt:'2027-01-31T14:30:00+07:00'}],
  ['Instax Mini 9',['camera'],{camera:'Instax Mini 9'}]
 ]){
  const result=await parseBookingIntake(text,{inventory,now,existingFields,requestedFields,model:async()=>{calls++;throw Error('unexpected');}});
  assert.deepEqual(result.fields,wanted,text);
  assert.deepEqual(result.issues,[],text);assert.deepEqual(result.warnings,[],text);
  assert(result.handledLocally,text);assert.equal(result.providerUnavailable,false,text);assert.equal(result.usedModel,false,text);
 }
 assert.equal(calls,0);
});
test('compound natural corrections still reach LLM raw and preserve other selected fields',async()=>{
 const existingFields={camera:'Instax Mini 12',startDate:'2027-01-31',endDate:'2027-02-02',quotedAmount:'250',pickupMethod:'EMS',returnMethod:'EMS'};
 const input='จริงๆ คืนวันที่ 6 รับเองแต่คืนผ่าน Grab';
 let calls=0;
 const result=await parseBookingIntake(input,{inventory,now,existingFields,requestedFields:['endDate'],model:async(text,prompt)=>{
  calls++;assert.equal(text,input);assert(prompt.includes('selected endpoint'));
  return {endDate:'2027-02-06',pickupMethod:'In person pickup',returnMethod:'LM / Grab / Flash'};
 }});
 assert.equal(calls,1);assert(result.usedModel);assert.deepEqual(result.issues,[]);
 assert.deepEqual(result.fields,{endDate:'2027-02-06',pickupMethod:'In person pickup',returnMethod:'LM / Grab / Flash'});
});
test('valid pickup or return date is retained when the other endpoint is invalid or ambiguous',async()=>{
 const invalid=await parseBookingIntake('รับ 8 ม.ค. คืน 32 ม.ค.',{inventory,now,model:async()=>({startDate:'2027-01-08',endDate:'2027-02-01'})});
 assert.deepEqual(invalid.fields,{startDate:'2027-01-08'});assert(invalid.fieldIssues.endDate);assert(!invalid.fieldIssues.startDate);
 const ambiguous=await parseBookingIntake('รับ 8 หรือ 9 ม.ค. คืน 10 ม.ค.',{inventory,now,model:async()=>({startDate:'2027-01-09',endDate:'2027-01-10'})});
 assert.deepEqual(ambiguous.fields,{endDate:'2027-01-10'});assert(ambiguous.fieldIssues.startDate);assert(!ambiguous.fieldIssues.endDate);
 const unassigned=await parseBookingIntake('เช่า 8 หรือ 9 ม.ค. รับ Grab คืน EMS',{inventory,now,model:async()=>({startDate:'2027-01-09',endDate:'2027-01-09',pickupMethod:'LM / Grab / Flash',returnMethod:'EMS'})});
 assert(!unassigned.fields.startDate);assert(!unassigned.fields.endDate);assert.equal(unassigned.fields.returnMethod,'EMS');
});
test('Bangkok midnight date reference resolves Today and Tomorrow without UTC day drift',async()=>{
 const model=async(text,prompt)=>{
  assert(prompt.includes('Bangkok today: 2027-01-01'));
  return {startDate:'2027-01-01',endDate:'2027-01-02'};
 };
 const result=await parseBookingIntake('รับวันนี้ คืนพรุ่งนี้',{inventory,now:new Date('2026-12-31T17:00:00Z'),model});
 assert.deepEqual(result.fields,{startDate:'2027-01-01',endDate:'2027-01-02'});assert.deepEqual(result.issues,[]);
});
test('model failure is explicit and partial prior data is not copied or invalidated',async()=>{
 const existingFields={customer:'แพรว',camera:'Instax Mini 12',startDate:'2027-01-08'};
 const result=await parseBookingIntake('รับเองแต่คืนผ่าน Grab',{inventory,now,existingFields,model:async()=>{throw new Error('429')}});
 assert(result.providerUnavailable);assert.equal(result.usedModel,false);assert.deepEqual(result.fields,{});
 assert(result.issues.length);assert(result.warnings.some(w=>w.includes('AI ไม่พร้อม')));
});

test('exact paired dates and common selected-field correction avoid provider; incomplete alternatives do not guess',async()=>{
 let calls=0;
 const existingFields={camera:'Instax Mini 12',startDate:'2027-01-08',endDate:'2027-01-09',quotedAmount:'200'};
 const model=async()=>{calls++;throw Error('unnecessary provider');};
 const pair=await parseBookingIntake('8–9 ม.ค. 2570',{inventory,now,existingFields:{camera:'Instax Mini 12'},requestedFields:['startDate','endDate'],model});
 assert.deepEqual(pair.fields,{startDate:'2027-01-08',endDate:'2027-01-09'});assert(pair.handledLocally);
 for(const [input,expected] of [['เลื่อนวันคืนเป็น 10 ม.ค.',{endDate:'2027-01-10'}],['เปลี่ยนเป็น Instax Mini 9',{camera:'Instax Mini 9'}],['ราคาตกลง 500 บาท',{quotedAmount:'500'}],['ลูกค้า: Fictional Person',{customer:'Fictional Person'}]]){
  const r=await parseBookingIntake(input,{inventory,now,existingFields,model});
  assert.deepEqual(r.fields,expected,input);assert(r.handledLocally,input);assert.deepEqual(r.issues,[],input);
 }
 assert.equal(calls,0);
});
test('single-field follow-up answers with Thai polite suffixes stay local without calling model',async()=>{
 let calls=0;
 const model=async()=>{calls++;throw new Error('must stay local');};
 const pickup=await parseBookingIntake('รับเองครับ',{inventory,now,requestedFields:['pickupMethod'],model});
 assert.equal(pickup.handledLocally,true);assert.equal(pickup.fields.pickupMethod,'In person pickup');
 const price=await parseBookingIntake('500 บาทค่ะ',{inventory,now,requestedFields:['quotedAmount'],model});
 assert.equal(price.handledLocally,true);assert.equal(price.fields.quotedAmount,'500');
 const ret=await parseBookingIntake('EMS นะคะ',{inventory,now,requestedFields:['returnMethod'],model});
 assert.equal(ret.handledLocally,true);assert.equal(ret.fields.returnMethod,'EMS');
 assert.equal(calls,0);
});

test('Koichao customer booking form with แมส, house number 39/7, single rental day and bare handover days parses cleanly',async()=>{
 const inv=[{id:'c1',name:'Canon Powershot A2300'},{id:'c2',name:'Samsung DV 300F'}];
 const form=`🔖 ฟอร์มรายละเอียดการเช่ากล้อง
˖ ࣪  รบกวนลูกค้ากรอกข้อมูลให้ครบถ้วน และตรวจสอบข้อมูลให้ถูกต้องก่อนส่งนะคะ ( ˆ͈̑꒳ˆ͈̑ )੭♡

ชื่อ : Phatchamon S.
เบอร์โทร : 0631420111
กล้อง : Canon Powershot A2300
วันที่เช่า : 31 Dec 2026
รูปแบบการรับกล้อง : แมส
วัน / เวลารับกล้อง : 30 เวลา 17:00
ที่อยู่จัดส่ง / สถานที่นัดรับ : 39/7 รามคำแหง99 แขวงหัวหมาก เขตบางกะปิ กรุงเทพ 10240
รูปแบบการคืนร้าน : แมส
วัน / เวลาส่งคืน : 1 เวลา 13:00`;
 const r=await parseBookingIntake(form,{inventory:inv,now:new Date('2026-12-28T10:00:00+07:00'),model:async()=>({
  customer:'Phatchamon S.',customerContact:'0631420111',cameras:['Canon Powershot A2300'],
  startDate:'2026-12-31',endDate:'2026-12-31',pickupMethod:'LM / Grab / Flash',returnMethod:'LM / Grab / Flash',
  address:'39/7 รามคำแหง99 แขวงหัวหมาก เขตบางกะปิ กรุงเทพ 10240',
  pickupScheduledAt:'2026-12-30T17:00:00+07:00',returnScheduledAt:'2027-01-01T13:00:00+07:00'
 })});
 assert.deepEqual(r.fieldIssues,{});
 assert.equal(r.fields.startDate,'2026-12-31');
 assert.equal(r.fields.endDate,'2026-12-31');
 assert.equal(r.fields.pickupMethod,'LM / Grab / Flash');
 assert.equal(r.fields.returnMethod,'LM / Grab / Flash');
 assert.equal(r.fields.pickupScheduledAt,'2026-12-30T17:00:00+07:00');
 assert.equal(r.fields.returnScheduledAt,'2027-01-01T13:00:00+07:00');
 const fb=await parseBookingIntake(form,{inventory:inv,now:new Date('2026-12-28T10:00:00+07:00')});
 assert.deepEqual(fb.fieldIssues,{});
 assert.equal(fb.fields.pickupScheduledAt,'2026-12-30T17:00:00+07:00');
 assert.equal(fb.fields.returnScheduledAt,'2027-01-01T13:00:00+07:00');
 const bare=await parseBookingIntake('ชื่อ บั้ม คืน 30',{inventory:inv,now:new Date('2027-01-01T22:35:00+07:00'),existingFields:{camera:'Samsung DV 300F',startDate:'2027-01-01'},requestedFields:['customer','endDate','pickupMethod','returnMethod'],model:async()=>({customer:'บั้ม',endDate:'2027-01-30'})});
 assert.deepEqual(bare.fieldIssues,{});
 assert.equal(bare.fields.customer,'บั้ม');
 assert.equal(bare.fields.endDate,'2027-01-30');
});

test('customer form with minor model typo (Nikon Coolpix 2600), dot time (18.00), and student promo parses cleanly',async()=>{
 const inv=[{id:'s2600',name:'Nikon Coolpix s2600'},{id:'s6',name:'Nikon Coolpix s6'}];
 const form=`🔖 ฟอร์มรายละเอียดการเช่ากล้อง
˖ ࣪ รบกวนลูกค้ากรอกข้อมูลให้ครบถ้วน และตรวจสอบข้อมูลให้ถูกต้องก่อนส่งนะคะ ( ˆ͈̑꒳ˆ͈̑ )੭♡

ชื่อ : ธนพร
เบอร์โทร : 0893519466
กล้อง : Nikon Coolpix 2600
วันที่เช่า : 1-5 ก.พ.
รูปแบบการรับกล้อง : แมส
วัน / เวลารับกล้อง : 31 ม.ค. 17:00
ที่อยู่จัดส่ง / สถานที่นัดรับ : 575 ซ.ลาดพร้าว107 แยก23 แขวงคลองจั่น เขตบางกะปิ กรุงเทพ
รูปแบบการคืนร้าน : แมส
วัน / เวลาส่งคืน : 5 ก.พ. 18.00
ใช้โปรโมชั่นนักเรียน ลด 10%`;
 const r=await parseBookingIntake(form,{inventory:inv,now:new Date('2027-01-02T20:42:00+07:00'),model:async()=>({
  customer:'ธนพร',customerContact:'0893519466',cameras:['Nikon Coolpix s2600'],
  startDate:'2027-02-01',endDate:'2027-02-05',pickupMethod:'LM / Grab / Flash',returnMethod:'LM / Grab / Flash',
  address:'575 ซ.ลาดพร้าว107 แยก23 แขวงคลองจั่น เขตบางกะปิ กรุงเทพ',
  pickupScheduledAt:'2027-01-31T17:00:00+07:00',returnScheduledAt:'2027-02-05T18:00:00+07:00',
  basePromo:'Student 10%'
 })});
 assert.deepEqual(r.fieldIssues,{});
 assert.equal(r.fields.camera,'Nikon Coolpix s2600');
 assert.equal(r.fields.startDate,'2027-02-01');
 assert.equal(r.fields.endDate,'2027-02-05');
 assert.equal(r.fields.pickupScheduledAt,'2027-01-31T17:00:00+07:00');
 assert.equal(r.fields.returnScheduledAt,'2027-02-05T18:00:00+07:00');
 assert.equal(r.fields.basePromo,'Student 10%');
});
