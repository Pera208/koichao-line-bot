import test from 'node:test';
import assert from 'node:assert/strict';
import {createMutationWorkflows} from '../src/mutation-workflows.mjs';
import {createStaffState} from '../src/staff-state.mjs';
import {confirmCard} from '../src/operation-cards.mjs';
import {bookingFingerprint,createMutationExecutor} from '../src/operation-executor.mjs';

const staff={type:'group',groupId:'g1',userId:'a'},other={type:'group',groupId:'g1',userId:'b'};
const initial={id:'booking1',ref:'KC-EXAMPLE',customer:'ทดสอบ',customerContact:'0990000000',address:'ที่อยู่จำลอง',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',pickupScheduledAt:'2027-01-08T10:00:00+07:00',returnScheduledAt:'2027-01-09T18:00:00+07:00',pickupMethod:'EMS',returnMethod:'EMS',status:'Pending',quotedAmount:200,amountPaid:50,paymentStatus:'Partial',pickedUpAt:null,returnedAt:null};
const stock=[{id:'cam1',name:'Canon FTb',pricePerDay:100,status:'Available',condition:'Good'},{id:'cam2',name:'Instax Mini 9',pricePerDay:150,status:'Available',condition:'Good'}];
function harness({booking=initial,bookings,clock='2027-01-07T04:00:00Z',model,readFlows}={}){
 let rows=structuredClone(bookings??[booking]),inventory=structuredClone(stock),updates=[],creates=[],serial=0,notionError=null;
 const calls={inventory:0,bookings:0,booking:0};
 const date=()=>new Date(clock);
 const state=createStaffState({now:()=>date().getTime(),tokenFactory:()=> 'mut-'+(++serial)});
 const scope=src=>src.type+':'+(src.groupId??'')+':'+src.userId;
 const store={
  listInventory:async()=>{calls.inventory++;return structuredClone(inventory);},listBookings:async()=>{calls.bookings++;return structuredClone(rows);},
  getBooking:async id=>{calls.booking++;return structuredClone(rows.find(r=>r.id===id));},
  updateBooking:async(id,patch)=>{if(notionError)throw notionError;const b=rows.find(r=>r.id===id);Object.assign(b,patch);updates.push(structuredClone(patch));return structuredClone(b);},
  createBooking:async draft=>{const b={id:'new-booking',...draft,status:'Pending',paymentStatus:null,amountPaid:null,pickedUpAt:null,returnedAt:null};rows.push(b);creates.push(draft);return structuredClone(b);}
 };
 const stage=(src,op,title,rows,warnings,oldToken,options={})=>{
  const pending=oldToken?state.replacePending(scope(src),oldToken,op):state.stage(scope(src),op);
  if(!pending)throw Error('old token');
  return confirmCard({title,rows,warnings,...pending,...options,expiresAt:new Date(pending.expiresAt),actions:typeof options.actions==='function'?options.actions(pending):options.actions});
 };
 const workflows=createMutationWorkflows({store,state,scope,stage,now:date,intakeModel:model,readFlows});
 const handle=(action,input='',source=staff,readOrigin)=>workflows.handle({action,input,readOrigin},{source});
 const incoming=(text,source=staff,activated=true)=>workflows.handleIncoming({source,activated,message:{type:'text',text}});
 return {rows,inventory,store,state,scope,handle,incoming,updates,creates,calls,setClock:v=>clock=v,failNotion:v=>notionError=v};
}
function findAction(node,name){
 if(!node||typeof node!=='object')return null;
 if(node.type==='postback'&&new URLSearchParams(node.data).get('action')===name)return new URLSearchParams(node.data).get('input');
 for(const v of Object.values(node)){const found=findAction(v,name);if(found)return found;}
 return null;
}
const token=card=>{const found=findAction(card,'confirm');assert.ok(found,'expected confirmation token: '+JSON.stringify(card));return found;};
const body=card=>JSON.stringify(card);
test('future pickup preflight rejects before confirmation, offers edit, valid pickup/return and duplicate confirmation',async()=>{
 const h=harness({clock:'2027-01-05T04:00:00Z'});
 const denied=await h.handle('pickup',initial.ref);assert.equal(findAction(denied,'confirm'),null);assert.ok(findAction(denied,'edit'));assert.match(body(denied),/ยังส่งมอบกล้องไม่ได้/);assert.equal(h.updates.length,0);
 const badReturn=await h.handle('return',initial.ref);assert.equal(findAction(badReturn,'confirm'),null);assert.match(body(badReturn),/รอรับกล้อง/);
 h.setClock('2027-01-08T04:00:00Z');
 const draft=await h.handle('pickup',initial.ref),t=token(draft);assert.match(body(draft),/กำลังเช่า/);assert.equal(h.updates.length,0);
 const success=await h.handle('confirm',t);assert.match(body(success),/ส่งมอบกล้องแล้ว/);assert.equal(h.rows[0].status,'Renting');assert.equal(h.updates.length,1);
 assert.match(body(await h.handle('confirm',t)),/บันทึกแล้ว/);assert.equal(h.updates.length,1);
 const returned=token(await h.handle('return',initial.ref));await h.handle('confirm',returned);assert.equal(h.rows[0].status,'Completed');assert.equal(h.updates.length,2);
});
test('pickup custody conflict identified before confirmation',async()=>{
 const h=harness({clock:'2027-01-08T04:00:00Z',bookings:[initial,{...initial,id:'other',ref:'KC-OTHER',status:'Renting',startDate:'2027-01-01',endDate:'2027-01-02'}]});
 const result=await h.handle('pickup',initial.ref);assert.match(body(result),/ลูกค้ารายอื่น/);assert.equal(findAction(result,'confirm'),null);assert.equal(h.updates.length,0);
});
test('group-scoped selected edit retains dates and price, shows changes, rejects wrong-staff confirmation',async()=>{
 let modelCalls=0;
 const h=harness({model:async(text,prompt)=>{modelCalls++;assert.match(text,/เลื่อนวันคืน/);assert(!text.includes(initial.customerContact));return {endDate:'2027-01-10'};}});
 const prompt=await h.handle('edit',initial.ref);assert.match(body(prompt),/พิมพ์สิ่งที่ต้องการแก้ได้เลย/);
 assert.equal(await h.incoming('เลื่อนวันคืนเป็น 10 ม.ค.',other),null);
 const card=await h.incoming('เลื่อนวันคืนเป็น 10 ม.ค.');
 const t=token(card),op=h.state.inspect(h.scope(staff),t);
 assert.equal(op.patch.endDate,'2027-01-10');assert.equal(op.patch.returnScheduledAt,null);assert.equal(op.patch.quotedAmount,300);assert.equal(op.patch.startDate,undefined);
 assert.match(body(card),/฿300/);assert(modelCalls===0);assert.equal(h.updates.length,0);
 await h.handle('confirm',t,other);assert.equal(h.updates.length,0);
 const success=await h.handle('confirm',t);assert.match(body(success),/แก้ไขการจองแล้ว/);assert.equal(h.rows[0].endDate,'2027-01-10');assert.equal(h.rows[0].startDate,'2027-01-08');assert.equal(h.rows[0].quotedAmount,300);
});
test('structured edit of one date and scheduled time with deliberate repricing replaces old token',async()=>{
 const h=harness();
 const draft=await h.handle('edit',initial.ref+'\nวันคืน: 10/1/2570\nเวลานัดคืน: 19:30');
 const t=token(draft);assert.equal(findAction(draft,'editprice'),t);
 const first=h.state.inspect(h.scope(staff),t);assert.equal(first.patch.endDate,'2027-01-10');assert.equal(first.patch.returnScheduledAt,'2027-01-10T19:30:00+07:00');assert.equal(first.patch.startDate,undefined);
 await h.handle('editprice',t);const newDraft=await h.incoming('300');const newToken=token(newDraft);
 assert.notEqual(t,newToken);assert.equal(h.state.inspect(h.scope(staff),t),null);
 assert.equal(h.state.inspect(h.scope(staff),newToken).patch.quotedAmount,300);
 await h.handle('confirm',t);assert.equal(h.updates.length,0);
 await h.handle('confirm',newToken);assert.equal(h.rows[0].quotedAmount,300);assert.equal(h.rows[0].returnScheduledAt,'2027-01-10T19:30:00+07:00');
});
test('contextual payment ambiguity/additional/cumulative/full and cancellation/idempotence',async()=>{
 const h=harness();
 const prompt=await h.handle('payment',initial.ref);assert.match(body(prompt),/ชำระแล้ว/);
 const ambiguous=await h.incoming('25');assert.equal(findAction(ambiguous,'confirm'),null);
 const draft=await h.incoming('รับเงินเพิ่ม 25 บาท');const t=token(draft);
 assert.match(body(draft),/฿75/);assert.match(body(draft),/฿125/);
 assert.equal(h.state.inspect(h.scope(staff),t).patch.amountPaid,75);assert.equal(h.updates.length,0);
 await h.handle('canceldraft',t);assert.equal(h.updates.length,0);
 await h.handle('paymentmode',initial.ref+'|cumulative');const next=token(await h.incoming('80'));
 await h.handle('confirm',next);await h.handle('confirm',next);assert.equal(h.updates.length,1);assert.equal(h.rows[0].amountPaid,80);
 const full=token(await h.handle('paymentmode',initial.ref+'|full'));await h.handle('confirm',full);assert.equal(h.rows[0].amountPaid,200);assert.equal(h.rows[0].paymentStatus,'Paid');
});
test('unknown historic payment cannot be treated as zero for additional payment',async()=>{
 const h=harness({booking:{...initial,amountPaid:null,paymentStatus:null}});
 await h.handle('payment',initial.ref);const invalid=await h.incoming('รับเงินเพิ่ม 20 บาท');assert.match(body(invalid),/ไม่ทราบยอดชำระก่อนหน้า/);assert.equal(findAction(invalid,'confirm'),null);
 const draft=await h.incoming('ยอดชำระสะสม 100 บาท');const t=token(draft);assert.match(body(draft),/ยอดชำระก่อนหน้าไม่ทราบ/);await h.handle('confirm',t);assert.equal(h.rows[0].amountPaid,100);
});
test('missing quote accepts an explicit agreed amount with cumulative payment',async()=>{
 const h=harness({booking:{...initial,quotedAmount:null,amountPaid:null}});await h.handle('payment',initial.ref);
 const draft=await h.incoming('ยอดตกลง 500 ยอดชำระสะสม 200');
 const op=h.state.inspect(h.scope(staff),token(draft));assert.equal(op.patch.quotedAmount,500);assert.equal(op.patch.amountPaid,200);
});
test('stale contextual operation and concurrent fingerprint change block final write',async()=>{
 const h=harness();await h.handle('edit',initial.ref);h.rows[0].quotedAmount=250;
 const stale=await h.incoming('วันคืน: 10/1/2570');assert.match(body(stale),/รายการจองเปลี่ยนแล้ว/);assert.equal(findAction(stale,'confirm'),null);
 const t=token(await h.handle('edit',initial.ref+'\nวันคืน: 10/1/2570'));h.rows[0].customerContact='0980000001';
 const result=await h.handle('confirm',t);assert.match(body(result),/ไม่ได้บันทึก/);assert.equal(h.updates.length,0);
});
test('confirmation Notion failure never produces false success',async()=>{
 const h=harness();const t=token(await h.handle('payment',initial.ref+' | 100'));
 h.failNotion(Object.assign(new Error('fake Notion failure'),{status:400}));
 const denied=await h.handle('confirm',t);assert.match(body(denied),/ไม่ได้บันทึก/);assert.equal(h.updates.length,0);
 assert.match(body(await h.handle('confirm',t)),/ยกเลิก/);
});
test('create ref reconciliation verifies customer identity, no customer fields returned to executor result',async()=>{
 const h=harness({bookings:[]});
 const exec=createMutationExecutor({store:h.store,now:()=>new Date('2027-01-07T04:00:00Z')});
 const draft={ref:'KC-COLLIDE',customer:'ทดสอบ A',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',pickupMethod:'EMS',returnMethod:'EMS',quotedAmount:200,customerContact:'0990000000'};
 const result=await exec.execute({kind:'create',draft});assert.equal(result.booking.customer,undefined);
 await assert.rejects(()=>exec.execute({kind:'create',draft:{...draft,customer:'ทดสอบ B'}}),e=>e.uncertain===false);
 assert.equal(h.creates.length,1);
});
test('confirm refuses old draft while scoped revision is still processing',async()=>{
 const h=harness();const t=token(await h.handle('edit',initial.ref+'\nวันคืน: 10/1/2570'));
 h.state.setSession(h.scope(staff),{purpose:'booking-draft',token:t,processing:true});
 const response=await h.handle('confirm',t);assert.match(body(response),/กำลังแก้ไขร่างนี้/);assert.equal(h.updates.length,0);
 h.state.clearSession(h.scope(staff));await h.handle('confirm',t);assert.equal(h.updates.length,1);
});


test('unknown payment prompt names booking and never offers additive payment', async()=>{
 const h=harness({booking:{...initial,amountPaid:null,paymentStatus:'Unpaid'}});
 const prompt=await h.handle('payment',initial.ref);
 assert.match(body(prompt),/ทดสอบ/);assert.match(body(prompt),/Canon FTb/);assert.match(body(prompt),/ยังไม่ทราบยอดชำระ/);
 assert.notEqual(findAction(prompt,'paymentmode'),initial.ref+'|additional');
 assert.doesNotMatch(body(prompt),/รับเงินเพิ่ม/);
 const denied=await h.handle('paymentmode',initial.ref+'|additional');assert.equal(findAction(denied,'confirm'),null);
 const draft=await h.incoming('ยอดชำระสะสม 0 บาท');
 assert.match(body(draft),/ยังไม่ชำระ/);assert.match(body(draft),/ค้างชำระ/);
 await h.handle('confirm',token(draft));assert.equal(h.rows[0].amountPaid,0);
 const updated=await h.handle('payment',initial.ref);assert.match(body(updated),/รับเงินเพิ่ม/);
});
test('completed/cancelled operations cannot reenter lifecycle; overdue return remains allowed',async()=>{
 for(const status of ['Completed','Cancelled']) {
   const h=harness({booking:{...initial,status},clock:'2027-01-10T04:00:00Z'});
   for(const kind of ['pickup','return','cancelbooking']) {
     const result=await h.handle(kind,initial.ref);assert.equal(findAction(result,'confirm'),null);assert.equal(h.updates.length,0);
   }
 }
 const h=harness({booking:{...initial,status:'Renting'},clock:'2027-01-10T04:00:00Z'});
 const draft=await h.handle('return',initial.ref);await h.handle('confirm',token(draft));assert.equal(h.rows[0].status,'Completed');
});

test('selected natural payment supports exact booking ref/customer and explicit amount semantics',async()=>{
 const h=harness();await h.handle('payment',initial.ref);
 const draft=await h.incoming('ช่วยรับเงินเพิ่ม 25 บาท ลูกค้าทดสอบ ครับ');
 const t=token(draft);assert.equal(h.state.inspect(h.scope(staff),t).patch.amountPaid,75);
 await h.handle('confirm',t);
 await h.handle('payment',initial.ref);
 const corrected=await h.incoming('ยอดชำระสะสม 100 บาท KC-EXAMPLE');
 assert.equal(h.state.inspect(h.scope(staff),token(corrected)).patch.amountPaid,100);
});


test('unactivated content never consumes selected payment/edit input or triggers reads, writes or model',async()=>{
 let modelCalls=0;const h=harness({model:async()=>{modelCalls++;return {endDate:'2027-01-10'};}});
 for(const source of [staff,{type:'user',userId:'a'}]){
   await h.handle('payment',initial.ref,source);const before=structuredClone(h.calls),session=h.state.getSession(h.scope(source));
   for(const text of ['รับเงินเพิ่ม 100 บาท','ยกเลิก','25','เลื่อนวันคืนเป็น 10 ม.ค.']){
     assert.equal(await h.incoming(text,source,false),null);
   }
   assert.deepEqual(h.calls,before);assert.deepEqual(h.state.getSession(h.scope(source)),session);assert.equal(h.updates.length,0);assert.equal(modelCalls,0);
 }
});
test('cancel staged mutation returns unchanged detail and original navigation; old token cannot read or save',async()=>{
 const returned=[];const h=harness({readFlows:{handle:async (cmd,event)=>{returned.push({cmd,source:event.source});return {type:'text',text:cmd.notice};}}});
 const origin={verb:'calendar',filter:{page:2,cameraIds:['cam1']}};
 const draft=await h.handle('payment',initial.ref+' | 100',staff,origin),t=token(draft);
 assert.equal(h.updates.length,0);
 assert.equal(returned.length,0);
 await h.handle('canceldraft',t,other);assert.equal(returned.length,0);
 const response=await h.handle('canceldraft',t);assert.match(body(response),/ยกเลิกร่างแล้ว/);
 assert.deepEqual(returned[0].cmd.returnTo,origin);assert.equal(returned[0].cmd.input,initial.id);
 assert.equal(h.rows[0].amountPaid,50);assert.equal(h.updates.length,0);
 await h.handle('confirm',t);await h.handle('canceldraft',t);assert.equal(returned.length,1);assert.equal(h.updates.length,0);
});
test('payment input and final confirmation do not paginate unrelated bookings',async()=>{
 const h=harness();await h.handle('payment',initial.ref);
 const before=h.calls.bookings;
 const t=token(await h.incoming('ยอดชำระสะสม 100 บาท'));assert.equal(h.calls.bookings,before);
 await h.handle('confirm',t);assert.equal(h.calls.bookings,before);assert.equal(h.rows[0].amountPaid,100);
});

test('uncertain Notion payment error is not presented as saved or blindly retried',async()=>{
 const h=harness();const t=token(await h.handle('payment',initial.ref+' | 100'));
 h.failNotion(Object.assign(new Error('synthetic timeout'),{status:503}));
 const first=await h.handle('confirm',t);assert.match(body(first),/ยังไม่แน่นอน/);assert.doesNotMatch(body(first),/บันทึกการชำระแล้ว/);
 assert.equal(h.rows[0].amountPaid,50);assert.equal(h.updates.length,0);
 const before=structuredClone(h.calls);
 h.failNotion(null);
 const retry=await h.handle('confirm',t);assert.match(body(retry),/ยังไม่แน่นอน/);assert.deepEqual(h.calls,before);
 assert.equal(h.rows[0].amountPaid,50);assert.equal(h.updates.length,0);
});
test('revised rate after edit review invalidates draft before write',async()=>{
 const h=harness();const t=token(await h.handle('edit',initial.ref+'\nวันคืน: 10/1/2570'));
 h.inventory[0].pricePerDay=500;
 const result=await h.handle('confirm',t);assert.match(body(result),/ราคากล้องเปลี่ยนแล้ว/);assert.equal(h.updates.length,0);
 assert.equal(h.rows[0].endDate,initial.endDate);
});

test('cancel create draft returns actual scoped availability origin unchanged, no writes',async()=>{
 const delegate={};const h=harness({bookings:[],readFlows:delegate});
 const {createReadWorkflows}=await import('../src/read-workflows.mjs');
 const read=createReadWorkflows({store:h.store,state:h.state,scope:s=>h.scope(s)+':read',now:()=>new Date('2027-01-07T04:00:00Z'),reads:()=>Promise.all([h.store.listInventory(),h.store.listBookings()]),handle:async()=>null});
 Object.assign(delegate,read);
 const origin={verb:'available',filter:{kind:'available',cameraIds:['cam1'],start:'2027-01-08',end:'2027-01-09',rangeMode:'custom',status:'all',sort:'asc',page:1}};
 const {token:t}=h.state.stage(h.scope(staff),{kind:'create',returnOrigin:origin,draft:{ref:'KC-SYNTHETIC',customer:'ทดสอบ',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',quotedAmount:200,pickupMethod:'EMS',returnMethod:'EMS'}});
 const cancel=await h.handle('canceldraft',t);
 assert.match(body(cancel),/ยกเลิกร่างแล้ว/);
 const restored=cancel;assert.match(body(restored),/เช็กกล้องว่าง/);
 assert.match(body(restored),/Canon FTb/);assert.doesNotMatch(body(restored),/Instax Mini 9/);
 assert.match(body(restored),/ม\.ค\./);assert.equal(h.creates.length,0);assert.equal(h.updates.length,0);
 await h.handle('confirm',t);assert.equal(h.creates.length,0);
});
test('edit mode accepts Thai Grab and LINE MAN aliases and preserves returnOrigin on follow-ups',async()=>{
 const h=harness();
 const origin={verb:'calendar',filter:{page:2,cameraIds:['cam1']}};
 const prompt=await h.handle('edit',initial.ref,staff,origin);
 assert.equal(prompt.type,'flex');
 const review=await h.incoming('วิธีรับ: แกร็บ\nวิธีคืน: ไลน์แมน');
 assert.equal(review.type,'flex');
 const t=token(review);
 assert.deepEqual(h.state.inspect(h.scope(staff),t).returnOrigin,origin);
 const payPrompt=await h.handle('payment',initial.ref,staff,origin);
 assert.equal(payPrompt.type,'flex');
 const payReview=await h.incoming('ยอดชำระสะสม 150 บาท');
 assert.deepEqual(h.state.inspect(h.scope(staff),token(payReview)).returnOrigin,origin);
});
test('create confirm reuses fresh executor inventory snapshot without redundant listInventory call',async()=>{
 const h=harness({bookings:[]});
 const {token:t}=h.state.stage(h.scope(staff),{kind:'create',draft:{ref:'KC-OPT',customer:'ทดสอบ',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',quotedAmount:200,pickupMethod:'EMS',returnMethod:'EMS'}});
 const beforeInv=h.calls.inventory,beforeBook=h.calls.bookings;
 const res=await h.handle('confirm',t);
 assert.match(body(res),/บันทึกการจองแล้ว/);
 assert.equal(h.calls.inventory-beforeInv,1);
 assert.equal(h.calls.bookings-beforeBook,1);
});
test('immediate create confirm preserves ดูใน Notion button for 32-hex id and concurrent confirms isolate snapshots',async()=>{
 const h=harness({bookings:[]});
 const hexId='01234567-89ab-cdef-0123-456789abcdef';
 h.store.createBooking=async draft=>{const b={id:hexId,...draft,status:'Pending',paymentStatus:null,amountPaid:null,pickedUpAt:null,returnedAt:null};h.rows.push(b);h.creates.push(draft);return structuredClone(b);};
 const {token:t1}=h.state.stage(h.scope(staff),{kind:'create',draft:{ref:'KC-HEX1',customer:'ทดสอบ1',cameraIds:['cam1'],startDate:'2027-01-08',endDate:'2027-01-09',quotedAmount:200,pickupMethod:'EMS',returnMethod:'EMS'}});
 const {token:t2}=h.state.stage(h.scope(other),{kind:'create',draft:{ref:'KC-HEX2',customer:'ทดสอบ2',cameraIds:['cam2'],startDate:'2027-01-08',endDate:'2027-01-09',quotedAmount:300,pickupMethod:'EMS',returnMethod:'EMS'}});
 let invCount=0;
 const origInv=h.store.listInventory;
 h.store.listInventory=async()=>{invCount++;const rows=await origInv();return invCount===1?rows:[rows[0],{...rows[1],name:'Instax Revised'}];};
 const [r1,r2]=await Promise.all([h.handle('confirm',t1,staff),h.handle('confirm',t2,other)]);
 assert.match(body(r1),/ดูใน Notion/);
 assert.match(body(r1),/https:\/\/www\.notion\.so\/0123456789abcdef0123456789abcdef/);
 assert.match(body(r1),/Canon FTb/);
 assert.match(body(r2),/Instax Revised/);
});
test('paymentPrompt puts one-tap full payment first when agreed amount is known and unpaid or partial',async()=>{
 const h=harness();
 const prompt=await h.handle('payment',initial.ref);
 assert.equal(prompt.type,'flex');
 const footer=JSON.stringify(prompt.contents.footer);
 const labels=[];
 const walk=n=>{if(!n||typeof n!=='object')return;if((n.type==='button'||n.type==='box')&&n.action?.label)labels.push(n.action.label);if(Array.isArray(n.contents))n.contents.forEach(walk);};
 walk(prompt.contents.footer);
 assert.match(labels[0],/^ชำระครบ/,footer);
 assert.ok(labels.indexOf('รับเงินเพิ่ม')>0,footer);
});
test('handover and return show direction-specific method labels and exact outstanding payment alerts',async()=>{
 const mixed={...initial,ref:'KC-MIX',pickupMethod:'In person pickup',returnMethod:'LM / Grab / Flash',quotedAmount:500,amountPaid:150,paymentStatus:'Partial'};
 const h=harness({booking:mixed,clock:'2027-01-08T04:00:00Z'});
 const pickupCard=await h.handle('pickup','KC-MIX');
 const pickupText=body(pickupCard);
 assert.match(pickupText,/รับเอง/);
 assert.doesNotMatch(pickupText,/รับเอง \/ คืนเอง/);
 assert.match(pickupText,/ชำระบางส่วน · ค้าง ฿350/);
 assert.match(pickupText,/เก็บยอดค้าง ฿350/);
 await h.handle('confirm',token(pickupCard));
 const returnCard=await h.handle('return','KC-MIX');
 const returnText=body(returnCard);
 assert.match(returnText,/LM \/ Grab \/ Flash/);
 assert.match(returnText,/ชำระบางส่วน · ค้าง ฿350/);
});
test('pickup and date-changing edit confirmation cards display actual customer name without extra getBooking call',async()=>{
 const h=harness({clock:'2027-01-08T04:00:00Z'});
 const pickupCard=await h.handle('pickup',initial.ref);
 const pickupRes=await h.handle('confirm',token(pickupCard));
 assert.match(body(pickupRes),/ส่งมอบกล้องแล้ว/);
 assert.match(body(pickupRes),new RegExp(initial.customer));
 assert.doesNotMatch(body(pickupRes),/ไม่ระบุ/);
 const editCard=await h.handle('edit',initial.ref+'\nวันคืน: 10/1/2570');
 const editRes=await h.handle('confirm',token(editCard));
 assert.match(body(editRes),/แก้ไขการจองแล้ว/);
 assert.match(body(editRes),new RegExp(initial.customer));
 assert.doesNotMatch(body(editRes),/ไม่ระบุ/);
});
test('date edit on tiered-price camera confirms cleanly and still blocks when tier rate actually changes',async()=>{
 const h=harness({clock:'2027-01-01T04:00:00Z'});
 Object.assign(h.inventory[0],{pricePerDay:150,pricePerDay3Plus:120,pricePerDay5Plus:100,pricePerDay7Plus:85});
 const review=await h.handle('edit',initial.ref+'\nวันคืน: 12/1/2570');
 assert.equal(review.type,'flex');
 assert.match(body(review),/฿500/); // 5 days * 100/day (5+ tier)
 const confirmed=await h.handle('confirm',token(review));
 assert.match(body(confirmed),/แก้ไขการจองแล้ว/);
 // Stage another edit, then mutate the 5+ tier rate before confirm -> must reject
 const review2=await h.handle('edit',initial.ref+'\nวันคืน: 13/1/2570');
 h.inventory[0].pricePerDay5Plus=95;
 const rejected=await h.handle('confirm',token(review2));
 assert.match(body(rejected),/ราคากล้องเปลี่ยนแล้ว/);
});
test('rescheduling startDate on a Pending booking within 5 days shows non-blocking policy warning',async()=>{
 const h=harness({clock:'2027-01-05T04:00:00Z'}); // initial.startDate is 2027-01-08 (3 days away < 5)
 const review=await h.handle('edit',initial.ref+'\nวันรับ: 9/1/2570\nวันคืน: 10/1/2570');
 assert.equal(review.type,'flex');
 assert.match(body(review),/เลยกำหนดเลื่อนวันเช่า/);
 const confirmed=await h.handle('confirm',token(review));
 assert.match(body(confirmed),/แก้ไขการจองแล้ว/);
});




test('natural booking edit falls back to LLM intake for freeform Thai edits (name, phone, แมส)',async()=>{
 const h=harness({
  clock:'2027-01-01T04:00:00Z',
  model:async()=>({customer:'คุณมิ้นท์',customerContact:'0891234567',pickupMethod:'LM / Grab / Flash'})
 });
 const review=await h.handle('edit',initial.ref+'\nลูกค้าขอเปลี่ยนชื่อเป็น คุณมิ้นท์ เบอร์ 0891234567 แล้วรับเป็นแมสแทนนะ');
 assert.equal(review.type,'flex');
 assert.match(body(review),/คุณมิ้นท์/);
 assert.match(body(review),/0891234567/);
 assert.match(body(review),/LM \/ Grab \/ Flash/);
 const confirmed=await h.handle('confirm',token(review));
 assert.match(body(confirmed),/แก้ไขการจองแล้ว/);
 assert.equal(h.rows[0].customer,'คุณมิ้นท์');
 assert.equal(h.rows[0].customerContact,'0891234567');
 assert.equal(h.rows[0].pickupMethod,'LM / Grab / Flash');
});

test('booking edit applies sequential promos via LLM and recalculates estimated price', async () => {
  const h = harness({
    clock: '2027-01-01T04:00:00Z',
    model: async (text, prompt) => {
      assert.match(prompt, /Congrats 20%/);
      assert.match(prompt, /Review Post 20%/);
      return { basePromo: 'Congrats 20%', reviewPromo: 'Review Post 20%' };
    }
  });
  // initial booking: cam1 (100/day) * 2 days = 200 -> Congrats 20% (160) -> Review Post 20% (128)
  const review = await h.handle('edit', initial.ref + '\nลูกค้าใช้โปรปัจฉิมกับรีวิวโพสต์');
  assert.equal(review.type, 'flex');
  assert.match(body(review), /฿128/);
  assert.match(body(review), /โปรปัจฉิม/);
  assert.match(body(review), /รีวิว Post/);
  const confirmed = await h.handle('confirm', token(review));
  assert.match(body(confirmed), /แก้ไขการจองแล้ว/);
  assert.equal(h.rows[0].basePromo, 'Congrats 20%');
  assert.equal(h.rows[0].reviewPromo, 'Review Post 20%');
});

test('applying a promo on a standard-priced booking auto-updates quotedAmount while preserving custom overrides',async()=>{
 const stdBooking={...initial,id:'b-std',ref:'KC-STD',cameraIds:['cam1'],startDate:'2027-02-01',endDate:'2027-02-05',quotedAmount:500,amountPaid:0};
 const h1=harness({bookings:[stdBooking],model:async()=>({basePromo:'Student 10%'})});
 await h1.handle('edit','KC-STD');
 const c1=await h1.incoming('ใช้โปรโมชั่น นักเรียน ลด 10%');
 const t1=token(c1),op1=h1.state.inspect(h1.scope(staff),t1);
 assert.equal(op1.patch.basePromo,'Student 10%');
 assert.equal(op1.patch.quotedAmount,450);
 assert.match(body(c1),/ยอดสุทธิ/);
 assert.match(body(c1),/฿450/);
 assert.doesNotMatch(body(c1),/คงเดิม/);

 const customBooking={...stdBooking,id:'b-cust',ref:'KC-CUST',quotedAmount:480};
 const h2=harness({bookings:[customBooking],model:async()=>({basePromo:'Student 10%'})});
 await h2.handle('edit','KC-CUST');
 const c2=await h2.incoming('ใช้โปรโมชั่น นักเรียน ลด 10%');
 const t2=token(c2),op2=h2.state.inspect(h2.scope(staff),t2);
 assert.equal(op2.patch.basePromo,'Student 10%');
 assert.equal(op2.patch.quotedAmount,undefined);
 assert.match(body(c2),/ราคาเดิมตั้งไว้เอง/);
 assert.match(body(c2),/฿480 \(คงเดิม\)/);
});
