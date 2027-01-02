import test from 'node:test';
import assert from 'node:assert/strict';
import {
  textMessage, quickAction, withQuick, stockCard, availabilityCard, calendarCard,
  quoteCard, revenueCard, confirmCard, operationResultCard,
  postbackAction, uriAction, formatDate, formatDateRange, formatTime, formatDateTime, formatMoney, bookingDetailCard, bookingSelectorCard, dailyCard, cameraDetailCard, mainMenuCard, financeMenuCard, draftCard, noticeCard, filterCard, formatFullDate,
} from '../src/operation-cards.mjs';

const json = value => JSON.stringify(value);
const camera = { id: 'internal-camera-id', name: 'DemoCam', status: 'Available', condition: 'Flawed', pricePerDay: 175, owner: 'DO NOT RENDER' };
const booking = {
  id: 'internal-booking-id', cameraIds: [camera.id], status: 'Renting',
  startDate: '2027-01-01', endDate: '2027-01-02', customerName: 'SECRET PERSON',
  address: 'SECRET ADDRESS', phone: '0800000000',
};
const dates = { startDate: '2027-01-01', endDate: '2027-01-02' };

const VALID_FLEX_PROPS = {
  bubble: new Set(['type','size','direction','header','hero','body','footer','styles','action']),
  box: new Set(['type','layout','contents','backgroundColor','borderColor','borderWidth','cornerRadius','width','maxWidth','height','maxHeight','flex','spacing','margin','paddingAll','paddingTop','paddingBottom','paddingStart','paddingEnd','position','offsetTop','offsetBottom','offsetStart','offsetEnd','action','justifyContent','alignItems','background']),
  text: new Set(['type','text','contents','adjustMode','flex','margin','size','align','gravity','wrap','lineSpacing','maxLines','weight','color','action','style','decoration','position','offsetTop','offsetBottom','offsetStart','offsetEnd','scaling']),
  span: new Set(['type','text','color','size','weight','style','decoration']),
  button: new Set(['type','action','flex','margin','position','offsetTop','offsetBottom','offsetStart','offsetEnd','height','style','color','gravity','adjustMode','scaling']),
  image: new Set(['type','url','flex','margin','position','offsetTop','offsetBottom','offsetStart','offsetEnd','align','gravity','size','aspectRatio','aspectMode','backgroundColor','action','animated']),
  separator: new Set(['type','margin','color']),
};
function assertFlexTree(node, path = 'contents') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((child, i) => assertFlexTree(child, `${path}[${i}]`)); return; }
  const allowed = VALID_FLEX_PROPS[node.type];
  if (allowed) {
    for (const key of Object.keys(node)) {
      assert(allowed.has(key), `Invalid LINE Flex property ${path}.${key} on ${node.type}`);
    }
    if (node.type === 'text') {
      assert(!(node.text !== undefined && node.contents !== undefined), `${path} cannot have both text and contents`);
      if (node.text !== undefined) assert(node.text.length > 0, `${path} text cannot be empty`);
    }
  }
  if (node.action) {
    assert(['message','postback','datetimepicker','uri'].includes(node.action.type), `Invalid action type at ${path}`);
    if (node.action.type === 'postback') {
      assert(typeof node.action.data === 'string' && node.action.data.length > 0 && node.action.data.length <= 300, `Invalid postback data length at ${path}`);
      if (node.action.displayText !== undefined) assert(typeof node.action.displayText === 'string' && node.action.displayText.length > 0 && node.action.displayText.length <= 300, `Invalid postback displayText at ${path}`);
    }
    if (node.action.type === 'datetimepicker') assert.equal(node.action.displayText, undefined, `datetimepicker must not set displayText at ${path}`);
    if (node.action.type === 'message') assert(typeof node.action.text === 'string' && node.action.text.length > 0 && node.action.text.length <= 300, `Invalid message text length at ${path}`);
  }
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') assertFlexTree(v, `${path}.${k}`);
}
function assertFlex(message) {
  assert.equal(message.type, 'flex');
  assert(message.altText.length > 0 && message.altText.length < 400);
  assert.equal(message.contents.type, 'bubble');
  assertFlexTree(message.contents);
  for (const section of [message.contents.header, message.contents.body, message.contents.footer].filter(Boolean)) {
    assert.equal(section.type, 'box');
    assert(section.contents.length);
  }
  assert(Buffer.byteLength(json(message.contents)) < 30_000);
  assert(message.quickReply.items.length <= 13);
  assert(message.quickReply.items.some(item => item.action.text === '#เมนู'));
  for (const item of message.quickReply.items) {
    assert.equal(item.type, 'action');
    assert(['message','postback','datetimepicker','uri'].includes(item.action.type));
    assert(item.action.label.length <= 20);
  }
}

test('plain text and quick replies enforce safe length caps and include menu', () => {
  const msg = textMessage('😀'.repeat(3000));
  assert.equal(msg.type, 'text');
  assert(msg.text.length <= 5000);
  assert(!/\p{Surrogate}/u.test(msg.text));
  const action = quickAction('😀'.repeat(20), '#ทดสอบ');
  assert(action.action.label.length <= 20);
  assert(!/\p{Surrogate}/u.test(action.action.label));
  const full = withQuick(msg, Array.from({ length: 20 }, (_, i) => quickAction('ตัวเลือก ' + i, '#' + i)));
  assert.equal(full.quickReply.items.length, 5);
  const selector=withQuick(textMessage('เลือกตัวกรอง'),Array.from({length:20},(_,i)=>quickAction('ตัวเลือก '+i,'#'+i)));
  assert.equal(selector.quickReply.items.length,13);
  assert.equal(full.quickReply.items.at(-1).action.text, '#เมนู');
});

test('stock reports state, condition, price; never presents stock as date availability', () => {
  const msg = stockCard({ inventory: [camera] });
  assertFlex(msg);
  assert.match(json(msg), /DemoCam/);
  assert.match(json(msg), /฿175/);
  assert.match(json(msg), /พร้อมในคลัง/);
  assert.match(json(msg), /มีตำหนิ/);
  assert.match(json(msg), /สถานะคลัง ≠ คิวว่างตามวันเช่า/);
  assert.doesNotMatch(json(msg), /internal-camera-id|DO NOT RENDER/);
  assert.match(json(stockCard({ inventory: [camera], filter: 'nothing' })), /ไม่พบกล้อง/);
});

test('stock bounds oversized input and explicitly counts remaining rows', () => {
  const msg = stockCard({
    inventory: Array.from({ length: 100 }, (_, i) => ({ ...camera, name: 'Camera ' + i + '😀'.repeat(500) })),
    limit: 500,
  });
  assertFlex(msg);
  assert.match(json(msg), /แสดง 10 จาก 100/);
  assert.doesNotMatch(json(msg), /Camera 98/);
});

test('availability distinguishes checked from unavailable and summarizes conflicts without PII', () => {
  const msg = availabilityCard({ ...dates, results: [
    { camera, available: false, conflicts: [booking], reasons: ['ช่วงวันที่ทับซ้อน'], warnings: ['ตรวจสภาพก่อน'] },
    { camera: { ...camera, name: 'Second' }, available: true, conflicts: [], reasons: [], warnings: [] },
  ] });
  assertFlex(msg);
  assert.match(json(msg), /ว่างให้เช่า/);
  assert.match(json(msg), /ไม่ว่าง/);
  assert.equal((json(msg).match(/\"text\":\"1\"/g)||[]).length,2);
  assert.match(json(msg), /ติดจอง: 1–2 ม.ค. 2570/);
  assert.match(json(msg), /แตะชื่อกล้องเพื่อดูรายละเอียด/);
  assert.doesNotMatch(json(msg), /SECRET|0800000000|internal-booking-id/);
});

test('calendar uses safe display references and camera names, never full booking records', () => {
  const msg = calendarCard({ ...dates, bookings: [booking], inventory: [camera], bookingRef: () => 'B-ABC12345' });
  assertFlex(msg);
  assert.match(json(msg), /B-ABC12345/);
  assert.match(json(msg), /DemoCam/);
  assert.match(json(msg), /กำลังเช่า/);
  assert.doesNotMatch(json(msg), /SECRET|0800000000|internal-camera-id|internal-booking-id/);
});

test('quote and revenue show distinct estimated and recorded values', () => {
  const quote = quoteCard({ days: 2, total: 350, lines: [{ cameraId: camera.id, cameraName: camera.name, pricePerDay: 175, days: 2, total: 350 }] });
  assertFlex(quote);
  assert.match(json(quote), /฿350/);
  assert.match(json(quote), /ยอดสุทธิ/);
  assert.doesNotMatch(json(quote), /internal-camera-id/);
  const revenue = revenueCard({ month: '2027-01', counts: { completed: 1, renting: 2, pending: 3 }, bookedEstimate: 2000, completedEstimate: 800, recordedPayments: 50, unknownPaymentCount: 2, unknownEstimateCount: 1 });
  assertFlex(revenue);
  assert.match(json(revenue), /฿2,000/);
  assert.match(json(revenue), /฿50/);
  assert.match(json(revenue), /ยอดจองรวม/);
  assert.match(json(revenue), /นับตามเดือนเริ่มเช่า/);
});

test('confirm uses explicit Thai actions; confirmation and result ignore identifying labels', () => {
  const rows = [{ label: 'รหัสการจอง', value: 'B-ABC12345' }, { label: 'ชื่อลูกค้า', value: 'SECRET PERSON' },
    { label: 'Phone', value: '0800000000' }, { label: 'userId', value: 'SECRET USER' }, { label: 'ที่อยู่', value: 'SECRET ADDRESS' }];
  const confirmation = confirmCard({ title: 'รับกล้อง', rows, token: 'TOKEN123', warnings: ['ตรวจยอดชำระ'], expiresAt: '2027-01-01T12:00:00Z' });
  assertFlex(confirmation);
  const actions = confirmation.contents.footer.contents.map(item => item.action);
  assert.deepEqual(actions.map(item => item.text), ['#ยืนยัน TOKEN123', '#ยกเลิกร่าง TOKEN123']);
  assert(actions.every(item => item.label.length <= 20 && item.type === 'message'));
  assert.match(json(confirmation), /ยังไม่บันทึก/);
  assert.match(json(confirmation), /B-ABC12345/);
  assert.doesNotMatch(json(confirmation), /SECRET|0800000000/);
  const result = operationResultCard({ title: 'เรียบร้อย', rows, warning: 'ตรวจอีกครั้ง' });
  assertFlex(result);
  assert.doesNotMatch(json(result), /SECRET|0800000000/);
  assert.throws(() => confirmCard({ token: 'two tokens' }), /Invalid confirmation token/);
});

test('oversized confirmation remains within LINE limits and indicates omitted rows', () => {
  const msg = confirmCard({
    title: 'ยืนยัน'.repeat(200), token: 'a'.repeat(100),
    rows: Array.from({ length: 100 }, (_, i) => ({ label: 'รายละเอียด ' + i, value: 'ข้อมูล'.repeat(500) })),
    warnings: Array.from({length:20},(_,i)=>i+' '+ 'คำเตือน'.repeat(500)),
  });
  assertFlex(msg);
  assert.match(json(msg), /แสดง 12 จาก 100/);
  assert.match(json(msg), /อีก 17 รายการ/);
  assert.doesNotMatch(json(msg), /รายละเอียด 99/);
});


test('Thai date, BE year, local time and money are concise and handle year boundaries',()=>{
  assert.equal(formatDate('2027-01-08'),'8 ม.ค. 2570');
  assert.equal(formatDateRange('2027-01-08','2027-01-10',{duration:true}),'8–10 ม.ค. 2570 · 3 วัน');
  assert.equal(formatDateRange('2026-12-31','2027-01-02',{duration:true}),'31 ธ.ค. 2569 – 2 ม.ค. 2570 · 3 วัน');
  assert.equal(formatDate('2027-02-30'),'ไม่ระบุวันที่');
  assert.equal(formatTime('2026-12-31T15:53:42.947Z'),'22:53');
  assert.equal(formatDateTime('2027-01-08T10:00:00+07:00'),'8 ม.ค. 2570 · 10:00 น.');
  assert.equal(formatMoney(12345.5),'฿12,345.5');assert.equal(formatMoney(null),'ไม่ทราบ');
});

test('persistent record actions preserve exact inputs; distinct postbacks survive quick-reply dedup',()=>{
  const a=postbackAction('รายละเอียด','bookingdetails','KC-ABCD'),b=postbackAction('ชำระเงิน','payment','KC-ABCD');
  assert.equal(new URLSearchParams(a.data).get('input'),'KC-ABCD');
  const m=withQuick(textMessage('เลือกรายการ'),[a,b,a]);
  assert.equal(m.quickReply.items.length,3);
  assert.equal(m.quickReply.items[0].action.data,a.data);assert.equal(m.quickReply.items[1].action.data,b.data);
  assert.equal(postbackAction('ยาว','book','ก'.repeat(1000)),null);
  const pb=postbackAction('เปลี่ยนช่วงวัน','calendar-filter','scope');
  assert.equal(pb.displayText,'เปลี่ยนช่วงวัน');
  const pbCustom=postbackAction('ยืนยัน','confirm','tok','ยืนยันการจอง');
  assert.equal(pbCustom.displayText,'ยืนยันการจอง');
  assert.equal(uriAction('เปิด','javascript:alert(1)'),null);
  assert.equal(uriAction('Notion','https://www.notion.so/abcdef').type,'uri');
  const stock=stockCard({inventory:[camera],actionFor:()=>[a,b]});
  assertFlex(stock);assert.match(json(stock.contents),/bookingdetails/);assert.match(json(stock.contents),/payment/);
});

test('availability sorts free items ahead and avoids repetitive boilerplate',()=>{
 const entries=[{camera:{name:'FreeCam',pricePerDay:100},available:true},{camera:{name:'BookedCam'},available:false,conflicts:[booking],reasons:['ช่วงวันที่ทับซ้อนกับรายการจอง Pending/Renting']}];
 const item=availabilityCard({...dates,results:entries});
 assertFlex(item);assert(json(item).indexOf('FreeCam')<json(item).indexOf('BookedCam'));
 assert.doesNotMatch(json(item),/ไม่พบข้อขัดแย้งตามข้อมูลล่าสุด/);
});

test('staff detail displays only explicit customer details plus contextual actions; unknown payment not fabricated',()=>{
 const b={...booking,ref:'KC-ACEF',customer:'แพรว',customerContact:'0800000000',pickupScheduledAt:'2027-01-01T10:00:00+07:00',pickupMethod:'In person pickup',returnMethod:'LM / Grab / Flash',quotedAmount:875,amountPaid:null,returnLocation:'ที่ร้าน',userId:'do-not-show-user'};
 const opts={booking:b,inventory:[camera],actions:[postbackAction('แก้ไข','edit','KC-ACEF')],notionUrl:'https://www.notion.so/test'};
 const card=bookingDetailCard(opts);assertFlex(card);const text=json(card);
 assert.match(text,/แพรว/);assert.match(text,/0800000000/);assert.match(text,/รับเอง/);assert.match(text,/10:00/);assert.match(text,/฿875/);assert.match(text,/ไม่ทราบ/);assert.doesNotMatch(text,/do-not-show-user|฿0/);
 assert.match(text,/bookingdetails|edit/);assert.match(text,/https:\/\/www.notion.so/);
 const publicCard=bookingDetailCard({...opts,includeCustomerFields:false});assert.doesNotMatch(json(publicCard),/แพรว|0800000000|SECRET ADDRESS/);
 const paid=bookingDetailCard({...opts,booking:{...b,amountPaid:500}});
 assert.match(json(paid),/฿375/);
});

test('calendar selector and dashboard prioritize staff labels over reference IDs and retain actions',()=>{
 const b={...booking,ref:'KC-TEST',customer:'แพรว',pickupScheduledAt:'2027-01-01T10:00:00+07:00'};
 const actionFor=row=>postbackAction('รายละเอียด','bookingdetails',row.ref);
 const c=calendarCard({...dates,bookings:[b],inventory:[camera],includeCustomerFields:true,actionFor});
 assertFlex(c);assert(json(c).indexOf('DemoCam')<json(c).indexOf('KC-TEST'));assert.match(json(c),/แพรว|10:00/);
 const selector=bookingSelectorCard({bookings:[b],inventory:[camera],actionFor});assertFlex(selector);
 const dashboard=dailyCard({date:'2027-01-01',sections:[{title:'ส่งมอบกล้อง',kind:'pickup',bookings:[b]},{title:'เกินกำหนด',kind:'overdue',bookings:[]}],inventory:[camera],actionFor});
 assertFlex(dashboard);assert.match(json(dashboard),/ส่งมอบกล้อง \(1\)/);assert.match(json(dashboard),/เกินกำหนด/); assert.doesNotMatch(json(dashboard),/เกินกำหนด \(0\)/);
 assertFlex(cameraDetailCard({camera,actions:[postbackAction('จองกล้อง','book','DemoCam')]}));
});

test('action-specific confirmation uses green primary and safe postback; expiry is local',()=>{
 const confirmation=confirmCard({title:'บันทึกเงิน',kind:'payment',token:'TOKEN123',rows:[{label:'รับเพิ่ม',value:100},{label:'ค้างชำระ',value:150}],usePostback:true,expiresAt:'2026-12-31T15:53:42.947Z',changes:[{label:'วันคืน',before:'9 ม.ค.',after:'10 ม.ค.'}]});
 assertFlex(confirmation);
 const [primary,cancel]=confirmation.contents.footer.contents;
 assert.equal(primary.style,'primary');assert.equal(primary.action.type,'postback');assert.equal(primary.action.label,'ยืนยันบันทึก');
 assert.equal(new URLSearchParams(primary.action.data).get('input'),'TOKEN123');assert.equal(cancel.style,'link');assert.equal(cancel.color,'#B32635');
 assert.match(json(confirmation),/22:53 น./);assert.doesNotMatch(json(confirmation),/2026-12-31T/);assert.match(json(confirmation),/10 ม.ค./);
 const revenue=revenueCard({knownOutstanding:400,unknownOutstandingCount:2,unknownPaymentCount:3});assert.match(json(revenue),/฿400/);assert.match(json(revenue),/ไม่ทราบยอดค้าง 2 รายการ/);
});

test('calendar pagination respects explicit limit and does not duplicate entries on next page',()=>{
 const bookings=Array.from({length:10},(_,i)=>({...booking,ref:'REF-'+i,customer:'Tester '+i}));
 const first=calendarCard({...dates,bookings,inventory:[camera],bookingRef:b=>b.ref,offset:0,limit:6,includeCustomerFields:true});
 const second=calendarCard({...dates,bookings,inventory:[camera],bookingRef:b=>b.ref,offset:6,limit:6,includeCustomerFields:true});
 assert.match(json(first),/REF-5/);assert.doesNotMatch(json(first),/REF-6/);assert.match(json(second),/REF-6/);assert.doesNotMatch(json(second),/REF-5/);
});
test('long staff address and before-and-after location are not clipped within existing 400-char bounds',()=>{
 const address='ตัวอย่างที่อยู่สำหรับทดสอบการแสดงผล '.repeat(7)+'หมายเหตุท้ายข้อความ';
 const b={...booking,address,customer:'คนทดสอบ',quotedAmount:100};
 const detail=bookingDetailCard({booking:b,inventory:[camera]});
 assert.match(json(detail),/หมายเหตุท้ายข้อความ/);
 const card=confirmCard({title:'แก้ไข',kind:'edit',token:'tok',includeCustomerFields:true,changes:[{label:'สถานที่คืน',before:address,after:address+' ใหม่'}]});
 assert.match(json(card),/หมายเหตุท้ายข้อความ ใหม่/);
 const generic=confirmCard({title:'แก้ไข',kind:'edit',token:'tok',changes:[{label:'สถานที่คืน',before:address,after:address+' ใหม่'}]});
 assert.doesNotMatch(json(generic),/หมายเหตุท้ายข้อความ/);
 assert(Buffer.byteLength(json(card.contents))<30_000);
});

function nestedActions(value){
 if(!value||typeof value!=='object')return [];
 const out=value.action&&typeof value.action.type==='string'?[value.action]:[];
 for(const x of Object.values(value))if(x&&typeof x==='object')out.push(...nestedActions(x));
 return out;
}
const bodyText=message=>JSON.stringify(message.contents.body);
test('menu groups six major tasks into persistent navigation and offers explicit resume',()=>{
 const m=mainMenuCard({resumeDraft:true,resumeWorkflow:true});
 assert.equal(m.type,'flex');assert.match(m.altText,/ค่อยเช่า 📷/);
 const routes=nestedActions(m.contents).filter(x=>x.type==='postback').map(x=>new URLSearchParams(x.data).get('action'));
 assert.deepEqual(routes,['today','booking-resume','resume-workflow']);
 const commands=nestedActions(m.contents).filter(x=>x.type==='message').map(x=>x.text);
 assert.deepEqual(commands,['#จองกล้อง','#เช็กกล้องว่าง','#ตารางเช่า','#คลังกล้อง','#คำนวณราคา','#ส่งมอบกล้อง','#รับคืนกล้อง','#การเงิน','#ถามร้าน','#ช่วยเหลือ']);
 assert(!m.quickReply||m.quickReply.items.length<=13);
 assertFlex(financeMenuCard());
});
test('unknown, explicit unpaid, partial, paid, exceptional and overpaid render consistently from actual amounts',()=>{
 const states=[
  [null,200,'ยังไม่ทราบยอดชำระ'],
  [0,200,'ยังไม่ชำระ'],
  [100,200,'ชำระบางส่วน'],
  [200,200,'ชำระครบแล้ว'],
  [300,200,'ชำระเกินยอด'],
  [-10,200,'ยอดชำระผิดปกติ']
 ];
 for(const [amountPaid,quotedAmount,label] of states){
  const b={...booking,amountPaid,quotedAmount,paymentStatus:'Unpaid'};
  assert.match(bodyText(bookingDetailCard({booking:b,inventory:[camera]})),new RegExp(label));
  assert.match(bodyText(calendarCard({...dates,bookings:[b],inventory:[camera]})),new RegExp(label));
  assert.match(bodyText(bookingSelectorCard({bookings:[b],inventory:[camera],kind:'payment'})),new RegExp(label));
 }
 const unknown=bookingDetailCard({booking:{...booking,quotedAmount:200,amountPaid:null,paymentStatus:'Unpaid'},inventory:[camera]});
 assert.doesNotMatch(bodyText(unknown),/"text":"ยังไม่ชำระ"/);
 assert.match(bodyText(unknown),/ชำระแล้ว/);assert.match(bodyText(unknown),/ค้างชำระ/);
 const revenue=revenueCard({month:'2027-01',recordedPayments:0,unknownPaymentCount:4,knownOutstanding:0,unknownBalanceCount:4,exceptionalPaymentCount:1});
 assert.match(bodyText(revenue),/รวมเฉพาะยอดที่บันทึกไว้/);assert.match(bodyText(revenue),/ไม่ทราบยอดค้าง 4 รายการ/);
});
test('dashboard compact summary hides empty sections and keeps urgency, deduped payment and view-all',()=>{
 const section=(kind,title,bookings,extra={})=>({kind,title,bookings,...extra});
 const empty=dailyCard({today:dates.startDate,sections:[section('pickup','ส่งมอบกล้อง',[]),section('return','รับคืนกล้อง',[]),section('overdue','เกินกำหนด',[])],inventory:[camera]});
 assert.match(bodyText(empty),/ไม่มีงานส่งมอบหรือรับคืนวันนี้/);
 assert.doesNotMatch(bodyText(empty),/ส่งมอบกล้อง \(0\)|รับคืนกล้อง \(0\)|เกินกำหนด \(0\)/);
 const b={...booking,customer:'แพรว',amountPaid:null,quotedAmount:300};
 const many=Array.from({length:5},(_,i)=>({...b,id:'ref-'+i,customer:'ตัวอย่าง '+i}));
 const dashboard=dailyCard({today:dates.startDate,sections:[section('payment','ตรวจยอดชำระ',[b]),section('pickup','ส่งมอบกล้อง',[b]),section('overdue','เกินกำหนด',many,{viewAllAction:postbackAction('ดูทั้งหมด','calendar','overdue')})],inventory:[camera],summary:{pickups:1,returns:0,overdue:5,paymentAttention:1}});
 const body=bodyText(dashboard);
 assert(body.indexOf('เกินกำหนด (5)')<body.indexOf('ส่งมอบกล้อง (1)'));
 assert.match(body,/เวลาไม่ระบุ/);assert.match(body,/ยังไม่ทราบยอดชำระ/);assert.match(body,/ดูทั้งหมด/);
 assert.match(body,/อีก 2 รายการ/);
 assert.equal((body.match(/\"text\":\"แพรว · เวลาไม่ระบุ/g)||[]).length,1);
});
test('filters and empty state remain visible in calendar and inventory, camera detail separates stock from date availability',()=>{
 const summary=['กล้อง: Instax Mini 12','ช่วงเวลา: 30 วัน','สถานะ: ทั้งหมด'];
 const empty=calendarCard({...dates,bookings:[],inventory:[camera],filterSummary:summary});
 for(const x of summary)assert.match(bodyText(empty),new RegExp(x));assert.match(empty.altText,/พบ 0 รายการ/);
 const d=cameraDetailCard({camera,availabilityToday:{available:true},nextBooking:{startDate:'2027-01-02',endDate:'2027-01-03'},nextAvailableDate:'2027-01-04',asOfDate:'2027-01-01'});
 assert.match(bodyText(d),/พร้อมในคลัง/);assert.match(bodyText(d),/คิวถัดไป/);assert.match(bodyText(d),/คาดว่าว่างตามกำหนด/);assert.match(bodyText(d),/ขึ้นอยู่กับการรับคืนตามกำหนด/);
 assert.match(bodyText(stockCard({inventory:[],filterSummary:['สถานะ: กำลังใช้งาน']})),/สถานะ: กำลังใช้งาน/);
});
test('draft, creation review, edit and destructive confirmation clarify price and status',()=>{
 const draft=draftCard({rows:[{label:'ลูกค้า',value:'แพรว'},{label:'ราคา',value:200}],prompt:'ลูกค้าคืนกล้องด้วยวิธีใด?',actions:[postbackAction('คืนเอง','booking-field','returnMethod:meetup')]});
 assertFlex(draft);assert.match(bodyText(draft),/ลูกค้าคืนกล้องด้วยวิธีใด/);assert.match(bodyText(draft),/แพรว/);
 const b={...booking,customer:'แพรว',quotedAmount:200,pickupMethod:'In person pickup'};
 const create=confirmCard({kind:'create',booking:b,inventory:[camera],estimate:{total:200},priceSource:'auto',includeCustomerFields:true,token:'x'});
 assert.match(bodyText(create),/คำนวณอัตโนมัติ/);assert.match(bodyText(create),/เวลาไม่ระบุ/);assert.match(bodyText(create),/ยังไม่ทราบยอดชำระ/);
 const agreed=confirmCard({kind:'create',booking:b,inventory:[camera],estimate:{total:300},priceSource:'agreed',includeCustomerFields:true,token:'x'});
 assert.match(bodyText(agreed),/ราคาตั้งเอง/);assert.match(bodyText(agreed),/฿300/);
 const conflict=noticeCard({title:'กล้องไม่ว่าง',message:'ช่วงที่ขอ: 1–5 ม.ค.',details:[{label:'ลูกค้า',value:'แพรว'}],kind:'conflict',actions:[postbackAction('เปลี่ยนวันที่','available')]});
 assertFlex(conflict);assert.match(bodyText(conflict),/แพรว|ช่วงที่ขอ/);assert.doesNotMatch(bodyText(conflict),/object Object/);
 assert.equal(confirmCard({kind:'cancel',token:'x'}).contents.footer.contents[0].color,'#B32635');
 const diff=confirmCard({kind:'edit',token:'x',rows:[{label:'กล้อง',value:'DemoCam'},{label:'ยอดตกลง',value:200}],changes:[{label:'ช่วงเช่า',before:'8–10 ม.ค.',after:'8–11 ม.ค.'}]});
 assert(bodyText(diff).indexOf('8–11 ม.ค.')<bodyText(diff).indexOf('ยอดตกลง'));
});

test('unified home displays live metrics and future-task dates, fixed icon URLs, not fake zeros',()=>{
 const route=postbackAction('งานวันนี้','today','scope'),m=mainMenuCard({today:'2027-01-01',metrics:{pickups:1,returns:0,overdue:2,latePickup:1,overdueReturn:1},metricActions:{pickup:route,return:route,overdue:route},nextTask:{kind:'return',date:'2027-01-02',cameraNames:'DemoCam',booking:{returnScheduledAt:'2027-01-02T18:00:00+07:00'},action:route}});
 const rendered=json(m);assert.match(rendered,/18:00 น./);assert.match(rendered,/งานถัดไป · 2 ม.ค. 2570/);assert.match(rendered,/เลยกำหนดส่งมอบ 1/);assert.match(rendered,/เลยกำหนดคืน 1/);
 assert.match(rendered,/\/assets\/brand\/koichao-logo\.png/);assert.match(rendered,/#225E48/);
 assert.doesNotMatch(rendered,/brand-camera|#856C4C|#EEE5D5/);
 for(const name of ['calendar-plus-light','calendar-search','camera','arrow-up-right','arrow-down-left','wallet'])assert.match(rendered,new RegExp('/c361b649cc08a2c14ff03504bdf6d345a91046a6/assets/icons/'+name+'.png'));
 assert.doesNotMatch(json(mainMenuCard({dataUnavailable:true})),/"text":"0"/);
});
test('list layout uses tappable row, scoped totals once and capped nondangling quick actions',()=>{
 const detail=postbackAction('รายละเอียด','inventorydetail','camera-a'),filter=postbackAction('ตัวกรอง','stock-filter','scope');
 const m=stockCard({inventory:[{...camera,availabilityToday:true}],totals:{available:11,unavailable:1},actionFor:()=>[detail],filterSummary:['ทุกกล้อง','ทุกสถานะ','เรียงชื่อ'],quick:[filter,quickAction('ทดสอบ','#ทดสอบ')]});
 assert.match(json(m),/ว่างวันนี้ 11 · ไม่ว่าง 1/);assert.doesNotMatch(json(m),/ทุกกล้อง|ทุกสถานะ|เรียงชื่อ/);
 assert.equal(nestedActions(m.contents).filter(a=>a.data===detail.data).length,1);
 assert(m.quickReply.items.length<=5);assert(!m.quickReply.items.some(x=>x.action.data===filter.data));
 const a=availabilityCard({...dates,results:[{camera,available:true}],totals:{available:3,unavailable:2},quick:[filter]});
 assert.match(json(a),/"text":"3"/);assert.match(json(a),/"text":"2"/);
});

test('daily rows navigate via one detail target, counts clarify already-listed payment attention',()=>{
 const d=postbackAction('รายละเอียด','bookingdetails','KC-1'),p=postbackAction('ส่งมอบกล้อง','pickup','KC-1');
 const b={...booking,amountPaid:null,quotedAmount:200};
 const m=dailyCard({today:dates.startDate,inventory:[camera],summary:{pickups:1,paymentAttention:2},sections:[{title:'ส่งมอบกล้อง',kind:'pickup',bookings:[b],actionFor:()=>[d,p]}]});
 assert.equal(nestedActions(m.contents).filter(a=>a.data===d.data).length,1);
 assert(!nestedActions(m.contents).some(a=>a.data===p.data));
 assert.match(bodyText(m),/รวมงานที่แสดงแล้ว/);
});
test('create confirmation shows verified availability only if explicitly passed',()=>{
 const opts={kind:'create',booking,inventory:[camera],estimate:{total:200},includeCustomerFields:true,token:'test'};
 assert.equal((json(confirmCard({...opts,verifiedAvailable:true})).match(/ว่างตลอดช่วงเช่า/g)||[]).length,1);
 assert.doesNotMatch(json(confirmCard(opts)),/ว่างตลอดช่วงเช่า/);
 assert.match(json(confirmCard(opts)),/ยกเลิกร่าง/);
});
test('cameraDetailCard renders selected date-range availability and conflicts',()=>{
 const card=cameraDetailCard({
  camera:{...camera,availabilityToday:{available:true}},
  availabilityToday:{available:true},
  selectedAvailability:{available:false,reasons:['ทับซ้อน'],conflicts:[{startDate:'2027-02-10',endDate:'2027-02-12'}]},
  selectedRange:'10–12 ก.พ. 2570',
  asOfDate:'2027-01-05',
  notionUrl:'https://www.notion.so/00000000000000000000000000000001'
 });
 const rendered=json(card);
 assert.match(rendered,/ช่วง 10–12 ก\.พ\. 2570/);
 assert.match(rendered,/ไม่ว่าง/);
 assert.match(rendered,/ติดจอง: 10–12 ก\.พ\. 2570/);
 assert.match(rendered,/ดูใน Notion/);
});
test('filtered dashboardCard hides unrelated zero KPIs and reminds when overdue tasks exist',()=>{
 const pickupToday=dailyCard({
  today:'2027-01-05',task:'pickup',todayOnly:true,inventory:[camera],
  summary:{pickups:1,returns:0,overdue:0,actualOverdue:2},
  sections:[{title:'ส่งมอบกล้อง',kind:'pickup',bookings:[booking]}],
  quick:[postbackAction('เกินกำหนด','today',JSON.stringify({day:'2027-01-05',task:'overdue'}))]
 });
 const text=bodyText(pickupToday);
 assert.match(text,/ส่งมอบวันนี้/);
 assert.doesNotMatch(text,/รับคืน/);
 assert.match(text,/มีงานเกินกำหนด 2 รายการ/);
 assert.match(json(pickupToday),/เฉพาะส่งมอบวันนี้/);
});
test('v0.9.4 cards show overdue days, single compact selector button, tappable dashboard headers, live finance counts, and revenue footer buttons',()=>{
 const detail=postbackAction('รายละเอียด','bookingdetails','KC-OVD');
 const takeBack=postbackAction('รับคืนกล้อง','return','KC-OVD');
 const late={...booking,ref:'KC-OVD',customer:'แพรว',status:'Renting',startDate:'2027-01-01',endDate:'2027-01-03'};
 const sel=bookingSelectorCard({bookings:[late],inventory:[camera],today:'2027-01-06',kind:'overdue',actionFor:()=>[detail,takeBack]});
 const selBody=bodyText(sel);
 assert.match(selBody,/เกินคืน 3 วัน/);
 assert.equal(nestedActions(sel.contents.body).filter(a=>a.data===detail.data).length,1);
 assert.equal(nestedActions(sel.contents.body).filter(a=>a.data===takeBack.data).length,1);
 assert.equal(nestedActions(sel.contents.body).filter(a=>a.label==='รายละเอียด').length,1);
 assert.doesNotMatch(selBody,/"type":"button"[^}]*"label":"รายละเอียด"/);
 const many=Array.from({length:5},(_,i)=>({...late,id:'o-'+i,ref:'KC-O'+i}));
 const viewAll=postbackAction('ดูทั้งหมด','calendar','overdue');
 const dash=dailyCard({today:'2027-01-06',sections:[{title:'เกินกำหนดคืน',kind:'return-overdue',bookings:many,viewAllAction:viewAll}],inventory:[camera],summary:{pickups:0,returns:0,overdue:5}});
 const dashBody=bodyText(dash);
 assert.match(dashBody,/เกินคืน 3 วัน/);
 assert.equal(nestedActions(dash.contents.body).filter(a=>a.data===viewAll.data).length,1);
 const fin=financeMenuCard({summary:{outstandingCount:2,unknownCount:1,exceptionalCount:1}});
 assertFlex(fin);
 assert.match(bodyText(fin),/ค้างชำระ/);
 assert.match(bodyText(fin),/ไม่ทราบยอด/);
 assert.match(bodyText(fin),/ยอดชำระผิดปกติ\/เกินยอด 1 รายการ/);
 const rev=revenueCard({month:'2027-01',recordedPayments:500,actions:[postbackAction('ค้างชำระ','select-payment','out'),postbackAction('ไม่ทราบยอด','select-payment','unk')]});
 assertFlex(rev);
 assert.equal(rev.contents.footer.contents[0].layout,'horizontal');
 assert.match(json(rev.contents.footer),/ค้างชำระ/);
 assert.match(json(rev.contents.footer),/ไม่ทราบยอด/);
});
test('withQuick prevents duplicate กลับเมนู/เมนู chips and duplicate labels; filterCard highlights active choice',()=>{
 const m=withQuick(textMessage('ยกเลิกร่างแล้ว · ไม่ได้บันทึก'),[
  postbackAction('กลับเมนู','menu'),
  postbackAction('เมนู','menu'),
  postbackAction('ดูรายการ','calendar'),
  postbackAction('ดูรายการ','today'),
 ]);
 const labels=m.quickReply.items.map(x=>x.action.label);
 assert.deepEqual(labels,['ดูรายการ','กลับเมนู']);
 assert.equal(m.quickReply.items.at(-1).action.text,'#เมนู');
 assert.ok(m.quickReply.items.at(-1).imageUrl);
 const f=filterCard({title:'ตัวกรอง',choices:[
  {action:postbackAction('กำลังดำเนินการ','calendar','active'),active:true},
  {action:postbackAction('รอรับกล้อง','calendar','pending'),active:false},
 ]});
 assertFlex(f);
 const fBody=bodyText(f);
 assert.match(fBody,/✓ กำลังดำเนินการ/);
 assert.match(fBody,/#245B9E/);
 assert.match(fBody,/#FFFFFF/);
 assert.doesNotMatch(fBody,/…/);
});
test('secondary actions render as bordered pills instead of bare links/grey slabs and availability shows compact inline rows',()=>{
 const fin=financeMenuCard({summary:{outstandingCount:1,unknownCount:1,exceptionalCount:0}});
 const finButtons=fin.contents.body.contents.at(-1).contents;
 assert.equal(finButtons[0].type,'box');
 assert.equal(finButtons[0].borderWidth,'1px');
 assert.equal(finButtons[0].borderColor,'#E4E0D9');
 const avail=availabilityCard({
  ...dates,
  results:[
   {camera,available:true},
   {camera:{...camera,id:'c2',name:'BlockedCam'},available:false,conflicts:[booking],reasons:['ทับซ้อน']}
  ],
  actionFor:e=>e.available
   ?[postbackAction('จอง','book-context','x'),postbackAction('ราคา','quote-available','x'),postbackAction('รายละเอียด','inventorydetail','x')]
   :[postbackAction('ดูคิว','conflicts','x'),postbackAction('วันว่างถัดไป','available-ranges','x'),postbackAction('รายละเอียด','inventorydetail','x')]
 });
 const availJson=json(avail.contents.body);
 assert.doesNotMatch(availJson,/"style":"link"/);
 assert.doesNotMatch(availJson,/"style":"secondary"/);
 assert.match(availJson,/2 วัน ฿350/);
 assert.match(availJson,/วันว่างถัดไป/);
 const zeroBlocked=availabilityCard({...dates,results:[{camera,available:true}]});
 assert.doesNotMatch(json(zeroBlocked.contents.body.contents[0]),/#FFF2DD/);
 const draft=draftCard({prompt:'วางข้อความ',actions:[postbackAction('แบบฟอร์มจอง','bookform','x'),postbackAction('ยกเลิกร่าง','cancel-workflow','')],primary:false});
 const [formBtn,cancelBtn]=draft.contents.footer.contents[0].contents;
 assert.equal(formBtn.type,'box');
 assert.equal(formBtn.borderWidth,'1px');
 assert.equal(cancelBtn.style,'link');
 assert.equal(cancelBtn.color,'#B32635');
});

test('Flash Express formats under LM / Grab / Flash; read-jump cancel stays red; cancel confirm avoids double-red; result cards avoid secondary slabs',async()=>{
 const {formatMethod}=await import('../src/operation-cards.mjs');
 for(const raw of ['LM / Grab / Flash','Flash','Flash Express','แฟลช','แฟลชเอ็กซ์เพรส']){
  assert.equal(formatMethod(raw),'LM / Grab / Flash');
 }
 const wrappedCancel=postbackAction('ยกเลิกการจอง','read-jump',JSON.stringify({action:'cancelbooking',input:'id-1'}));
 const editAct=postbackAction('แก้ไขการจอง','read-jump',JSON.stringify({action:'edit',input:'id-1'}));
 const payAct=postbackAction('บันทึกชำระ','read-jump',JSON.stringify({action:'payment',input:'id-1'}));
 const detail=bookingDetailCard({booking:{...booking,status:'Pending',pickupMethod:'LM / Grab / Flash'},inventory:[camera],actions:[editAct,payAct,wrappedCancel],notionUrl:'https://www.notion.so/test'});
 assertFlex(detail);
 assert.match(bodyText(detail),/LM \/ Grab \/ Flash/);
 const lastFooterRow=detail.contents.footer.contents.at(-1).contents;
 const cancelFooterBtn=lastFooterRow.find(x=>x.action?.label==='ยกเลิกการจอง');
 assert.ok(cancelFooterBtn,'wrapped ยกเลิกการจอง must be in the bottom secondary link row');
 assert.equal(cancelFooterBtn.style,'link');
 assert.equal(cancelFooterBtn.color,'#B32635');
 const cancelConfirm=confirmCard({kind:'cancel',token:'tok',rows:[{label:'กล้อง',value:'DemoCam'}],warnings:['การยกเลิกนี้ไม่คืนเงินอัตโนมัติ'],usePostback:true});
 const [cancelPrimary,cancelAbort]=cancelConfirm.contents.footer.contents;
 assert.equal(cancelPrimary.color,'#B32635');
 assert.equal(cancelAbort.style,'link');
 assert.equal(cancelAbort.color,'#66635E');
 const res=operationResultCard({title:'บันทึกแล้ว',rows:[{label:'กล้อง',value:'DemoCam'}],actions:[postbackAction('ดูรายละเอียด','bookingdetails','id-1'),postbackAction('บันทึกชำระ','payment','id-1'),uriAction('ดูใน Notion','https://www.notion.so/test')]});
 assertFlex(res);
 assert.doesNotMatch(json(res.contents.footer),/"style":"secondary"/);
});
test('bookingSelectorCard does not duplicate a single non-detail action and focused dailyCard exposes direct task action',()=>{
 const pickOnly=postbackAction('เลือกรายการ','select-draft','tok-1');
 const draftSel=bookingSelectorCard({bookings:[booking],inventory:[camera],today:dates.startDate,actionFor:()=>[pickOnly]});
 assertFlex(draftSel);
 assert.equal(nestedActions(draftSel.contents.body).filter(a=>a.data===pickOnly.data).length,1);
 assert.doesNotMatch(bodyText(draftSel),/"type":"button"[^}]*"label":"เลือกรายการ"/);
 const d=postbackAction('รายละเอียด','bookingdetails','KC-1'),p=postbackAction('ส่งมอบกล้อง','pickup','KC-1');
 const focused=dailyCard({today:dates.startDate,task:'pickup',todayOnly:true,inventory:[camera],summary:{pickups:1},sections:[{title:'ส่งมอบกล้อง',kind:'pickup',bookings:[booking],actionFor:()=>[d,p]}]});
 assertFlex(focused);
 assert.equal(nestedActions(focused.contents.body).filter(a=>a.data===p.data).length,1);
});
test('header status pills use dark solid background with white text while body pills remain soft pastel',()=>{
 const detail=bookingDetailCard({
  booking:{...booking,status:'Pending',depositStatus:'Pending',customerIdStatus:'Taken'},
  inventory:[camera]
 });
 assertFlex(detail);
 const headerPill=detail.contents.header.contents[0].contents[0];
 assert.equal(headerPill.backgroundColor,'#A35C08');
 assert.equal(headerPill.contents[0].color,'#FFFFFF');
 assert.equal(headerPill.contents[0].text,'รอส่งมอบ');
 const bodyJson=bodyText(detail);
 assert.match(bodyJson,/"backgroundColor":"#FFF2DD".*?"text":"มัดจำ: รอโอน"/);
 assert.match(bodyJson,/"backgroundColor":"#E7F4EC".*?"text":"บัตร ปชช\.: ตรวจแล้ว"/);
 const renting=bookingDetailCard({booking:{...booking,status:'Renting'},inventory:[camera]});
 assert.equal(renting.contents.header.contents[0].contents[0].backgroundColor,'#245B9E');
 assert.equal(renting.contents.header.contents[0].contents[0].contents[0].color,'#FFFFFF');
});

test('mapped cameras render real photos across A2/B2/C1/D1/E1/F2/G1 and unmapped cameras fall back cleanly',async()=>{
 const {cameraPhotoUrl}=await import('../src/operation-cards.mjs');
 const realCam={id:'c-real',name:'Instax Mini 12',status:'Available',condition:'Good',pricePerDay:185};
 const realCam2={id:'c-real2',name:'Nikon Coolpix s6',status:'Available',condition:'Good',pricePerDay:150};
 const unmappedCam={id:'c-unmapped',name:'Unknown Camera XYZ',status:'Available',condition:'Good',pricePerDay:100};
 assert.match(cameraPhotoUrl('Instax Mini 12'),/\/assets\/cameras\/instax-mini-12\.jpg$/);
 assert.equal(cameraPhotoUrl('Unknown Camera XYZ'),null);

 const stock=stockCard({inventory:[realCam,unmappedCam]});
 assertFlex(stock);
 assert.match(json(stock),/instax-mini-12\.jpg/);
 assert.match(json(stock),/\/assets\/icons\/camera\.png/);

 const camDetail=cameraDetailCard({camera:realCam});
 assertFlex(camDetail);
 assert.match(json(camDetail),/instax-mini-12\.jpg/);
 assert.match(json(camDetail),/"aspectRatio":"4:3"/);

 const avail=availabilityCard({...dates,results:[{camera:realCam,available:true},{camera:unmappedCam,available:true}]});
 assertFlex(avail);
 assert.match(json(avail),/instax-mini-12\.jpg/);

 const singleBooking={...booking,cameraIds:[realCam.id]};
 const detail=bookingDetailCard({booking:singleBooking,inventory:[realCam]});
 assertFlex(detail);
 assert.match(json(detail.contents.header),/instax-mini-12\.jpg/);
 assert.match(json(detail.contents.header),/"width":"72px"/);

 const multiBooking={...booking,cameraIds:[realCam.id,realCam2.id]};
 const multiDetail=bookingDetailCard({booking:multiBooking,inventory:[realCam,realCam2]});
 assertFlex(multiDetail);
 assert.match(json(multiDetail.contents.header),/instax-mini-12\.jpg/);
 assert.match(json(multiDetail.contents.header),/nikon-coolpix-s6\.jpg/);
 assert.match(json(multiDetail.contents.header),/"width":"48px"/);

 const quote=quoteCard({days:2,total:370,lines:[{cameraId:realCam.id,cameraName:realCam.name,pricePerDay:185,days:2,total:370}]});
 assertFlex(quote);
 assert.match(json(quote),/instax-mini-12\.jpg/);

 const cal=calendarCard({...dates,bookings:[singleBooking],inventory:[realCam]});
 assertFlex(cal);
 assert.match(json(cal),/instax-mini-12\.jpg/);
 assert.match(json(cal),/"width":"38px"/);

 const confirm=confirmCard({kind:'create',booking:singleBooking,inventory:[realCam],estimate:{total:370},includeCustomerFields:true,token:'tok'});
 assertFlex(confirm);
 assert.match(json(confirm.contents.header),/instax-mini-12\.jpg/);
 assert.match(json(confirm.contents.header),/"width":"72px"/);
});



