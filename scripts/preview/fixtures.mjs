// Development-only fixtures; no env files, external clients, or production IDs.
import {createHandler,matchCommand} from '../../src/bot.mjs';
import {createOperations} from '../../src/operations.mjs';
import {createStaffState} from '../../src/staff-state.mjs';
const clone=structuredClone;
export const FIXED_NOW='2027-01-05T05:00:00Z';
const names=['Instax Mini 12','Canon FTb','Fujifilm FinePix J10','Samsung Digimax V4','Canon PowerShot G7 X Mark III รุ่นพิเศษชื่อยาวสำหรับทดสอบ','Olympus PEN E-PL8','Sony Cyber-shot W830','Nikon Coolpix S3300','Kodak EasyShare M530'];
const id=(prefix,i)=>prefix+'0000000-0000-4000-8000-'+String(i).padStart(12,'0');
const date=(day)=>'2027-01-'+String(day).padStart(2,'0');
const appointment=(day,time)=>date(day)+'T'+time+':00+07:00';
const booking=(i,camera,customer,start,end,extra={})=>({
 id:id('b',i),ref:'KC-QA'+i,cameraIds:[id('c',camera)],customer,customerContact:'qa'+i+'@example.invalid',
 address:'หน้าตึกสมมติ ซอยทดสอบ บริเวณประตูทางเข้าด้านซ้าย',returnLocation:'จุดนัดคืนสมมติ',
 startDate:date(start),endDate:date(end),pickupScheduledAt:appointment(start,'10:00'),returnScheduledAt:appointment(end,'17:00'),
 pickupMethod:'In person pickup',returnMethod:'LM / Grab / Flash',quotedAmount:500,amountPaid:150,paymentStatus:'Partial',
 status:'Pending',pickedUpAt:null,returnedAt:null,totalRevenueEstimate:500,...extra
});
export function createPreview({scene='normal'}={}){
 const inventory=names.map((name,i)=>({id:id('c',i+1),name,status:i===7?'Maintenance':'Available',condition:i===7?'Flawed':'Good',pricePerDay:[150,175,175,175,300,220,120,150,125][i]}));
 let bookings=scene==='empty'?[]:[
 booking(1,1,'น้องฟ้า (สมมติ)',5,7),
 booking(2,2,'คุณภูมิ (สมมติ)',3,4,{status:'Renting',pickedUpAt:appointment(3,'10:00'),amountPaid:null,paymentStatus:null}),
 booking(3,3,'คุณน้ำ (สมมติ)',4,6),
 booking(4,4,'คุณต้น (สมมติ)',2,5,{status:'Renting',pickedUpAt:appointment(2,'10:00'),amountPaid:500,paymentStatus:'Paid'}),
 booking(5,5,'ลูกค้าสมมติชื่อยาวเพื่อทดสอบการตัดบรรทัดของข้อมูลภาษาไทย',8,10,{cameraIds:[id('c',5),id('c',6)],address:'อาคารสมมติที่มีรายละเอียดทางเข้าหลายบรรทัด กรุณาติดต่อที่จุดรับสินค้าใกล้ลิฟต์และประตูทางเข้าด้านขวา',amountPaid:null,paymentStatus:null,quotedAmount:1560}),
 booking(6,2,'คุณตาล (สมมติ)',8,10),booking(7,2,'คุณว่าน (สมมติ)',11,12),
 booking(8,7,'ลูกค้าเก่า (สมมติ)',1,2,{status:'Completed',pickedUpAt:appointment(1,'10:00'),returnedAt:appointment(2,'17:00'),amountPaid:null,paymentStatus:null})
 ];
 if(scene==='late-pickup')bookings=bookings.filter(b=>b.ref==='KC-QA3');
 if(scene==='late-return')bookings=bookings.filter(b=>b.ref==='KC-QA2');
 if(scene==='neither')bookings=bookings.filter(b=>['KC-QA1','KC-QA4'].includes(b.ref));
 const calls={reads:0,models:0,writes:0},writes=[];let sequence=0,tokens=0,refs=0,elapsed=0;
 const store={
 async listInventory(){calls.reads++;if(scene==='error')throw Error('fixture offline');return clone(inventory)},
 async listBookings(){calls.reads++;if(scene==='error')throw Error('fixture offline');return clone(bookings)},
 async getBooking(id){calls.reads++;return clone(bookings.find(x=>x.id===id)??null)},
 async createBooking(draft){calls.writes++;const b={...draft,id:id('b',100+bookings.length),status:'Pending',paymentStatus:null,amountPaid:null,pickedUpAt:null,returnedAt:null};bookings.push(b);writes.push({kind:'create',id:b.id});return clone(b)},
 async updateBooking(id,patch){const b=bookings.find(x=>x.id===id);if(!b)throw Error('fixture missing');calls.writes++;Object.assign(b,clone(patch));writes.push({kind:'update',id});return clone(b)}
 };
 const now=()=>new Date(Date.parse(FIXED_NOW)+elapsed);
 const cfg={staffIds:['qa-a','qa-b'],groupId:'qa-group',allowStaffDm:true,allowGroupMembers:true,notionReadEnabled:true,notionWriteEnabled:true};
 const state=createStaffState({now:()=>now().getTime(),tokenFactory:()=>`qa-token-${++tokens}`});
 const operations=createOperations(cfg,{store,state,now,refFactory:()=>`KC-QANEW${++refs}`,intakeModel:async()=>{calls.models++;throw Error('synthetic provider unavailable')}});
 const messages=new Map(), handler=createHandler(cfg,{operations,log:()=>{},reply:async(token,items)=>{messages.set(token,clone(items));return {sentMessages:items.map((_,i)=>({id:token+'-'+i}))}}});
 async function event(input,{staff='qa-a',chat='group',date}={}){
   const replyToken='qa-event-'+(++sequence);
   const source=chat==='dm'?{type:'user',userId:staff}:{type:'group',groupId:'qa-group',userId:staff};
   const payload=typeof input==='string'?{type:'message',message:{type:'text',text:input}}:
    input.type==='message'?{type:'message',message:{type:'text',text:input.text}}:
    ['postback','datetimepicker'].includes(input.type)?{type:'postback',postback:{data:input.data,...(input.type==='datetimepicker'?{params:{date:date??input.initial??'2027-01-08'}}:{})}}:null;
   if(!payload)throw Error('URI links intentionally not navigated in preview');
   await handler({source,replyToken,...payload});
   const replies=messages.get(replyToken)??[];messages.delete(replyToken);
   return {replies,counts:clone(calls),bookings:clone(bookings),writes:clone(writes)};
 }
 return {event,calls,writes,bookings,inventory,advance:ms=>elapsed+=ms};
}
export function actionsOf(value){
 const out=[];function visit(n){if(!n||typeof n!=='object')return;if(n.action&&typeof n.action.type==='string')out.push(n.action);for(const [k,v] of Object.entries(n)){if(k==='action')continue;if(Array.isArray(v))v.forEach(visit);else if(typeof v==='object')visit(v);}}visit(value);return out;
}
export function findAction(message,intent,label){
 const found=actionsOf(message).find(a=>(!intent||(a.type==='message'?matchCommand(a.text)?.action:new URLSearchParams(a.data??'').get('action'))===intent)&&(!label||a.label.includes(label)));
 if(!found)throw Error('Action not found: '+intent+' '+label+' / '+actionsOf(message).map(a=>a.label+':'+a.data).join(', '));
 return found;
}
export const FORM='ลูกค้า: คุณนที (สมมติ)\nกล้อง: Kodak EasyShare M530\nวันรับ: 8 ม.ค. 2570\nวันคืน: 9 ม.ค. 2570\nวิธีรับ: นัดรับ\nวิธีคืน: นัดคืน\nติดต่อ: qa-booking@example.invalid\nที่อยู่: จุดนัดสมมติ\nราคา: 250';
export const commands={
 home:'ค่อยเช่า',tasks:'#วันนี้',inventory:'#คลังกล้อง',availability:'#เช็กกล้องว่าง 2027-01-08 | 2027-01-12',schedule:'#ตารางเช่า 2027-01-05 | 2027-01-12',
 detail:'#ดูการจอง KC-QA1',unknown:'#ดูการจอง KC-QA2',long:'#ดูการจอง KC-QA5',
 quote:'#คำนวณราคา Kodak EasyShare M530 | 2',booking_start:'#จองกล้อง',partial:'#สร้างการจอง\nลูกค้า: คุณนที (สมมติ)\nกล้อง: Kodak EasyShare M530',
 review:'#สร้างการจอง\n'+FORM+'\nเวลานัดรับ: 10:00\nเวลานัดคืน: 17:00\nสถานที่คืน: จุดส่งคืนสมมติ',review_missing_optional:'#สร้างการจอง\n'+FORM,payment:'#ชำระเงิน KC-QA1 | 350',handover:'#รับกล้อง KC-QA1',return:'#คืนกล้อง KC-QA2',cancel:'#ยกเลิกการจอง KC-QA1',
 empty:'#ตารางเช่า',error:'#คลังกล้อง',conflict:'#เช็กกล้องว่าง 2027-01-08 | 2027-01-12 | Canon FTb',finance:'#การเงิน',home_empty:'ค่อยเช่า',home_late_pickup:'ค่อยเช่า',home_late_return:'ค่อยเช่า',home_neither:'ค่อยเช่า',home_error:'ค่อยเช่า',payment_unknown:'#ชำระเงิน KC-QA2',provider_error:'#สร้างการจอง\nขอเช่ากล้องดีๆ สำหรับถ่ายงาน อยากได้วันที่สะดวกนะครับ'
};
export const sceneFor=name=>({empty:'empty',home_empty:'empty',error:'error',home_error:'error',home_late_pickup:'late-pickup',home_late_return:'late-return',home_neither:'neither'}[name]??'normal');
export async function snapshot(name){
 const harness=createPreview({scene:sceneFor(name)});
 const result=await harness.event(commands[name]??commands.home);
 return {messages:result.replies,counts:result.counts};
}
