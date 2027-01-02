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
 const inventory=[{...camera},{...camera,id:'cam2',name:'OtherCam',pricePerDay:175}],bookings=[...initialBookings],writes=[];
 const store={
  async listInventory(){return structuredClone(inventory);},
  async listBookings(){return structuredClone(bookings);},
  async createBooking(draft){writes.push(structuredClone(draft));const row={...draft,id:'fixture-'+writes.length,status:'Pending',paymentStatus:null,amountPaid:null};bookings.push(row);return structuredClone(row);}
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
 return {flow,state,store,inventory,writes,books:bookings,token,inspect,confirm,advance};
}
const str=x=>JSON.stringify(x);
const visible=x=>x?.type==='text'?x.text:JSON.stringify(x?.contents??{});
test('initial prompt is concise, structured form is optional and does not drop selected fields',()=>{
 const h=setup();const m=h.flow.start(staff,{seed:{camera:'DemoCam',durationDays:3}});
 assert.match(visible(m),/วางข้อความการจอง/);assert(!visible(m).includes('ลูกค้า: \nกล้อง:'));
 assert.match(str(m),/แบบฟอร์มจอง/);
 const form=h.flow.start(staff,{structured:true});assert(form.text.includes('ลูกค้า:'));
 const session=h.state.getSession(scope(staff));assert.equal(session.fields.camera,'DemoCam');assert.equal(session.durationDays,3);
});
test('keeps partial fields, asks only for missing method, then stages and commits once',async()=>{
 const h=setup();h.flow.start(staff);
 const m=await h.flow.handleIncoming(staff,incomplete);assert.match(visible(m),/ขอข้อมูลเพิ่มเติม: วิธีคืน/);assert(!visible(m).includes('กรุณาระบุกล้อง'));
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
 assert.match(str(m),/ราคาที่ตั้งไว้เองยังไม่เปลี่ยน/);
 await h.flow.handleIncoming(staff,'ราคา: 250');assert.equal(h.inspect(staff).draft.quotedAmount,250);
});
test('invalid correction makes old token unusable and preserves valid fields until corrected',async()=>{
 const h=setup();await h.flow.submit(staff,full);const old=h.token(staff);
 const m=await h.flow.handleIncoming(staff,'วันคืน: 7/1/2570');
 assert.match(visible(m),/คืนต้องไม่ก่อน/);assert.equal(h.state.begin(scope(staff),old).status,'cancelled');assert.equal(h.writes.length,0);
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
 assert.match(visible(m),/ช่วงที่จองแล้ว/);assert.equal(h.token(staff),undefined);assert.equal(h.writes.length,0);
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
 // Free-form paste invokes the configured model, repeated identical input does not.
 const prose='Fictional Test ขอเช่า DemoCam 8-9 ม.ค. 2570 รับเองคืน EMS';
 await h.flow.submit(staff,prose);const first=h.token(staff);assert(first);assert.equal(calls,1);
 assert.equal(await h.flow.handleIncoming(staff,prose),null);assert.equal(h.token(staff),first);assert.equal(calls,1);
});
test('a natural correction marks the exact old token processing until extraction resolves',async()=>{
 let resolveModel,signal;
 const entered=new Promise(resolve=>{signal=resolve;});
 const h=setup({model:async(input)=>{
  if(input===full)return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'EMS'};
  signal();return new Promise(resolve=>{resolveModel=resolve;});
 }});
 await h.flow.submit(staff,full);const original=h.token(staff);
 const work=h.flow.handleIncoming(staff,'เปลี่ยนวันคืนเป็น 10 มกราคม 2570 และราคาที่ตกลง 350 บาท');
 await entered;
 const processing=h.state.getSession(scope(staff));assert.equal(processing.token,original);assert.equal(processing.processing,true);
 const busy=await h.flow.handleIncoming(staff,'ราคาตกลง 400 บาท');assert.match(busy.text,/กำลังอ่านข้อความ/);
 resolveModel({endDate:'2027-01-10',quotedAmount:350});
 await work;
 assert.equal(h.state.getSession(scope(staff)).processing,undefined);assert.notEqual(h.token(staff),original);assert.equal(h.inspect(staff).draft.endDate,'2027-01-10');assert.equal(h.writes.length,0);
});
test('natural-language compact range plus missing method uses only the next answer and previously collected context',async()=>{
 const first='ลูกค้า Fictional Test ขอเช่า DemoCam วันที่ 8-9 ม.ค. 2570 รับ Grab';
 const h=setup({model:async(input,prompt)=>{
  if(input===first)return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'LM / Grab / Flash'};
  assert.equal(input,'คืน EMS');assert(prompt.includes('returnMethod'));assert(prompt.includes('2027-01-08'));assert(!prompt.includes('Fictional Test'));
  return {returnMethod:'EMS'};
 }});
 h.flow.start(staff);
 const m=await h.flow.handleIncoming(staff,first);
 assert.match(visible(m),/ขอข้อมูลเพิ่มเติม: วิธีคืน/);assert(!visible(m).includes('วันรับ:'));
 const review=await h.flow.handleIncoming(staff,'คืน EMS');assert.equal(review.type,'flex');
 assert.equal(h.inspect(staff).draft.startDate,'2027-01-08');assert.equal(h.inspect(staff).draft.endDate,'2027-01-09');assert.equal(h.inspect(staff).draft.returnMethod,'EMS');
});
test('bare answer to single missing method still works when AI is unavailable',async()=>{
 const h=setup();h.flow.start(staff);await h.flow.handleIncoming(staff,incomplete);
 const card=await h.flow.handleIncoming(staff,'EMS');assert.equal(card.type,'flex');assert.equal(h.inspect(staff).draft.returnMethod,'EMS');
});
test('explicit but unrecognized correction preserves active valid draft and offers recovery',async()=>{
 const h=setup({model:async(input)=>{
  if(input===full)return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup',returnMethod:'EMS'};
  return {};
 }});
 await h.flow.submit(staff,full);const first=h.token(staff);
 assert.match(visible(await h.flow.handleIncoming(staff,'โอเค ขอบคุณนะ')),/ร่างเดิมยังอยู่/);assert.equal(h.token(staff),first);assert(h.inspect(staff));
 assert.equal(h.state.getSession(scope(staff)).processing,false);
});
test('quote context displays previous estimate but never mistakes it for an explicit negotiated price',async()=>{
 const h=setup();const intro=h.flow.start(staff,{seed:{camera:'DemoCam',startDate:'2027-01-08',endDate:'2027-01-09',estimatedAmount:150}});
 assert.match(visible(intro),/฿150/);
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
 assert.match(visible(prompt),/ขอข้อมูลเพิ่มเติม: ชื่อลูกค้า, วิธีรับ, วิธีคืน/);
 assert.deepEqual(h.state.getSession(scope(staff)).requestedFields,['customer','pickupMethod','returnMethod']);
 h.flow.start(other,{seed:{camera:'DemoCam',durationDays:5}});
 assert.deepEqual(h.state.getSession(scope(other)).requestedFields,['customer','startDate','pickupMethod','returnMethod']);
});

function chooseButton(card,label){
 const item=card.quickReply.items.find(x=>x.action.label===label);
 assert(item,'missing button '+label);
 const q=new URLSearchParams(item.action.data);
 assert.equal(q.get('action'),'booking-choice');
 return q.get('input');
}
test('missing logistics has contextual button without invoking extraction, stale button rejected',async()=>{
 let calls=0;
 const h=setup({model:async()=>{calls++;return {customer:'Fictional Test',cameras:['DemoCam'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'In person pickup'};}});
 const partial=await h.flow.submit(staff,incomplete);
 assert.match(visible(partial),/สร้างการจอง/);assert.match(visible(partial),/Fictional Test/);assert.match(visible(partial),/฿200/);
 const input=chooseButton(partial,'EMS');assert.equal(calls,0);
 assert.match((await h.flow.choose(other,input)).text,/หมดอายุ/);assert.equal(h.writes.length,0);
 const card=await h.flow.choose(staff,input);assert.equal(card.type,'flex');
 assert.equal(calls,0);assert.equal(h.inspect(staff).draft.returnMethod,'EMS');
 assert.match((await h.flow.choose(staff,input)).text,/หมดอายุ/);assert.equal(calls,0);
 assert.equal(h.writes.length,0);
});
test('seeded handoff shows contextual pickup then return choices, preserving quote and customer',async()=>{
 const h=setup();
 const intro=h.flow.start(staff,{seed:{camera:'DemoCam',startDate:'2027-01-08',endDate:'2027-01-09',estimatedAmount:200}});
 const pickup=chooseButton(intro,'รับเอง');
 const partial=await h.flow.choose(staff,pickup);
 assert.equal(h.state.getSession(scope(staff)).fields.pickupMethod,'In person pickup');
 const returnChoice=chooseButton(partial,'EMS');
 await h.flow.choose(staff,returnChoice);
 await h.flow.handleIncoming(staff,'ลูกค้า: Fictional Test');
 assert.equal(h.inspect(staff).draft.cameraIds[0],'cam1');assert.equal(h.inspect(staff).draft.quotedAmount,200);
 assert.equal(h.inspect(staff).explicitQuote,false);assert.equal(h.writes.length,0);
});
test('opening booking command resumes partial fields; old choice invalidated after re-render, no duplicate draft',async()=>{
 const h=setup();
 const initial=await h.flow.submit(staff,incomplete);
 const oldChoice=chooseButton(initial,'EMS');
 const resumed=await h.flow.start(staff);
 assert.match(visible(resumed),/Fictional Test/);
 assert.match((await h.flow.choose(staff,oldChoice)).text,/หมดอายุ/);
 const revised=await h.flow.choose(staff,chooseButton(resumed,'EMS'));
 assert.equal(revised.type,'flex');const first=h.token(staff);
 const review=await h.flow.resume(staff);assert.equal(review.type,'flex');assert.equal(h.token(staff),first);
 await h.confirm(staff);assert.equal(h.writes.length,1);
 assert.match((await h.flow.resume(staff)).text,/หมดอายุ/);assert.equal(h.writes.length,1);
});
test('seeded context deliberately replaces old draft token and new options bind to current camera',async()=>{
 const h=setup();await h.flow.submit(staff,full);const token=h.token(staff);
 h.flow.start(staff,{seed:{camera:'OtherCam',startDate:'2027-01-08',endDate:'2027-01-09',estimatedAmount:350}});
 assert.equal(h.state.begin(scope(staff),token).status,'cancelled');
 assert.equal(h.state.getSession(scope(staff)).fields.camera,'OtherCam');
 assert.equal(h.writes.length,0);
});

test('when selected camera conflicts, alternative camera choice preserves customer and dates',async()=>{
 const h=setup({initialBookings:[{id:'occupied',ref:'KC-occupied',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',status:'Pending'}]});
 const partial=await h.flow.submit(staff,full);
 assert.match(visible(partial),/เปลี่ยนช่วงเช่าหรือเลือกกล้องอื่น/);
 const card=await h.flow.choose(staff,chooseButton(partial,'OtherCam'));
 assert.equal(card.type,'flex');assert.equal(h.inspect(staff).draft.customer,'Fictional Test');
 assert.equal(h.inspect(staff).draft.startDate,'2027-01-08');assert.equal(h.inspect(staff).draft.quotedAmount,350);
});
test('structured correction with day-only date anchors to original selected month',async()=>{
 const h=setup();
 await h.flow.submit(staff,full.replace('8/1/2570','8/2/2570').replace('9/1/2570','9/2/2570'));
 await h.flow.handleIncoming(staff,'วันคืน: 10');
 assert.equal(h.inspect(staff).draft.endDate,'2027-02-10');
});

test('both group and DM clarification explain explicit input routing',async()=>{
 const h=setup();const groupDraft=await h.flow.submit(staff,incomplete);
 assert.equal(groupDraft.type,'flex');assert(!Object.hasOwn(groupDraft,'text'));
 assert.match(visible(groupDraft),/ส่ง: วิธีคืน: EMS/);
 assert.doesNotMatch(visible(groupDraft),/Reply\/@mention/);
 assert(groupDraft.quickReply.items.length<=5);
 const dm={type:'user',userId:'A'};
 const direct=await h.flow.submit(dm,incomplete);assert.equal(direct.type,'flex');
 assert.match(visible(direct),/ส่ง: วิธีคืน: EMS/);
 const initial=h.flow.start({type:'group',groupId:'new-group',userId:'A'});
 assert.equal(initial.type,'flex');assert.match(visible(initial),/วางข้อความการจอง/);assert.doesNotMatch(visible(initial),/#ส่งข้อความ/);
 assert.match(visible(initial),/แบบฟอร์มจอง/);assert.match(visible(initial),/ยกเลิกร่าง/);
});

test('explicit structured intake and correction need no model; optional appointment time is deterministic',async()=>{
 const h=setup({model:async()=>{throw Error('should not call provider');}});
 const card=await h.flow.submit(staff,full+'\nราคา: 500\nเวลานัดรับ: 14:30\nเวลานัดคืน: 15:00');
 assert.equal(card.type,'flex');assert.equal(h.inspect(staff).draft.quotedAmount,500);
 assert.equal(h.inspect(staff).draft.pickupScheduledAt,'2027-01-08T14:30:00+07:00');
 const result=await h.flow.handleIncoming(staff,'วันคืน: 10 ม.ค.');
 assert.equal(result.type,'flex');assert.equal(h.inspect(staff).draft.quotedAmount,500);assert.equal(h.inspect(staff).draft.endDate,'2027-01-10');assert.equal(h.inspect(staff).draft.returnScheduledAt,undefined);
 await h.confirm(staff);assert.equal(h.writes.length,1);
});

test('read origin survives partial, resume, confirmation replacement and reopened token',async()=>{
 const h=setup(),origin={verb:'available',filter:{cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09'}};
 h.flow.start(staff,{seed:{camera:'DemoCam',startDate:'2027-01-08',endDate:'2027-01-09',estimatedAmount:200,returnTo:origin}});
 assert.deepEqual(h.state.getSession(scope(staff)).returnOrigin,origin);
 await h.flow.handleIncoming(staff,'ลูกค้า: Fictional Test\nวิธีรับ: นัดรับ');
 await h.flow.resume(staff);
 assert.deepEqual(h.state.getSession(scope(staff)).returnOrigin,origin);
 await h.flow.handleIncoming(staff,'วิธีคืน: EMS');
 assert.deepEqual(h.inspect(staff).returnOrigin,origin);
 await h.flow.handleIncoming(staff,'วันคืน: 10/1/2570');
 assert.deepEqual(h.inspect(staff).returnOrigin,origin);
 const token=h.token(staff);h.state.clearSession(scope(staff));
 await h.flow.edit(staff,token,'ราคา: 300');
 assert.deepEqual(h.inspect(staff).returnOrigin,origin);
 assert.deepEqual(h.state.getSession(scope(staff)).returnOrigin,origin);
 assert.equal(h.writes.length,0);
});

test('reopened review verifies availability and replaces stale rate token with fresh estimate',async()=>{
 const h=setup();const initial=await h.flow.submit(staff,full);assert.match(visible(initial),/ว่างตลอดช่วงเช่า/);
 const old=h.token(staff);h.inventory[0].pricePerDay=150;
 const revised=await h.flow.resume(staff);assert.match(visible(revised),/ราคากล้องเปลี่ยนแล้ว/);assert.match(visible(revised),/ว่างตลอดช่วงเช่า/);
 assert.notEqual(h.token(staff),old);assert.equal(h.state.begin(scope(staff),old).status,'cancelled');
 assert.equal(h.inspect(staff).draft.quotedAmount,300);assert.equal(h.writes.length,0);
 await h.confirm(staff);assert.equal(h.writes.length,1);
});
test('partial bookform shows already filled and optional fields alongside missing fields',async()=>{
 const h=setup();
 h.flow.start(staff,{seed:{camera:'DemoCam',startDate:'2027-01-08'}});
 const form=h.flow.start(staff,{structured:true});
 assert.equal(form.type,'text');
 assert.match(form.text,/ข้อมูลที่มีแล้ว:.*DemoCam/);
 assert.match(form.text,/ช่องเพิ่มเติม/);
 assert.match(form.text,/ลูกค้า:/);
});
test('fresh bookform returns the exact customer rental details form template',()=>{
 const h=setup();
 const form=h.flow.start(staff,{structured:true});
 assert.equal(form.type,'text');
 assert.equal(form.text,[
  '🔖 ฟอร์มรายละเอียดการเช่ากล้อง',
  '˖ ࣪  รบกวนลูกค้ากรอกข้อมูลให้ครบถ้วน และตรวจสอบข้อมูลให้ถูกต้องก่อนส่งนะคะ ( ˆ͈̑꒳ˆ͈̑ )੭♡',
  '',
  'ชื่อ : ',
  'เบอร์โทร : ',
  'กล้อง : Canon Powershot A2300',
  'วันที่เช่า :  ',
  'รูปแบบการรับกล้อง : ',
  'วัน / เวลารับกล้อง : ',
  'ที่อยู่จัดส่ง / สถานที่นัดรับ : ',
  'รูปแบบการคืนร้าน : ',
  'วัน / เวลาส่งคืน :'
 ].join('\n'));
});
test('resumed draft conflict renders structured noticeCard instead of plain text',async()=>{
 const h=setup();
 const initial=await h.flow.submit(staff,full);
 assert.equal(initial.type,'flex');
 h.books.push({id:'conflict-1',ref:'KC-CNF',cameraIds:['cam1'],customer:'Other',startDate:'2027-01-08',endDate:'2027-01-09',status:'Pending'});
 const resumed=await h.flow.resume(staff);
 assert.equal(resumed.type,'flex');
 assert.match(visible(resumed),/ต้องตรวจร่างเดิมก่อนยืนยัน/);
 assert.match(visible(resumed),/แก้ไขข้อมูล/);
});
test('filled booking form with greeting header and divider lines parses locally with zero model calls',async()=>{
 let calls=0;
 const h=setup({model:async()=>{calls++;throw new Error('should not call model');}});
 const pasted=`สวัสดีค่ะ\n--- แบบฟอร์มจอง ---\n${full}`;
 const card=await h.flow.submit(staff,pasted);
 assert.equal(card.type,'flex');
 assert.equal(calls,0);
 assert.equal(h.inspect(staff).draft.customer,'Fictional Test');
});
test('returnMethod clarification puts matching same-as-pickup option first',async()=>{
 const h=setup();
 const partial=await h.flow.submit(staff,incomplete);
 assert.equal(partial.quickReply.items[0].action.label,'เหมือนรับ (รับเอง)');
 const card=await h.flow.choose(staff,chooseButton(partial,'เหมือนรับ (รับเอง)'));
 assert.equal(card.type,'flex');
 assert.equal(h.inspect(staff).draft.returnMethod,'In person pickup');
});

