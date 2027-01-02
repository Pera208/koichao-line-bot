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
 {id:'b1',ref:'KC-OVD',cameraIds:['c0'],customer:'Test overdue',startDate:'2027-01-01',endDate:'2027-01-03',status:'Renting',quotedAmount:300,amountPaid:null,paymentStatus:null,returnScheduledAt:'2027-01-04T18:00:00+07:00'},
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
 const flow=createReadWorkflows({store,reads:()=>Promise.all([store.listInventory(),store.listBookings()]),state,now,scope,handle:async command=>command,intakeModel:model?async(...args)=>{modelCalls++;return model(...args);}:undefined});
 const handle=(action,input='',source=src,options={})=>flow.handle({action,input,...options},{source});
 const incoming=(text,source=src,activated=true)=>flow.handleIncoming({source,activated,message:{text}});
 return {flow,handle,incoming,state,scope,readCount:()=>count,modelCalls:()=>modelCalls};
}
async function bookingSeed(h,m){
 const direct=findActions(m,'book-context')[0];if(direct)return JSON.parse(direct.input);
 const jump=findActions(m,'read-jump').find(x=>['จอง','สร้างการจอง'].includes(x.label));assert(jump,'booking handoff missing');
 const routed=await h.flow.handle(jump,{source:src});assert.equal(routed.action,'book-context');return JSON.parse(routed.input);
}
test('daily dashboard separates current handovers, returns, overdue and payment attention; actionable records',async()=>{
 const h=harness(),m=await h.handle('today'),s=json(m);
 assert.equal(m.type,'flex');assert(s.includes('ส่งมอบกล้อง'));assert(s.includes('รับคืนกล้อง'));assert(s.includes('เกินกำหนดคืน'));
 assert(s.includes('10:00'));assert(s.includes('18:00'));assert(s.includes('แพรว TEST'));assert(s.includes('Test overdue'));assert(s.includes('ตรวจยอดชำระ'));
 assert([...findActions(m,'bookingdetails'),...findActions(m,'read-jump')].some(x=>x.label==='รายละเอียด'));
 const details=await h.handle('bookingdetails','KC-TOD');assert(findActions(details,'pickup').some(a=>a.input==='KC-TOD'));
 assert.equal(h.modelCalls(),0);assert.equal(h.readCount(),4);
});
test('stock pagination, status filtering and camera detail navigation use authoritative inventory',async()=>{
 const h=harness(),m=await h.handle('stock');
 assert(json(m).includes('12 ตัว'));assert(findActions(m,'inventorydetail').length);
 const next=findActions(m,'stock').find(a=>a.label==='หน้าถัดไป');assert(next);
 const page=await h.flow.handle(next,{source:src});assert(json(page).includes('Instax Mini 12'));assert(!json(page).includes('Cam 11'));
 const maintained=await h.handle('stock','Maintenance');assert(json(maintained).includes('Fujifilm Super 120az'));assert(!json(maintained).includes('Canon FTb'));
 const detail=await h.handle('inventorydetail','Canon FTb');
 assert.equal((await bookingSeed(h,detail)).camera,'Canon FTb');assert(findActions(detail,'quote-context').length);
});
test('availability shows free cameras first and retains exception filtering and date shortcuts',async()=>{
 const h=harness(),m=await h.handle('available','2027-01-05 | 2027-01-06'),s=json(m);
 assert.equal(m.type,'flex');assert(s.includes('ไม่ว่าง'));assert(s.includes('Cam 10'));assert(!s.includes('Instax Mini 12'));assert(findActions(m,'available').some(a=>a.label==='หน้าถัดไป'));
 const advanced=await h.flow.handle(findActions(m,'available-filter')[0],{source:src});const unavailable=await h.flow.handle(findActions(advanced,'available').find(a=>a.label==='กล้องไม่ว่าง'),{source:src});const us=json(unavailable);assert(us.includes('เลยกำหนดคืน'));assert(us.includes('กล้องไม่พร้อมใช้งาน'));assert(us.includes('Canon FTb'));assert(!us.includes('Cam 10'));
 assert(findActions(unavailable,'conflicts').length||findActions(unavailable,'read-jump').some(a=>a.label==='ดูคิว'));
 const targeted=await h.handle('available','2027-01-10 | 2027-01-10 | Instax Mini 12');
 const adv=await h.flow.handle(findActions(targeted,'available-filter')[0],{source:src});const p=findActions(adv,'available').find(a=>a.label==='พรุ่งนี้');const tomorrow=await h.flow.handle(p,{source:src});assert(json(tomorrow).includes('Instax Mini 12'));assert(!json(tomorrow).includes('Canon FTb'));
 const seed=await bookingSeed(h,targeted);assert.equal(seed.camera,'Instax Mini 12');assert.equal(seed.startDate,'2027-01-10');assert.equal(seed.endDate,'2027-01-10');
 const picker=findActions(targeted,'pick-available-start')[0];const first=await h.flow.handle({...picker,input:'2027-01-10'},{source:src});const end=findActions(first,'pick-available-end')[0];const picked=await h.flow.handle({...end,input:'2027-01-13'},{source:src});assert(json(picked).includes('Instax Mini 12'));assert(!json(picked).includes('Canon FTb'));
});
test('selected camera and date picker sessions isolated to staff/chat; incoming messages preserve selection',async()=>{
 const h=harness(async(text)=>({intent:'available',start:'2027-01-06',end:'2027-01-06'}));
 await h.handle('available-context','Instax Mini 12');
 assert.equal(await h.incoming('พรุ่งนี้',{...src,userId:'staff-b'}),null);
 const r=await h.incoming('พรุ่งนี้');assert(json(r).includes('Instax Mini 12'));assert(!json(r).includes('Canon FTb'));assert.equal(h.modelCalls(),0);
 assert.equal(await h.incoming('โอเค'),null);assert.equal(h.modelCalls(),0);
 await h.handle('pick-available-start','2027-01-08',src,{context:JSON.stringify({cameraNames:['Instax Mini 12']})});
 const wrong=await h.handle('pick-available-end','2027-01-10',{...src,userId:'staff-b'});assert(json(wrong).includes('หมดเวลา'));
 const card=await h.handle('pick-available-end','2027-01-10');assert(json(card).includes('Instax Mini 12'));assert(!json(card).includes('Canon FTb'));
});
test('booking selector human query and exact details expose relevant data and only eligible actions',async()=>{
 const h=harness(),selector=await h.handle('select-pickup'),s=json(selector);
 assert(s.includes('แพรว TEST'));assert(s.includes('Test future'));assert(s.indexOf('แพรว TEST')<s.indexOf('Test future'));
 assert(findActions(selector,'pickup').some(a=>a.input.includes('KC-TOD'))||findActions(selector,'read-jump').some(a=>a.label==='ส่งมอบกล้อง'));assert(!findActions(selector,'pickup').some(a=>a.input.includes('KC-FUTURE')));
 await h.flow.handle(findActions(selector,'selector-search')[0],{source:src});const byCustomer=await h.incoming('แพรว');assert(json(byCustomer).includes('แพรว'));assert(!json(byCustomer).includes('Test future'));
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
 const m=await h.incoming('5 วัน');assert(json(m).includes('฿875'));assert.equal(h.modelCalls(),0);
 const seed=await bookingSeed(h,m);assert.equal(seed.camera,'Instax Mini 12');assert.equal(seed.durationDays,5);assert.equal(seed.estimatedAmount,875);
 const structured=await h.handle('quote','Cam 7 + Instax Mini 12 | 2027-01-10 | 2027-01-11');
 assert(json(structured).includes('฿550'));assert.equal(h.modelCalls(),0);
 const another=await bookingSeed(h,structured);assert.equal(another.startDate,'2027-01-10');assert.equal(another.endDate,'2027-01-11');assert.equal(another.estimatedAmount,550);
});
test('natural store question uses the same deterministic selector/card and actual recorded payments',async()=>{
 const h=harness(async input=>input.includes('แพรว')?{intent:'select-payment',customer:'แพรว',query:'แพรว'}:{intent:'calendar',status:'renting'});
 const pay=await h.handle('businessquery','ลูกค้าแพรวจ่ายเงินครบหรือยัง');assert(json(pay).includes('แพรว'));assert(json(pay).includes('฿375'));assert(!json(pay).includes('Test future'));assert.equal(h.modelCalls(),0);assert.equal(h.readCount(),2);
 const renting=await h.handle('businessquery','ตอนนี้กล้องรุ่นไหนกำลังเช่า');assert(json(renting).includes('Test overdue'));assert(!json(renting).includes('แพรว TEST'));
});
test('revenue known outstanding and unknown stay separate; no estimate becomes a recorded payment',async()=>{
 const h=harness(),m=await h.handle('revenue','2027-01');
 assert(json(m).includes('ค้างชำระ'));assert(json(m).includes('฿575'));assert(json(m).includes('ไม่ทราบยอดค้าง 2 รายการ'));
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
 let filters=await tap(card,'calendar-filter','ตัวกรอง');filters=await tap(filters,'calendar-filter','ช่วงเวลา');card=await tap(filters,'calendar','30 วันข้างหน้า');assert(json(card).includes('Customer 0'));
 let page2=await tap(card,'calendar','หน้าถัดไป');assert(json(page2).includes('Customer 6'));assert(!json(page2).includes('Unrelated camera'));
 const detail=[...findActions(page2,'bookingdetails'),...findActions(page2,'read-jump')].find(a=>a.label==='รายละเอียด');assert(detail);const detailCard=await h.flow.handle(detail,{source:src});
 page2=await tap(detailCard,'calendar','กลับรายการเดิม');assert(json(page2).includes('Customer 6'));assert(!json(page2).includes('Unrelated camera'));
 let panel=await tap(page2,'calendar-filter','ตัวกรอง');panel=await tap(panel,'calendar-filter','สถานะจอง');
 const waiting=findActions(panel,'calendar').find(a=>a.label.includes('รอ'));assert(waiting);
 card=await h.flow.handle(waiting,{source:src});assert(!json(card).includes('Unrelated camera'));
 let dates=await tap(card,'calendar-filter','ตัวกรอง');dates=await tap(dates,'calendar-filter','ช่วงเวลา');let pick=findActions(dates,'pick-calendar-start')[0];let tail=await h.flow.handle({...pick,input:'2027-01-14'},{source:src});let end=findActions(tail,'pick-calendar-end')[0];card=await h.flow.handle({...end,input:'2027-01-17'},{source:src});
 assert(json(card).includes('Customer 4'));assert(!json(card).includes('Customer 0'));assert(!json(card).includes('Unrelated camera'));
 panel=await tap(card,'calendar-filter','ตัวกรอง');panel=await tap(panel,'calendar-filter','ยอดชำระ');
 const unpaid=findActions(panel,'calendar').find(a=>a.label==='ยอดค้างที่ทราบ');assert(unpaid);card=await h.flow.handle(unpaid,{source:src});
 assert(!json(card).includes('Customer 7'));assert(json(card).includes('Customer 4'));
 await tap(card,'calendar-search','ค้นหา');card=await h.incoming('Customer 5');assert(json(card).includes('Customer 5'));assert(!json(card).includes('Customer 4'));
 panel=await tap(card,'calendar-filter','ตัวกรอง');card=await tap(panel,'calendar','ล้างคำค้น');assert(json(card).includes('Customer 4'));
 card=await tap(card,'calendar','ทุกกล้อง');assert(!findActions(card,'calendar').some(a=>a.label==='ทุกกล้อง'));assert(!json(card).includes('Customer 7'));
});
test('availability-to-quote keeps verified dates and estimate; conflict re-check removes booking action',async()=>{
 const h=harness();const available=await h.handle('available','2027-01-10 | 2027-01-11 | Instax Mini 12');
 const a=findActions(available,'quote-available')[0]??findActions(available,'read-jump').find(x=>x.label==='ราคา');assert(a);const priced=await h.flow.handle(a,{source:src});assert(json(priced).includes('฿350'));assert(json(priced).includes('ตรวจล่าสุด'));
 const seed=await bookingSeed(h,priced);assert.equal(seed.camera,'Instax Mini 12');assert.equal(seed.startDate,'2027-01-10');assert.equal(seed.endDate,'2027-01-11');assert.equal(seed.durationDays,2);assert.equal(seed.estimatedAmount,350);assert.equal(seed.returnTo.verb,'available');
 const conflict=await h.handle('quote','Instax Mini 12 | 2027-01-05 | 2027-01-06');assert(!findActions(conflict,'book-context').length);assert(json(conflict).includes('ไม่ว่าง'));
});
test('unactivated read input never touches data, provider, or state, even inside active queries',async()=>{
 const h=harness(async()=>{throw Error('must not call')});
 await h.handle('available-context','Instax Mini 12');
 const snapshot=structuredClone(h.state.getSession(scope(src))),calls=h.readCount();
 for(const raw of ['พรุ่งนี้มีนัด 3 โมง','ยกเลิก','เมนู','Canon FTb','5 วัน','#ไม่เกี่ยว']){
   assert.equal(await h.incoming(raw,src,false),null);
   assert.deepEqual(h.state.getSession(scope(src)),snapshot);
 }
 assert.equal(h.readCount(),calls);assert.equal(h.modelCalls(),0);
 const explicit=await h.incoming('พรุ่งนี้');assert(json(explicit).includes('Instax Mini 12'));
 assert.equal(h.state.getSession(scope(src)),undefined);
 assert.equal(await h.incoming('พรุ่งนี้มีนัด 3 โมง',src,false),null);
 assert.equal(h.modelCalls(),0);
});
test('multi-conflict selector and detail return restore original scoped availability',async()=>{
 const duplicate={...fixtureBookings[1],id:'b7',ref:'KC-SECOND',customer:'Second customer',startDate:'2027-01-07',endDate:'2027-01-10'};
 const h=harness(undefined,{bookings:[...fixtureBookings,duplicate]});
 const a=await h.handle('available','2027-01-05 | 2027-01-10 | Instax Mini 12');
 const find=(m,verb,label)=>[...findActions(m,verb),...findActions(m,'read-jump')].find(x=>x.label===label);
 const conflicts=await h.flow.handle(find(a,'conflicts','ดูคิว'),{source:src});
 assert(json(conflicts).includes('แพรว TEST'));assert(json(conflicts).includes('Second customer'));assert(!json(conflicts).includes('Test overdue'));
 const detail=await h.flow.handle(find(conflicts,'bookingdetails','รายละเอียด'),{source:src});
 const back=await h.flow.handle(find(detail,'conflicts','กลับคิวที่ชน'),{source:src});
 assert(json(back).includes('แพรว TEST'));assert(json(back).includes('Second customer'));
 const original=await h.flow.handle(find(back,'available','กลับผลเช็กวันว่าง'),{source:src});
 assert(json(original).includes('Instax Mini 12'));assert(!json(original).includes('Canon FTb'));
 assert(json(original).includes('5–10 ม.ค. 2570'));assert.equal(h.modelCalls(),0);
});
test('local-first explicit natural quote and availability use zero provider calls',async()=>{
 const h=harness(async()=>{throw Error('not needed')});
 const a=await h.handle('quote','Canon FTb 3 วัน');assert(json(a).includes('฿300'));assert.equal(h.readCount(),1);
 const b=await h.handle('businessquery','คำนวณราคา Canon FTb 3 วัน');assert(json(b).includes('฿300'));assert.equal(h.readCount(),2);
 const c=await h.handle('available','Instax Mini 12 ว่างพรุ่งนี้ไหม');assert(json(c).includes('Instax Mini 12'));
 assert.equal(h.modelCalls(),0);
});
const metricValue=(card,label)=>{
 let val;const walk=x=>{if(!x||typeof x!=='object')return;if(x.type==='box'&&x.contents?.[0]?.text===label&&/^\d+$/.test(x.contents?.[1]?.text??''))val=Number(x.contents[1].text);for(const v of Object.values(x))walk(v);};walk(card);return val;
};
test('combined home and scoped dashboard agree on late pickup and overdue return counts',async()=>{
 const late={...fixtureBookings[1],id:'late',ref:'KC-LATE',customer:'Late pickup ONLY',startDate:'2027-01-03',endDate:'2027-01-07',pickupScheduledAt:null,amountPaid:null};
 const overdue=fixtureBookings[0],history=fixtureBookings[4];
 for(const [bookings,expected] of [[[late],1],[[overdue],1],[[late,overdue,history],2],[[],0]]){
   const h=harness(undefined,{bookings}),home=await h.flow.home({source:src});
   assert.equal(metricValue(home,'ส่งมอบวันนี้'),0);assert.equal(metricValue(home,'รับคืนวันนี้'),0);assert.equal(metricValue(home,'เกินกำหนด'),expected);
   const link=findActions(home,'today').find(x=>x.label==='เกินกำหนด');assert(link);const overdueCard=await h.flow.handle(link,{source:src});
   assert.equal(metricValue(overdueCard,'เกินกำหนด'),expected);
   assert.equal(json(overdueCard).includes('Late pickup ONLY'),bookings.includes(late));
   assert.equal(json(overdueCard).includes('Test overdue'),bookings.includes(overdue));
   assert.equal(json(overdueCard).includes('ไม่มีงานเกินกำหนด'),!expected);
   assert(!json(overdueCard).includes('Test history'));
   const expanded=await h.handle('today');
   assert.equal(metricValue(expanded,'เกินกำหนด'),expected);assert(!json(expanded).includes('Test history'));
   assert.equal(h.modelCalls(),0);assert.equal(h.readCount(),6);
 }
});
test('home read failure is explicit, no fake zero metrics, navigation remains available',async()=>{
 const state=createStaffState(),flow=createReadWorkflows({reads:async()=>{throw Error('offline')},store:{},state,scope,now});
 const m=await flow.home({source:src});
 assert.equal(metricValue(m,'เกินกำหนด'),undefined);assert(json(m).includes('โหลดสรุปงานไม่สำเร็จ'));assert(json(m).includes('#จองกล้อง'));
});
test('home next task uses real pending pickup or renting return; historical rows excluded',async()=>{
 const h=harness(undefined,{bookings:[fixtureBookings[4],fixtureBookings[5],fixtureBookings[3]]});
 const home=await h.flow.home({source:src});
 assert.equal(metricValue(home,'ส่งมอบวันนี้'),0);assert.equal(metricValue(home,'รับคืนวันนี้'),0);assert.equal(metricValue(home,'เกินกำหนด'),0);
 assert(findActions(home,'bookingdetails').some(a=>a.input==='KC-FUTURE'));
 assert(!findActions(home,'bookingdetails').some(a=>a.input==='KC-HISTORY'));
});
test('availability status filter retains total scope counts and camera/date',async()=>{
 const h=harness();const original=await h.handle('available','2027-01-05 | 2027-01-06');
 const filter=await h.flow.handle(findActions(original,'available-filter')[0],{source:src});
 const a=findActions(filter,'available').find(a=>a.label==='กล้องที่ว่าง');assert(a);
 const filtered=await h.flow.handle(a,{source:src});
 assert.equal(metricValue(filtered,'ว่างให้เช่า'),metricValue(original,'ว่างให้เช่า'));
 assert.equal(metricValue(filtered,'ไม่ว่าง'),metricValue(original,'ไม่ว่าง'));
 assert(metricValue(filtered,'ไม่ว่าง')>0);
 assert(!json(filtered).includes('Canon FTb'));
 assert(json(filtered).includes('5–6 ม.ค. 2570'));
});
test('fresh explicit quote never inherits a camera from an old prompt; intentional input does',async()=>{
 const h=harness();await h.handle('quote-context','Canon FTb');
 const fresh=await h.handle('quote','3 วัน');
 assert(!json(fresh).includes('฿300'));assert(!findActions(fresh,'book-context').length);assert(json(fresh).includes('กล้อง'));
 await h.handle('quote-context','Canon FTb');
 const followup=await h.incoming('3 วัน');assert(json(followup).includes('฿300'));assert.equal((await bookingSeed(h,followup)).camera,'Canon FTb');
});
test('late contractual task with appointment today is counted once in overdue group',async()=>{
 const late={...fixtureBookings[1],id:'rescheduled',ref:'KC-RESCHEDULED',customer:'Late rescheduled pickup',startDate:'2027-01-03',endDate:'2027-01-06',pickupScheduledAt:'2027-01-05T13:00:00+07:00'};
 const h=harness(undefined,{bookings:[late]});const home=await h.flow.home({source:src});
 assert.equal(metricValue(home,'ส่งมอบวันนี้'),0);assert.equal(metricValue(home,'เกินกำหนด'),1);
 const pickup=await h.flow.handle(findActions(home,'today').find(a=>a.label==='ส่งมอบวันนี้'),{source:src});assert(!json(pickup).includes('Late rescheduled pickup'));
 const overdue=await h.flow.handle(findActions(home,'today').find(a=>a.label==='เกินกำหนด'),{source:src});assert(json(overdue).includes('Late rescheduled pickup'));
 assert.equal(metricValue(overdue,'เกินกำหนด'),1);
});

test('availability metrics open scoped status filters with unchanged date and totals',async()=>{
 const h=harness(),m=await h.handle('available','2027-01-05 | 2027-01-07');
 const blocked=findActions(m,'available').find(a=>a.label==='กล้องไม่ว่าง');assert.ok(blocked);
 const filtered=await h.flow.handle(blocked,{source:src});assert.match(json(filtered),/เฉพาะกล้องไม่ว่าง/);assert.match(json(filtered),/5–7 ม.ค. 2570/);
 assert.equal(metricValue(filtered,'ว่างให้เช่า'),metricValue(m,'ว่างให้เช่า'));
 assert.equal(metricValue(filtered,'ไม่ว่าง'),metricValue(m,'ไม่ว่าง'));
});
test('default schedule surfaces overdue active bookings from prior months first and defaults to all active across all dates',async()=>{
 const priorOverdue={id:'old-ovd',ref:'KC-OLD-OVD',cameraIds:['c0'],customer:'Prior month overdue',startDate:'2026-12-01',endDate:'2026-12-03',status:'Renting',quotedAmount:300,amountPaid:0};
 const current={id:'cur',ref:'KC-CUR',cameraIds:['c1'],customer:'Current booking',startDate:'2027-01-10',endDate:'2027-01-11',status:'Pending',quotedAmount:350,amountPaid:0};
 const farFuture={id:'far',ref:'KC-FAR',cameraIds:['c1'],customer:'Far future booking',startDate:'2027-04-10',endDate:'2027-04-12',status:'Pending',quotedAmount:525,amountPaid:0};
 const done={id:'done',ref:'KC-DONE',cameraIds:['c1'],customer:'Completed booking',startDate:'2027-01-06',endDate:'2027-01-07',status:'Completed',quotedAmount:350,amountPaid:350};
 const cancelled={id:'can',ref:'KC-CAN',cameraIds:['c1'],customer:'Cancelled booking',startDate:'2027-01-08',endDate:'2027-01-09',status:'Cancelled',quotedAmount:350,amountPaid:0};
 const h=harness(undefined,{bookings:[current,farFuture,done,cancelled,priorOverdue]});
 const schedule=await h.handle('calendar');
 const rendered=json(schedule);
 assert(rendered.includes('ทุกช่วงเวลา'));
 assert(rendered.includes('Prior month overdue'));
 assert(rendered.includes('Current booking'));
 assert(rendered.includes('Far future booking'));
 assert(!rendered.includes('Completed booking'));
 assert(!rendered.includes('Cancelled booking'));
 assert(rendered.indexOf('Prior month overdue')<rendered.indexOf('Current booking'));
 assert(rendered.indexOf('Current booking')<rendered.indexOf('Far future booking'));
 const dateBtn=findActions(schedule,'calendar-filter').find(a=>a.label==='เปลี่ยนช่วงวัน');
 assert(dateBtn);
 const datesPanel=await h.flow.handle(dateBtn,{source:src});
 assert(json(datesPanel).includes('✓ ทุกช่วงเวลา'));
});
test('calendarFilter preserves page, honors handover basis count, and uses info tone',async()=>{
 const rows=Array.from({length:8},(_,i)=>({id:'pg'+i,ref:'PG-'+i,cameraIds:['c1'],customer:'Page '+i,startDate:'2027-01-'+String(10+i).padStart(2,'0'),endDate:'2027-01-'+String(10+i).padStart(2,'0'),status:'Pending',quotedAmount:175,amountPaid:0}));
 const h=harness(undefined,{bookings:rows});
 const page1=await h.handle('calendar');
 const next=findActions(page1,'calendar').find(a=>a.label==='หน้าถัดไป');assert(next);
 const page2=await h.flow.handle(next,{source:src});assert(json(page2).includes('Page 6'));
 const panel=await h.flow.handle(findActions(page2,'calendar-filter').find(a=>a.label==='ตัวกรอง'),{source:src});
 assert.doesNotMatch(json(panel),/#16794D/);
 assert.match(json(panel),/#245B9E/);
 const back=findActions(panel,'calendar').find(a=>a.label==='กลับตารางเช่า');assert(back);
 const restored=await h.flow.handle(back,{source:src});
 assert(json(restored).includes('Page 6'));
});
test('filtered pickup-today dashboard shows real overdue reminder instead of fake zero',async()=>{
 const h=harness();
 const home=await h.flow.home({source:src});
 const pickupBtn=findActions(home,'today').find(a=>a.label==='ส่งมอบวันนี้');assert(pickupBtn);
 const card=await h.flow.handle(pickupBtn,{source:src});
 assert.equal(metricValue(card,'ส่งมอบวันนี้'),1);
 assert.equal(metricValue(card,'เกินกำหนด'),undefined);
 assert.match(json(card),/มีงานเกินกำหนด 1 รายการ/);
});
test('availability, stock, selector and calendar filters all render info Flex filterCards',async()=>{
 const h=harness();
 const avail=await h.handle('available','2027-01-10 | 2027-01-12');
 const availPanel=await h.flow.handle(findActions(avail,'available-filter')[0],{source:src});
 assert.equal(availPanel.type,'flex');assert.match(json(availPanel),/#245B9E/);
 const stock=await h.handle('stock');
 const stockPanel=await h.flow.handle(findActions(stock,'stock-filter')[0],{source:src});
 assert.equal(stockPanel.type,'flex');assert.match(json(stockPanel),/#245B9E/);
 const sel=await h.handle('select-payment');
 const selPanel=await h.flow.handle(findActions(sel,'selector-filter')[0],{source:src});
 assert.equal(selPanel.type,'flex');assert.match(json(selPanel),/#245B9E/);
 const cal=await h.handle('calendar');
 const calPanel=await h.flow.handle(findActions(cal,'calendar-filter').find(a=>a.label==='ตัวกรอง'),{source:src});
 assert.equal(calPanel.type,'flex');assert.match(json(calPanel),/#245B9E/);
});
test('active read views use listActiveBookings when available while revenue keeps full listBookings',async()=>{
 let activeCalls=0,fullCalls=0;
 const inv=[{id:'c1',name:'Canon FTb',pricePerDay:150,status:'Available',condition:'Good'}];
 const activeRows=[{id:'a1',ref:'KC-A1',cameraIds:['c1'],customer:'Active',startDate:'2027-01-10',endDate:'2027-01-11',status:'Pending',quotedAmount:300,amountPaid:0}];
 const store={
  listInventory:async()=>inv,
  listActiveBookings:async()=>{activeCalls++;return activeRows;},
  listBookings:async()=>{fullCalls++;return activeRows;},
 };
 const state=createStaffState({now:()=>new Date('2027-01-07T04:00:00Z').getTime()});
 const flow=createReadWorkflows({store,state,now:()=>new Date('2027-01-07T04:00:00Z'),scope:s=>s.userId+':read',handle:async()=>null});
 await flow.home({source:src});
 await flow.handle({action:'today',input:''},{source:src});
 await flow.handle({action:'calendar',input:''},{source:src});
 await flow.handle({action:'stock',input:''},{source:src});
 assert.equal(activeCalls,4);assert.equal(fullCalls,0);
 await flow.handle({action:'revenue',input:'2027-01'},{source:src});
 assert.equal(fullCalls,1);
});
test('finance shows live non-cancelled counts and revenue places payment jumps in footer',async()=>{
 const bookings=[
  {id:'b1',ref:'KC-1',cameraIds:['c1'],customer:'A',startDate:'2027-01-10',endDate:'2027-01-11',status:'Pending',quotedAmount:300,amountPaid:100},
  {id:'b2',ref:'KC-2',cameraIds:['c1'],customer:'B',startDate:'2027-01-12',endDate:'2027-01-13',status:'Renting',quotedAmount:300,amountPaid:null},
  {id:'b3',ref:'KC-3',cameraIds:['c1'],customer:'C',startDate:'2027-01-14',endDate:'2027-01-15',status:'Completed',quotedAmount:200,amountPaid:250},
  {id:'b4',ref:'KC-4',cameraIds:['c1'],customer:'Cancelled',startDate:'2027-01-15',endDate:'2027-01-16',status:'Cancelled',quotedAmount:500,amountPaid:null},
 ];
 const h=harness(undefined,{bookings});
 const fin=await h.handle('finance');
 const finBody=json(fin.contents.body);
 assert.match(finBody,/ค้างชำระ/);assert.match(finBody,/ไม่ทราบยอด/);
 assert.match(finBody,/"text":"1"/);
 assert.match(finBody,/ยอดชำระผิดปกติ\/เกินยอด 1 รายการ/);
 const rev=await h.handle('revenue','2027-01');
 assert.ok(rev.contents.footer?.contents?.length>0);
 assert.match(json(rev.contents.footer),/ค้างชำระ/);
 assert.match(json(rev.contents.footer),/ไม่ทราบยอด/);
 assert.doesNotMatch(json(rev.quickReply),/ค้างชำระ/);
});
test('conflicted camera availability row includes direct วันว่างถัดไป jump alongside ดูคิว',async()=>{
 const h=harness(),card=await h.handle('available','2027-01-05 | 2027-01-06 | Instax Mini 12');
 const jumps=findActions(card,'available-ranges').concat(findActions(card,'read-jump').filter(a=>a.label==='วันว่างถัดไป'));
 assert(jumps.length>=1);
 const conflicts=findActions(card,'conflicts').concat(findActions(card,'read-jump').filter(a=>a.label==='ดูคิว'));
 assert(conflicts.length>=1);
});
test('selector, detail actions, and home open exact booking even when Notion rows share a duplicate Booking Ref',async()=>{
 const dupA={...fixtureBookings[1],id:'11111111-1111-1111-1111-111111111111',ref:'-',customer:'k3ndo0o0',startDate:'2027-01-04',endDate:'2027-01-15',pickupScheduledAt:null,status:'Pending',quotedAmount:null,amountPaid:null};
 const dupB={...fixtureBookings[4],id:'22222222-2222-2222-2222-222222222222',ref:'-',customer:'lipda',startDate:'2026-05-30',endDate:'2026-06-03',status:'Completed',quotedAmount:null,amountPaid:null};
 const h=harness(undefined,{bookings:[dupA,dupB]});
 const search=await h.handle('bookingdetails');
 const rowJumps=findActions(search,'read-jump').filter(a=>a.label==='รายละเอียด');
 assert.equal(rowJumps.length,2);
 const detailA=await h.flow.handle(rowJumps[0],{source:src});
 assert.doesNotMatch(json(detailA),/ไม่พบการจองเดิมจากข้อมูลปัจจุบัน/);
 assert.match(json(detailA),/k3ndo0o0/);
 assert.match(json(detailA),/4 ม\.ค\. 2570/);
 const detailB=await h.flow.handle(rowJumps[1],{source:src});
 assert.doesNotMatch(json(detailB),/ไม่พบการจองเดิมจากข้อมูลปัจจุบัน/);
 assert.match(json(detailB),/lipda/);
 assert.match(json(detailB),/30 พ\.ค\. 2569/);
 assert.match(json(detailB),/3 มิ\.ย\. 2569/);
 const home=await h.flow.home({source:src});
 const homeAct=findActions(home,'bookingdetails')[0];
 assert.equal(homeAct.input,dupA.id);
 const homeDetail=await h.flow.handle(homeAct,{source:src});
 assert.match(json(homeDetail),/k3ndo0o0/);
 assert.match(json(homeDetail),/4 ม\.ค\. 2570/);
 const manualAmbiguous=await h.handle('bookingdetails','-');
 assert.equal(manualAmbiguous.type,'flex');
 assert.match(json(manualAmbiguous),/k3ndo0o0/);
 assert.match(json(manualAmbiguous),/lipda/);
});
test('selector-filter provides working filter choices for pickup, return, edit, cancel, and search; maintenance camera hides create CTA; focused KPI shows 1-tap handover',async()=>{
 const h=harness();
 for(const verb of ['select-pickup','select-return','select-edit','select-cancel','bookingdetails']){
  const list=await h.handle(verb);
  const filterBtn=findActions(list,'selector-filter')[0];
  assert.ok(filterBtn,`missing selector-filter on ${verb}`);
  const panel=await h.flow.handle(filterBtn,{source:src});
  const panelJson=json(panel);
  assert.doesNotMatch(panelJson,/ไม่มีรายการ/,`${verb} filter panel should not be empty`);
  assert.ok(findActions(panel,verb).length>=3,`${verb} filter panel should expose filter choices`);
 }
 const pickupList=await h.handle('select-pickup');
 const pickupFilterPanel=await h.flow.handle(findActions(pickupList,'selector-filter')[0],{source:src});
 const lateChoice=findActions(pickupFilterPanel,'select-pickup').find(a=>a.label.includes('เลยวันรับ'));
 assert.ok(lateChoice);
 const lateView=await h.flow.handle(lateChoice,{source:src});
 assert.match(json(lateView),/เลยวันรับ/);
 const returnList=await h.handle('select-return');
 const returnFilterPanel=await h.flow.handle(findActions(returnList,'selector-filter')[0],{source:src});
 const overdueChoice=findActions(returnFilterPanel,'select-return').find(a=>a.label.includes('เกินกำหนดคืน'));
 assert.ok(overdueChoice);
 const overdueView=await h.flow.handle(overdueChoice,{source:src});
 assert.match(json(overdueView),/เกินกำหนดคืน/);

 const maintCam=fixtureInventory.find(c=>c.status==='Maintenance');
 assert.ok(maintCam);
 const camDetail=await h.handle('inventorydetail',JSON.stringify({cameraId:maintCam.id}));
 assert.doesNotMatch(json(camDetail),/"label":"สร้างการจอง"/);

 const home=await h.flow.home({source:src});
 const pickupKpi=findActions(home,'today').find(a=>a.label==='ส่งมอบวันนี้');
 const focusedPickup=await h.flow.handle(pickupKpi,{source:src});
 assert.match(json(focusedPickup),/"label":"ส่งมอบกล้อง"/);
});



