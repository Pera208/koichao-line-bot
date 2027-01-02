import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dateRange, addDays, resolveCamera, bookingRef, resolveBooking, checkAvailability,
  quote, calendarBookings, revenueSummary, derivePaymentState, termsSchedule, canReschedule,
} from '../src/rental-domain.mjs';

const camera = { id: 'c1', name: 'Fuji FinePix J10', pricePerDay: 175, status: 'Available', condition: 'Good' };
const other = { id: 'c2', name: 'Fuji FinePix J20', pricePerDay: 123.45, status: 'Available' };
const booking = (props = {}) => ({
  id: '01234567-89ab-cdef-0123-456789abcdef',
  ref: 'B-TEST1', cameraIds: [camera.id], status: 'Pending',
  startDate: '2027-01-10', endDate: '2027-01-12', ...props,
});
const availability = (props = {}) => checkAvailability({
  camera, startDate: '2027-01-12', endDate: '2027-01-14',
  bookings: [], ...props,
});

test('strict inclusive dates, leap days, year/month crossing, no time-of-day acceptance', () => {
  assert.deepEqual(dateRange('2027-01-01','2027-01-01'), {start:'2027-01-01', end:'2027-01-01', days:1});
  assert.equal(dateRange('2028-02-28','2028-03-01').days, 3);
  assert.equal(dateRange('2026-12-31','2027-01-02').days, 3);
  for (const date of ['2027-02-29','2027-01-32','2027-13-01','27-01-01','2027-1-01','2027-01-01T00:00:00Z',' 2027-01-01','0000-01-01',null,undefined]) {
    assert.throws(() => dateRange(date,'2027-01-01'));
  }
  assert.throws(() => dateRange('2027-01-03','2027-01-02'));
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', 0), '2027-01-01');
  for (const days of [NaN, 1.2, '1', Infinity]) assert.throws(() => addDays('2027-01-01',days));
  assert.throws(() => addDays('9999-12-31', 1));
});

test('camera exact normalized name wins, unique substrings only', () => {
  const inventory = [camera, other, {id:'c3', name:'Fuji FinePix J10 Special'}];
  assert.equal(resolveCamera('   fuJI FINE PIX J10 ', inventory).match, camera);
  assert.equal(resolveCamera('j20', inventory).match, other);
  const ambiguous = resolveCamera('fuji', inventory);
  assert.equal(ambiguous.match, null);
  assert.equal(ambiguous.candidates.length, 3);
  assert.equal(resolveCamera('missing', inventory).match, null);
  assert.deepEqual(resolveCamera(' ', inventory), {match:null,candidates:[]});
  assert.equal(resolveCamera(camera.name, [camera,{...camera,id:'duplicate'}]).match, null);
});

test('booking lookup exact displayed refs/full ids, no guess on prefix collision', () => {
  const b1 = booking({ref:null});
  const b2 = booking({id:'01234567-89ab-cdef-ffff-456789abcdef',ref:null});
  assert.equal(bookingRef(b1), 'B-01234567');
  assert.equal(bookingRef(booking()), 'B-TEST1');
  assert.throws(() => bookingRef({id:'no-good'}));
  assert.equal(resolveBooking(' b-test1 ',[booking()]).match.id,booking().id);
  assert.equal(resolveBooking(b1.id.toUpperCase(),[b1,b2]).match,b1);
  assert.equal(resolveBooking('B-01234567',[b1,b2]).match,null);
  assert.equal(resolveBooking('01234567',[b1,b2]).match,null);
});

test('availability blocks both shared endpoint dates and fully contained active bookings', () => {
  const overlap = booking();
  assert.equal(availability({bookings:[overlap]}).available,false);
  assert.deepEqual(availability({bookings:[overlap]}).conflicts,[overlap]);
  assert.equal(availability({bookings:[overlap],startDate:'2027-01-13'}).available,true);
  assert.equal(availability({bookings:[overlap],startDate:'2027-01-09',endDate:'2027-01-10'}).available,false);
  assert.equal(availability({bookings:[overlap],startDate:'2027-01-11',endDate:'2027-01-11'}).available,false);
  assert.equal(availability({bookings:[booking({status:'Renting'})]}).available,false);
  assert.equal(availability({bookings:[booking({status:'Completed'}),booking({status:'Cancelled'})]}).available,true);
  assert.equal(availability({bookings:[booking({cameraIds:[other.id]})]}).available,true);
  assert.equal(availability({bookings:[overlap],excludeBookingId:overlap.id}).available,true);
});

test('safety blocks missing/invalid active dates; flawed and delivery buffer warnings', () => {
  for (const bad of [booking({startDate:null}),booking({endDate:'2027-01-01'}),booking({endDate:'2027-02-30'})]) {
    const result = availability({bookings:[bad]});
    assert.equal(result.available,false);
    assert.deepEqual(result.conflicts,[bad]);
  }
  assert.equal(availability({bookings:[booking({status:'Completed',startDate:null})]}).available,true);
  for (const status of ['Maintenance','Broken','Testing']) {
    assert.equal(availability({camera:{...camera,status}}).available,false);
    assert.equal(availability({camera:{...camera,condition:status}}).available,false);
  }
  const flawed = availability({camera:{...camera,condition:'Flawed'}});
  assert.equal(flawed.available,true);
  assert.ok(flawed.warnings.some(w => /Flawed/.test(w)));
  assert.ok(flawed.warnings.some(w => /วันถัดไป/.test(w) && /ไม่รวม/.test(w)));
  assert.throws(() => availability({bookings:null}));
});

test('In Use must be backed by valid Renting and permits nonoverlapping later date', () => {
  const inUse = {...camera,status:'In Use'};
  assert.equal(availability({camera:inUse}).available,false);
  assert.equal(availability({camera:inUse,bookings:[booking({status:'Renting',endDate:null})]}).available,false);
  assert.equal(availability({camera:inUse,bookings:[booking()]}).available,false);
  const renting = booking({status:'Renting'});
  assert.equal(availability({camera:inUse,bookings:[renting]}).available,false);
  assert.equal(availability({camera:inUse,bookings:[renting],startDate:'2027-01-13'}).available,true);
  assert.equal(availability({camera:inUse,bookings:[renting],startDate:'2027-01-01',endDate:'2027-01-09'}).available,false);
});

test('quote inclusive rates, explicit durations and precision', () => {
  assert.deepEqual(quote({cameras:[camera,other],startDate:'2027-01-01',endDate:'2027-01-03'}), {
    days:3,total:895.35,lines:[
      {cameraId:camera.id,cameraName:camera.name,pricePerDay:175,basePricePerDay:175,tier:'base',days:3,total:525},
      {cameraId:other.id,cameraName:other.name,pricePerDay:123.45,basePricePerDay:123.45,tier:'base',days:3,total:370.35},
    ],
  });
  assert.equal(quote({cameras:[camera],days:1}).total,175);
  assert.equal(quote({cameras:[{...camera,pricePerDay:0}],days:1}).total,0);
  assert.equal(quote({cameras:[{...camera,pricePerDay:0.1}],days:3}).total,.3);
  for (const pricePerDay of [null,undefined,'25',Infinity,NaN,-1]) {
    assert.throws(() => quote({cameras:[{...camera,pricePerDay}],days:1}));
  }
  for (const days of [0,-1,1.2,undefined,'1']) assert.throws(() => quote({cameras:[camera],days}));
  assert.throws(() => quote({cameras:[camera],startDate:'2027-01-01',days:1}));
  assert.throws(() => quote({cameras:[camera],startDate:'2027-01-01',endDate:'2027-01-02',days:1}));
  assert.throws(() => quote({cameras:[camera,camera],days:1}));
  assert.throws(() => quote({cameras:[],days:1}));
});

test('calendar inclusive active records sorted, invalid ranges omitted', () => {
  const late = booking({startDate:'2027-01-12',endDate:'2027-01-13',status:'Renting'});
  const early = booking({startDate:'2027-01-10',endDate:'2027-01-11'});
  const values = [late, booking({status:'Completed'}), early,
    booking({startDate:null}),booking({status:'Cancelled'}),booking({startDate:'2027-01-20',endDate:'2027-01-21'})];
  assert.deepEqual(calendarBookings({bookings:values,startDate:'2027-01-11',endDate:'2027-01-12'}),[early,late]);
  assert.equal(values[0],late);
});

test('revenue grouped by valid rental start month, explicit amount paid only, unknown tracked', () => {
  const records = [
    booking({status:'Completed',quotedAmount:100.10,totalRevenueEstimate:200,paymentStatus:'Paid'}),
    booking({status:'Renting',totalRevenueEstimate:20.2,amountPaid:10.10}),
    booking({status:'Pending',quotedAmount:0,totalRevenueEstimate:90,amountPaid:0}),
    booking({status:'Completed',quotedAmount:null,totalRevenueEstimate:32.3,amountPaid:12.25}),
    booking({status:'Pending',quotedAmount:'50',amountPaid:'50'}),
    booking({status:'Cancelled',quotedAmount:500,amountPaid:500}),
    booking({status:'Completed',startDate:'2026-12-31',quotedAmount:500,amountPaid:500}),
    booking({status:'Completed',startDate:'2027-01-99',quotedAmount:500,amountPaid:500}),
  ];
  assert.deepEqual(revenueSummary({bookings:records,month:'2027-01'}),{
    month:'2027-01',counts:{completed:2,renting:1,pending:2},
    bookedEstimate:152.60,completedEstimate:132.40,recordedPayments:22.35,
    unknownPaymentCount:2,unknownEstimateCount:1,knownOutstanding:0,unknownBalanceCount:4,exceptionalPaymentCount:1,
  });
  assert.throws(() => revenueSummary({bookings:records,month:'2027-13'}));
});

test('availability fails closed for active booking with missing camera relation', () => {
  for (const cameraIds of [undefined,null,[],[''],[camera.id,null]]) {
    const bad = booking({cameraIds});
    const result = availability({bookings:[bad]});
    assert.equal(result.available,false);
    assert.deepEqual(result.conflicts,[bad]);
    assert.equal(availability({bookings:[bad],excludeBookingId:bad.id}).available,true);
  }
  assert.equal(availability({bookings:[booking({cameraIds:[],status:'Completed'})]}).available,true);
});

test('Notion estimated revenue parses strictly formatted nonnegative THB formula strings', () => {
  const formulaValues = ['THB 350','THB 1,234.56','THB 8.5','THB 0', 42.10];
  const invalid = ['350','THB -350','THB 12,34','THB 2.345','USD 350','THB +2','THB 8x','THB Infinity'];
  const records = [...formulaValues,...invalid].map(totalRevenueEstimate => booking({
    status:'Completed',totalRevenueEstimate,
  }));
  const result = revenueSummary({bookings:records,month:'2027-01'});
  assert.equal(result.bookedEstimate,1635.16);
  assert.equal(result.completedEstimate,1635.16);
  assert.equal(result.unknownEstimateCount,invalid.length);
  assert.equal(result.recordedPayments,0);
  assert.equal(result.unknownPaymentCount,records.length);
});


test('payment state ignores stale Notion select; unknown/zero/partial/full/exceptional distinguish data',()=>{
  const state=(amountPaid,quotedAmount,extra={})=>derivePaymentState({amountPaid,quotedAmount,paymentStatus:'Unpaid',...extra});
  assert.equal(state(null,200).status,'Unknown');assert.equal(state(null,200).outstanding,null);
  assert.equal(state(0,200).status,'Unpaid');assert.equal(state(0,200).outstanding,200);
  assert.equal(state(50,200).status,'Partial');assert.equal(state(50,200).outstanding,150);
  assert.equal(state(200,200).status,'Paid');assert.equal(state(200,200).outstanding,0);
  assert.equal(state(0,0).status,'Paid');
  assert.equal(state(100,200).status,'Partial');assert.equal(state(100,100).status,'Paid');
  assert.equal(state(250,200).status,'Overpaid');assert.equal(state(250,200).overpayment,50);
  assert.equal(state(-1,200).status,'Exceptional');assert.equal(state(1.001,200).status,'Exceptional');
  assert.equal(state(100,null).status,'Unknown');assert.equal(state(100,null).paid,100);
  assert.equal(state(100,200,{status:'Cancelled'}).status,'Partial');
});
test('overdue renting booking is recorded only once in conflicts',()=>{
  const overdue=booking({id:'ovd-1',status:'Renting',startDate:'2027-01-01',endDate:'2027-01-03'});
  const result=availability({bookings:[overdue],startDate:'2027-01-05',endDate:'2027-01-06',referenceDate:'2027-01-07'});
  assert.equal(result.available,false);
  assert.equal(result.conflicts.length,1);
  assert.equal(result.conflicts[0].id,'ovd-1');
});

test('tiered pricing applies 3+/5+/7+ day rates and falls back to base rate', () => {
  const tiered = { id: 'j10', name: 'Fujifilm Finepix J10', pricePerDay: 175, pricePerDay3Plus: 165, pricePerDay5Plus: 155, pricePerDay7Plus: 140 };
  assert.equal(quote({ cameras: [tiered], days: 1 }).total, 175);
  assert.equal(quote({ cameras: [tiered], days: 2 }).total, 350);
  const q3 = quote({ cameras: [tiered], days: 3 });
  assert.equal(q3.total, 495);
  assert.equal(q3.lines[0].tier, '3+');
  assert.equal(q3.lines[0].basePricePerDay, 175);
  const q5 = quote({ cameras: [tiered], days: 5 });
  assert.equal(q5.total, 775);
  assert.equal(q5.lines[0].tier, '5+');
  const q7 = quote({ cameras: [tiered], days: 7 });
  assert.equal(q7.total, 980);
  assert.equal(q7.lines[0].tier, '7+');
  const q12 = quote({ cameras: [tiered], startDate: '2027-01-04', endDate: '2027-01-15' });
  assert.equal(q12.days, 12);
  assert.equal(q12.total, 1680);
  assert.equal(quote({ cameras: [{ id: 'ftb', name: 'Canon FTb', pricePerDay: 100 }], days: 7 }).total, 700);
});

test('rental terms schedule, reschedule deadline, and return-due-date warning', () => {
  const t = termsSchedule({ startDate: '2027-01-10', endDate: '2027-01-12' });
  assert.deepEqual(t, {
    startDate: '2027-01-10',
    endDate: '2027-01-12',
    days: 3,
    returnDueDate: '2027-01-13',
    rescheduleDeadline: '2027-01-05',
    depositAmount: 200,
  });
  assert.equal(canReschedule({ startDate: '2027-01-10', endDate: '2027-01-12' }, '2027-01-05').eligible, true);
  assert.equal(canReschedule({ startDate: '2027-01-10', endDate: '2027-01-12' }, '2027-01-06').eligible, false);
  const adjacent = availability({
    bookings: [booking({ startDate: '2027-01-05', endDate: '2027-01-07' })],
    startDate: '2027-01-08',
    endDate: '2027-01-09',
  });
  assert.equal(adjacent.available, true);
  assert.ok(adjacent.warnings.some(w => w.includes('8 ม.ค. 2570')));
  assert.ok(!adjacent.warnings.some(w => w.includes('2027-01-08')));
});

test('legacy cameras are excluded from resolveCamera and blocked in checkAvailability', () => {
  const legacyCam = { id: 'old1', name: 'Canon FTb (Manual)', pricePerDay: 100, status: 'Available', condition: 'Good', legacy: true };
  const activeCam = { id: 'new1', name: 'Fujifilm Finepix J10', pricePerDay: 175, status: 'Available', condition: 'Good', legacy: false };
  assert.equal(resolveCamera('Canon FTb', [legacyCam, activeCam]).match, null);
  assert.equal(resolveCamera('Canon FTb', [legacyCam, activeCam], { includeLegacy: true }).match.id, 'old1');
  assert.equal(resolveCamera('Finepix J10', [legacyCam, activeCam]).match.id, 'new1');
  const avail = checkAvailability({ camera: legacyCam, startDate: '2027-01-10', endDate: '2027-01-11', bookings: [] });
  assert.equal(avail.available, false);
  assert.ok(avail.reasons.some(r => /Legacy/.test(r)));
});

test('quote applies sequential promotion stacking (basePromo then reviewPromo on-top)', () => {
  const cam = { id: 'cam-1', name: 'Instax Mini 12', pricePerDay: 200 };
  // 5 days * 200 = 1000; Congrats 20% -> 800; Review Post 20% on-top -> 640 (not 600!)
  const q = quote({ cameras: [cam], startDate: '2027-02-01', endDate: '2027-02-05', basePromo: 'Congrats 20%', reviewPromo: 'Review Post 20%' });
  assert.equal(q.subtotal, 1000);
  assert.equal(q.total, 640);
  assert.equal(q.discountAmount, 360);
  assert.equal(q.basePromo, 'Congrats 20%');
  assert.equal(q.reviewPromo, 'Review Post 20%');
  assert.ok(q.promoNotes.some(n => n.includes('นักเรียน')));
  // Outside Congrats window (April 2027) adds date-window note
  const qLate = quote({ cameras: [cam], startDate: '2027-04-05', endDate: '2027-04-06', basePromo: 'Congrats 20%' });
  assert.ok(qLate.promoNotes.some(n => n.includes('31 มี.ค. 2570')));
  // Student 10% + Review Story 10% on 1000 -> 900 -> 810
  const qStu = quote({ cameras: [cam], days: 5, basePromo: 'Student 10%', reviewPromo: 'Review Story 10%' });
  assert.equal(qStu.total, 810);
});
