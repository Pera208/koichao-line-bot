import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReadWorkflows} from '../src/read-workflows.mjs';
import {createStaffState} from '../src/staff-state.mjs';
const now=()=>new Date('2027-01-05T05:00:00Z');
const src={type:'group',groupId:'fake-group',userId:'staff-a'};
const scope=s=>s.groupId+':'+s.userId;
const fixtureInventory=Array.from({length:12},(_,i)=>({
 id:'c'+i,name:i===0?'Canon FTb':i===1?'Instax Mini 12':i===2?'Fujifilm Super 120az':'Cam '+i,pricePerDay:i===1?175:100,status:i===2?'Maintenance':'Available',condition:i===4?'Flawed':'Good',
 notionUrl:'https://www.notion.so/0000000000000000000000000000000'+i.toString(16)
}));
const fixtureBookings=[
 {id:'b1',ref:'KC-OVD',cameraIds:['c0'],customer:'Test overdue',startDate:'2027-01-01',endDate:'2027-01-04',status:'Renting',quotedAmount:400,amountPaid:null,paymentStatus:null,returnScheduledAt:'2027-01-04T18:00:00+07:00'},
 {id:'b2',ref:'KC-TOD',cameraIds:['c1'],customer:'แพรว TEST',startDate:'2027-01-05',endDate:'2027-01-09',status:'Pending',pickupScheduledAt:'2027-01-05T10:00:00+07:00',pickupMethod:'In person pickup',returnMethod:'EMS',quotedAmount:875,amountPaid:500,customerContact:'test@example.invalid',address:'TEST ADDRESS',returnLocation:'TEST RETURN',notionUrl:'https://www.notion.so/11111111111111111111111111111111'},
 {id:'b3',ref:'KC-RETURN',cameraIds:['c3'],customer:'Test due',startDate:'2027-01-01',endDate:'2027-01-05',status:'Renting',returnScheduledAt:'2027-01-05T18:00:00+07:00',quotedAmount:500,amountPaid:500,paymentStatus:'Paid'},
 {id:'b4',ref:'KC-FUTURE',cameraIds:['c4'],customer:'Test future',startDate:'2027-01-08',endDate:'2027-01-09',status:'Pending',quotedAmount:200,amountPaid:0},
 {id:'b5',ref:'KC-HISTORY',cameraIds:['c5'],customer:'Test history',startDate:'2027-01-01',endDate:'2027-01-02',status:'Completed',quotedAmount:null,amountPaid:200,totalRevenueEstimate:'THB 200'},
 {id:'b6',ref:'KC-CANCEL',cameraIds:['c6'],customer:'Test cancelled',startDate:'2027-01-08',endDate:'2027-01-09',status:'Cancelled',quotedAmount:200,amountPaid:50},
];
const json=x=>JSON.stringify(x);
function findActions(obj,verb){
 const results=[],walk=x=>{
   if(x===null||typeof x!=='object')return;
   if(x.type==='postback'||x.type==='datetimepicker'){
      const p=new URLSearchParams(x.data);
      if(p.get('action')===verb)results.push({action:verb,input:p.get('input')??'',context:p.get('context'),label:x.label});
   }
   for(const v of Object.values(x))walk(v);
 };
 walk(obj);return results;
}
function harness(model,{inventory=fixtureInventory,bookings=fixtureBookings}={}){
 const sessions=new Map(),state={getSession:key=>sessions.get(key),setSession:(key,value)=>sessions.set(key,structuredClone(value)),clearSession:key=>sessions.delete(key)};
 let count=0,modelCalls=0;
 const store={listInventory:async()=>{count++;return structuredClone(inventory);},listBookings:async()=>{count++;return structuredClone(bookings);}};
 const flow=createReadWorkflows({store,reads:()=>Promise.all([store.listInventory(),store.listBookings()]),state,now,scope,intakeModel:model?async(...args)=>{modelCalls++;return model(...args);}:undefined});
 const handle=(action,input='',source=src,options={})=>flow.handle({action,input,...options},{source});
 const incoming=(text,source=src)=>flow.handleIncoming({source,message:{text}});
 return {flow,handle,incoming,state,scope,readCount:()=>count,modelCalls:()=>modelCalls};
}
test('daily dashboard separates current handovers, returns, overdue and payment attention; actionable records',async()=>{
 const h=harness(),m=await h.handle('today'),s=json(m);
 assert.equal(m.type,'flex');assert(s.includes('ส่งมอบกล้อง'));assert(s.includes('รับคืนกล้อง'));assert(s.includes('เกินกำหนดคืน'));
 assert(s.includes('10:00'));assert(s.includes('18:00'));assert(s.includes('แพรว TEST'));assert(s.includes('Test overdue'));assert(s.includes('ตรวจยอดชำระ'));
 assert(findActions(m,'pickup').some(x=>x.input==='KC-TOD'));assert(findActions(m,'return').some(x=>x.input==='KC-RETURN'));
 assert.equal(h.modelCalls(),0);assert.equal(h.readCount(),2);
});
test('stock pagination, status filtering and camera detail navigation use authoritative inventory',async()=>{
 const h=harness(),m=await h.handle('stock');
 assert(json(m).includes('12 ตัว'));assert(findActions(m,'inventorydetail').length);
 const next=findActions(m,'stock').find(a=>a.label==='หน้าถัดไป');assert(next);
 const page=await h.flow.handle(next,{source:src});assert(json(page).includes('Canon FTb'));assert(!json(page).includes('Cam 11'));
 const maintained=await h.handle('stock','Maintenance');assert(json(maintained).includes('Fujifilm Super 120az'));assert(!json(maintained).includes('Canon FTb'));
 const detail=await h.handle('inventorydetail','Canon FTb');
 assert(findActions(detail,'book-context').some(a=>JSON.parse(a.input).camera==='Canon FTb'));assert(findActions(detail,'quote-context').length);
});
test('availability shows exceptions first, conflict navigation, date shortcuts preserve selected camera',async()=>{
 const h=harness(),m=await h.handle('available','2027-01-05 | 2027-01-06'),s=json(m);
 assert.equal(m.type,'flex');assert(s.includes('ไม่ว่าง'));assert(s.includes('เลยกำหนดคืน'));assert(s.includes('กล้องไม่พร้อมใช้งาน'));
 assert(s.indexOf('Canon FTb')<s.indexOf('Cam 10'));
 assert(findActions(m,'bookingdetails').some(a=>a.input==='KC-TOD'));
 const targeted=await h.handle('available','2027-01-10 | 2027-01-10 | Instax Mini 12');
 const p=findActions(targeted,'available').find(a=>a.label==='พรุ่งนี้');const tomorrow=await h.flow.handle(p,{source:src});assert(json(tomorrow).includes('Instax Mini 12'));assert(!json(tomorrow).includes('Canon FTb'));
 const b=findActions(targeted,'book-context')[0],seed=JSON.parse(b.input);assert.equal(seed.camera,'Instax Mini 12');assert.equal(seed.startDate,'2027-01-10');assert.equal(seed.endDate,'2027-01-10');
 const picker=findActions(targeted,'pick-available-start')[0];const first=await h.flow.handle({...picker,input:'2027-01-10'},{source:src});const end=findActions(first,'pick-available-end')[0];const picked=await h.flow.handle({...end,input:'2027-01-13'},{source:src});assert(json(picked).includes('Instax Mini 12'));assert(!json(picked).includes('Canon FTb'));
});
test('selected camera and date picker sessions isolated to staff/chat; incoming messages preserve selection',async()=>{
 const h=harness(async(text)=>({intent:'available',start:'2027-01-06',end:'2027-01-06'}));
 await h.handle('available-context','Instax Mini 12');
 assert.equal(await h.incoming('พรุ่งนี้',{...src,userId:'staff-b'}),null);
 const r=await h.incoming('พรุ่งนี้');assert(json(r).includes('Instax Mini 12'));assert(!json(r).includes('Canon FTb'));assert.equal(h.modelCalls(),1);
 assert.equal(await h.incoming('โอเค'),null);assert.equal(h.modelCalls(),1);
 await h.handle('pick-available-start','2027-01-08',src,{context:JSON.stringify({cameraNames:['Instax Mini 12']})});
 const wrong=await h.handle('pick-available-end','2027-01-10',{...src,userId:'staff-b'});assert(json(wrong).includes('หมดเวลา'));
 const card=await h.handle('pick-available-end','2027-01-10');assert(json(card).includes('Instax Mini 12'));assert(!json(card).includes('Canon FTb'));
});
test('booking selector human query and exact details expose relevant data and only eligible actions',async()=>{
 const h=harness(),selector=await h.handle('select-pickup'),s=json(selector);
 assert(s.includes('แพรว TEST'));assert(s.includes('Test future'));assert(s.indexOf('แพรว TEST')<s.indexOf('Test future'));
 assert(findActions(selector,'pickup').some(a=>a.input==='KC-TOD'));assert(!findActions(selector,'pickup').some(a=>a.input==='KC-FUTURE'));
 const byCustomer=await h.incoming('แพรว');assert(json(byCustomer).includes('แพรว'));assert(!json(byCustomer).includes('Test future'));
 const detail=await h.handle('bookingdetails','KC-TOD');assert(json(detail).includes('test@example.invalid'));assert(json(detail).includes('TEST ADDRESS'));assert(json(detail).includes('TEST RETURN'));
 assert(findActions(detail,'edit').some(a=>a.input==='KC-TOD'));assert(findActions(detail,'payment').some(a=>a.input==='KC-TOD'));assert(!findActions(detail,'return').length);
 assert(json(detail).includes('฿375'));assert(json(detail).includes('https://www.notion.so/11111111111111111111111111111111'));
 const completed=await h.handle('bookingdetails','KC-HISTORY');assert(!findActions(completed,'pickup').length);assert(!findActions(completed,'return').length);assert(!findActions(completed,'edit').length);
});
test('calendar typed filters, overdue and return selector are accurate',async()=>{
 const h=harness(),overdue=await h.handle('calendar','ทั้งหมด',src,{status:'overdue'});assert(json(overdue).includes('Test overdue'));assert(!json(overdue).includes('Test due'));
 const renting=await h.handle('calendar','กำลังเช่า');assert(json(renting).includes('Test overdue'));assert(json(renting).includes('Test due'));assert(!json(renting).includes('แพรว TEST'));
 const camera=await h.handle('calendar','camera=Instax Mini 12');assert(json(camera).includes('แพรว TEST'));assert(!json(camera).includes('Test due'));
 const ret=await h.handle('select-return');assert(json(ret).includes('Test due'));assert(!json(ret).includes('Test future'));
 const payment=await h.handle('select-payment','Test due');assert(json(payment).includes('Test due'));assert(json(payment).includes('ชำระครบ'));
});
test('price context read and booking seed retain deterministic totals and selected dates',async()=>{
 const h=harness(async()=>({intent:'quote',days:5}));
 await h.handle('quote-context','Instax Mini 12');
 const m=await h.incoming('5 วัน');assert(json(m).includes('฿875'));assert.equal(h.modelCalls(),1);
 const seed=JSON.parse(findActions(m,'book-context')[0].input);assert.deepEqual(seed,{camera:'Instax Mini 12',durationDays:5,estimatedAmount:875});
 const structured=await h.handle('quote','Cam 7 + Instax Mini 12 | 2027-01-10 | 2027-01-11');
 assert(json(structured).includes('฿550'));assert.equal(h.modelCalls(),1);
 const another=JSON.parse(findActions(structured,'book-context')[0].input);assert.equal(another.startDate,'2027-01-10');assert.equal(another.endDate,'2027-01-11');assert.equal(another.estimatedAmount,550);
});
test('natural store question uses the same deterministic selector/card and actual recorded payments',async()=>{
 const h=harness(async input=>input.includes('แพรว')?{intent:'select-payment',customer:'แพรว',query:'แพรว'}:{intent:'calendar',status:'renting'});
 const pay=await h.handle('businessquery','ลูกค้าแพรวจ่ายเงินครบหรือยัง');assert(json(pay).includes('แพรว'));assert(json(pay).includes('฿375'));assert(!json(pay).includes('Test future'));assert.equal(h.modelCalls(),1);assert.equal(h.readCount(),2);
 const renting=await h.handle('businessquery','ตอนนี้กล้องรุ่นไหนกำลังเช่า');assert(json(renting).includes('Test overdue'));assert(!json(renting).includes('แพรว TEST'));
});
test('revenue known outstanding and unknown stay separate; no estimate becomes a recorded payment',async()=>{
 const h=harness(),m=await h.handle('revenue','2027-01');
 assert(json(m).includes('ค้างชำระที่ทราบ'));assert(json(m).includes('฿575'));assert(json(m).includes('ไม่ทราบยอดค้างชำระ 2 รายการ'));
 await h.handle('revenue-context');assert(json(await h.incoming('2027-01')).includes('มกราคม 2570'));
});
test('available ranges use actual day check, never suggest overdue camera available',async()=>{
 const h=harness(),bad=await h.handle('available-ranges','Canon FTb | 2027-01-05 | 2027-01-15');
 assert(json(bad).includes('ไม่พบช่วงว่าง'));const good=await h.handle('available-ranges','Instax Mini 12 | 2027-01-05 | 2027-01-15');
 assert(json(good).includes('10–15 ม.ค. 2570'));
});

test('camera schedule composition survives dates, pages, statuses, payment, search and detail return',async()=>{
 const rows=Array.from({length:9},(_,i)=>({id:'same'+i,ref:'ONE-'+i,cameraIds:['c1'],customer:'Customer '+i,startDate:'2027-01-'+String(10+i).padStart(2,'0'),endDate:'2027-01-'+String(10+i).padStart(2,'0'),status:i===8?'Completed':'Pending',quotedAmount:175,amountPaid:i===7?175:0}));
 rows.push({id:'other',ref:'OTHER',cameraIds:['c4'],customer:'Unrelated camera',startDate:'2027-01-12',endDate:'2027-01-12',status:'Pending',quotedAmount:100,amountPaid:0});
 const h=harness(undefined,{bookings:rows}),tap=async(m,verb,label)=>{const a=findActions(m,verb).find(a=>a.label===label);assert(a,'Missing '+label+' / '+verb);return h.flow.handle(a,{source:src});};
 let card=await h.handle('inventorydetail','Instax Mini 12');card=await tap(card,'calendar','ดูคิวทั้งหมด');
 assert(json(card).includes('Customer 0'));assert(!json(card).includes('Unrelated camera'));
 card=await tap(card,'calendar','30 วัน');assert(json(card).includes('Customer 0'));
 let page2=await tap(card,'calendar','หน้าถัดไป');assert(json(page2).includes('Customer 6'));assert(!json(page2).includes('Unrelated camera'));
 const detail=[...findActions(page2,'bookingdetails'),...findActions(page2,'read-jump')].find(a=>a.label==='รายละเอียด');assert(detail);const detailCard=await h.flow.handle(detail,{source:src});
 page2=await tap(detailCard,'calendar','กลับรายการเดิม');assert(json(page2).includes('Customer 6'));assert(!json(page2).includes('Unrelated camera'));
 let panel=await tap(page2,'calendar-filter','ตัวกรอง');panel=await tap(panel,'calendar-filter','สถานะจอง');
 const waiting=findActions(panel,'calendar').find(a=>a.label.includes('รอ'));assert(waiting);
 card=await h.flow.handle(waiting,{source:src});assert(!json(card).includes('Unrelated camera'));
 let pick=findActions(card,'pick-calendar-start')[0];let tail=await h.flow.handle({...pick,input:'2027-01-14'},{source:src});let end=findActions(tail,'pick-calendar-end')[0];card=await h.flow.handle({...end,input:'2027-01-17'},{source:src});
 assert(json(card).includes('Customer 4'));assert(!json(card).includes('Customer 0'));assert(!json(card).includes('Unrelated camera'));
 panel=await tap(card,'calendar-filter','ตัวกรอง');panel=await tap(panel,'calendar-filter','ยอดชำระ');
 const unpaid=findActions(panel,'calendar').find(a=>a.label==='ยอดค้างที่ทราบ');assert(unpaid);card=await h.flow.handle(unpaid,{source:src});
 assert(!json(card).includes('Customer 7'));assert(json(card).includes('Customer 4'));
 await tap(card,'calendar-search','ค้นหา');card=await h.incoming('Customer 5');assert(json(card).includes('Customer 5'));assert(!json(card).includes('Customer 4'));
 panel=await tap(card,'calendar-filter','ตัวกรอง');card=await tap(panel,'calendar','ล้างคำค้น');assert(json(card).includes('Customer 4'));
 card=await tap(card,'calendar','ล้างกล้อง');assert(json(card).includes('ทุกกล้อง'));assert(!json(card).includes('Customer 7'));
});
test('availability-to-quote keeps verified dates and estimate; conflict re-check removes booking action',async()=>{
 const h=harness();const available=await h.handle('available','2027-01-10 | 2027-01-11 | Instax Mini 12');
 const a=findActions(available,'quote-available')[0];assert(a);const priced=await h.flow.handle(a,{source:src});assert(json(priced).includes('฿350'));assert(json(priced).includes('ตรวจล่าสุด'));
 const seed=JSON.parse(findActions(priced,'book-context')[0].input);assert.deepEqual(seed,{camera:'Instax Mini 12',startDate:'2027-01-10',endDate:'2027-01-11',durationDays:2,estimatedAmount:350});
 const conflict=await h.handle('quote','Instax Mini 12 | 2027-01-05 | 2027-01-06');assert(!findActions(conflict,'book-context').length);assert(json(conflict).includes('ไม่ว่าง'));
});
