// Read-only operational smoke test. No Notion mutations or LINE message sends.
import {readConfig} from '../src/server.mjs';
import {createNotionStore} from '../src/notion-store.mjs';
import {menu} from '../src/bot.mjs';
import {stockCard,availabilityCard,calendarCard,quoteCard,revenueCard,confirmCard,operationResultCard,withQuick,dateAction} from '../src/operation-cards.mjs';
import {dateRange,bookingRef,checkAvailability,quote,revenueSummary} from '../src/rental-domain.mjs';
const c=readConfig();
const sample={id:'test-camera',name:'DemoCam',pricePerDay:100,status:'Available',condition:'Good'};
const dates=dateRange('2027-01-05','2027-01-07');
let failure=false;
try {
  const store=createNotionStore(c);const [inventory,bookings]=await Promise.all([store.listInventory(),store.listBookings()]);
  const sampleBooking=bookings[0]?await store.getBooking(bookings[0].id):null;
  if(inventory.some(i=>!i.name||!i.status||i.pricePerDay===null))throw new Error('inventory missing core fields');
  if(bookings.length&&(!sampleBooking||sampleBooking.id!==bookings[0].id))throw new Error('booking lookup mismatch');
  console.log(JSON.stringify({notionRead:'ok',inventoryCount:inventory.length,bookingCount:bookings.length,bookingLookup:sampleBooking?'ok':'no-records'}));
}catch(e){failure=true;console.log(JSON.stringify({notionRead:'failed',httpStatus:Number.isInteger(e?.status)?e.status:null}));}
const messages=[menu(),stockCard({inventory:[sample]}),withQuick(availabilityCard({startDate:dates.start,endDate:dates.end,results:[{camera:sample,...checkAvailability({camera:sample,startDate:dates.start,endDate:dates.end,bookings:[]})}]}),[dateAction('เลือกช่วงวัน','pick-available-start',dates.start)]),calendarCard({startDate:dates.start,endDate:dates.end,bookings:[],inventory:[sample],bookingRef}),quoteCard(quote({cameras:[sample],startDate:dates.start,endDate:dates.end})),revenueCard(revenueSummary({bookings:[],month:'2027-01'})),confirmCard({title:'ทดสอบร่าง',rows:[{label:'กล้อง',value:'DemoCam'}],token:'fictional-only',warnings:['ทดสอบเท่านั้น']}),operationResultCard({title:'ตัวอย่างผลลัพธ์',rows:[{label:'สถานะ',value:'ร่างจำลอง'}]})];
for(let i=0;i<messages.length;i+=5){
  try{
    const r=await fetch('https://api.line.me/v2/bot/message/validate/reply',{method:'POST',headers:{authorization:'Bearer '+c.channelToken,'content-type':'application/json'},body:JSON.stringify({messages:messages.slice(i,i+5)}),signal:AbortSignal.timeout(12000)});
    const errors=[];if(!r.ok){failure=true;try{const raw=await r.json();for(const detail of raw.details??[]){if(typeof detail.property==='string'&&detail.property.length<200&&typeof detail.message==='string')errors.push({property:detail.property,message:detail.message.slice(0,200)});}}catch{}}
    console.log(JSON.stringify({lineValidationBatch:i/5+1,status:r.status,...(errors.length?{errors}:{})}));
  }catch{failure=true;console.log(JSON.stringify({lineValidationBatch:i/5+1,status:'unavailable'}));}
}
if(failure)process.exitCode=1;
