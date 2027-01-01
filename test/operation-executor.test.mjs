import test from 'node:test';
import assert from 'node:assert/strict';
import { createMutationExecutor, bookingFingerprint } from '../src/operation-executor.mjs';

const draft = {ref:'B-TEST',customer:'Synthetic customer',cameraIds:['cam1'],startDate:'2027-01-01',endDate:'2027-01-03',pickupMethod:'EMS',returnMethod:'EMS',quotedAmount:300};
const booking = (extra={}) => ({id:'b1',ref:'B-OTHER',cameraIds:['cam1'],startDate:'2027-01-01',endDate:'2027-01-03',pickupMethod:'EMS',returnMethod:'EMS',status:'Pending',quotedAmount:300,amountPaid:null,paymentStatus:'Unpaid',pickedUpAt:null,returnedAt:null,...extra});
function mock(rows=[], inventory=[{id:'cam1',name:'Synthetic camera',status:'Available',condition:'Good',pricePerDay:100}], clock='2027-01-01T00:00:00Z') {
  const state={rows:structuredClone(rows),inventory:structuredClone(inventory),creates:0,updates:0};
  const store={
    listInventory:async()=>structuredClone(state.inventory),listBookings:async()=>structuredClone(state.rows),getBooking:async id=>structuredClone(state.rows.find(row=>row.id===id)),
    createBooking:async data=>{state.creates++; const row=booking({...data,id:`new-${state.creates}`,paymentStatus:null}); state.rows.push(row); return structuredClone(row);},
    updateBooking:async(id,patch)=>{state.updates++; const row=state.rows.find(row=>row.id===id); Object.assign(row,patch); return structuredClone(row);},
  };
  const executor=createMutationExecutor({store,now:()=>new Date(typeof clock === 'function' ? clock() : clock)});
  return {state,store,execute:executor.execute};
}
const update=(kind,row,patch={},extra={})=>({kind,bookingId:row.id,expectedFingerprint:bookingFingerprint(row),patch,...extra});
const create=(value=draft,extra={})=>({kind:'create',draft:value,...extra});
const failure=uncertain=>error=>error.uncertain===uncertain;

test('create returns operational fields without PII; duplicate ref is idempotent, mismatched ref fails',async()=>{
  const {state,execute}=mock();
  const first=await execute(create({...draft,customerContact:'secret',address:'secret'},{expectedRates:[{id:'cam1',pricePerDay:100}]}));
  assert.equal(first.booking.status,'Pending'); assert.equal(first.booking.customer,undefined); assert.equal(first.booking.customerContact,undefined); assert.equal(first.booking.address,undefined);
  const duplicate=await execute(create()); assert.equal(duplicate.booking.id,first.booking.id); assert.equal(state.creates,1);
  await assert.rejects(execute(create({...draft,endDate:'2027-01-04'})),failure(false));
});
test('create rejects rate change, invalid dates, explicit camera status failure, and inclusive conflict',async()=>{
  const {state,execute}=mock();
  await assert.rejects(execute(create(draft,{expectedRates:[{id:'cam1',pricePerDay:99}]})),failure(false));
  await assert.rejects(execute(create({...draft,startDate:'2027-02-30'})),failure(false));
  state.inventory[0].status=null; await assert.rejects(execute(create()),failure(false));
  state.inventory[0].status='Available'; state.rows.push(booking({startDate:'2027-01-03',endDate:'2027-01-05'}));
  await assert.rejects(execute(create()),failure(false)); assert.equal(state.creates,0);
});
test('serialized concurrent creates prevent double booking, queue continues after rejection',async()=>{
  const {execute,state}=mock();
  const results=await Promise.allSettled([execute(create()),execute(create({...draft,ref:'B-OTHER2'}))]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1); assert.equal(state.creates,1);
  const next=await execute(create({...draft,ref:'B-NEXT',startDate:'2027-01-05',endDate:'2027-01-05',quotedAmount:100}));
  assert.equal(next.booking.ref,'B-NEXT');
});
test('fingerprint stable for camera order; stale edit rejected; safe edit excludes self',async()=>{
  const initial=booking(); const {execute,state}=mock([initial]);
  assert.equal(bookingFingerprint(booking({cameraIds:['x','y']})),bookingFingerprint(booking({cameraIds:['y','x']})));
  await assert.rejects(execute(update('edit',booking({quotedAmount:100}),{quotedAmount:200})),failure(false));
  await assert.rejects(execute(update('edit',initial,{status:'Completed'})),failure(false));
  const changed=await execute(update('edit',initial,{endDate:'2027-01-04',quotedAmount:400},{expectedRates:[{id:'cam1',pricePerDay:100}]}));
  assert.equal(changed.booking.endDate,'2027-01-04'); assert.equal(state.updates,1); assert.equal(changed.booking.startDate,initial.startDate);
});
test('pickup and return timestamps and transitions; no inferred payment',async()=>{
  const initial=booking(); const {execute,state}=mock([initial],undefined,'2027-01-02T00:00:00Z');
  const picked=await execute(update('pickup',initial)); assert.equal(picked.booking.status,'Renting'); assert.equal(picked.booking.pickedUpAt,'2027-01-02T00:00:00.000Z'); assert.equal(picked.booking.amountPaid,null);
  await assert.rejects(execute(update('pickup',picked.booking)),failure(false));
  const returned=await execute(update('return',picked.booking)); assert.equal(returned.booking.status,'Completed'); assert.equal(returned.booking.returnedAt,'2027-01-02T00:00:00.000Z'); assert.equal(returned.booking.amountPaid,null); assert.equal(state.updates,2);
});
test('pickup rejects actual custody by other renter regardless of dates and late pickup',async()=>{
  const initial=booking(); const {execute,state}=mock([initial,booking({id:'b2',status:'Renting',startDate:'2026-12-29',endDate:'2026-12-30'})],undefined,'2027-01-02T00:00:00Z');
  await assert.rejects(execute(update('pickup',initial)),failure(false));
  state.rows=[booking({startDate:'2026-12-29',endDate:'2026-12-31'})]; await assert.rejects(execute(update('pickup',state.rows[0])),failure(false)); assert.equal(state.updates,0);
});
test('cancel only Pending, preserves payment and exposes refund warning; payment rejected on cancelled',async()=>{
  const initial=booking({amountPaid:50,paymentStatus:'Partial'}); const {execute,state}=mock([initial]);
  const cancelled=await execute(update('cancel',initial)); assert.equal(cancelled.booking.status,'Cancelled'); assert.equal(cancelled.booking.amountPaid,50); assert.ok(cancelled.warning);
  await assert.rejects(execute(update('payment',cancelled.booking,{amountPaid:100})),failure(false));
  await assert.rejects(execute(update('cancel',cancelled.booking)),failure(false)); assert.equal(state.updates,1);
});
test('payment is explicit cumulative record; rejects unknown/overpaid unless quote explicitly supplied',async()=>{
  const initial=booking({quotedAmount:null}); const {execute,state}=mock([initial]);
  await assert.rejects(execute(update('payment',initial,{amountPaid:50})),failure(false));
  const paid=await execute(update('payment',initial,{amountPaid:50,quotedAmount:100})); assert.equal(paid.booking.paymentStatus,'Partial');
  await assert.rejects(execute(update('payment',paid.booking,{amountPaid:101})),failure(false));
  const full=await execute(update('payment',paid.booking,{amountPaid:100})); assert.equal(full.booking.paymentStatus,'Paid');
  assert.equal(state.updates,2);
});
test('uncertain create rechecks reference without duplicate request; unreconciled failures marked uncertain',async()=>{
  const {execute,state,store}=mock();
  const original=store.createBooking; store.createBooking=async data=>{await original(data);throw Object.assign(new Error('test error'),{status:504});};
  const reconciled=await execute(create()); assert.ok(reconciled.warning); assert.equal(state.creates,1);
  store.createBooking=async()=>{throw Object.assign(new Error('test error'),{status:504});};
  await assert.rejects(execute(create({...draft,ref:'B-ANOTHER',startDate:'2027-01-05',endDate:'2027-01-05'})),failure(true));
});
test('uncertain update reconciles exact writes; unknown and definite rejection distinguished',async()=>{
  const initial=booking(); const {execute,state,store}=mock([initial]);
  const original=store.updateBooking; store.updateBooking=async(id,patch)=>{await original(id,patch);throw new Error('test error');};
  const reconciled=await execute(update('payment',initial,{amountPaid:50})); assert.ok(reconciled.warning); assert.equal(state.updates,1);
  store.updateBooking=async()=>{throw new Error('test error');};
  await assert.rejects(execute(update('payment',reconciled.booking,{amountPaid:100})),failure(true));
  store.updateBooking=async()=>{throw Object.assign(new Error('test error'),{status:400});};
  await assert.rejects(execute(update('payment',reconciled.booking,{amountPaid:100})),failure(false));
});


test('create confirmation rejects a start date that became past midnight in Bangkok', async()=>{
  // 16:59:59 UTC on January 1 is still January 1 in Bangkok.
  const before=mock([],undefined,'2027-01-01T16:59:59Z');
  const initial=await before.execute(create()); assert.equal(initial.booking.startDate,'2027-01-01');
  // At precisely 17:00 UTC, Bangkok has reached January 2.
  const after=mock([],undefined,'2027-01-01T17:00:00Z');
  await assert.rejects(after.execute(create()),failure(false));
  assert.equal(after.state.creates,0);
  const valid=await after.execute(create({...draft,startDate:'2027-01-02',quotedAmount:200}));
  assert.equal(valid.booking.startDate,'2027-01-02');
});


test('changing quote keeps an unknown amount unknown and clears contradictory legacy label',async()=>{
  const initial=booking({amountPaid:null,paymentStatus:'Unpaid'});const {execute,state}=mock([initial]);
  await execute(update('edit',initial,{quotedAmount:400}));
  assert.equal(state.rows[0].amountPaid,null);assert.equal(state.rows[0].paymentStatus,null);
});
