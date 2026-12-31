import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanDateExpressions,datesIn} from '../src/booking-dates.mjs';
const today='2026-12-31';
const examples=[
 ['8-9 ม.ค. 2570','2027-01-08','2027-01-09'],
 ['8–9 ม.ค.','2027-01-08','2027-01-09'],
 ['8 ถึง 9 มกราคม','2027-01-08','2027-01-09'],
 ['8/1 - 9/1','2027-01-08','2027-01-09'],
 ['8 มกรา ถึง 10 มกรา','2027-01-08','2027-01-10'],
 ['31 ธ.ค. - 2 ม.ค.','2026-12-31','2027-01-02'],
 ['31 ธ.ค. - 2 ม.ค. 2570','2026-12-31','2027-01-02'],
 ['31 ธ.ค. 2569 - 2 ม.ค.','2026-12-31','2027-01-02'],
 ['รับพรุ่งนี้ คืนวันอาทิตย์','2027-01-01','2027-01-03'],
 ['เช่าวันที่ 5-7','2027-01-05','2027-01-07'],
 ['รับ 8 ม.ค. คืน 10 ม.ค.','2027-01-08','2027-01-10'],
 ['๘-๙ มค ๒๕๗๐','2027-01-08','2027-01-09'],
 ['แปดถึงเก้า ม.ค. 2570','2027-01-08','2027-01-09'],
 ['รับอีกสามวัน คืน 8 ม.ค.','2027-01-03','2027-01-08'],
 ['2027-01-08 to 2027-01-09','2027-01-08','2027-01-09'],
 ['กล้องฟิล์มว่างเสาร์อาทิตย์นี้ไหม','2027-01-02','2027-01-03'],
 ['สุดสัปดาห์นี้','2027-01-02','2027-01-03'],
];
test('recognizes all specified Thai/English dates with shared and cross-year endpoints',()=>{
 for(const [input,...dates] of examples){
  const actual=scanDateExpressions(input,today);
  assert.deepEqual(actual.issues,[],input);
  assert.deepEqual(actual.dates,dates,input);
 }
});
test('explicit this weekend on Sunday is current weekend; bare upcoming weekend is next',()=>{
 assert.deepEqual(datesIn('สุดสัปดาห์นี้','2027-01-03'),['2027-01-02','2027-01-03']);
 assert.deepEqual(datesIn('weekend','2027-01-03'),['2027-01-09','2027-01-10']);
});
test('invalid dates, two-digit years and backwards shared-month ranges are not guessed',()=>{
 for(const input of ['8–9 ม.ค. 70','8 ม.ค. 70','วันคืน 2027-02-30','10-8 ม.ค. 2570','รับวันจันทร์']){
  const actual=scanDateExpressions(input,input==='รับวันจันทร์'?'2027-01-04':today);
  assert.equal(actual.dates.length,0,input);assert(actual.issues.length,input);
 }
});
test('numbers in camera, phone, price and handover clock do not become arbitrary dates',()=>{
 assert.deepEqual(datesIn('Instax Mini 12 ติดต่อ 080-123-4567 ยอดตกลง ฿500 เวลารับ 18:00',today),[]);
 assert.deepEqual(datesIn('วันที่ 1 jan 10 am',today),['2027-01-01']);
});
test('bare numeric answers can use the selected month, but unknown month is not guessed',()=>{
 assert.deepEqual(datesIn('10',today,{startDate:'2027-01-08',requestedFields:['endDate']}),['2027-01-10']);
 assert.deepEqual(datesIn('10',today,{requestedFields:['endDate']}),[]);
});

test('return-day correction anchors the return month rather than selected pickup month',()=>{
 const existing={startDate:'2027-01-31',endDate:'2027-02-02'};
 assert.deepEqual(datesIn('จริงๆ คืนวันที่ 6',today,existing),['2027-02-06']);
 assert.deepEqual(datesIn('6',today,{...existing,requestedFields:['endDate']}),['2027-02-06']);
 assert.deepEqual(datesIn('คืนวันที่ 2',today,{startDate:'2027-01-31'}),['2027-02-02']);
 assert.deepEqual(datesIn('รับวันที่ 30',today,{endDate:'2027-02-02'}),['2027-01-30']);
});
test('yearless selected return correction uses nearest endpoint year and explicit years remain literal',()=>{
 const context={startDate:'2026-12-30',endDate:'2027-01-02',anchorExisting:true};
 assert.deepEqual(datesIn('วันคืน 31 ธ.ค.',today,context),['2026-12-31']);
 assert.deepEqual(datesIn('วันคืน 31 ธ.ค. 2570',today,context),['2027-12-31']);
 assert.deepEqual(datesIn('เปลี่ยนเป็น 31 ธ.ค. - 2 ม.ค.','2027-01-01',context),['2026-12-31','2027-01-02']);
});
test('explicit slash short-year forms are flagged; valid CE/BE and cross-month ranges stay valid',()=>{
 for(const input of ['5/1/70','31/12/26 ถึง 2/1/27']){
  assert.deepEqual(datesIn(input,today),[],input);
  assert(scanDateExpressions(input,today).issues.length,input);
 }
 for(const input of ['31 ม.ค. - 2 ก.พ. 2570','31/1/2027 - 2/2/2027','31 jan 2027 - 2 feb 2027']){
  assert.deepEqual(datesIn(input,today),['2027-01-31','2027-02-02'],input);
 }
});
