import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createOperations,scope} from '../src/operations.mjs';
import {createStaffState} from '../src/staff-state.mjs';
import {createHandler,matchCommand} from '../src/bot.mjs';
import {createServer,readConfig} from '../src/server.mjs';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const now=()=>new Date('2027-01-05T05:00:00.000Z');
const staff={type:'user',userId:'fake-staff'}, other={type:'user',userId:'other-staff'}, group={type:'group',groupId:'fake-group',userId:'fake-staff'};
const config={staffIds:['fake-staff','other-staff'],groupId:'fake-group',allowStaffDm:true,notionReadEnabled:true,notionWriteEnabled:true,redactedTest:false};
const form='#สร้างการจอง\nลูกค้า: Fictional Person\nกล้อง: DemoCam\nวันรับ: ๕/๑/๒๕๗๐\nวันคืน: ๗ ม.ค. ๒๕๗๐\nวิธีรับ: นัดรับ\nวิธีคืน: EMS\nติดต่อ: fictional@example.invalid\nที่อยู่: Fictional Address';
const clone=x=>structuredClone(x);
function harness(overrides={},plan,intakeModel){
  const inventory=Array.from({length:12},(_,i)=>({id:`00000000-0000-0000-0000-${String(i+1).padStart(12,'0')}`,name:i===0?'DemoCam':`OtherCam ${i}`,status:'Available',condition:'Good',pricePerDay:100+i}));
  const bookings=[];const writes=[];let reads=0,refCount=0,tokens=0,modelCalls=0,stateCalls=0,stateMutations=0;
  const store={
    async listInventory(){reads++;return clone(inventory);},async listBookings(){reads++;return clone(bookings);},async getBooking(id){reads++;return clone(bookings.find(b=>b.id===id)??null);},
    async createBooking(draft){writes.push({kind:'create',draft:clone(draft)});const b={...draft,id:`10000000-0000-0000-0000-${String(bookings.length+1).padStart(12,'0')}`,status:'Pending',paymentStatus:null,amountPaid:null,pickedUpAt:null,returnedAt:null,totalRevenueEstimate:null};bookings.push(b);return clone(b);},
    async updateBooking(id,patch){writes.push({kind:'update',patch:clone(patch)});let b=bookings.find(b=>b.id===id);Object.assign(b,patch);return clone(b);},
  };
  let elapsed=0;const testNow=()=>new Date(now().getTime()+elapsed);
  const cfg={...config,...overrides},rawState=createStaffState({now:()=>testNow().getTime(),tokenFactory:()=>`token-${++tokens}`});const state=Object.fromEntries(Object.entries(rawState).map(([k,f])=>[k,(...args)=>{stateCalls++;if(!['getSession','peekSession','inspect'].includes(k))stateMutations++;return f(...args);} ]));const model=typeof intakeModel==='function'?async(...args)=>{modelCalls++;return intakeModel(...args);}:undefined;const ops=createOperations(cfg,{store,plan,intakeModel:model,state,now:testNow,refFactory:()=>`KC-TEST${++refCount}`});
  const replies=new Map();let sequence=0;const handler=createHandler(cfg,{operations:ops,reply:async(token,messages)=>{replies.set(token,messages.at(-1));return {sentMessages:[{id:token}]};}});
  const send=async(text,source=staff,extra={})=>{const replyToken=`fake-reply-${++sequence}`;await handler({type:'message',source,replyToken,message:{type:'text',text,...extra}});return replies.get(replyToken)??null;};
  const postback=async(action,date,source=staff)=>{const replyToken=`fake-reply-${++sequence}`;await handler({type:'postback',source,replyToken,postback:{data:action.includes('=')?action:new URLSearchParams({action}).toString(),params:{date}}});return replies.get(replyToken)??null;};
  const tap=async(action,input='',source=staff)=>{const replyToken='fake-reply-'+(++sequence);await handler({type:'postback',source,replyToken,postback:{data:action.includes('=')?action:new URLSearchParams({action,input}).toString()}});return replies.get(replyToken)??null;};
  return {inventory,bookings,writes,store,send,postback,tap,rawState,advance:ms=>{elapsed+=ms;},reads:()=>reads,modelCalls:()=>modelCalls,counters:()=>({reads,models:modelCalls,stateCalls,stateMutations,writes:writes.length,replies:replies.size}),lastMessageId:()=>`fake-reply-${sequence}`};
}
function json(m){return JSON.stringify(m);}
function flatActions(m,out=[]){if(m&&typeof m==='object'){if(['message','postback','datetimepicker'].includes(m.type)&&m.label)out.push(m);for(const v of Object.values(m))flatActions(v,out);}return out;}
function confirmation(m){return flatActions(m).find(a=>a?.text?.startsWith('#ยืนยัน ')||new URLSearchParams(a?.data??'').get('action')==='confirm');}
function metricValue(m,label){let result=null;function walk(n){if(!n||typeof n!=='object')return;if(Array.isArray(n.contents)&&n.contents.some(x=>x.type==='text'&&x.text===label)){result=n.contents.find(x=>x.type==='text'&&x.text!==label)?.text??result;}for(const v of Object.values(n))walk(v);}walk(m);return result;}

function hasConfirm(m){return Boolean(confirmation(m));}
function token(m){const a=confirmation(m);assert(a,`missing confirmation: ${JSON.stringify(m).slice(0,900)}`);return a.text??'#ยืนยัน '+new URLSearchParams(a.data).get('input');}
function refFrom(m){return json(m).match(/KC-TEST\d+/)?.[0];}

test('all read-only menu features work against fake Notion, with paging and no writes',async()=>{
  const h=harness();let m=await h.send('#สต็อกกล้อง');assert.equal(m.type,'flex');assert(json(m).includes('DemoCam'));assert(json(m).includes('หน้าถัดไป'));
  const next=m.quickReply?.items?.map(x=>x.action).find(a=>a?.label==='หน้าถัดไป')??null;
  if(next?.type==='postback'){const p=new URLSearchParams(next.data);m=await h.tap(p.get('action'),p.get('input')??'');}else m=await h.send('#สต็อกกล้อง | หน้า=2');
  assert(json(m).includes('OtherCam'));assert(!json(m).includes('DemoCam'));
  m=await h.send('#เช็กกล้องว่าง ๕/๑/๒๕๗๐ | ๗/๑/๒๕๗๐');assert(json(m).includes('2027-01-05'));assert.match(String(metricValue(m,'ว่างให้เช่า')),/^12(?: ตัว)?$/);assert(json(m).includes('หน้าถัดไป'));
  m=await h.send('#เช็กกล้องว่าง 2027-01-05 | 2027-01-07 | หน้า=2');assert(json(m).includes('OtherCam'));
  m=await h.send('#คำนวณราคา DemoCam | 3');assert(json(m).includes('฿300'));
  m=await h.send('#ตารางเช่า');assert.equal(m.type,'flex');m=await h.send('#สรุปรายได้ 2027-01');assert.equal(m.type,'flex');
  assert.equal(h.writes.length,0);assert.equal(h.modelCalls(),0);
});

test('create, revise a draft and confirm once; review contains customer details, final receipt stays concise',async()=>{
  const h=harness();let m=await h.send(form);let first=token(m);assert.equal(h.writes.length,0);assert(json(m).includes('Fictional Person'));assert(json(m).includes('fictional@example.invalid'));assert(json(m).includes('Fictional Address'));
  m=await h.send(first,other);assert.equal(h.writes.length,0);assert(json(m).includes('ไม่พบร่าง'));
  const editToken=first.split(' ')[1];m=await h.send(`#แก้ร่าง ${editToken}\nราคา: 275`);const second=token(m);assert.notEqual(first,second);
  await h.send(first);assert.equal(h.writes.length,0);
  m=await h.send(second);assert.equal(h.writes.length,1);assert.equal(h.bookings[0].quotedAmount,275);assert.equal(h.bookings[0].pickupMethod,'In person pickup');assert.equal(h.bookings[0].returnMethod,'EMS');assert.equal(h.bookings[0].status,'Pending');assert(refFrom(m));
  assert.equal(h.writes[0].draft.customer,'Fictional Person');assert.equal(h.modelCalls(),0);assert(json(m).includes('Fictional Person'));
  m=await h.send(second);assert(json(m).includes('บันทึกแล้ว'));assert.equal(h.writes.length,1);
});

test('staff can edit, record cumulative payment, pick up, return and report revenue without implicit payment',async()=>{
  const h=harness();let m=await h.send(form);await h.send(token(m));const ref=h.bookings[0].ref;
  m=await h.send(`#แก้ไขการจอง ${ref}\nวันรับ: 5/1/2570\nวันคืน: 8/1/2570\nราคา: 400`);await h.send(token(m));assert.equal(h.bookings[0].endDate,'2027-01-08');assert.equal(h.bookings[0].quotedAmount,400);
  m=await h.send(`#ชำระเงิน ${ref} | 100`);await h.send(token(m));assert.equal(h.bookings[0].amountPaid,100);assert.equal(h.bookings[0].paymentStatus,'Partial');
  m=await h.send(`#รับกล้อง ${ref}`);await h.send(token(m));assert.equal(h.bookings[0].status,'Renting');assert.equal(h.bookings[0].paymentStatus,'Partial');assert(h.bookings[0].pickedUpAt);
  m=await h.send(`#คืนกล้อง ${ref}`);await h.send(token(m));assert.equal(h.bookings[0].status,'Completed');assert(h.bookings[0].returnedAt);assert.equal(h.bookings[0].amountPaid,100);
  m=await h.send(`#ชำระเงิน ${ref} | 400`);await h.send(token(m));assert.equal(h.bookings[0].paymentStatus,'Paid');
  m=await h.send('#สรุปรายได้ 2027-01');assert(json(m).includes('฿400'));assert.equal(h.writes.length,6);
  m=await h.send('#ตารางเช่า ทั้งหมด');assert(json(m).includes('Fictional Person'));m=await h.send(`#ดูการจอง ${ref}`);assert(json(m).includes(ref));
});

test('pending booking blocks date overlap; cancel is confirmed, then releases reservation',async()=>{
  const h=harness();const one=await h.send(form);const two=await h.send(form,other);await Promise.all([h.send(token(one)),h.send(token(two),other)]);assert.equal(h.writes.length,1);assert.equal(h.bookings.length,1);
  const ref=h.bookings[0].ref;let m=await h.send('#เช็กกล้องว่าง 2027-01-05 | 2027-01-07 | DemoCam');assert.match(String(metricValue(m,'ว่างให้เช่า')),/^0(?: ตัว)?$/);
  m=await h.send(`#ยกเลิกการจอง ${ref}`);assert.equal(h.bookings[0].status,'Pending');await h.send(token(m));assert.equal(h.bookings[0].status,'Cancelled');
  m=await h.send('#เช็กกล้องว่าง 2027-01-05 | 2027-01-07 | DemoCam');assert.match(String(metricValue(m,'ว่างให้เช่า')),/^1(?: ตัว)?$/);
});

test('booking write flags, missing data, staff-group draft, amount and expiry safety',async()=>{
  let h=harness({notionWriteEnabled:false});let m=await h.send(form);assert(json(m).includes('ยังไม่เปิดบันทึก'));assert.equal(h.writes.length,0);
  h=harness({enforceAllowlist:true});m=await h.send(form,group);assert(token(m));assert.equal(h.modelCalls(),0);assert.equal(h.writes.length,0);assert(json(m).includes('Fictional Person'));
  m=await h.send('#สร้างการจอง\nลูกค้า: Fictional\nกล้อง: DemoCam');assert(json(m).includes('วันรับ, วันคืน'),json(m));
  m=await h.send(form.replace('EMS','ส่งพัสดุ'));assert(json(m).includes('วิธีรับ/คืนต้องระบุให้ชัด'));assert.equal(h.writes.length,0);
  const draft=await h.send(form);await h.send(token(draft));const ref=h.bookings[0].ref;m=await h.send(`#ชำระเงิน ${ref} | 400`);assert(json(m).includes('สูงกว่ายอดสุทธิ'));assert.equal(h.writes.length,1);
  assert.equal(await h.send('#สต็อกกล้อง',{type:'user',userId:'outsider'}),null);
});

test('new command routing recognizes args and rejects unrelated messages',()=>{
  assert.deepEqual(matchCommand('#เช็กกล้องว่าง 2027-01-05 | 2027-01-07'),{action:'available',input:'2027-01-05 | 2027-01-07'});
  assert.equal(matchCommand('#สร้างการจอง\nลูกค้า: Fictional').action,'createbooking');assert.equal(matchCommand('#ยืนยัน token-1').action,'confirm');assert.equal(matchCommand('#สรุปวันนี้').action,'today');assert.equal(matchCommand('#ข่าว'),null);
});

test('read-only configured server queries mocked Notion through signed HTTP webhook and sends only reply payload',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'koichao-test-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const cfg={...readConfig({}),...config,notionWriteEnabled:false,channelSecret:'fake-secret',channelToken:'fake-line-key',notionToken:'fake-notion-token',inventoryDataSourceId:'demo-inventory',bookingsDataSourceId:'demo-bookings'};
  const replies=[];const requests=[];const ready=Promise.withResolvers();
  const page={id:'fake-camera',properties:{Camera:{title:[{plain_text:'DemoCam'}]},'Price / Day':{number:100},Status:{status:{name:'Available'}},Condition:{select:{name:'Good'}}}};
  const fetchImpl=async(url,options)=>{requests.push({url,method:options.method});if(url.includes('/data_sources/demo-inventory/query'))return {ok:true,json:async()=>({results:[page],has_more:false})};if(url.includes('/data_sources/demo-bookings/query'))return {ok:true,json:async()=>({results:[],has_more:false})};if(url==='https://api.line.me/v2/bot/message/reply'){replies.push(JSON.parse(options.body));ready.resolve();return {ok:true};}throw new Error('Unexpected network');};
  const server=createServer(cfg,{fetchImpl,log:()=>{}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const payload=JSON.stringify({events:[{type:'message',source:staff,replyToken:'fake-reply',message:{type:'text',text:'#สต็อกกล้อง'}}]});const sig=createHmac('sha256',cfg.channelSecret).update(payload).digest('base64');
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/line/webhook',{method:'POST',headers:{'x-line-signature':sig},body:payload});assert.equal(res.status,200);await Promise.race([ready.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('no reply')),1000);timer.unref();})]);assert.equal(replies[0].messages[0].type,'flex');assert(json(replies[0]).includes('DemoCam'));assert.equal(requests.length,3);assert(requests.filter(r=>r.url.includes('notion.com')).every(r=>r.method==='POST'&&r.url.includes('/query')));
});


test('competing draft revisions produce exactly one successor; old token is unusable',async()=>{
  const h=harness();const initial=token(await h.send(form));const t=initial.split(' ')[1];
  const attempts=await Promise.all([h.send(`#แก้ร่าง ${t}\nราคา: 200`),h.send(`#แก้ร่าง ${t}\nราคา: 300`)]);
  const valid=attempts.filter(m=>hasConfirm(m));assert.equal(valid.length,1);
  await h.send(initial);assert.equal(h.writes.length,0);await h.send(token(valid[0]));assert.equal(h.writes.length,1);
});

function datePicker(node,verb){
 if(!node||typeof node!=='object')return null;
 if(node.type==='datetimepicker'&&new URLSearchParams(node.data).get('action')===verb)return node;
 for(const v of Object.values(node)){const p=datePicker(v,verb);if(p)return p;}return null;
}
test('native date picker preserves staff scope and supports cross-month availability/calendar',async()=>{
 const h=harness();let m=await h.send('#เช็กกล้องว่าง');const pick=datePicker(m,'pick-available-start');assert(pick);
 m=await h.postback(pick.data,'2027-01-31');const end=datePicker(m,'pick-available-end');assert.equal(end.initial,'2027-01-31');
 m=await h.postback(end.data,'2027-02-02',other);assert(json(m).includes('หมดเวลา'));
 m=await h.postback(end.data,'2027-01-30');assert(json(m).includes('ก่อน'));
 m=await h.postback(end.data,'2027-02-02');assert(/31 ม.ค.\D*2 ก.พ. 2570/.test(json(m))||json(m).includes('31 ม.ค. – 2 ก.พ. 2570'),json(m));
 m=await h.send('#ตารางเช่า');let start=datePicker(m,'pick-calendar-start');
 if(!start){const filter=flatActions(m).find(a=>a.label==='ตัวกรอง');if(filter)m=await h.tap(filter.data);const dates=flatActions(m).find(a=>a.label==='ช่วงเวลา');if(dates)m=await h.tap(dates.data);start=datePicker(m,'pick-calendar-start');}
 assert(start,JSON.stringify(m));m=await h.postback(start.data,'2027-01-05');const finish=datePicker(m,'pick-calendar-end');assert(finish);
 m=await h.postback(finish.data,'2027-01-20');assert(json(m).includes('20 ม.ค.'));assert.equal(h.writes.length,0);
});
test('live shorthand booking uses only local form parser; custom raw text cannot reach the LLM',async()=>{
  const h=harness({redactedTest:true});let m=await h.send(form.replace('#สร้างการจอง','#จอง'));assert(token(m));assert.equal(h.modelCalls(),0);
  m=await h.send('#จอง Raw private identifiable chat');assert(m);assert.equal(h.writes.length,0);assert.equal(h.modelCalls(),0);
  await h.send(form.replace('#สร้างการจอง','#จอง'),group);assert.equal(h.writes.length,0);assert.equal(h.modelCalls(),0);
});

test('server drain waits for acknowledged webhook work to settle',async t=>{
  const latch=Promise.withResolvers();const started=Promise.withResolvers();let finished=false;
  const srv=createServer({channelSecret:'secret',channelToken:'token'},{handler:async()=>{started.resolve();await latch.promise;finished=true;}});
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>srv.close(resolve)));
  const payload=JSON.stringify({events:[{}]});const sig=createHmac('sha256','secret').update(payload).digest('base64');const r=await fetch('http://127.0.0.1:'+srv.address().port+'/line/webhook',{method:'POST',body:payload,headers:{'x-line-signature':sig}});assert.equal(r.status,200);await started.promise;
  let drained=false;const promise=srv.drain().then(()=>{drained=true;});await Promise.resolve();assert(!drained);latch.resolve();await promise;assert(finished&&drained);
});

test('overdue Renting record never appears available simply because its scheduled end passed',async()=>{
  const h=harness();h.bookings.push({id:'10000000-0000-0000-0000-000000000099',ref:'KC-OVERDUE',cameraIds:[h.inventory[0].id],startDate:'2027-01-01',endDate:'2027-01-03',status:'Renting',quotedAmount:300,amountPaid:100});
  const m=await h.send('#เช็กกล้องว่าง 2027-01-10 | 2027-01-12 | DemoCam');assert.match(String(metricValue(m,'ว่างให้เช่า')),/^0(?: ตัว)?$/);assert(json(m).includes('ยังไม่รับคืน'),json(m));
  const rev=await h.send('#สรุปรายได้ ทั้งหมด');assert(json(rev).includes('ทุกเดือน'));assert(json(rev).includes('฿100'));
});

test('durable live-mode signed webhook stages and confirms a fake Notion booking exactly once',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'koichao-live-mock-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const cfg={...readConfig({}),...config,stateFile:join(directory,'staff-state.json'),channelSecret:'test-secret',channelToken:'test-line',notionToken:'test-notion',inventoryDataSourceId:'test-inventory',bookingsDataSourceId:'test-bookings'};
  const rows=[],replies=new Map(),waiters=new Map();let writes=0,sequence=0;
  const page={id:'test-camera',properties:{Camera:{title:[{plain_text:'DemoCam'}]},'Price / Day':{number:100},Status:{status:{name:'Available'}},Condition:{select:{name:'Good'}}}};
  const reply=body=>({ok:true,status:200,json:async()=>clone(body)});
  const fetchImpl=async(url,options)=>{
    const request=new URL(url);const body=options.body?JSON.parse(options.body):{};
    if(request.hostname==='api.notion.com'&&request.pathname.endsWith('/test-inventory/query'))return reply({results:[page],has_more:false});
    if(request.hostname==='api.notion.com'&&request.pathname.endsWith('/test-bookings/query'))return reply({results:rows,has_more:false});
    if(request.hostname==='api.notion.com'&&request.pathname==='/v1/pages'&&options.method==='POST'){
      writes++;assert.equal(body.parent.data_source_id,'test-bookings');assert.equal(body.properties.Customer.title[0].text.content,'Fictional Person');
      const b={id:'fake-booking-id',properties:{...body.properties,'Amount Paid':{number:null},'Picked Up At':{date:null},'Returned At':{date:null},'Total Revenue':{formula:{string:'THB 300'}}}};rows.push(b);return reply(b);
    }
    if(url==='https://api.line.me/v2/bot/message/reply'){replies.set(body.replyToken,body.messages[0]);waiters.get(body.replyToken)?.resolve();return reply({});}
    throw new Error('Unexpected network');
  };
  const server=createServer(cfg,{fetchImpl,log:()=>{}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  async function dispatch(text){const id=`reply-${++sequence}`;const waiter=Promise.withResolvers();waiters.set(id,waiter);const payload=JSON.stringify({events:[{webhookEventId:`event-${sequence}`,type:'message',source:staff,replyToken:id,message:{type:'text',text}}]});const sig=createHmac('sha256',cfg.channelSecret).update(payload).digest('base64');const res=await fetch(`http://127.0.0.1:${server.address().port}/line/webhook`,{method:'POST',body:payload,headers:{'x-line-signature':sig}});assert.equal(res.status,200);await Promise.race([waiter.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('no LINE reply')),1500);timer.unref();})]);return replies.get(id);}
  const draft=await dispatch(form);const command=token(draft);assert.equal(writes,0);assert(json(draft).includes('Fictional Person'));
  const confirmed=await dispatch(command);assert.equal(writes,1);assert(json(confirmed).includes('บันทึก'));
  const duplicate=await dispatch(command);assert.equal(writes,1);assert(json(duplicate).includes('บันทึกแล้ว'));
});

test('booking feedback reports independent missing, invalid, duplicated and availability errors with no PII',async()=>{
  const h=harness();
  h.inventory[0].status='Maintenance';
  const m=await h.send('#จองคิว\nลูกค้า: Fictional Secret\nกล้อง: DemoCam\nวันรับ: 5/1/2570\nวันคืน: 7/1/2570\nวิธีรับ: unsure\nราคา: abc\nติดต่อ: 0801234567');
  const out=json(m);
  for(const field of ['วิธีรับ:','ขอข้อมูลเพิ่มเติม: วิธีคืน','ราคา:','กล้องไม่พร้อมให้เช่า'])assert(out.includes(field),field+': '+out);
  assert(out.includes('Fictional Secret'));assert(!out.includes('0801234567'));assert(!out.includes('#ยืนยัน '));
  assert.equal(h.modelCalls(),0);assert.equal(h.writes.length,0);
  await h.send('#ยกเลิกร่าง');const dup=json(await h.send('#สร้างการจอง\nลูกค้า: \nลูกค้า: Fictional\nกล้อง: Unknown\nวันรับ: 31/2/2570\nวันคืน: 7/1/2570'));
  for(const hint of ['ลูกค้า: พบช่องซ้ำ','ไม่พบกล้องในคลัง','วันรับ:','วิธีรับ, วิธีคืน'])assert(dup.includes(hint),hint+': '+dup);
});
test('booking feedback identifies range order and lists safe conflicts while no write occurs',async()=>{
  const h=harness();let m=await h.send(form.replace('๗ ม.ค. ๒๕๗๐','4/1/2570'));
  assert(json(m).includes('วันคืนต้องไม่ก่อน'));assert(!hasConfirm(m));
  await h.send(token(await h.send(form)));
  m=await h.send(form.replace('วิธีคืน: EMS','วิธีคืน:'));
  assert(/ช่วงที่จองแล้ว: (?:2027-01-05 – 2027-01-07|5–7 ม.ค. 2570)/.test(json(m)));assert(json(m).includes('ขอข้อมูลเพิ่มเติม: วิธีคืน'),json(m));
  assert.equal(h.writes.length,1);
});

test('AI amendment works in authorized group, natural-language input and same-staff confirmation',async()=>{
  let calls=0;
  const h=harness({},undefined,async(text,prompt)=>{
    if(text.includes('ลูกค้า: Fictional Person'))throw Error('mock booking provider unavailable');
    calls++;assert.equal(text,'เลื่อนวันคืนเป็น 8 มกราคม 2570');assert(!text.includes('KC-TEST'));
    return {endDate:'2027-01-08'};
  });
  const old=await h.send(form);const abandoned=token(old);await h.send('#ยกเลิกร่าง'); // deliberately cancel before staging another draft.
  const m=await h.send(form);await h.send(token(m));const saved=h.bookings[0].ref;
  const draft=await h.send(`#แก้คิว ${saved} เลื่อนวันคืนเป็น 8 มกราคม 2570`,group);assert.equal(calls,0); // Simple date amendment is intentionally local-first.
  assert(json(draft).includes('8 ม.ค.'));assert(json(draft).includes('ยอดสุทธิ'));
  assert.equal(h.writes.length,1);await h.send(token(draft),other);assert.equal(h.writes.length,1);
  await h.send(token(draft),group);assert.equal(h.writes.length,2);assert.equal(h.bookings[0].endDate,'2027-01-08');
  assert.equal(h.bookings[0].startDate,'2027-01-05');assert.equal(h.bookings[0].ref,saved);assert.notEqual(token(m),abandoned);
});
test('AI query is read only, local data report and direct staff wording reaches provider',async()=>{
  let calls=0;
  const h=harness({},undefined,async(text,prompt)=>{
    if(text.includes('ลูกค้า: Fictional Person'))throw Error('mock booking provider unavailable');
    calls++;assert(!text.includes('DemoCam'));assert(!text.includes('350'));
    if(text.includes('รายได้'))return {intent:'rank_revenue',period:'2027-01'};
    return {intent:'available',start:'2027-01-06',end:'2027-01-06'};
  });
  let m=await h.send(form);await h.send(token(m));
  m=await h.send('#ถามร้าน เดือนนี้กล้องตัวไหนทำรายได้เยอะสุด',group);
  const text=json(m);assert(text.includes('DemoCam'));assert(/(?:฿300|300 บาท)/.test(text),text);assert(text.includes('ไม่ทราบ')||text.includes('ไม่ถือเป็นศูนย์'));assert.equal(h.writes.length,1);
  m=await h.send('#ถาม กล้องว่างพรุ่งนี้',group);assert(json(m).includes('2027-01-06'));
  const first=calls;await h.send('#ถามร้าน Jane 0812345678');assert.equal(calls,first+1);assert.equal(h.writes.length,1);
});
test('AI amendment rejects stale booking changed while planner runs',async()=>{
  let h;
  h=harness({},undefined,async()=>{h.bookings[0].quotedAmount=275;return {endDate:'2027-01-08',returnLocation:'หน้าร้าน'};});
  const m=await h.send(form);await h.send(token(m));
  const draft=await h.send(`#แก้คิว ${h.bookings[0].ref} จริงๆ คืนวันที่ 8 มกราคม 2570 แล้วเปลี่ยนที่นัดเป็นหน้าร้าน`);
  assert(json(draft).includes('เปลี่ยนระหว่างตีความ'));assert(!hasConfirm(draft));assert.equal(h.writes.length,1);
});

test('allowlisted staff group can create, revise and confirm bookings with visible reviewed booking fields and no provider configured',async()=>{
  const h=harness({enforceAllowlist:true});
  const before=h.reads();
  assert.equal(await h.send(form,{...group,userId:'outsider'}),null);
  assert.equal(await h.send(form,{...group,groupId:'other-group'}),null);
  assert.equal(h.reads(),before);
  const formReply=await h.send('#แบบฟอร์มจอง',group);
  assert(json(formReply).includes('ลูกค้า'));
  assert(!json(formReply).includes('แชทส่วนตัว'));
  const draft=await h.send(form,group), first=token(draft);
  assert(json(draft).includes('Fictional Person'));assert(json(draft).includes('fictional@example.invalid'));assert(json(draft).includes('Fictional Address'));
  await h.send(first,staff);await h.send(first,{...group,userId:'other-staff'});assert.equal(h.writes.length,0);
  const revised=await h.send('#แก้ร่าง '+first.split(' ')[1]+'\nราคา: 250',group);
  const next=token(revised);await h.send(first,group);assert.equal(h.writes.length,0);
  await h.send(next,group);assert.equal(h.writes.length,1);assert.equal(h.bookings[0].quotedAmount,250);assert.equal(h.modelCalls(),0);
  assert.equal(h.writes[0].draft.customer,'Fictional Person');
});

test('production booking menu waits for a message; former demo commands are inert',async()=>{
  const h=harness({appMode:'production',redactedTest:true});
  for(const command of ['#จองกล้อง','#จองคิว','#จอง','#แบบฟอร์มจอง','#สร้างการจอง']){
    const m=await h.send(command,group);
    assert(json(m).includes('ข้อความ')||json(m).includes('ลูกค้า'));assert(!json(m).includes('ทดสอบ'));assert(!json(m).includes('ทดลอง'));
    assert(!hasConfirm(m));
  }
  for(const command of ['#ทดสอบ','#ทดสอบสั้น','#ทดสอบขาดข้อมูล','#ทดสอบแชท','#ทดสอบออฟไลน์'])assert.equal(await h.send(command,group),null);
  assert.equal(h.modelCalls(),0);assert.equal(h.writes.length,0);
});

test('pasted Thai customer form uses real extraction path then scheduled fields persist only when confirmed',async()=>{
 let calls=0;
 const h=harness({},undefined,async(input,prompt)=>{
  calls++;assert(input.includes('วันที่เช่า : 5 jan - 7 jan'));assert(input.includes('Fictional Person'));assert(input.includes('Fake pickup'));
  return {cameras:['DemoCam'],startDate:'2027-01-05',endDate:'2027-01-07',pickupMethod:'LM / Grab / Flash',returnMethod:'LM / Grab / Flash',quotedAmount:null,pickupScheduledAt:'2027-01-05T10:00:00+07:00',returnScheduledAt:'2027-01-07T18:00:00+07:00'};
 });
 const m=await h.send('#สร้างการจอง\nฟอร์มรายละเอียดการเช่า\nชื่อ : Fictional Person\nเบอร์โทร : 080-123-4567\nกล้อง : DemoCam\nวันที่เช่า : 5 jan - 7 jan\nรูปแบบการรับกล้อง : grab\nวัน / เวลารับกล้อง : 5 jan 10 am\nที่อยู่จัดส่ง / สถานที่นัดรับ : Fake pickup\nรูปแบบการคืนร้าน : grab\nวัน / เวลาส่งคืน : 7 jan 6 pm\nสถานที่นัดคืน : Fake return',group);
 assert.equal(calls,1);assert.equal(h.writes.length,0);assert(json(m).includes('10:00'));assert(json(m).includes('18:00'));assert(json(m).includes('Fictional Person'));
 await h.send(token(m),group);
 assert.equal(h.writes.length,1);assert.equal(h.writes[0].draft.returnLocation,'Fake return');assert.equal(h.writes[0].draft.pickupScheduledAt,'2027-01-05T10:00:00+07:00');
});

test('booking menu requires the next explicitly submitted message from the same staff member and chat',async()=>{
 const raw=form.slice(form.indexOf('\n')+1);let calls=0;
 const h=harness({},undefined,async(text)=>{
  calls++;assert.equal(text,raw);
  return {customer:'Fictional Person',customerContact:'fictional@example.invalid',address:'Fictional Address',cameras:['DemoCam'],startDate:'2027-01-05',endDate:'2027-01-07',pickupMethod:'In person pickup',returnMethod:'EMS'};
 });
 assert.equal(await h.send(raw,group),null);
 const waiting=await h.send('#จองกล้อง',group);
 assert(json(waiting).includes('วางข้อความ'));assert(!json(waiting).includes('#สร้างการจอง'));
 assert.equal(await h.send(raw,staff),null);
 assert.equal(await h.send(raw,{...group,userId:'other-staff'}),null);
 assert.equal(await h.send('#ทดสอบ',group),null);assert.equal(calls,0);
 const draft=await h.send(raw,group);assert(token(draft));assert.equal(calls,0);assert.equal(h.writes.length,0);
 await h.send(token(draft),group);assert.equal(h.writes.length,1);assert.equal(await h.send(raw,group),null);assert.equal(calls,0);
});
test('menu and read navigation suspend input; explicit cancellation and expiry remove it',async()=>{
 const h=harness(),raw=form.slice(form.indexOf('\n')+1);
 for(const nav of ['ค่อยเช่า','#สต็อกกล้อง']){
  await h.send('#จองกล้อง',group);await h.send(nav,group);assert.equal(await h.send(raw,group),null);
  const resumed=await h.send('#ทำร่างต่อ',group);assert(json(resumed).includes('ฉบับร่าง'));
  await h.send('#ยกเลิกร่าง',group);assert.equal(await h.send(raw,group),null);
 }
 for(const cancel of ['#ยกเลิกร่าง']){await h.send('#จองกล้อง',group);await h.send(cancel,group);assert.equal(await h.send(raw,group),null);}
 await h.send('#แบบฟอร์มจอง',group);h.advance(15*60*1000+1);assert.equal(await h.send(raw,group),null);
 assert.equal(h.writes.length,0);
});
test('incomplete raw booking retains fields and asks only for missing details',async()=>{
 const h=harness(),raw=form.slice(form.indexOf('\n')+1);
 await h.send('#จองกล้อง',group);const invalid=await h.send('#ส่งข้อความ ลูกค้า: Fictional Person',group);
 assert(json(invalid).includes('ข้อมูลที่ขาด')||json(invalid).includes('ขอข้อมูลเพิ่มเติม'),json(invalid));assert(!hasConfirm(invalid));
 assert(token(await h.send('#ส่งข้อความ '+raw.split('\n').slice(1).join('\n'),group)));assert.equal(h.writes.length,0);
});

test('members of the explicitly trusted group may use stock and bookings but not other chats when allowlist is enforced',async()=>{
 const h=harness({enforceAllowlist:true,allowGroupMembers:true}),member={...group,userId:'unlisted-group-member'};
 assert.equal(await h.send('#สต็อกกล้อง',{...member,groupId:'other'}),null);
 assert.equal(await h.send('#สต็อกกล้อง',{...member,type:'user'}),null);
 assert(json(await h.send('#สต็อกกล้อง',member)).includes('DemoCam'));
 await h.send('#จองกล้อง',member);
 const raw=form.slice(form.indexOf('\n')+1);
 assert.equal(await h.send(raw,group),null);
 const draft=await h.send('#ส่งข้อความ '+raw,member);assert(token(draft));assert.equal(h.writes.length,0);
 await h.send(token(draft),group);assert.equal(h.writes.length,0);
 await h.send(token(draft),member);assert.equal(h.writes.length,1);
});

test('default open mode works across other groups and rooms while isolating drafts per chat and user',async()=>{
 const h=harness({groupId:'',staffIds:[],allowStaffDm:false,allowGroupMembers:false});
 const otherGroup={type:'group',groupId:'another-group',userId:'someone-else'};
 const roomA={type:'room',roomId:'room-a',userId:'someone-else'};
 const roomB={type:'room',roomId:'room-b',userId:'someone-else'};
 assert.notEqual(scope(roomA),scope(roomB));
 assert(json(await h.send('#สต็อกกล้อง',otherGroup)).includes('DemoCam'));
 assert(json(await h.send('#สต็อกกล้อง',roomA)).includes('DemoCam'));
 const draft=await h.send(form,otherGroup), confirmCmd=token(draft);
 await h.send(confirmCmd,roomA);
 assert.equal(h.writes.length,0);
 await h.send(confirmCmd,otherGroup);
 assert.equal(h.writes.length,1);
});

test('real postback routing: quote selection seeds booking, fills missing fields, then confirms only once',async()=>{
 const h=harness();
 const quote=await h.send('#คำนวณราคา DemoCam | 2027-01-05 | 2027-01-07',group);
 const actions=[];const walk=x=>{if(x&&typeof x==='object'){if(x.type==='postback')actions.push(x);for(const v of Object.values(x))walk(v);}};walk(quote);
 const book=actions.find(a=>a.label==='สร้างการจอง'||a.label==='จอง'||new URLSearchParams(a.data).get('action')==='book-context');assert(book,JSON.stringify(quote));
 await h.tap(book.data,'',group);
 const draft=await h.send('#ส่งข้อความ ลูกค้า: Fictional Quote Customer\nวิธีรับ: นัดรับ\nวิธีคืน: EMS',group);
 assert(hasConfirm(draft));assert.equal(h.writes.length,0);
 const t=token(draft).split(' ')[1];
 await h.tap('confirm',t,{...group,userId:'other-staff'});assert.equal(h.writes.length,0);
 await h.tap('confirm',t,group);await h.tap('confirm',t,group);
 assert.equal(h.writes.length,1);assert.equal(h.bookings[0].startDate,'2027-01-05');assert.equal(h.bookings[0].endDate,'2027-01-07');assert.equal(h.bookings[0].quotedAmount,300);
});
test('daily dashboard, group edit selection and contextual payment are actionable through postbacks',async()=>{
 const h=harness();const draft=await h.send(form,group);await h.tap('confirm',token(draft).split(' ')[1],group);const ref=h.bookings[0].ref;
 const today=await h.send('#วันนี้',group);assert(json(today).includes('DemoCam'));assert(json(today).includes('Fictional Person'));
 const select=await h.send('#ชำระเงิน',group);assert(json(select).includes('DemoCam'));assert(json(select).includes('Fictional Person'));
 await h.tap('payment',ref,group);const p=await h.send('#ส่งข้อความ ยอดชำระสะสม 100 บาท',group);assert(hasConfirm(p));
 await h.tap('confirm',token(p).split(' ')[1],group);assert.equal(h.bookings[0].amountPaid,100);
 await h.tap('edit',ref,group);const e=await h.send('#ส่งข้อความ วันคืน: 8/1/2570',group);assert(hasConfirm(e));
 await h.tap('confirm',token(e).split(' ')[1],group);assert.equal(h.bookings[0].endDate,'2027-01-08');assert.equal(h.bookings[0].quotedAmount,400);
});

test('natural store assistant routes explicit payment to a confirmation only; questions remain read-only',async()=>{
 const h=harness();
 const d=await h.send(form,group);await h.tap('confirm',token(d).split(' ')[1],group);
 const ref=h.bookings[0].ref;
 const question=await h.send('#ถามร้าน ลูกค้า Fictional Person จ่ายครบหรือยัง',group);
 assert(!hasConfirm(question));assert.equal(h.writes.length,1);
 const payment=await h.send('#ถามร้าน บันทึกยอดชำระสะสม 100 บาท ของ '+ref,group);
 assert(hasConfirm(payment));assert.equal(h.writes.length,1);
 await h.tap('confirm',token(payment).split(' ')[1],group);assert.equal(h.bookings[0].amountPaid,100);
 const additional=await h.send('#ถามร้าน บันทึกรับเงินเพิ่ม 50 บาท ของ '+ref,group);assert(hasConfirm(additional));assert.equal(h.bookings[0].amountPaid,100);
 await h.tap('confirm',token(additional).split(' ')[1],group);assert.equal(h.bookings[0].amountPaid,150);
});

test('natural mutation selection uses a scoped nonce and cannot select from an obsolete card',async()=>{
 const h=harness();const d=await h.send(form,group);await h.tap('confirm',token(d).split(' ')[1],group);
 let m=await h.send('#ถามร้าน ยกเลิกการจอง',group);
 const actions=[];const walk=x=>{if(x&&typeof x==='object'){if(x.type==='postback')actions.push(x);for(const v of Object.values(x))walk(v);}};walk(m);
 const old=actions.find(a=>new URLSearchParams(a.data).get('action')==='draft-pick');assert(old);
 const oldInput=new URLSearchParams(old.data).get('input');
 assert(!hasConfirm(await h.tap('draft-pick',oldInput,{...group,userId:'other-staff'})));
 await h.send('#ถามร้าน ยกเลิกการจอง',group);
 assert(!hasConfirm(await h.tap('draft-pick',oldInput,group)));assert.equal(h.writes.length,1);
});

function actionsIn(node,out=[]){
 if(node&&typeof node==='object'){if(node.type==='postback')out.push(Object.fromEntries(new URLSearchParams(node.data)));for(const v of Object.values(node))actionsIn(v,out);}return out;
}
test('explicit private and group queries use zero LLM calls; all ordinary text is ignored',async()=>{
 const h=harness({},undefined,async()=>{throw Error('unexpected model call');});
 for(const src of [staff,group]){
   const before=h.counters();
   for(const text of ['ไปกินข้าวกันไหม','DemoCam ว่าง 5-7 ม.ค. 2570 ไหม','กล้องว่างพรุ่งนี้','คำนวณราคา DemoCam 3 วัน','ยกเลิก','เมนู','100 บาท','#ข่าว','ค่อยเช่า hello'])assert.equal(await h.send(text,src),null,text);
   assert.deepEqual(h.counters(),before);
   let response=await h.send('#ถามร้าน กล้องว่างพรุ่งนี้',src);
   assert(json(response).includes('6 ม.ค.'),json(response));
   response=await h.send('#คำนวณราคา DemoCam 3 วัน',src);assert(json(response).includes('฿300'),json(response));
   response=await h.send('#ถามร้าน คำนวณราคา DemoCam 3 วัน',src);assert(json(response).includes('฿300'),json(response));
   assert.equal(h.modelCalls(),0);
 }
 const response=await h.send('@Bot กล้องว่างพรุ่งนี้',group,{mention:{mentionees:[{isSelf:true,index:0,length:4}]}});
 assert(json(response).includes('6 ม.ค.'));assert.equal(h.writes.length,0);
});
test('group draft survives menu/availability interruption and ordinary chatter, resume contextual choice',async()=>{
 const h=harness();
 await h.send('#จองกล้อง',group);
 const partial=await h.send('#ส่งข้อความ ลูกค้า: Draft A\nกล้อง: DemoCam\nวันรับ: 5/1/2570\nวันคืน: 7/1/2570\nวิธีรับ: นัดรับ',group);
 assert(!hasConfirm(partial));assert(json(partial).includes('Draft A'));
 const main=await h.send('ค่อยเช่า',group);assert.equal(await h.send('กินข้าวยัง',group),null);assert(actionsIn(main).some(a=>a.action==='booking-resume'));
 await h.send('#เช็กกล้องว่าง 2027-01-05 | 2027-01-07',group);
 const resume=await h.send('#ทำร่างต่อ',group);assert(json(resume).includes('Draft A'));
 const option=actionsIn(resume).find(a=>a.action==='booking-choice'&&a.input.includes('|returnMethod|0'));assert(option);
 const otherUser={...group,userId:'other-staff'};
 await h.tap('booking-choice',option.input,otherUser);assert.equal(h.writes.length,0);
 const complete=await h.tap('booking-choice',option.input,group);assert(hasConfirm(complete));
 const confirmationToken=token(complete);
 const blocked=await h.tap('book-context',JSON.stringify({camera:'OtherCam 1',startDate:'2027-01-05',endDate:'2027-01-06'}),group);
 assert(json(blocked).includes('มีรายการที่ยังดำเนินการไม่เสร็จ'));
 const reread=await h.send('#ทำร่างต่อ',group);assert.equal(token(reread),confirmationToken);
 await h.send(token(reread),group);assert.equal(h.writes.length,1);assert.equal(h.bookings[0].customer,'Draft A');
});
test('two staff group drafts do not capture other staff text or overlap the same booking',async()=>{
 const h=harness();const a=group,b={...group,userId:'other-staff'};
 await Promise.all([h.send('#จองกล้อง',a),h.send('#จองกล้อง',b)]);
 const m1=await h.send('#ส่งข้อความ '+form.slice(form.indexOf('\n')+1).replace('Fictional Person','Staff A customer'),a);
 const m2=await h.send(form.slice(form.indexOf('\n')+1).replace('Fictional Person','Staff B customer'),b);
 assert(hasConfirm(m1));assert(hasConfirm(m2));assert(json(m1).includes('Staff A customer'));assert(json(m2).includes('Staff B customer'));
 await Promise.all([h.send(token(m1),a),h.send(token(m2),b)]);assert.equal(h.writes.length,1);
});

test('payment prompt and pending confirmation survive read navigation; resuming cannot duplicate payment',async()=>{
 const h=harness();const d=await h.send(form,group);await h.send(token(d),group);const ref=h.bookings[0].ref;
 await h.tap('payment',ref,group);await h.send('ค่อยเช่า',group);
 const resumed=await h.send('#ดำเนินการต่อ',group);assert(json(resumed).includes(ref)||json(resumed).includes('Fictional Person'));assert(!hasConfirm(resumed));
 const staged=await h.send('#ส่งข้อความ ยอดชำระสะสม 100 บาท',group);assert(hasConfirm(staged));
 await h.send('#คลังกล้อง',group);
 const review=await h.send('#ดำเนินการต่อ',group);assert.equal(token(review),token(staged));
 await h.send(token(review),group);await h.send(token(review),group);
 assert.equal(h.bookings[0].amountPaid,100);assert.equal(h.writes.length,2);
});
test('a new full form cannot silently overwrite an existing confirmation-ready draft',async()=>{
 const h=harness();const d=await h.send(form,group);
 const collision=await h.send(form.replace('Fictional Person','Another Customer'),group);
 assert(json(collision).includes('มีรายการที่ยังดำเนินการไม่เสร็จ'));assert(!hasConfirm(collision));
 const resumed=await h.send('#ทำร่างต่อ',group);assert.equal(token(resumed),token(d));
 await h.send('#ยกเลิกร่าง',group);
 const replacement=await h.send(form.replace('Fictional Person','Another Customer'),group);assert(hasConfirm(replacement));assert.notEqual(token(replacement),token(d));
 await h.send(token(d),group);assert.equal(h.writes.length,0);
 await h.send(token(replacement),group);assert.equal(h.bookings[0].customer,'Another Customer');
});

test('plain input works only while own active text step is open, never while idle/reviewing/paused',async()=>{
 const chatter=['พรุ่งนี้มีนัด 3 โมง','Canon FTb ว่าง 8 ม.ค. ไหม','ลูกค้า: Fake Name\nกล้อง: DemoCam','100','ยกเลิก','เมนู','คืนเอง','ชื่อสมมติ','#แชททั่วไป','ค่อยเช่า hello'];
 for(const src of [staff,group]){
  const h=harness({},undefined,async()=>{throw Error('AI should not be used');});
  const check=async()=>{const before=h.counters();for(const value of chatter)assert.equal(await h.send(value,src),null,value);assert.deepEqual(h.counters(),before);};
  await check();
  await h.send('#เช็กกล้องว่าง',src); // result may be a read-only list; choose an actual input step.
  let a=await h.send('#ส่งข้อความ พรุ่งนี้',src);assert(a);
  await h.send('#คำนวณราคา',src);
  a=await h.send('DemoCam 3 วัน',src);assert(json(a).includes('฿300'));await check();
  await h.send('#จองกล้อง',src);
  a=await h.send('ลูกค้า: Fixture customer',src);assert(a);assert.equal(h.writes.length,0);
  await h.send('#เช็กกล้องว่าง 5-7 ม.ค. 2570',src);await check();
  await h.send('#ยกเลิก',src);
  a=await h.send('#ทำร่างต่อ',src);assert(json(a).includes('Fixture customer'));
  await h.send('#ยกเลิกร่าง',src);await check();
  a=await h.send(form,src);assert(hasConfirm(a));await check();
  await h.send(token(a),src);const ref=h.bookings[0].ref;await check();
  await h.tap('payment',ref,src);
  const partial=await h.send('ยอดชำระสะสม 100 บาท',src);assert(hasConfirm(partial));await check();
  await h.send(token(partial),src);assert.equal(h.bookings[0].amountPaid,100);assert.equal(h.modelCalls(),0);
  await h.send('#จองกล้อง',src);h.advance(15*60*1000+1);const stale=h.counters();
  assert.equal(await h.send('ลูกค้า: Expired',src),null);assert.equal(h.reads(),stale.reads);assert.equal(h.writes.length,stale.writes);
 }
});
test('verified input quote works only on current own text prompt and expired quote is ignored',async()=>{
 const h=harness();
 await h.send('#จองกล้อง',group);const first=h.lastMessageId();
 const before=h.counters();assert.equal(await h.send('ลูกค้า: Fake', {...group,userId:'other-staff'},{quotedMessageId:first}),null);assert.deepEqual(h.counters(),before);
 const partial=await h.send('ลูกค้า: Quoted customer',group,{quotedMessageId:first});assert(json(partial).includes('Quoted customer'));
 const prev=h.counters();assert.equal(await h.send('ราคา: 500',group,{quotedMessageId:first}),null);assert.deepEqual(h.counters(),prev);
 await h.send('#แบบฟอร์มจอง',group);const old=h.lastMessageId();h.advance(15*60*1000+1);const stale=h.counters();assert.equal(await h.send('กล้อง: DemoCam',group,{quotedMessageId:old}),null);assert.equal(h.counters().stateMutations,stale.stateMutations);assert.equal(h.counters().reads,stale.reads);
});


test('old cancel/resume controls cannot target a new workflow or cross staff; actual new control works',async()=>{
 const h=harness(),src=group,otherSrc={...group,userId:'other-staff'};
 const first=await h.send('#จองกล้อง',src);
 const cancelA=actionsIn(first).find(a=>a.action==='cancel-workflow');
 assert(cancelA?.input);
 const homeA=await h.send('ค่อยเช่า',src),resumeA=actionsIn(homeA).find(a=>a.action==='booking-resume');assert(resumeA?.input);
 await h.tap(cancelA.action,cancelA.input,src);
 const second=await h.send('#จองกล้อง',src);
 const cancelB=actionsIn(second).find(a=>a.action==='cancel-workflow');assert(cancelB?.input);assert.notEqual(cancelA.input,cancelB.input);
 const stale=await h.tap(cancelA.action,cancelA.input,src);assert.match(json(stale),/ปุ่มนี้หมดอายุ/);
 const staleResume=await h.tap(resumeA.action,resumeA.input,src);assert.match(json(staleResume),/ปุ่มนี้หมดอายุ/);
 await h.tap(cancelB.action,cancelB.input,otherSrc);
 const draft=await h.send('#ส่งข้อความ '+form.slice(form.indexOf('\n')+1),src);assert(hasConfirm(draft));assert.equal(h.writes.length,0);
 const activeHome=await h.send('ค่อยเช่า',src),newResume=actionsIn(activeHome).find(a=>a.action==='booking-resume');assert(newResume?.input);
 const resumed=await h.tap(newResume.action,newResume.input,src);assert.equal(token(resumed),token(draft));
 await h.send(token(resumed),src);assert.equal(h.writes.length,1);
});
test('old read cancel control cannot cancel a later workflow',async()=>{
 const h=harness();
 const prompt=await h.send('#คำนวณราคา',group);
 const old=actionsIn(prompt).find(a=>a.action==='cancelinput');assert(old?.input);
 await h.send('#จองกล้อง',group);
 const denied=await h.tap(old.action,old.input,group);assert.match(json(denied),/ปุ่มนี้หมดอายุ/);
 await h.send('#ยกเลิก',group); // Typed generic cancellation now means read search only.
 const draft=await h.send('#ส่งข้อความ '+form.slice(form.indexOf('\n')+1),group);
 assert(hasConfirm(draft));assert.equal(h.writes.length,0);
});


test('uncertain durable outcome is never reported as nothing saved by cancel or resume',async()=>{
 for(const control of ['#ยกเลิกร่าง','#ทำร่างต่อ']){
  const h=harness(),review=await h.send(form,group),t=token(review).split(' ')[1];
  assert.equal(h.rawState.begin(scope(group),t).status,'executing');
  h.rawState.fail(scope(group),t,{uncertain:true});
  const result=await h.send(control,group);
  assert.match(json(result),/ยังไม่แน่นอน/);assert.doesNotMatch(json(result),/ไม่ได้บันทึก/);
  await h.send(token(review),group);assert.equal(h.writes.length,0);
 }
});
test('ephemeral read and navigation taps never write :read or :nav to durable state',async()=>{
 const h=harness();
 await h.send('ค่อยเช่า',group);
 await h.send('#ตารางเช่า',group);
 await h.send('#สต็อกกล้อง',group);
 await h.send('#คำนวณราคา',group);
 assert.equal(h.rawState.getSession(scope(group)+':nav'),null);
 assert.equal(h.rawState.getSession(scope(group)+':read'),null);
});

test('search list row tap, detail payment, editform, and draft-pick act on exact booking despite duplicate Booking Ref',async()=>{
 const h=harness();
 const idA='10000000-0000-0000-0000-000000000011',idB='10000000-0000-0000-0000-000000000022';
 h.bookings.push(
  {id:idA,ref:'-',customer:'k3ndo0o0',cameraIds:[h.inventory[0].id],startDate:'2027-01-05',endDate:'2027-01-06',pickupMethod:'LM / Grab / Flash',returnMethod:'LM / Grab / Flash',status:'Pending',quotedAmount:350,amountPaid:0,paymentStatus:'Unpaid'},
  {id:idB,ref:'-',customer:'lipda',cameraIds:[h.inventory[1].id],startDate:'2027-01-10',endDate:'2027-01-11',pickupMethod:'In person pickup',returnMethod:'In person pickup',status:'Pending',quotedAmount:200,amountPaid:0,paymentStatus:'Unpaid'}
 );
 const search=await h.send('#ดูการจอง',group);
 const detailJump=actionsIn(search).find(a=>a.action==='read-jump');
 assert(detailJump?.input);
 const detail=await h.tap('read-jump',detailJump.input,group);
 assert.doesNotMatch(json(detail),/ไม่พบการจองเดิมจากข้อมูลปัจจุบัน/);
 const payJump=flatActions(detail).find(a=>a.label==='บันทึกชำระ');
 assert(payJump?.data);
 const payPrompt=await h.tap(payJump.data,'',group);
 assert.match(json(payPrompt),/k3ndo0o0/);
 const fullBtn=flatActions(payPrompt).find(a=>a.label?.startsWith('ชำระครบ'));
 assert(fullBtn?.data);
 const confirmCard=await h.tap(fullBtn.data,'',group);
 assert(hasConfirm(confirmCard));
 await h.tap('confirm',token(confirmCard).split(' ')[1],group);
 assert.equal(h.bookings[0].amountPaid,350);
 assert.equal(h.bookings[0].paymentStatus,'Paid');
 assert.equal(h.bookings[1].amountPaid,0);
 const draftCancel=await h.send('#ถามร้าน ยกเลิกการจอง',group);
 const pick=flatActions(draftCancel).find(a=>a.label==='เลือกรายการ');
 assert(pick?.data);
 const cancelConfirm=await h.tap(pick.data,'',group);
 assert(hasConfirm(cancelConfirm));
 assert.match(json(cancelConfirm),/k3ndo0o0/);
});

