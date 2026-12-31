import test from 'node:test';
import assert from 'node:assert/strict';
import {
  textMessage, quickAction, withQuick, stockCard, availabilityCard, calendarCard,
  quoteCard, revenueCard, confirmCard, operationResultCard,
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
    assert.equal(item.action.type, 'message');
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
  assert.match(json(msg), /175 บาท/);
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
  assert.match(json(msg), /ผ่านการเช็ก 1\/2/);
  assert.match(json(msg), /ยังยืนยันความว่างไม่ได้/);
  assert.match(json(msg), /ไม่พบข้อขัดแย้ง/);
  assert.match(json(msg), /รายการทับซ้อน\/วันที่ไม่สมบูรณ์: 1/);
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
  assert.match(json(quote), /350 บาท/);
  assert.match(json(quote), /ราคาเช่าโดยประมาณ/);
  assert.doesNotMatch(json(quote), /internal-camera-id/);
  const revenue = revenueCard({ month: '2027-01', counts: { completed: 1, renting: 2, pending: 3 }, bookedEstimate: 2000, completedEstimate: 800, recordedPayments: 50, unknownPaymentCount: 2, unknownEstimateCount: 1 });
  assertFlex(revenue);
  assert.match(json(revenue), /2,000 บาท/);
  assert.match(json(revenue), /50 บาท/);
  assert.match(json(revenue), /ยอดประมาณการไม่เท่ากับยอดชำระ/);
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
    warnings: Array(20).fill('คำเตือน'.repeat(500)),
  });
  assertFlex(msg);
  assert.match(json(msg), /แสดง 12 จาก 100/);
  assert.match(json(msg), /มีอีก 17 ข้อ/);
  assert.doesNotMatch(json(msg), /รายละเอียด 99/);
});
