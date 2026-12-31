import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBookingFlow} from '../src/booking-flow.mjs';
import {createStaffState} from '../src/staff-state.mjs';
import {createMutationExecutor} from '../src/operation-executor.mjs';

const staff={type:'group',groupId:'test-group',userId:'A'};
const other={...staff,userId:'B'};
const elsewhere={...staff,groupId:'other-group'};
const scope=s=>s.type+':'+s.groupId+':'+s.userId;
const full='ลูกค้า: Fictional Test\nกล้อง: DemoCam\nวันรับ: 8/1/2570\nวันคืน: 9/1/2570\nวิธีรับ: นัดรับ\nวิธีคืน: EMS';
const incomplete=full.replace('\nวิธีคืน: EMS','');
const camera={id:'cam1',name:'DemoCam',status:'Available',condition:'Perfect',pricePerDay:100};
function setup({model,initialBookings=[]}={}){
 let timestamp=Date.parse('2027-01-05T05:00:00Z'),refNo=0,tokenNo=0;
 const inventory=[camera,{...camera,id:'cam2',name:'OtherCam',pricePerDay:175}],bookings=[...initialBookings],writes=[];
 const store={
  async listInventory(){return structuredClone(inventory);},
  async listBookings(){return structuredClone(bookings);},
  async createBooking(draft){writes.push(structuredClone(draft));const row={...draft,id:'fixture-'+writes.length,status:'Pending',paymentStatus:'Unpaid',amountPaid:null};bookings.push(row);return structuredClone(row);}
 };
 const state=createStaffState({now:()=>timestamp,tokenFactory:()=> 'fixture_token_'+(++tokenNo)});
 const flow=createBookingFlow({store,state,scope,now:()=>new Date(timestamp),refFactory:()=> 'KC-'+(++refNo),intakeModel:model});
 const executor=createMutationExecutor({store,now:()=>new Date(timestamp)});
 const advance=ms=>timestamp+=ms;
 const token=src=>state.getSession(scope(src))?.token;
 const inspect=src=>state.inspect(scope(src),token(src));
 async function confirm(src,t=token(src)){
  const pending=state.begin(scope(src),t);
  if(pending.status!=='executing')return pending;
  const result=await executor.execute(pending.operation);state.finish(scope(src),t,{ok:true,code:result.booking.ref});return result;
 }
 return {flow,state,store,writes,books:bookings,token,inspect,confirm,advance};
}
const str=x=>JSON.stringify(x);
test('initial prompt is concise, structured form is optional and does not drop selected fields',()=>{
 const h=setup();const m=h.flow.start(staff,{seed:{camera:'DemoCam',durationDays:3}});
 assert.match(m.text,/วางข้อความการจอง/);assert(!m.text.includes('ลูกค้า:'));
 assert.match(str(m),/แบบฟอร์มจอง/);
 const form=h.flow.start(staff,{structured:true});assert(form.text.includes('ลูกค้า:'));
 const session=h.state.getSession(scope(staff));assert.equal(session.fields.camera,'DemoCam');assert.equal(session.durationDays,3);
});
test('keeps partial fields, asks only for missing method, then stages and commits once',async()=>{
 const h=setup();h.flow.start(staff);
 const m=await h.flow.handleIncoming(staff,incomplete);assert.match(m.text,/ขอข้อมูลเพิ่มเติม: วิธีคืน/);assert(!m.text.includes('กรุณาระบุกล้อง'));
 assert.equal(h.state.getSession(scope(staff)).fields.customer,'Fictional Test');assert.equal(h.token(staff),undefined);assert.equal(h.writes.length,0);
 const next=await h.flow.handleIncoming(staff,'วิธีคืน: EMS');
 assert.equal(next.type,'flex');
 const draft=h.inspect(staff).draft;assert.equal(draft.returnMethod,'EMS');assert.equal(draft.customer,'Fictional Test');assert.equal(draft.quotedAmount,200);
 const t=h.token(staff);await h.confirm(staff,t);assert.equal(h.writes.length,1);assert.equal((await h.confirm(staff,t)).status,'done');
});
test('correction after a draft keeps all other values and replaces old confirmation token safely',async()=>{
 const h=setup();await h.flow.submit(staff,full);
 const initial=h.token(staff),old=h.inspect(staff);
 await h.flow.handleIncoming(staff,'วันคืน: 10/1/2570');
 const revised=h.token(staff),next=h.inspect(staff);
 assert.notEqual(initial,revised);assert.equal(h.state.begin(scope(staff),initial).status,'cancelled');
 assert.equal(next.draft.ref,old.draft.ref);assert.equal(next.draft.startDate,old.draft.startDate);assert.equal(next.draft.customer,old.draft.customer);
 assert.equal(next.draft.endDate,'2027-01-10');assert.equal(next.draft.quotedAmount,300);assert.equal(h.writes.length,0);
 await h.confirm(staff);assert.equal(h.writes.length,1);assert.equal(h.writes[0].endDate,'2027-01-10');
});
test('explicit negotiated quote remains when dates change, and can be corrected independently',async()=>{
 const h=setup();await h.flow.submit(staff,full+'\nราคา: 150');
 const first=h.inspect(staff),m=await h.flow.handleIncoming(staff,'วันคืน: 10/1/2570');
 const next=h.inspect(staff);assert.equal(first.explicitQuote,true);assert.equal(next.draft.quotedAmount,150);
 assert.match(str(m),/ยอดตกลงเดิม/);
 await h.flow.handleIncoming(staff,'ราคา: 250');assert.equal(h.inspect(staff).draft.quotedAmount,250);
});
test('invalid correction makes old token unusable and preserves valid fields until corrected',async()=>{
 const h=setup();await h.flow.submit(staff,full);const old=h.token(staff);
 const m=await h.flow.handleIncoming(staff,'วันคืน: 7/1/2570');
 assert.match(m.text,/คืนต้องไม่ก่อน/);assert.equal(h.state.begin(scope(staff),old).status,'cancelled');assert.equal(h.writes.length,0);
 assert.equal(h.state.getSession(scope(staff)).fields.customer,'Fictional Test');assert.equal(h.token(staff),undefined);
 await h.flow.handleIncoming(staff,'วันคืน: 10/1/2570');
 assert.equal(h.inspect(staff).draft.endDate,'2027-01-10');
});
test('selected duration and camera context carry into booking completion',async()=>{
 const h=setup();h.flow.start(staff,{seed:{camera:'DemoCam',durationDays:5,estimatedAmount:500}});
 const raw='ลูกค้า: Fictional Test\nวันรับ: 8/1/2570\nวิธีรับ: นัดรับ\nวิธีคืน: EMS';
 await h.flow.handleIncoming(staff,raw);const op=h.inspect(staff);
 assert.equal(op.draft.cameraIds[0],'cam1');assert.equal(op.draft.endDate,'2027-01-12');assert.equal(op.draft.quotedAmount,500);assert.equal(op.explicitQuote,false);
});
test('group and staff isolation and expiration prevent unrelated messages creating drafts',async()=>{
 const h=setup();h.flow.start(staff);
 assert.equal(await h.flow.handleIncoming(other,full),null);assert.equal(await h.flow.handleIncoming(elsewhere,full),null);
 h.flow.start(other);await h.flow.handleIncoming(other,full);
 assert.equal(h.token(staff),undefined);assert(h.token(other));assert.equal(h.writes.length,0);
 h.advance(15*60_000+1);assert.equal(await h.flow.handleIncoming(staff,full),null);assert.equal(h.state.inspect(scope(other),h.token(other)),null);
});
test('explicit cancellation invalidates a selected draft and clears its waiting context',async()=>{
 const h=setup();await h.flow.submit(staff,full);const old=h.token(staff);
 await h.flow.handleIncoming(staff,'ยกเลิก');
 assert.equal(h.state.begin(scope(staff),old).status,'cancelled');assert.equal(h.state.getSession(scope(staff)),null);
 assert.equal(await h.flow.handleIncoming(staff,full),null);assert.equal(h.writes.length,0);
});
test('booking overlap is reported before confirmation and partial fields survive choosing new dates',async()=>{
 const h=setup({initialBookings:[{id:'occupied',ref:'KC-occupied',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',status:'Pending'}]});
 const m=await h.flow.submit(staff,full);
 assert.match(m.text,/ช่วงที่จองแล้ว/);assert.equal(h.token(staff),undefined);assert.equal(h.writes.length,0);
 await h.flow.handleIncoming(staff,'วันรับ: 10/1/2570\nวันคืน: 11/1/2570');
 assert.equal(h.inspect(staff).draft.startDate,'2027-01-10');
});
test('a slower model completion cannot overwrite a deliberately superseded context',async()=>{
 let resolveModel,started;
 const entered=new Promise(resolve=>{started=resolve;});
 const h=setup({model:async()=>{started();return new Promise(resolve=>{resolveModel=resolve;});}});
 h.flow.start(staff);const work=h.flow.handleIncoming(staff,'ลูกค้า Fictional Test ขอเช่า DemoCam วันที่ 8-9 ม.ค. 2570 รับเองคืน EMS');
 await entered;
 h.flow.start(staff,{seed:{camera:'OtherCam'}});
 resolveModel({customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'EMS'});
 assert.equal(await work,null);assert.equal(h.state.getSession(scope(staff)).fields.camera,'OtherCam');assert.equal(h.writes.length,0);
});
test('repeating the identical pasted message does not call extraction or replace a live token',async()=>{
 let calls=0;
 const h=setup({model:async()=>{
  calls++;return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'EMS'};
 }});
 // Canonical form invokes the configured model on the initial paste.
 await h.flow.submit(staff,full);const first=h.token(staff);assert(first);assert.equal(calls,1);
 assert.equal(await h.flow.handleIncoming(staff,full),null);assert.equal(h.token(staff),first);assert.equal(calls,1);
});
test('a natural correction marks the exact old token processing until extraction resolves',async()=>{
 let resolveModel,signal;
 const entered=new Promise(resolve=>{signal=resolve;});
 const h=setup({model:async(input)=>{
  if(input===full)return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'EMS'};
  signal();return new Promise(resolve=>{resolveModel=resolve;});
 }});
 await h.flow.submit(staff,full);const original=h.token(staff);
 const work=h.flow.handleIncoming(staff,'เปลี่ยนวันคืนเป็น 10 มกราคม 2570');
 await entered;
 const processing=h.state.getSession(scope(staff));assert.equal(processing.token,original);assert.equal(processing.processing,true);
 const busy=await h.flow.handleIncoming(staff,'ราคาตกลง 400 บาท');assert.match(busy.text,/กำลังอ่านข้อความ/);
 resolveModel({endDate:'2027-01-10'});
 await work;
 assert.equal(h.state.getSession(scope(staff)).processing,undefined);assert.notEqual(h.token(staff),original);assert.equal(h.inspect(staff).draft.endDate,'2027-01-10');assert.equal(h.writes.length,0);
});
test('natural-language compact range plus missing method uses only the next answer and previously collected context',async()=>{
 const first='ลูกค้า Fictional Test ขอเช่า DemoCam วันที่ 8-9 ม.ค. 2570 รับ Grab';
 const h=setup({model:async(input,prompt)=>{
  if(input===first)return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'Line Man / Grab'};
  assert.equal(input,'คืน EMS');assert(prompt.includes('returnMethod'));assert(prompt.includes('2027-01-08'));assert(!prompt.includes('Fictional Test'));
  return {returnMethod:'EMS'};
 }});
 h.flow.start(staff);
 const m=await h.flow.handleIncoming(staff,first);
 assert.match(m.text,/ขอข้อมูลเพิ่มเติม: วิธีคืน/);assert(!m.text.includes('วันรับ:'));
 const review=await h.flow.handleIncoming(staff,'คืน EMS');assert.equal(review.type,'flex');
 assert.equal(h.inspect(staff).draft.startDate,'2027-01-08');assert.equal(h.inspect(staff).draft.endDate,'2027-01-09');assert.equal(h.inspect(staff).draft.returnMethod,'EMS');
});
test('bare answer to single missing method still works when AI is unavailable',async()=>{
 const h=setup();h.flow.start(staff);await h.flow.handleIncoming(staff,incomplete);
 const card=await h.flow.handleIncoming(staff,'EMS');assert.equal(card.type,'flex');assert.equal(h.inspect(staff).draft.returnMethod,'EMS');
});
test('unrelated chat from same staff with an active valid draft does not cancel it or reply',async()=>{
 const h=setup({model:async(input)=>{
  if(input===full)return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'EMS'};
  return {};
 }});
 await h.flow.submit(staff,full);const first=h.token(staff);
 assert.equal(await h.flow.handleIncoming(staff,'โอเค ขอบคุณนะ'),null);assert.equal(h.token(staff),first);assert(h.inspect(staff));
 assert.equal(h.state.getSession(scope(staff)).processing,false);
});
test('quote context displays previous estimate but never mistakes it for an explicit negotiated price',async()=>{
 const h=setup();const intro=h.flow.start(staff,{seed:{camera:'DemoCam',startDate:'2027-01-08',endDate:'2027-01-09',estimatedAmount:150}});
 assert.match(intro.text,/฿150/);
 const card=await h.flow.handleIncoming(staff,'ลูกค้า: Fictional Test\nวิธีรับ: นัดรับ\nวิธีคืน: EMS');
 assert.equal(h.inspect(staff).draft.quotedAmount,200);assert.equal(h.inspect(staff).explicitQuote,false);
 assert.match(str(card),/หน้าคำนวณ/);assert.match(str(card),/฿150 → ฿200/);
});
test('opening structured fallback in a partial booking shows only requested fields',async()=>{
 const h=setup();await h.flow.submit(staff,incomplete);
 const form=h.flow.start(staff,{structured:true});
 assert.match(form.text,/วิธีคืน:/);assert(!form.text.includes('ลูกค้า:'));
 await h.flow.handleIncoming(staff,'วิธีคืน: EMS');assert.equal(h.inspect(staff).draft.customer,'Fictional Test');
});
test('booking form does not inherit an unrelated existing mutation draft token',async()=>{
 const h=setup();
 const previous=h.state.stage(scope(staff),{kind:'edit',bookingId:'fixture-booking',patch:{quotedAmount:123}});
 h.state.setSession(scope(staff),{purpose:'mutation-edit-price',token:previous.token,bookingId:'fixture-booking'});
 h.flow.start(staff,{structured:true});
 assert.equal(h.state.getSession(scope(staff)).purpose,'booking-input');assert.equal(h.token(staff),undefined);
 const review=await h.flow.handleIncoming(staff,full);assert.equal(review.type,'flex');
 assert.notEqual(h.token(staff),previous.token);assert.equal(h.state.inspect(scope(staff),previous.token).kind,'edit');assert.equal(h.inspect(staff).kind,'create');
});
test('seeded price/date context prompts only for genuinely missing information',()=>{
 const h=setup();const prompt=h.flow.start(staff,{seed:{camera:'DemoCam',startDate:'2027-01-08',endDate:'2027-01-09',estimatedAmount:200}});
 assert.match(prompt.text,/ขอข้อมูลเพิ่มเติม: ชื่อลูกค้า, วิธีรับ, วิธีคืน/);
 assert.deepEqual(h.state.getSession(scope(staff)).requestedFields,['customer','pickupMethod','returnMethod']);
 h.flow.start(other,{seed:{camera:'DemoCam',durationDays:5}});
 assert.deepEqual(h.state.getSession(scope(other)).requestedFields,['customer','startDate','pickupMethod','returnMethod']);
});
