import test from 'node:test';
import assert from 'node:assert/strict';
import {
  textMessage, quickAction, withQuick, stockCard, availabilityCard, calendarCard,
  quoteCard, revenueCard, confirmCard, operationResultCard,
  postbackAction, uriAction, formatDate, formatDateRange, formatTime, formatDateTime, formatMoney, bookingDetailCard, bookingSelectorCard, dailyCard, cameraDetailCard,
} from '../src/operation-cards.mjs';

const json = value => JSON.stringify(value);
const camera = { id: 'internal-camera-id', name: 'DemoCam', status: 'Available', condition: 'Flawed', pricePerDay: 175, owner: 'DO NOT RENDER' };
const booking = {
  id: 'internal-booking-id', cameraIds: [camera.id], status: 'Renting',
  startDate: '2027-01-01', endDate: '2027-01-02', customerName: 'SECRET PERSON',
  address: 'SECRET ADDRESS', phone: '0800000000',
};
const dates = { startDate: '2027-01-01', endDate: '2027-01-02' };

function assertFlex(message) {
  assert.equal(message.type, 'flex');
  assert(message.altText.length > 0 && message.altText.length < 400);
  assert.equal(message.contents.type, 'bubble');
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
  const full = withQuick(msg, Array.from({ length: 20 }, (_, i) => quickAction('ตัวเลือก', '#' + i)));
  assert.equal(full.quickReply.items.length, 13);
  assert.equal(full.quickReply.items.at(-1).action.text, '#เมนู');
});

test('stock reports state, condition, price; never presents stock as date availability', () => {
  const msg = stockCard({ inventory: [camera] });
  assertFlex(msg);
  assert.match(json(msg), /DemoCam/);
  assert.match(json(msg), /฿175/);
  assert.match(json(msg), /พร้อมในคลัง/);
  assert.match(json(msg), /มีตำหนิ/);
  assert.match(json(msg), /ไม่ได้ยืนยันว่ากล้องว่าง/);
  assert.doesNotMatch(json(msg), /internal-camera-id|DO NOT RENDER/);
  assert.match(json(stockCard({ inventory: [camera], filter: 'nothing' })), /ไม่พบกล้อง/);
});

test('stock bounds oversized input and explicitly counts remaining rows', () => {
  const msg = stockCard({
    inventory: Array.from({ length: 100 }, (_, i) => ({ ...camera, name: 'Camera ' + i + '😀'.repeat(500) })),
    limit: 500,
  });
  assertFlex(msg);
  assert.match(json(msg), /แสดง 8 จาก 100/);
  assert.doesNotMatch(json(msg), /Camera 98/);
});

test('availability distinguishes checked from unavailable and summarizes conflicts without PII', () => {
  const msg = availabilityCard({ ...dates, results: [
    { camera, available: false, conflicts: [booking], reasons: ['ช่วงวันที่ทับซ้อน'], warnings: ['ตรวจสภาพก่อน'] },
    { camera: { ...camera, name: 'Second' }, available: true, conflicts: [], reasons: [], warnings: [] },
  ] });
  assertFlex(msg);
  assert.match(json(msg), /ว่าง 1 ตัว · ไม่ว่าง 1 ตัว/);
  assert.match(json(msg), /ไม่ว่าง \/ ต้องตรวจสอบ/);
  assert.match(json(msg), /พร้อมให้เช่า/);
  assert.match(json(msg), /ติดจอง: 1–2 ม.ค. 2570/);
  assert.match(json(msg), /ไม่ใช่การจอง/);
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
  assert.match(json(quote), /ราคาเช่าโดยประมาณ/);
  assert.doesNotMatch(json(quote), /internal-camera-id/);
  const revenue = revenueCard({ month: '2027-01', counts: { completed: 1, renting: 2, pending: 3 }, bookedEstimate: 2000, completedEstimate: 800, recordedPayments: 50, unknownPaymentCount: 2, unknownEstimateCount: 1 });
  assertFlex(revenue);
  assert.match(json(revenue), /฿2,000/);
  assert.match(json(revenue), /฿50/);
  assert.match(json(revenue), /มูลค่าการจอง/);
  assert.match(json(revenue), /ไม่ใช่เดือนรับเงินจริง/);
});

test('confirm uses explicit Thai actions; confirmation and result ignore identifying labels', () => {
  const rows = [{ label: 'รหัสการจอง', value: 'B-ABC12345' }, { label: 'ชื่อลูกค้า', value: 'SECRET PERSON' },
    { label: 'Phone', value: '0800000000' }, { label: 'userId', value: 'SECRET USER' }, { label: 'ที่อยู่', value: 'SECRET ADDRESS' }];
  const confirmation = confirmCard({ title: 'รับกล้อง', rows, token: 'TOKEN123', warnings: ['ตรวจยอดชำระ'], expiresAt: '2027-01-01T12:00:00Z' });
  assertFlex(confirmation);
  const actions = confirmation.contents.footer.contents.map(item => item.action);
  assert.deepEqual(actions.map(item => item.text), ['#ยืนยัน TOKEN123', '#ยกเลิกร่าง TOKEN123']);
  assert(actions.every(item => item.label.length <= 20 && item.type === 'message'));
  assert.match(json(confirmation), /ยังไม่บันทึกการเปลี่ยนแปลง/);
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
  assert.match(json(msg), /มีอีก 17 ข้อ/);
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
  assert.equal(uriAction('เปิด','javascript:alert(1)'),null);
  assert.equal(uriAction('Notion','https://www.notion.so/abcdef').type,'uri');
  const stock=stockCard({inventory:[camera],actionFor:()=>[a,b]});
  assertFlex(stock);assert.match(json(stock.contents),/bookingdetails/);assert.match(json(stock.contents),/payment/);
});

test('availability sorts booked items ahead and avoids repetitive boilerplate',()=>{
 const entries=[{camera:{name:'FreeCam',pricePerDay:100},available:true},{camera:{name:'BookedCam'},available:false,conflicts:[booking],reasons:['ช่วงวันที่ทับซ้อนกับรายการจอง Pending/Renting']}];
 const item=availabilityCard({...dates,results:entries});
 assertFlex(item);assert(json(item).indexOf('BookedCam')<json(item).indexOf('FreeCam'));
 assert.doesNotMatch(json(item),/ไม่พบข้อขัดแย้งตามข้อมูลล่าสุด/);
});

test('staff detail displays only explicit customer details plus contextual actions; unknown payment not fabricated',()=>{
 const b={...booking,ref:'KC-ACEF',customer:'แพรว',customerContact:'0800000000',pickupScheduledAt:'2027-01-01T10:00:00+07:00',pickupMethod:'In person pickup',returnMethod:'Line Man / Grab',quotedAmount:875,amountPaid:null,returnLocation:'ที่ร้าน',userId:'do-not-show-user'};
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
 assertFlex(dashboard);assert.match(json(dashboard),/ส่งมอบกล้อง \(1\)/);assert.match(json(dashboard),/เกินกำหนด \(0\)/);
 assertFlex(cameraDetailCard({camera,actions:[postbackAction('จองกล้อง','book','DemoCam')]}));
});

test('action-specific confirmation uses green primary and safe postback; expiry is local',()=>{
 const confirmation=confirmCard({title:'บันทึกเงิน',kind:'payment',token:'TOKEN123',rows:[{label:'รับเพิ่ม',value:100},{label:'ค้างชำระ',value:150}],usePostback:true,expiresAt:'2026-12-31T15:53:42.947Z',changes:[{label:'วันคืน',before:'9 ม.ค.',after:'10 ม.ค.'}]});
 assertFlex(confirmation);
 const [primary,cancel]=confirmation.contents.footer.contents;
 assert.equal(primary.style,'primary');assert.equal(primary.action.type,'postback');assert.equal(primary.action.label,'ยืนยันบันทึก');
 assert.equal(new URLSearchParams(primary.action.data).get('input'),'TOKEN123');assert.equal(cancel.style,'secondary');
 assert.match(json(confirmation),/22:53 น./);assert.doesNotMatch(json(confirmation),/2026-12-31T/);assert.match(json(confirmation),/ใหม่: 10 ม.ค./);
 const revenue=revenueCard({knownOutstanding:400,unknownOutstandingCount:2,unknownPaymentCount:3});assert.match(json(revenue),/฿400/);assert.match(json(revenue),/ไม่ทราบยอดค้างชำระ 2 รายการ/);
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
