// Live Gemma verification using purely fictional booking/inventory, no LINE calls
// or Notion access. Only opaque token placeholders leave the process for intents.
import {readConfig} from '../src/server.mjs';
import {extractBooking} from '../src/extraction.mjs';
import {planIntent} from '../src/intent-provider.mjs';
import {planAmendment} from '../src/amendment-intent.mjs';
import {planBusinessQuery} from '../src/business-query.mjs';

const config=readConfig(), now=new Date('2027-01-03T10:00:00Z');
const inventory=[{id:'fake-cam-1',name:'DemoCam',status:'Available',condition:'Good',pricePerDay:100},{id:'fake-cam-2',name:'OtherCam',status:'Available',condition:'Good',pricePerDay:150}];
const booking={id:'fake-booking',cameraIds:['fake-cam-1'],startDate:'2027-01-05',endDate:'2027-01-07',status:'Pending',quotedAmount:300,amountPaid:null,pickupMethod:'In person pickup',returnMethod:'EMS'};
const bookings=[booking,{...booking,id:'fake-booking-2',cameraIds:['fake-cam-2'],status:'Completed',quotedAmount:450,amountPaid:400}];
const provider=(task,payload)=>planIntent(task,payload,config);
let failures=0;
async function check(test,fn){
  const began=Date.now();
  try{const ok=await fn();if(!ok)failures++;console.log(JSON.stringify({test,ok:Boolean(ok),elapsedMs:Date.now()-began}));}
  catch{failures++;console.log(JSON.stringify({test,ok:false,elapsedMs:Date.now()-began}));}
}
await check('synthetic_amendment',async()=>{
  const r=await planAmendment('เลื่อนวันคืนเป็น 8 มกราคม 2570',{inventory,booking,now,plan:provider});
  return !r.issues.length&&r.fields.startDate==='2027-01-05'&&r.fields.endDate==='2027-01-08';
});
await check('synthetic_rank_query',async()=>{
  const r=await planBusinessQuery('เดือนนี้กล้องตัวไหนทำรายได้เยอะสุด',{inventory,bookings,now,plan:provider});
  return !r.issues.length&&r.report?.rows[0]?.cameraName==='OtherCam'&&r.report.rows[0].knownEstimate===450;
});
await check('synthetic_booking',async()=>{
  const r=await extractBooking('ข้อมูลจำลอง: สนใจเช่ากล้อง DemoCam วันที่ 5 มกราคม 2570 คืน 7 มกราคม 2570 รับเองแล้วคืนส่งพัสดุค่ะ',config);
  return r.camera==='DemoCam'&&r.start_date==='2027-01-05'&&r.end_date==='2027-01-07'&&r.pickup_method==='meetup'&&r.return_method==='shipping'&&!r.issues.length;
});
if(failures)process.exitCode=1;
