// Staff-only workflow orchestration. Model extraction is validated before any confirmed write.
import {createHash,randomBytes} from 'node:crypto';
import {normalizeDate,bangkokDate} from './extraction.mjs';
import {dateRange,addDays,resolveCamera,bookingRef,resolveBooking,checkAvailability,quote,calendarBookings,revenueSummary} from './rental-domain.mjs';
import {textMessage,quickAction,dateAction,withQuick,stockCard,availabilityCard,calendarCard,quoteCard,revenueCard,confirmCard,operationResultCard} from './operation-cards.mjs';
import {bookingFingerprint,createMutationExecutor} from './operation-executor.mjs';
import {planNaturalAmendment} from './amendment-intent.mjs';
import {planNaturalBusinessQuery} from './business-query.mjs';
import {parseBookingIntake} from './booking-intake.mjs';

const operations=new Set(['cancelinput','stock','available','calendar','quote','revenue','book','bookform','createbooking','input','editdraft','bookingdetails','allbookings','availabilityhelp','pickup','return','edit','payment','cancelbooking','confirm','canceldraft','pick-available-start','pick-available-end','pick-calendar-start','pick-calendar-end','amendment','businessquery']);
const writeActions=new Set(['book','bookform','createbooking','input','editdraft','pickup','return','edit','payment','cancelbooking','confirm','canceldraft','amendment']);
const active=b=>['Pending','Renting'].includes(b.status);
const formatMoney=n=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:2})+' บาท':'ไม่ระบุ';
const statusText={Pending:'รอรับกล้อง',Renting:'กำลังเช่า',Completed:'เสร็จสิ้น',Cancelled:'ยกเลิก',Unpaid:'ยังไม่ชำระ',Partial:'ชำระบางส่วน',Paid:'ชำระแล้ว'};
const methods=new Map(Object.entries({'in person pickup':'In person pickup','in person':'In person pickup','นัดรับ':'In person pickup','นัดคืน':'In person pickup','รับเอง':'In person pickup','คืนเอง':'In person pickup','นัดรับ/คืน':'In person pickup','รับที่ร้าน':'In person pickup','คืนที่ร้าน':'In person pickup','grab':'Line Man / Grab','line man':'Line Man / Grab','lineman':'Line Man / Grab','line man / grab':'Line Man / Grab','grab/line man':'Line Man / Grab','ems':'EMS','ไปรษณีย์':'EMS'}));
const canonicalFields=new Map(Object.entries({'ลูกค้า':'customer','customer':'customer','ผู้เช่า':'customer','กล้อง':'camera','camera':'camera','วันเริ่มเช่า':'startDate','วันรับ':'startDate','เริ่มเช่า':'startDate','start_date':'startDate','วันคืน':'endDate','คืนกล้อง':'endDate','end_date':'endDate','วิธีรับ':'pickupMethod','รับ':'pickupMethod','pickup_method':'pickupMethod','วิธีคืน':'returnMethod','คืน':'returnMethod','return_method':'returnMethod','ราคา':'quotedAmount','ยอดตกลง':'quotedAmount','quoted_amount':'quotedAmount','ติดต่อ':'customerContact','เบอร์โทร':'customerContact','contact':'customerContact','customer_contact':'customerContact','ที่อยู่':'address','address':'address','สถานที่คืน':'returnLocation','สถานที่นัดคืน':'returnLocation','return_location':'returnLocation','เวลานัดรับ':'pickupScheduledAt','scheduled_pickup':'pickupScheduledAt','เวลานัดคืน':'returnScheduledAt','scheduled_return':'returnScheduledAt'}));
class InputError extends Error {}
const fail=message=>{throw new InputError(message);};
const checked=fn=>{try{return fn();}catch(e){if(e instanceof InputError)throw e;throw new InputError(e?.message||'ข้อมูลไม่ถูกต้อง');}};
const msg=(text,actions=[])=>withQuick(textMessage(text),actions);
const button=(label,text)=>quickAction(label,text);
const notes={date:'ช่วงวันที่รวมวันแรกและวันสุดท้าย ต้องรวมวันเดินทาง/จัดส่งที่กล้องไม่อยู่กับร้านเอง',quote:'ราคาคำนวณจาก Price / Day ปัจจุบัน ไม่รวมมัดจำ ค่าจัดส่ง หรือส่วนลดที่ยังไม่ได้ตกลง'};

function scope(source){return createHash('sha256').update(`${source.type}:${source.groupId??''}:${source.userId}`).digest('hex');}
function amount(value){
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1000000&&Math.abs(value*100-Math.round(value*100))<1e-6)return Math.round(value*100)/100;
  if(typeof value!=='string'||!/^\d{1,7}(?:\.\d{1,2})?$/.test(value.trim()))fail('ยอดเงินต้องเป็นตัวเลข 0–1,000,000 บาท (ทศนิยมไม่เกิน 2 ตำแหน่ง)');
  const n=Number(value);if(n>1000000)fail('ยอดเงินสูงเกินช่วงที่รองรับ');return n;
}
function method(value){let v=methods.get(value.trim().toLowerCase());if(!v)fail('วิธีรับ/คืนต้องระบุให้ชัด: In person pickup, Line Man / Grab หรือ EMS');return v;}
function fieldText(value,max,label){if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))fail(`${label} ไม่ถูกต้องหรือยาวเกินไป`);return value.trim();}
const fieldNames={customer:'ลูกค้า',camera:'กล้อง',startDate:'วันรับ',endDate:'วันคืน',pickupMethod:'วิธีรับ',returnMethod:'วิธีคืน',quotedAmount:'ราคา',customerContact:'ติดต่อ',address:'ที่อยู่',returnLocation:'สถานที่คืน',pickupScheduledAt:'เวลานัดรับ',returnScheduledAt:'เวลานัดคืน'};
function parseFields(input,issues){
  if(typeof input!=='string'||input.length>2000)fail('กรุณาใช้แบบฟอร์มสั้นไม่เกิน 2,000 ตัวอักษร');
  const result={},seen=new Set(),duplicated=new Set();
  const report=message=>{if(issues)issues.push(message);else fail(message);};
  for(const [i,line] of input.split(/\r?\n|;/).entries()){
    if(!line.trim())continue;
    const m=/^\s*([^:：]+)[:：]\s*(.*?)\s*$/.exec(line);
    if(!m){report(`บรรทัด ${i+1}: ใช้รูปแบบ ชื่อช่อง: ค่า (หนึ่งช่องต่อบรรทัด)`);continue;}
    const key=canonicalFields.get(m[1].trim().toLowerCase());
    if(!key){report(`บรรทัด ${i+1}: มีช่องที่ไม่รองรับ กรุณาใช้ชื่อช่องตามแบบฟอร์ม`);continue;}
    if(seen.has(key)){if(!duplicated.has(key))report(`${fieldNames[key]}: พบช่องซ้ำ กรุณาระบุแต่ละช่องครั้งเดียว`);duplicated.add(key);delete result[key];continue;}
    seen.add(key);
    if(m[2].trim())result[key]=m[2].trim();
  }
  return result;
}
function canonicalForm(input){return input.split(/\r?\n|;/).filter(x=>x.trim()).every(line=>{const m=/^\s*([^:：]+)[:：]/.exec(line);return m&&canonicalFields.has(m[1].trim().toLowerCase());});}
function scheduledTime(v,day){
  if(typeof v!=='string')fail('ใช้วันและเวลา YYYY-MM-DDTHH:mm:00+07:00');
  const text=v.trim();if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:00\+07:00$/.test(text)||!Number.isFinite(Date.parse(text))||normalizeDate(text.slice(0,10))!==text.slice(0,10))fail('ใช้วันและเวลา YYYY-MM-DDTHH:mm:00+07:00');
  if(day&&text.slice(0,10)!==day)fail('วันที่นัดไม่ตรงกับวันเริ่ม/สิ้นสุดเช่า');return text;
}
function resolveDate(value,now){
  let v=value?.trim();if(v==='วันนี้'||v==='today')return bangkokDate(now);if(v==='พรุ่งนี้'||v==='tomorrow')return addDays(bangkokDate(now),1);
  const parsed=normalizeDate(v);if(!parsed)fail('วันที่ไม่ชัดเจน ใช้ YYYY-MM-DD หรือ วว/ดด/ปปปป (ปีเต็ม)');return parsed;
}
function parseDateRange(parts,now,{defaultDays=1}={}){
  if(!parts.length||!parts[0]){const start=bangkokDate(now);return checked(()=>dateRange(start,addDays(start,defaultDays-1)));}
  const start=resolveDate(parts[0],now);const end=parts[1]?resolveDate(parts[1],now):start;return checked(()=>dateRange(start,end));
}
function pieces(value){return (value||'').split('|').map(x=>x.trim());}
function pageArgs(input){const p=pieces(input);let page=1;const last=p.at(-1);if(/^หน้า=\d+$/.test(last||'')){page=Number(last.slice(5));p.pop();}if(!Number.isInteger(page)||page<1||page>100)fail('ไม่พบหน้านี้');return {parts:p.filter((x,i)=>x||i>0),page};}
function cameraList(input,inventory){
  const names=input?.split('+').map(x=>x.trim()).filter(Boolean)||[];if(!names.length||names.length>5)fail('ระบุกล้อง 1–5 ตัว ใช้ + คั่นหลายตัว');
  const cams=names.map(name=>{const {match,candidates}=resolveCamera(name,inventory);if(!match)fail(candidates.length?'ชื่อกล้องไม่ชัดเจน: '+candidates.slice(0,5).map(c=>c.name).join(', '):'ไม่พบกล้องในคลัง กรุณาใช้ชื่อตาม #สต็อกกล้อง');return match;});
  if(new Set(cams.map(c=>c.id)).size!==cams.length)fail('กล้องซ้ำกันในรายการ');return cams;
}
function getRef(ref,bookings){const {match,candidates}=resolveBooking(ref,bookings);if(!match)fail(candidates.length?'รหัสการจองไม่ชัดเจน':'ไม่พบรหัสการจอง ใช้ #ตารางเช่า หรือ #ดูการจอง');return match;}
const nameList=(ids,inventory)=>ids.map(id=>inventory.find(c=>c.id===id)?.name??'ไม่พบกล้อง').join(' + ');
function paged(message,command,page,total,pageSize){
  const actions=(message.quickReply?.items??[]).filter(i=>i.action?.text!=='#เมนู');
  if(page>1)actions.unshift(button('หน้าก่อน',`${command} | หน้า=${page-1}`));
  if(page*pageSize<total)actions.unshift(button('หน้าถัดไป',`${command} | หน้า=${page+1}`));
  return withQuick(message,actions);
}
function calendarPage({rows,inventory,page,invalidCount,all=false,start,end}){
  const offset=(page-1)*8;const card=calendarCard({startDate:start,endDate:end,bookings:rows,inventory,bookingRef,offset,invalidCount,all});
  const result=paged(card,all?'#ตารางเช่า ทั้งหมด':`#ตารางเช่า ${start} | ${end}`,page,rows.length,8);
  const actions=rows.slice(offset,offset+5).flatMap(b=>{try {const ref=bookingRef(b);return [button(ref.slice(0,20),`#ดูการจอง ${ref}`)];}catch{return [];}});
  return withQuick(result,[...(result.quickReply?.items??[]).filter(i=>i.action?.text!=='#เมนู'),...actions]);
}
const rangeRows=(start,end)=>[{label:'ช่วงเช่า',value:`${start} – ${end}`}];
const bookingRows=(b,inventory)=>[{label:'รหัสการจอง',value:bookingRef(b)},{label:'กล้อง',value:nameList(b.cameraIds,inventory)},...rangeRows(b.startDate??'—',b.endDate??'—'),{label:'สถานะ',value:statusText[b.status]??'ไม่ระบุ'},{label:'วิธีรับ',value:b.pickupMethod??'ไม่ระบุ'},{label:'วิธีคืน',value:b.returnMethod??'ไม่ระบุ'},{label:'ยอดที่ตกลง',value:formatMoney(b.quotedAmount)},{label:'ชำระสะสม',value:formatMoney(b.amountPaid)}];
const formText=`ลูกค้า: \nกล้อง: \nวันรับ: \nวันคืน: \nวิธีรับ: \nวิธีคืน: \nราคา: \nติดต่อ: \nที่อยู่: \nสถานที่คืน: \nเวลานัดรับ: \nเวลานัดคืน: `;
const editHelp=(ref)=>`#แก้ไขการจอง ${ref}\nวันรับ: \nวันคืน: \nวิธีรับ: \nวิธีคืน: \nราคา: \nเวลานัดรับ: \nเวลานัดคืน: \n\nใส่เฉพาะช่องที่ต้องการแก้ไข (วันที่เปลี่ยนต้องระบุทั้งคู่)`;

export function createOperations(config,{store,state,intakeModel,now=()=>new Date(),refFactory=()=>`KC-${randomBytes(6).toString('hex').toUpperCase()}`}={}){
  if(!store||!state)throw new Error('Missing operations dependencies');
  const executor=createMutationExecutor({store,now});
  const reads=()=>Promise.all([store.listInventory(),store.listBookings()]);
  const auth=source=>Boolean(source?.userId&&config.staffIds?.includes(source.userId)&&(source.type==='user'?config.allowStaffDm===true:source.type==='group'&&source.groupId===config.groupId&&config.groupId));
  function stage(src,op,title,rows,warnings=[],oldToken=null){
    const pending=oldToken?state.replacePending(scope(src),oldToken,op):state.stage(scope(src),op);if(!pending)fail('ร่างเดิมเปลี่ยนสถานะหรือหมดอายุ กรุณาสร้างร่างใหม่');
    const {token,expiresAt}=pending;const card=confirmCard({title,rows,token,warnings,expiresAt:new Date(expiresAt),includeCustomerFields:op.kind==='create'});
    if(op.kind==='create')return withQuick(card,[button('แก้ร่าง',`#แก้ร่าง ${token}`)]);
    return card;
  }
  function buildDraft(fields,inventory,bookings,old,issues=[],intakeWarnings=[]){
    const attempt=(label,fn)=>{try{return fn();}catch(e){if(!(e instanceof InputError))throw e;issues.push(label+': '+e.message);return undefined;}};
    const require=(key,oldValue,parse)=>{
      if(fields[key]!==undefined)return attempt(fieldNames[key],()=>parse(fields[key]));
      if(oldValue!==undefined&&oldValue!==null)return oldValue;
      issues.push(fieldNames[key]+': ยังไม่ระบุ');return undefined;
    };
    const customer=require('customer',old?.customer,v=>fieldText(v,100,'ชื่อลูกค้า'));
    const cameras=require('camera',old?.cameraIds?.map(id=>inventory.find(c=>c.id===id)),v=>cameraList(v,inventory));
    if(cameras&&(!cameras.length||cameras.some(c=>!c)))issues.push('กล้อง: ไม่พบกล้องในคลัง');
    const current=now(), today=bangkokDate(current);
    const startDate=require('startDate',old?.startDate,v=>resolveDate(v,current));
    const endDate=require('endDate',old?.endDate,v=>resolveDate(v,current));
    if(!startDate&&!endDate&&!fields.startDate&&!fields.endDate&&!old?.startDate&&!old?.endDate)issues.push('กรุณาระบุวันรับและวันคืน');
    if(startDate&&startDate<today)issues.push('วันรับ: วันเริ่มเช่าในอดีต กรุณาแก้ไขวันที่');
    let range;
    if(startDate&&endDate)range=attempt('ช่วงเช่า',()=>checked(()=>dateRange(startDate,endDate)));
    const pickupMethod=require('pickupMethod',old?.pickupMethod,method);
    const returnMethod=require('returnMethod',old?.returnMethod,method);
    const explicitAmount=fields.quotedAmount!==undefined?attempt('ราคา',()=>amount(fields.quotedAmount)):old?.quotedAmount;
    const customerContact=fields.customerContact!==undefined?attempt('ติดต่อ',()=>fieldText(fields.customerContact,150,'ข้อมูลติดต่อ')):old?.customerContact;
    const address=fields.address!==undefined?attempt('ที่อยู่',()=>fieldText(fields.address,400,'ที่อยู่')):old?.address;
    const returnLocation=fields.returnLocation!==undefined?attempt('สถานที่คืน',()=>fieldText(fields.returnLocation,400,'สถานที่คืน')):old?.returnLocation;
    const pickupScheduledAt=(fields.pickupScheduledAt??old?.pickupScheduledAt)?attempt('เวลานัดรับ',()=>scheduledTime(fields.pickupScheduledAt??old.pickupScheduledAt,startDate)):undefined;
    const returnScheduledAt=(fields.returnScheduledAt??old?.returnScheduledAt)?attempt('เวลานัดคืน',()=>scheduledTime(fields.returnScheduledAt??old.returnScheduledAt,endDate)):undefined;
    let availability=[],estimate;
    // Independent checks still run when unrelated required fields are missing.
    if(cameras?.length&&cameras.every(Boolean)&&range&&startDate>=today){
      availability=cameras.map(camera=>checkAvailability({camera,startDate,endDate,bookings,referenceDate:today}));
      for(let i=0;i<availability.length;i++)if(!availability[i].available){
        issues.push(...availability[i].reasons.map(reason=>cameras[i].name+': '+reason));
        // Show safe date ranges and booking references, never customer identity.
        for(const conflict of availability[i].conflicts.slice(0,3)){
          if(conflict.startDate&&conflict.endDate)issues.push('ช่วงที่จองแล้ว: '+conflict.startDate+' – '+conflict.endDate);
        }
      }
      estimate=attempt('ราคาเช่า',()=>checked(()=>quote({cameras,startDate,endDate})));
    }
    if(issues.length)return {issues:[...new Set(issues)].slice(0,20)};
    if(!estimate||!customer||!cameras||!startDate||!endDate||!pickupMethod||!returnMethod)fail('ข้อมูลไม่ครบ กรุณาตรวจแบบฟอร์ม');
    // If an edit changes dates/cameras, recalculate unless the staff enters an explicit agreed quote.
    const quotedAmount=fields.quotedAmount!==undefined?explicitAmount:old&&!fields.camera&&!fields.startDate&&!fields.endDate?old.quotedAmount:estimate.total;
    const ref=old?.ref??refFactory();if(bookings.some(b=>b.ref===ref))fail('รหัสร่างซ้ำ กรุณาสร้างร่างใหม่');
    const draft={ref,customer,cameraIds:cameras.map(c=>c.id),startDate,endDate,pickupMethod,returnMethod,quotedAmount};
    if(customerContact)draft.customerContact=customerContact;
    if(address)draft.address=address;
    if(returnLocation)draft.returnLocation=returnLocation;
    if(pickupScheduledAt)draft.pickupScheduledAt=pickupScheduledAt;
    if(returnScheduledAt)draft.returnScheduledAt=returnScheduledAt;
    const rows=[{label:'รหัสการจอง',value:ref},{label:'กล้อง',value:nameList(draft.cameraIds,inventory)},...rangeRows(startDate,endDate),{label:'วิธีรับ',value:pickupMethod},{label:'วิธีคืน',value:returnMethod},...(pickupScheduledAt?[{label:'เวลานัดรับ',value:pickupScheduledAt.slice(0,16).replace('T',' ')+' น.'}]:[]),...(returnScheduledAt?[{label:'เวลานัดคืน',value:returnScheduledAt.slice(0,16).replace('T',' ')+' น.'}]:[]),{label:'ราคาเช่าประมาณ',value:formatMoney(estimate.total)},{label:'ยอดตกลง',value:formatMoney(quotedAmount)},{label:'ลูกค้า',value:customer},...(customerContact?[{label:'ติดต่อ',value:customerContact}]:[]),...(address?[{label:'ที่อยู่/จุดรับ',value:address}]:[]),...(returnLocation?[{label:'จุดคืน',value:returnLocation}]:[])];
    const warnings=[...intakeWarnings,notes.date,notes.quote,...new Set(availability.flatMap(a=>a.warnings).filter(w=>!String(w).includes('custody/delivery buffer')))];
    return {operation:{kind:'create',draft,expectedRates:cameras.map(c=>({id:c.id,pricePerDay:c.pricePerDay}))},rows,warnings};
  }
  async function stageCreate(src,input,old,cancelToken){
    if(!input){
      state.setSession(scope(src),{purpose:'booking-input'});
      return msg('📋 วางข้อความการจองจากลูกค้ามาได้เลย ไม่ต้องพิมพ์คำสั่ง\nหรือใช้แบบฟอร์มนี้ (ราคา/ติดต่อ/ที่อยู่/เวลานัดเว้นได้)\n\n'+formText+'\n\nรอข้อความถัดไป 15 นาที',[button('ยกเลิก','#ยกเลิก'),button('เช็กกล้องว่าง','#เช็กกล้องว่าง'),button('สต็อกกล้อง','#สต็อกกล้อง')]);
    }
    const [inventory,bookings]=await reads();
    let fields,issues=[],intakeWarnings=[];
    if(canonicalForm(input)&&(!intakeModel||old))fields=parseFields(input,issues);
    else {const parsed=await parseBookingIntake(input,{inventory,now:now(),model:intakeModel});fields=parsed.fields;issues=parsed.issues;intakeWarnings=parsed.warnings;if(!parsed.usedModel&&canonicalForm(input)){issues=[];fields=parseFields(input,issues);}}
    const result=buildDraft(fields,inventory,bookings,old,issues,intakeWarnings);
    if(result.issues){
      if(!cancelToken)state.setSession(scope(src),{purpose:'booking-input'});
      const next=cancelToken?'ร่างเดิมยังไม่เปลี่ยน กรุณาแก้ข้อความแล้วส่งคำสั่งแก้ร่างอีกครั้ง':'แก้ข้อมูลที่แจ้ง แล้วส่งข้อความจองทั้งหมดใหม่ได้เลย (รอ 15 นาที)';
      return msg('⚠️ ยังไม่พร้อมยืนยันการจอง\n\n'+result.issues.map((issue,i)=>`${i+1}. ${issue}`).join('\n')+'\n\n'+next+' ยังไม่ได้บันทึกข้อมูล',[button('แบบฟอร์มจอง','#แบบฟอร์มจอง'),button('ยกเลิก','#ยกเลิก'),button('สต็อกกล้อง','#สต็อกกล้อง'),button('เช็กกล้องว่าง','#เช็กกล้องว่าง')]);
    }
    return stage(src,result.operation,'ตรวจสอบการจอง',result.rows,result.warnings,cancelToken??null);
  }
  async function confirm(src,input){
    const token=input.trim();if(!/^[A-Za-z0-9_-]{1,100}$/.test(token))return msg('กรุณากดยืนยันจากร่างที่ต้องการ');
    let entry;
    try{entry=state.begin(scope(src),token);}catch{return msg('ไม่สามารถล็อกร่างได้ ยังไม่ได้บันทึกข้อมูล');}
    if(entry.status!=='executing'){
      const labels={done:'รายการนี้บันทึกแล้ว',in_progress:'กำลังบันทึกรายการนี้',uncertain:'ผลการบันทึกยังไม่แน่นอน กรุณาตรวจ Notion ก่อนทำซ้ำ',expired:'ร่างหมดอายุ กรุณาสร้างใหม่',cancelled:'ร่างนี้ถูกยกเลิกหรือไม่ผ่านการตรวจสอบ',missing:'ไม่พบร่างของคุณ กรุณาสร้างใหม่'};
      return msg(labels[entry.status]??'ไม่สามารถดำเนินการได้');
    }
    try{
      const result=await executor.execute(entry.operation);
      const b=result.booking;const ref=bookingRef(b);
      try{state.finish(scope(src),token,{ok:true,code:ref});}catch{return msg('อาจบันทึกแล้ว แต่บันทึกสถานะยืนยันไม่สำเร็จ กรุณาตรวจ Notion ก่อนทำซ้ำ');}
      return operationResultCard({title:'บันทึกใน Notion แล้ว',rows:[{label:'รหัสการจอง',value:ref},{label:'สถานะ',value:statusText[b.status]??'ไม่ระบุ'},{label:'วันเริ่มเช่า',value:b.startDate??'—'},{label:'วันคืน',value:b.endDate??'—'},{label:'ยอดชำระสะสม',value:formatMoney(b.amountPaid)}],warning:result.warning});
    }catch(error){
      const uncertain=error?.uncertain!==false;
      try{state.fail(scope(src),token,{uncertain,result:{ok:false}});}catch{}
      if(uncertain)return msg('ผลการบันทึกยังไม่แน่นอน กรุณาตรวจรายการใน Notion ก่อนสร้างร่างใหม่ ห้ามยืนยันซ้ำ');
      return msg('ไม่ได้บันทึก: '+String(error?.message||'ข้อมูลไม่ผ่านเงื่อนไข').slice(0,210));
    }
  }
  async function prepareExisting(command,src,expectedOriginalFingerprint){
    const value=command.input?.trim()||'';const action=command.action;
    if(!value){const sample={pickup:'#รับกล้อง KC-XXXX',return:'#คืนกล้อง KC-XXXX',edit:'#แก้ไขการจอง KC-XXXX',payment:'#ชำระเงิน KC-XXXX | 350',cancelbooking:'#ยกเลิกการจอง KC-XXXX'}[action];return msg(`กรุณาระบุรหัสการจองจาก #ตารางเช่า\n${sample}`, [button('ตารางเช่า','#ตารางเช่า')]);}
    const [inventory,bookings]=await reads();
    let ref,patch={},kind=action==='cancelbooking'?'cancel':action;
    if(action==='edit'){
      const first=value.indexOf('\n');ref=first<0?value:value.slice(0,first).trim();const b=getRef(ref,bookings);if(expectedOriginalFingerprint&&bookingFingerprint(b)!==expectedOriginalFingerprint)fail('รายการจองเปลี่ยนระหว่างตีความ กรุณาลองใหม่');if(first<0)return msg(editHelp(bookingRef(b)),[button('แก้ด้วยข้อความ',`#แก้คิว ${bookingRef(b)}`),button('ดูการจอง',`#ดูการจอง ${bookingRef(b)}`),button('ยกเลิกการจอง',`#ยกเลิกการจอง ${bookingRef(b)}`)]);
      if(!['Pending','Renting'].includes(b.status))fail('แก้ไขได้เฉพาะรายการ Pending/Renting');
      const fields=parseFields(value.slice(first+1));
      if(fields.customer||fields.customerContact||fields.address||fields.returnLocation)fail('การเปลี่ยนข้อมูลตัวตน/ติดต่อให้แก้โดยตรงใน Notion เพื่อความเป็นส่วนตัว');
      if(fields.camera)patch.cameraIds=cameraList(fields.camera,inventory).map(c=>c.id);
      if(fields.startDate||fields.endDate){if(!fields.startDate||!fields.endDate)fail('เมื่อแก้วันที่ ต้องระบุวันรับและวันคืนทั้งคู่');patch.startDate=resolveDate(fields.startDate,now());patch.endDate=resolveDate(fields.endDate,now());checked(()=>dateRange(patch.startDate,patch.endDate));}
      if(fields.pickupScheduledAt)patch.pickupScheduledAt=scheduledTime(fields.pickupScheduledAt,patch.startDate??b.startDate);
      if(fields.returnScheduledAt)patch.returnScheduledAt=scheduledTime(fields.returnScheduledAt,patch.endDate??b.endDate);
      if(patch.startDate&&patch.startDate!==b.startDate&&b.pickupScheduledAt&&!fields.pickupScheduledAt)patch.pickupScheduledAt=null;
      if(patch.endDate&&patch.endDate!==b.endDate&&b.returnScheduledAt&&!fields.returnScheduledAt)patch.returnScheduledAt=null;
      if(fields.pickupMethod)patch.pickupMethod=method(fields.pickupMethod);if(fields.returnMethod)patch.returnMethod=method(fields.returnMethod);if(fields.quotedAmount!==undefined)patch.quotedAmount=amount(fields.quotedAmount);
      if(!Object.keys(patch).length)fail('ไม่พบช่องที่ต้องการแก้ไข');
      if(b.status==='Renting'&&patch.cameraIds&&JSON.stringify([...patch.cameraIds].sort())!==JSON.stringify([...b.cameraIds].sort()))fail('ไม่สามารถเปลี่ยนกล้องที่ส่งมอบไปแล้ว');
      if(patch.quotedAmount!==undefined&&b.amountPaid!=null&&b.amountPaid>patch.quotedAmount)fail('ยอดชำระเกินราคาที่แก้ไข กรุณาตรวจสอบก่อน');
      const updated={...b,...patch};let expectedRates;
      if(patch.cameraIds||patch.startDate){const cameras=updated.cameraIds.map(id=>inventory.find(c=>c.id===id));if(cameras.some(c=>!c))fail('ไม่พบกล้องในคลัง');if(!updated.startDate||!updated.endDate)fail('ช่วงวันที่ไม่ครบ');const checks=cameras.map(camera=>checkAvailability({camera,startDate:updated.startDate,endDate:updated.endDate,bookings,excludeBookingId:b.id,referenceDate:bangkokDate(now())}));if(checks.some(c=>!c.available))fail('ช่วงวันที่ใหม่ยังไม่ว่าง กรุณาตรวจตาราง');expectedRates=cameras.map(c=>({id:c.id,pricePerDay:c.pricePerDay}));}
      const warnings=['ตรวจสอบรายการและยอดตกลงใหม่ก่อนยืนยัน'];
      if(patch.pickupScheduledAt===null||patch.returnScheduledAt===null)warnings.push('วันที่เปลี่ยน: ล้างเวลานัดเดิมที่ไม่ตรงวัน โปรดระบุเวลานัดใหม่ถ้าทราบ');
      if((patch.startDate||patch.cameraIds)&&patch.quotedAmount===undefined)warnings.push('ยอดตกลงเดิมยังไม่เปลี่ยน หากราคาเปลี่ยนให้ระบุราคาใหม่ก่อนยืนยัน');
      return stage(src,{kind,bookingId:b.id,expectedFingerprint:bookingFingerprint(b),patch,expectedRates},'ยืนยันแก้ไขการจอง',bookingRows(updated,inventory),warnings);
    }
    if(action==='payment'){const parts=pieces(value);ref=parts[0];if(!parts[1])fail('ใช้ #ชำระเงิน รหัส | ยอดชำระสะสม (บาท)');if(parts.length>3)fail('รูปแบบ: #ชำระเงิน รหัส | ยอดชำระสะสม | ยอดตกลง (ถ้ายังไม่ระบุ)');const b=getRef(ref,bookings);if(b.status==='Cancelled')fail('รายการยกเลิกแล้ว');const paid=amount(parts[1]);const agreed=parts[2]!==undefined&&parts[2]!==''?amount(parts[2]):b.quotedAmount;if(agreed===null||agreed===undefined)fail('ยอดตกลงไม่ระบุ กรุณาใส่ #ชำระเงิน รหัส | ยอดชำระสะสม | ยอดตกลง');if(paid>agreed)fail('ยอดชำระมากกว่ายอดตกลง ตรวจสอบก่อน');const paymentStatus=paid===agreed?'Paid':paid===0?'Unpaid':'Partial';patch={amountPaid:paid};if(b.quotedAmount!==agreed)patch.quotedAmount=agreed;return stage(src,{kind,bookingId:b.id,expectedFingerprint:bookingFingerprint(b),patch},'ยืนยันบันทึกการชำระ',bookingRows({...b,...patch},inventory).concat([{label:'สถานะการชำระ',value:statusText[paymentStatus]}]),['บันทึกยอดสะสมจากที่พนักงานตรวจสอบแล้วเท่านั้น ไม่ตรวจธนาคารหรือโอนเงิน']);}
    ref=value;const b=getRef(ref,bookings);
    if(action==='pickup'&&b.status!=='Pending')fail('รับกล้องได้จากสถานะ Pending เท่านั้น');if(action==='return'&&b.status!=='Renting')fail('คืนกล้องได้จากสถานะ Renting เท่านั้น');if(action==='cancelbooking'&&b.status!=='Pending')fail('ยกเลิกได้เฉพาะรายการ Pending');
    const newStatus=action==='pickup'?'Renting':action==='return'?'Completed':'Cancelled';patch={};
    const warnings=action==='pickup'?['ตรวจอุปกรณ์และสภาพกล้องก่อนส่งมอบ', 'กรุณาตรวจชำระเงินและมัดจำตามขั้นตอนร้าน']:action==='return'?['ตรวจสภาพกล้องและอุปกรณ์ก่อนบันทึกคืน', 'ไม่บันทึกคืนมัดจำหรือชำระเงินอัตโนมัติ']:['ยกเลิกการจองนี้ ไม่คืนเงินหรือเปลี่ยนข้อมูลการชำระเงินโดยอัตโนมัติ'];
    return stage(src,{kind,bookingId:b.id,expectedFingerprint:bookingFingerprint(b),patch},action==='pickup'?'ยืนยันส่งมอบกล้อง':action==='return'?'ยืนยันรับคืนกล้อง':'ยืนยันยกเลิกการจอง',bookingRows({...b,status:newStatus},inventory),warnings);
  }
  const intentIssues=(issues,actions)=>msg('⚠️ '+(issues?.length?issues.join('\n'):'ยังตีความไม่ได้ กรุณาระบุข้อมูลให้ชัดเจน')+'\nยังไม่ได้บันทึกหรือเปลี่ยนข้อมูล',actions);
  async function amend(input,src){
    if(src.type!=='user')return msg('แก้คิวด้วยข้อความในแชทส่วนตัวของพนักงานเท่านั้น ไม่ต้องส่งชื่อหรือข้อมูลติดต่อของลูกค้า');
    const value=input.trim(), match=/^(\S+)(?:\s+([\s\S]+))?$/.exec(value);
    if(!match)return msg('ใช้ #แก้คิว รหัสการจอง ข้อความแก้ไข\nเช่น #แก้คิว KC-EXAMPLE เลื่อนวันคืนเป็น 7 มกราคม 2570',[button('ตารางเช่า','#ตารางเช่า')]);
    const [inventory,bookings]=await reads();const booking=getRef(match[1],bookings);
    if(!['Pending','Renting'].includes(booking.status))return msg('แก้ไขได้เฉพาะรายการ Pending/Renting');
    if(!match[2])return msg('พิมพ์ #แก้คิว '+bookingRef(booking)+' ตามด้วยการเปลี่ยนแปลง เช่น เลื่อนวันคืนเป็น 7 มกราคม 2570 หรือ เปลี่ยนวิธีคืนเป็น EMS (ไม่ต้องใส่ข้อมูลลูกค้า)',[button('แก้แบบฟอร์ม',`#แก้ไขการจอง ${bookingRef(booking)}`)]);
    const result=await planNaturalAmendment(match[2],{inventory,booking,now:now(),model:intakeModel});
    if(result.issues?.length||!result.fields||!Object.keys(result.fields).length)return intentIssues(result.issues,[button('แก้แบบฟอร์ม',`#แก้ไขการจอง ${bookingRef(booking)}`)]);
    const lines=Object.entries(result.fields).map(([k,v])=>fieldNames[k]+': '+v);
    if(Object.keys(result.fields).some(k=>!['camera','startDate','endDate','pickupMethod','returnMethod','quotedAmount'].includes(k)))return intentIssues(['รูปแบบคำขอไม่รองรับ'],[]);
    return prepareExisting({action:'edit',input:bookingRef(booking)+'\n'+lines.join('\n')},src,bookingFingerprint(booking));
  }
  async function business(input,event){
    const examples='ถามร้านด้วยภาษาธรรมชาติ ไม่ใส่ชื่อหรือข้อมูลลูกค้า\n\n#ถามร้าน เดือนนี้กล้องตัวไหนทำรายได้เยอะสุด\n#ถามร้าน กล้องว่างพรุ่งนี้\n#ถามร้าน รายได้เดือนก่อน\n#ถามร้าน สต็อกกล้อง';
    const actions=[button('อันดับรายได้','#ถามร้าน เดือนนี้กล้องตัวไหนทำรายได้เยอะสุด'),button('กล้องว่างพรุ่งนี้','#ถามร้าน กล้องว่างพรุ่งนี้'),button('รายได้เดือนก่อน','#ถามร้าน รายได้เดือนก่อน')];
    if(!input.trim())return msg(examples,actions);
    const [inventory,bookings]=await reads();const result=await planNaturalBusinessQuery(input,{inventory,bookings,now:now(),model:intakeModel});
    if(result.issues?.length)return intentIssues(result.issues,actions);
    if(result.report){
      const r=result.report;
      const metrics={count:' ครั้ง',rentalDays:' วัน',knownEstimate:' บาท',knownPaid:' บาท'};
      const detail=r.rows.map((row,i)=>`${i+1}. ${row.cameraName} — ${row[r.metric]===null?'ไม่ทราบ':row[r.metric].toLocaleString('en-US',{maximumFractionDigits:2})+metrics[r.metric]}${r.metric==='knownEstimate'&&row.unknownEstimateCount?' (บิลไม่ทราบยอด '+row.unknownEstimateCount+')':''}${r.metric==='knownPaid'&&row.unknownPaymentCount?' (บิลไม่ทราบยอด '+row.unknownPaymentCount+')':''}${['knownEstimate','knownPaid'].includes(r.metric)&&row.unattributedMultiCameraCount?' (บิลร่วม '+row.unattributedMultiCameraCount+')':''}`).join('\n');
      const notes=r.notes.map(note=>'• '+note).join('\n');
      return msg(r.title+'\nช่วง: '+(r.period==='all'?'ทั้งหมด':r.period)+'\n\n'+(detail||'ไม่มีรายการ')+(r.totalRows>r.rows.length?'\nแสดง '+r.rows.length+' จาก '+r.totalRows+' กล้อง':'')+'\n\n'+notes,actions);
    }
    if(!['stock','available','calendar','revenue'].includes(result.action))return intentIssues(['คำถามนี้ยังไม่รองรับ'],actions);
    return handle({action:result.action,input:result.input??''},event);
  }
  async function handle(command,event){
    const {action}=command;const input=command.input??'';const src=event.source;
    if(!auth(src))return null;
    // Any recognized command ends the pending text session before handling that command.
    if(state.getSession(scope(src))?.purpose==='booking-input')state.clearSession(scope(src));
    if(action==='cancelinput')return msg('ยกเลิกการรอข้อความแล้ว');
    if(!operations.has(action))return null;
    if(!config.notionReadEnabled){if(action==='book'||action==='input')return null;return msg('ยังไม่ได้เปิดการเชื่อมต่อ Notion สำหรับคำสั่งนี้');}
    if(writeActions.has(action)&&!config.notionWriteEnabled)return msg('เปิดใช้งานเฉพาะอ่านข้อมูล Notion ยังไม่เปิดบันทึกการจอง');
    try{
      if(action==='book')return await stageCreate(src,'');
      if(action==='amendment')return await amend(input,src);
      if(action==='businessquery')return await business(input,event);
      if(action==='availabilityhelp')return msg('เช็กช่วงอื่น: #เช็กกล้องว่าง 5/1/2570 | 7/1/2570 (ใส่ชื่อกล้องต่อท้ายด้วย | เพื่อกรอง)');
      if(action==='pick-available-start'||action==='pick-calendar-start'){
        const start=resolveDate(input,now()),purpose=action==='pick-available-start'?'available':'calendar';
        state.setSession(scope(src),{purpose,start});return msg('วันเริ่ม '+start+' · เลือกวันสิ้นสุด',[dateAction('เลือกวันสิ้นสุด',`pick-${purpose}-end`,start)]);
      }
      if(action==='pick-available-end'||action==='pick-calendar-end'){
        const purpose=action==='pick-available-end'?'available':'calendar', session=state.getSession(scope(src));
        if(!session||session.purpose!==purpose)return msg('หมดเวลาการเลือกวันที่ กรุณาเริ่มใหม่');
        const end=resolveDate(input,now());checked(()=>dateRange(session.start,end));state.clearSession(scope(src));
        return await handle({action:purpose,input:`${session.start} | ${end}`},event);
      }
      if(action==='bookform')return await stageCreate(src,'');
      if(action==='createbooking'||action==='input')return await stageCreate(src,input);
      if(action==='editdraft'){
        const i=input.indexOf('\n');const token=(i<0?input:input.slice(0,i)).trim();const existing=state.inspect(scope(src),token);if(!existing||existing.kind!=='create')return msg('ไม่พบร่างที่แก้ไขได้ กรุณาสร้างร่างใหม่');
        if(i<0)return msg(`#แก้ร่าง ${token}\nกล้อง: \nวันรับ: \nวันคืน: \nราคา: \n\nใส่เฉพาะช่องที่ต้องการเปลี่ยน`);
        return await stageCreate(src,input.slice(i+1),existing.draft,token);
      }
      if(action==='confirm')return await confirm(src,input);
      if(action==='canceldraft'){const r=state.cancel(scope(src),input.trim());return msg(r.status==='cancelled'?'ยกเลิกร่างแล้ว ยังไม่ได้บันทึก':r.status==='done'?'รายการนี้บันทึกไปแล้ว':'ไม่สามารถยกเลิกร่างนี้ได้');}
      if(['pickup','return','edit','payment','cancelbooking'].includes(action))return await prepareExisting(command,src);
      if(action==='stock'){
        const {parts,page}=pageArgs(input);const [inventory,bookings]=await reads();const filter=parts[0]||'';let list=inventory.map(c=>c.status==='Available'&&bookings.some(b=>b.status==='Renting'&&b.cameraIds.includes(c.id))?{...c,status:'In Use'}:c);
        if(filter&&!['ทั้งหมด','all'].includes(filter.toLowerCase())){const aliases={'ว่าง':'Available','พร้อม':'Available','ใช้งาน':'In Use','กำลังใช้งาน':'In Use','ซ่อม':'Maintenance','บำรุงรักษา':'Maintenance','มีตำหนิ':'Flawed'};const f=(aliases[filter]??filter).toLowerCase();list=list.filter(c=>`${c.name} ${c.status} ${c.condition}`.toLowerCase().includes(f));}
        const card=stockCard({inventory:list,offset:(page-1)*8});return paged(card,`#สต็อกกล้อง${filter?' '+filter:''}`,page,list.length,8);
      }
      if(action==='available'){
        const {parts,page}=pageArgs(input);const {start,end}=parseDateRange(parts,now());const [inventory,bookings]=await reads();const selected=parts[2]?cameraList(parts[2],inventory):inventory;const results=selected.map(camera=>({camera,...checkAvailability({camera,startDate:start,endDate:end,bookings,referenceDate:bangkokDate(now())})})).sort((a,b)=>Number(b.available)-Number(a.available));
        let card=availabilityCard({startDate:start,endDate:end,results,offset:(page-1)*6});const base=`#เช็กกล้องว่าง ${start} | ${end}${parts[2]?' | '+parts[2]:''}`;
        card=paged(card,base,page,results.length,6);return withQuick(card,[dateAction('เลือกช่วงวัน','pick-available-start',bangkokDate(now())),button('พรุ่งนี้','#เช็กกล้องว่าง พรุ่งนี้'),button('วิธีระบุวันที่','#วิธีเช็กว่าง'),...(card.quickReply?.items??[])]);
      }
      if(action==='calendar'||action==='allbookings'){
        const {parts,page}=pageArgs(input);const all=action==='allbookings'||['ทั้งหมด','all'].includes(parts[0]);const [inventory,bookings]=await reads();
        const invalidCount=bookings.filter(b=>active(b)&&(!b.startDate||!b.endDate||!b.cameraIds.length)).length;
        if(all){const rows=[...bookings].sort((a,b)=>String(b.startDate??'').localeCompare(String(a.startDate??'')));return calendarPage({rows,inventory,page,invalidCount,all:true});}
        const {start,end}=parseDateRange(parts,now(),{defaultDays:30});const rows=calendarBookings({bookings,startDate:start,endDate:end});
        const result=calendarPage({rows,inventory,page,invalidCount,start,end});return withQuick(result,[dateAction('เลือกช่วงวัน','pick-calendar-start',bangkokDate(now())),...(result.quickReply?.items??[])]);
      }
      if(action==='quote'){
        if(!input.trim())return msg('คำนวณจากราคาต่อวันใน Notion\n#คำนวณราคา ชื่อกล้อง | จำนวนวัน\nหรือ #คำนวณราคา ชื่อกล้อง | วันรับ | วันคืน\nใช้ + คั่นหลายกล้อง',[button('สต็อกกล้อง','#สต็อกกล้อง')]);
        const p=pieces(input);if(p.length<2||p.length>3)fail('ใช้ ชื่อกล้อง | จำนวนวัน หรือ ชื่อกล้อง | วันรับ | วันคืน');const inventory=await store.listInventory();const cameras=cameraList(p[0],inventory);
        if(p.length===2&&!/^\d{1,4}$/.test(p[1]))fail('จำนวนวันต้องเป็นจำนวนเต็มบวก');const result=p.length===2?checked(()=>quote({cameras,days:Number(p[1])})):checked(()=>quote({cameras,startDate:resolveDate(p[1],now()),endDate:resolveDate(p[2],now())}));return quoteCard(result);
      }
      if(action==='revenue'){
        const current=bangkokDate(now()).slice(0,7),wanted=input.trim()||current,month=['ทั้งหมด','all'].includes(wanted)?'all':wanted;const bookings=await store.listBookings();const card=revenueCard(checked(()=>revenueSummary({bookings,month})));return withQuick(card,[button('เดือนนี้',`#สรุปรายได้ ${current}`),button('เดือนก่อน',`#สรุปรายได้ ${addDays(current+'-01',-1).slice(0,7)}`),button('ทั้งหมด','#สรุปรายได้ ทั้งหมด')]);
      }
      if(action==='bookingdetails'){
        if(!input.trim())return msg('ใช้ #ดูการจอง รหัสการจอง',[button('ตารางเช่า','#ตารางเช่า')]);const [inventory,bookings]=await reads();const b=getRef(input.trim(),bookings);return withQuick(operationResultCard({title:'รายละเอียดการจอง',rows:bookingRows(b,inventory)}),[button('แก้ไขการจอง',`#แก้ไขการจอง ${bookingRef(b)}`),button('แก้ด้วยข้อความ',`#แก้คิว ${bookingRef(b)}`),button('ชำระเงิน',`#ชำระเงิน ${bookingRef(b)}`),...(b.status==='Pending'?[button('รับกล้อง',`#รับกล้อง ${bookingRef(b)}`)]:b.status==='Renting'?[button('คืนกล้อง',`#คืนกล้อง ${bookingRef(b)}`)]:[])]);
      }
    }catch(error){if(error instanceof InputError)return msg(error.message);return msg('ยังดำเนินการไม่ได้ กรุณาลองใหม่หรือตรวจการตั้งค่า Notion');}
    return null;
  }
  async function handleIncoming(event){
    const src=event.source,text=event.message?.text;
    if(!auth(src)||!config.notionReadEnabled||!config.notionWriteEnabled||typeof text!=='string'||!text.trim())return null;
    if(state.getSession(scope(src))?.purpose!=='booking-input')return null;
    // Unknown hashtags and former test commands remain inert.
    if(text.trim().startsWith('#'))return null;
    state.clearSession(scope(src));
    if(text.trim()==='ยกเลิก'||text.trim().toLowerCase()==='cancel')return msg('ยกเลิกการรอข้อความแล้ว');
    return handle({action:'createbooking',input:text},event);
  }
  return {handle,handleIncoming};
}
