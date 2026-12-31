// Opt-in live Notion acceptance test. Uses one clearly synthetic booking only,
// never sends a LINE message, never modifies inventory or existing bookings,
// and trashes only the uniquely marked record created by this very run.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readConfig} from '../src/server.mjs';
import {createNotionStore} from '../src/notion-store.mjs';
import {createStaffState} from '../src/staff-state.mjs';
import {createOperations} from '../src/operations.mjs';
import {createHandler} from '../src/bot.mjs';
import {createIntakeModel} from '../src/booking-intake.mjs';
import {bangkokDate} from '../src/extraction.mjs';
import {addDays,checkAvailability} from '../src/rental-domain.mjs';

if(process.env.KOICHAO_LIVE_TEST_WRITE!=='true')throw Error('Explicit live test authorization required');
const cfg=readConfig(),actual=createNotionStore(cfg),nonce=randomBytes(4).toString('hex').toUpperCase(),marker='TEST-KOICHAO-UX-'+nonce,ref='KC-UX-'+nonce;
const today=bangkokDate(),tomorrow=addDays(today,1),dayAfter=addDays(today,2);
const status=(test,ok=true,details={})=>console.log(JSON.stringify({test,ok,...details}));
const [inventory,before]=await Promise.all([actual.listInventory(),actual.listBookings()]);
assert(!before.some(b=>b.ref===ref||b.customer===marker),'test marker must be new');
const camera=inventory.find(c=>c.status==='Available'&&Number.isFinite(c.pricePerDay)&&c.pricePerDay>=20&&checkAvailability({camera:c,bookings:before,startDate:today,endDate:dayAfter,referenceDate:today}).available);
if(!camera){status('select_test_camera',false,{reason:'no available test camera'});process.exit(1);}
let createdId=null,creates=0,updates=0,failures=0;
const guarded={
  listInventory:()=>actual.listInventory(),
  listBookings:()=>actual.listBookings(),
  getBooking:id=>actual.getBooking(id),
  async createBooking(draft){
    assert.equal(draft.customer,marker);assert.equal(draft.ref,ref);assert.equal(creates++,0);assert.deepEqual(draft.cameraIds,[camera.id]);
    const row=await actual.createBooking(draft);createdId=row.id;return row;
  },
  async updateBooking(id,patch){
    assert(createdId&&id===createdId,'refuse writes to pre-existing records');
    const row=await actual.getBooking(id);assert.equal(row.customer,marker);assert.equal(row.ref,ref);
    if(Object.hasOwn(patch,'customer'))assert.equal(patch.customer,marker);
    updates++;return actual.updateBooking(id,patch);
  },
};
const source={type:'group',groupId:'synthetic-test-group',userId:'synthetic-staff'};
const config={...cfg,groupId:source.groupId,staffIds:[source.userId],allowGroupMembers:false,allowStaffDm:false,notionReadEnabled:true,notionWriteEnabled:true};
let last=null,seq=0;
const model=createIntakeModel(cfg);
const operations=createOperations(config,{store:guarded,state:createStaffState(),intakeModel:model,refFactory:()=>ref});
const handler=createHandler(config,{operations,reply:async(_token,messages)=>{last=messages.at(-1);}});
async function send(text){last=null;await handler({type:'message',source,replyToken:'fictional-'+(++seq),message:{type:'text',text}});return last;}
async function tap(action,input=''){last=null;await handler({type:'postback',source,replyToken:'fictional-'+(++seq),postback:{data:new URLSearchParams({action,input}).toString()}});return last;}
function token(card){
 const a=card?.contents?.footer?.contents?.map(x=>x.action).find(x=>new URLSearchParams(x?.data??'').get('action')==='confirm'||x?.text?.startsWith('#ยืนยัน '));
 return a?.data?new URLSearchParams(a.data).get('input'):a?.text?.split(' ')[1]??null;
}
function needToken(card){const t=token(card);assert(t,'missing expected confirmation');return t;}
async function readOwn(){const all=await actual.listBookings(),own=all.filter(b=>b.ref===ref&&b.customer===marker);assert.equal(own.length,1);assert.equal(own[0].id,createdId);return own[0];}
async function cleanup(){
 // An uncertain create may have succeeded remotely. Resolve exact unique marker
 // and ref before deletion; never touch a row that does not match both.
 let own=[];
 for(let attempt=0;attempt<(creates>0&&!createdId?6:1);attempt++){
  const all=await actual.listBookings();own=all.filter(b=>b.ref===ref);if(own.length)break;
  if(creates>0&&!createdId)await new Promise(r=>setTimeout(r,1000));
 }
 if(!own.length){status('test_record_cleanup',true,{created:false});return;}
 assert.equal(own.length,1);assert.equal(own[0].customer,marker);
 if(createdId)assert.equal(own[0].id,createdId);else createdId=own[0].id;
 const response=await fetch('https://api.notion.com/v1/pages/'+encodeURIComponent(createdId),{method:'PATCH',headers:{Authorization:'Bearer '+cfg.notionToken,'Notion-Version':cfg.notionVersion,'Content-Type':'application/json'},body:JSON.stringify({in_trash:true}),signal:AbortSignal.timeout(15000)});
 assert(response.ok,'cleanup HTTP '+response.status);const row=await response.json();assert.equal(row.id,createdId);assert(row.in_trash===true||row.archived===true);
 const remaining=await actual.listBookings();assert(!remaining.some(b=>b.id===createdId));status('test_record_cleanup',true,{trashed:true});
}
try{
 await send('#จองกล้อง');
 const partial=await send('ลูกค้า: '+marker+'\nกล้อง: '+camera.name+'\nวันรับ: '+tomorrow+'\nวันคืน: '+tomorrow+'\nวิธีรับ: นัดรับ');
 assert(!token(partial));assert.equal(creates,0);assert(partial?.text?.includes('วิธีคืน'));status('partial_booking_missing_only');
 const ready=await send('วิธีคืน: นัดคืน');const oldToken=needToken(ready);assert.equal(creates,0);
 const revised=await send('วันคืน: '+dayAfter);const newToken=needToken(revised);assert.notEqual(oldToken,newToken);
 await tap('confirm',oldToken);assert.equal(creates,0);status('incremental_correction_invalidates_old_confirmation');
 await tap('confirm',newToken);assert.equal(creates,1);let b=await readOwn();assert.equal(b.startDate,tomorrow);assert.equal(b.endDate,dayAfter);assert.equal(b.quotedAmount,2*camera.pricePerDay);assert.equal(b.status,'Pending');status('notion_create_and_verify');
 await tap('confirm',newToken);assert.equal(creates,1);status('duplicate_create_prevented');
 const currentBookings=await actual.listBookings();assert(!checkAvailability({camera,bookings:currentBookings,startDate:tomorrow,endDate:dayAfter,referenceDate:today}).available);status('availability_reflects_test_booking');
 const early=await tap('pickup',ref);assert(!token(early));assert.equal(updates,0);status('early_pickup_preflight');
 assert(!token(await tap('return',ref)));status('invalid_return_preflight');
 const oldQuote=b.quotedAmount;
 await tap('edit',ref);const edit=await send('วันรับ: '+today);await tap('confirm',needToken(edit));b=await readOwn();assert.equal(b.startDate,today);assert.equal(b.endDate,dayAfter);assert.equal(b.quotedAmount,oldQuote);status('contextual_edit_preserves_quote');
 await tap('payment',ref);const payment=await send('ยอดชำระสะสม 10 บาท');const paymentToken=needToken(payment);await tap('confirm',paymentToken);b=await readOwn();assert.equal(b.amountPaid,10);status('explicit_cumulative_payment');
 const countBefore=updates;await tap('confirm',paymentToken);assert.equal(updates,countBefore);
 await tap('payment',ref);const add=await send('รับเงินเพิ่ม 5 บาท');await tap('confirm',needToken(add));b=await readOwn();assert.equal(b.amountPaid,15);status('incremental_payment_and_duplicate_prevention');
 await tap('payment',ref);const cancellation=await send('ยอดชำระสะสม 20 บาท');await tap('canceldraft',needToken(cancellation));b=await readOwn();assert.equal(b.amountPaid,15);status('payment_cancel_no_write');
 assert.equal(bangkokDate(),today,'Bangkok day changed during acceptance test');
 const pickup=await tap('pickup',ref);await tap('confirm',needToken(pickup));b=await readOwn();assert.equal(b.status,'Renting');assert(b.pickedUpAt);status('valid_pickup');
 const returned=await tap('return',ref);await tap('confirm',needToken(returned));b=await readOwn();assert.equal(b.status,'Completed');assert(b.returnedAt);assert.equal(b.amountPaid,15);status('valid_return');
 const details=await tap('bookingdetails',ref);assert(JSON.stringify(details).includes(marker));status('read_own_booking_details');
}catch(e){failures++;status('live_acceptance',false,{error:e instanceof assert.AssertionError?String(e.message).slice(0,180):'operational error'});}
finally{try{await cleanup();}catch{failures++;status('test_record_cleanup',false,{reason:'manual cleanup required for test marker '+marker});}}
if(failures)process.exitCode=1;
