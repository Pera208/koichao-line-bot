// Scoped booking amendments, handovers, returns and payment drafts.
// This module never writes until createMutationExecutor receives a durable confirmation.
import {randomBytes} from 'node:crypto';
import {normalizeDate,bangkokDate} from './extraction.mjs';
import {dateRange,addDays,resolveCamera,bookingRef,resolveBooking,checkAvailability,formatPromoSummary,quote,rateSnapshot,derivePaymentState,canReschedule} from './rental-domain.mjs';
import * as cards from './operation-cards.mjs';
import {bookingFingerprint,createMutationExecutor,preflightPickup} from './operation-executor.mjs';
import {planNaturalAmendment} from './amendment-intent.mjs';
import {parseBookingIntake} from './booking-intake.mjs';
import {scanDateExpressions} from './booking-dates.mjs';
import {FIELD_ALIASES as aliases,METHOD_MAP as methods,toArabicDigits as digits,parseThaiMoney,normalizeScheduledTime,parseBasePromo,parseReviewPromo} from './booking-fields.mjs';
import {notionPageUrl} from './notion-store.mjs';

const {textMessage,quickAction,withQuick,operationResultCard}=cards;
const mutationActions=new Set(['pickup','return','edit','editform','amendment','payment','paymentmode','editprice','cancelbooking','confirm','canceldraft']);
const statuses={Pending:'รอรับกล้อง',Renting:'กำลังเช่า',Completed:'เสร็จสิ้น',Cancelled:'ยกเลิก',Unpaid:'ยังไม่ชำระ',Partial:'ชำระบางส่วน',Paid:'ชำระครบ'};
const methodDisplay=(v,kind='pickup')=>cards.formatMethod(v,kind);
const fieldNames={customer:'ลูกค้า',cameraIds:'กล้อง',startDate:'วันรับ',endDate:'วันคืน',pickupMethod:'วิธีรับ',returnMethod:'วิธีคืน',quotedAmount:'ยอดสุทธิ',customerContact:'ติดต่อ',address:'ที่อยู่',returnLocation:'สถานที่คืน',pickupScheduledAt:'เวลานัดรับ',returnScheduledAt:'เวลานัดคืน',basePromo:'โปรโมชัน',reviewPromo:'โปรรีวิว'};
const active=b=>['Pending','Renting'].includes(b.status);
const own=(o,key)=>Object.hasOwn(o,key);
const textValue=(v,max,label)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(label+' ไม่ถูกต้องหรือยาวเกินไป');return v.trim();};
const knownAmount=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v-Math.round(v*100)/100)<1e-8;
const fmtMoney=cards.formatMoney;
const fmtDate=cards.formatDate;
const fmtTime=cards.formatTime;
const fmtRange=(a,b)=>cards.formatDateRange(a,b,{duration:true});
const action=cards.postbackAction;
const button=(label,kind,input='')=>{const a=action(label,kind,input);return a?{type:'action',action:a}:null;};
const msg=(text,actions=[])=>withQuick(textMessage(text),actions);
const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
const sameIds=(a,b)=>same([...a].sort(),[...b].sort());
const nameList=(ids,inventory)=>(ids??[]).map(id=>inventory.find(c=>c.id===id)?.name??'ไม่พบกล้อง').join(' + ')||'ไม่ระบุกล้อง';
const row=(label,value)=>({label,value});
class InputError extends Error {}
function fail(text){throw new InputError(text);}
function checked(fn){try{return fn();}catch(e){if(e instanceof InputError)throw e;fail(e?.message||'ข้อมูลไม่ถูกต้อง');}}
function amount(value){
  return checked(()=>parseThaiMoney(value));
}
function method(v){const normalized=typeof v==='string'?methods.get(v.trim().toLowerCase()):null;if(!normalized)fail('วิธีรับ/คืน: รับเอง, Grab / LINE MAN / Flash หรือ EMS');return normalized;}
function dateValue(value,now,booking,key){
  const v=typeof value==='string'?digits(value.trim()):'';
  if(v==='วันนี้'||v==='today')return bangkokDate(now);
  if(v==='พรุ่งนี้'||v==='tomorrow')return addDays(bangkokDate(now),1);
  const parsed=normalizeDate(v);if(parsed)return parsed;
  const evidence=scanDateExpressions(v,bangkokDate(now),{startDate:booking.startDate,endDate:booking.endDate,requestedFields:[key]});
  if(evidence.dates.length===1&&!evidence.issues.length)return evidence.dates[0];
  fail('ระบุวันที่ชัดเจน เช่น 10/1/2570 หรือ 2027-01-10');
}
function schedule(value,day,extraDay){
  return checked(()=>normalizeScheduledTime(value,day,{allowClear:true,allowedDays:[day,extraDay].filter(Boolean)}));
}
function parseFields(text){
  if(typeof text!=='string'||text.length>2000)fail('กรุณาส่งข้อความไม่เกิน 2,000 ตัวอักษร');
  const fields={},seen=new Set();
  for(const line of text.split(/\r?\n|;/)){
    if(!line.trim())continue;
    const match=/^\s*([^:：]+)[:：]\s*(.*?)\s*$/.exec(line);if(!match)fail('ใช้ชื่อช่อง: ค่า หรือส่งข้อความแก้ไขเป็นประโยค');
    const key=aliases.get(match[1].trim().toLowerCase());if(!key)fail('พบช่องที่ไม่รองรับ กรุณาใช้คำสั่งแก้ไขที่เสนอ');
    if(seen.has(key))fail('พบช่องซ้ำ กรุณาระบุค่าเดียว');seen.add(key);
    if(match[2])fields[key]=match[2];
  }
  return fields;
}
function looksStructured(text){return text.split(/\r?\n|;/).filter(x=>x.trim()).every(line=>{const m=/^\s*([^:：]+)[:：]/.exec(line);return m&&aliases.has(m[1].trim().toLowerCase());});}
function cameraIds(value,inventory){
  const input=Array.isArray(value)?value:String(value??'').split('+');
  const names=input.map(v=>String(v).trim()).filter(Boolean);if(!names.length||names.length>5)fail('ระบุกล้อง 1–5 ตัว');
  const cams=names.map(name=>{const {match,candidates}=resolveCamera(name,inventory);if(!match)fail(candidates.length?'ชื่อกล้องไม่ชัดเจน: '+candidates.slice(0,5).map(c=>c.name).join(', '):'ไม่พบกล้องในคลัง กรุณาตรวจชื่อกล้อง');return match.id;});
  if(new Set(cams).size!==cams.length)fail('พบกล้องซ้ำในรายการ');return cams;
}
function findBooking(ref,bookings){
  const {match,candidates}=resolveBooking(ref,bookings);
  if(!match)fail(candidates.length?'พบหลายการจอง กรุณาเลือกจากตารางเช่า':'ไม่พบการจอง ลองค้นจากชื่อลูกค้าหรือชื่อกล้องในตารางเช่า');
  return match;
}
function bookingHeader(b,inventory){
  return [row('ลูกค้า',b.customer??'ไม่ระบุ'),row('กล้อง',nameList(b.cameraIds,inventory)),row('ช่วงเช่า',fmtRange(b.startDate,b.endDate))];
}
function editFormText(b){return 'แก้ไขเฉพาะช่องที่ต้องการ\nกล้อง: \nวันรับ: \nวันคืน: \nวิธีรับ: \nวิธีคืน: \nโปรโมชัน: \nโปรรีวิว: \nราคา: \nเวลานัดรับ: \nเวลานัดคืน: \nลูกค้า: \nติดต่อ: \nที่อยู่: \nสถานที่คืน: ';}
function toPatch(fields,b,inventory,now){
  const patch={};
  for(const key of Object.keys(fields)) {
    const v=fields[key];
    if(key==='camera')patch.cameraIds=cameraIds(v,inventory);
    else if(key==='startDate'||key==='endDate')patch[key]=dateValue(v,now,b,key);
    else if(key==='pickupMethod'||key==='returnMethod')patch[key]=method(v);
    else if(key==='quotedAmount')patch[key]=amount(v);
    else if(key==='customer')patch.customer=textValue(v,100,'ชื่อลูกค้า');
    else if(key==='basePromo'){const p=parseBasePromo(v);if(p===undefined)fail('โปรโมชันหลักไม่ถูกต้อง (รองรับ โปรนักเรียน 10% หรือ โปรปัจฉิม 20% หรือ ล้าง)');patch.basePromo=p;}
    else if(key==='reviewPromo'){const p=parseReviewPromo(v);if(p===undefined)fail('โปรรีวิวไม่ถูกต้อง (รองรับ รีวิว Story 10% หรือ รีวิว Post 20% หรือ ล้าง)');patch.reviewPromo=p;}
    else if(['customerContact','address','returnLocation'].includes(key))patch[key]=v===null||['ล้าง','ไม่ระบุ','-'].includes(v)?null:textValue(v,key==='customerContact'?150:400,fieldNames[key]);
    else if(!['pickupScheduledAt','returnScheduledAt'].includes(key))fail('รูปแบบคำขอไม่รองรับ');
  }
  const nextStart=patch.startDate??b.startDate,nextEnd=patch.endDate??b.endDate;
  if(own(fields,'pickupScheduledAt'))patch.pickupScheduledAt=schedule(fields.pickupScheduledAt,nextStart,nextStart?addDays(nextStart,-1):null);
  if(own(fields,'returnScheduledAt'))patch.returnScheduledAt=schedule(fields.returnScheduledAt,nextEnd,nextEnd?addDays(nextEnd,1):null);
  if(patch.startDate&&patch.startDate!==b.startDate&&b.pickupScheduledAt&&!own(patch,'pickupScheduledAt'))patch.pickupScheduledAt=null;
  if(patch.endDate&&patch.endDate!==b.endDate&&b.returnScheduledAt&&!own(patch,'returnScheduledAt'))patch.returnScheduledAt=null;
  return patch;
}
function displayField(key,v,inventory){
  if(v===null||v===undefined)return 'ไม่ระบุ';
  if(key==='cameraIds')return nameList(v,inventory);
  if(['startDate','endDate'].includes(key))return fmtDate(v);
  if(['pickupScheduledAt','returnScheduledAt'].includes(key))return cards.formatDateTime(v);
  if(['pickupMethod','returnMethod'].includes(key))return methodDisplay(v,key==='returnMethod'?'return':'pickup');
  if(key==='quotedAmount')return fmtMoney(v);
  if(key==='basePromo')return formatPromoSummary(v,null)||'ไม่มี';
  if(key==='reviewPromo')return formatPromoSummary(null,v)||'ไม่มี';
  return String(v);
}
function daysText(b){try{return dateRange(b.startDate,b.endDate).days+' วัน';}catch{return 'ไม่ทราบ';}}
function moneySubtract(a,b){return Math.round((a-b)*100)/100;}
function estimated(b,inventory){try{const cameras=b.cameraIds.map(id=>inventory.find(c=>c.id===id));if(cameras.some(c=>!c))return null;return quote({cameras,startDate:b.startDate,endDate:b.endDate,basePromo:b.basePromo??null,reviewPromo:b.reviewPromo??null}).total;}catch{return null;}}
function prepareEditPatch(b,patch,inventory,bookings,now){
  if(!active(b))fail('แก้ไขได้เฉพาะรายการรอรับกล้องหรือกำลังเช่า');
  // Drop unchanged fields (including reordered camera list) for a clear before/after.
  patch=Object.fromEntries(Object.entries(patch).filter(([k,v])=>k==='cameraIds'?!sameIds(v,b.cameraIds):!same(v,b[k])));
  if(!Object.keys(patch).length)fail('ข้อมูลไม่เปลี่ยน กรุณาระบุการเปลี่ยนแปลง');
  if(b.status==='Renting'&&patch.cameraIds)fail('ไม่สามารถเปลี่ยนกล้องที่ส่งมอบไปแล้ว');
  if(own(patch,'quotedAmount')&&knownAmount(b.amountPaid)&&b.amountPaid>patch.quotedAmount)fail('ยอดที่ชำระแล้วสูงกว่ายอดสุทธิใหม่ กรุณาตรวจสอบ');
  const updated={...b,...patch};
  let expectedRates,estimate=null;
  const termsChanged=['cameraIds','startDate','endDate'].some(k=>own(patch,k));
  const promoChanged=['basePromo','reviewPromo'].some(k=>own(patch,k));
  let promoNotes=[];
  if(termsChanged||promoChanged){
    checked(()=>dateRange(updated.startDate,updated.endDate));
    const cameras=updated.cameraIds.map(id=>inventory.find(c=>c.id===id));if(cameras.some(c=>!c))fail('ไม่พบกล้องในคลัง');
    if(termsChanged){
      const checks=cameras.map(camera=>checkAvailability({camera,startDate:updated.startDate,endDate:updated.endDate,bookings,excludeBookingId:b.id,referenceDate:bangkokDate(now)}));
      const unavailable=checks.findIndex(c=>!c.available);
      if(unavailable!==-1)fail(cameras[unavailable].name+' ไม่ว่างช่วงใหม่: '+(checks[unavailable].reasons?.[0]??'กรุณาตรวจตารางเช่า'));
      expectedRates=cameras.map(rateSnapshot);
    }
    const q=checked(()=>quote({cameras,startDate:updated.startDate,endDate:updated.endDate,basePromo:updated.basePromo??null,reviewPromo:updated.reviewPromo??null}));
    estimate=q.total;promoNotes=q.promoNotes??[];
  }
  const prevEstimate=(termsChanged||promoChanged)?estimated(b,inventory):null;
  const warnings=[];
  let customPriceKept=false;
  if((termsChanged||promoChanged)&&!own(patch,'quotedAmount')&&estimate!==null){
    const wasStandard=!knownAmount(b.quotedAmount)||(prevEstimate!==null&&Math.abs(b.quotedAmount-prevEstimate)<0.01);
    if(wasStandard){
      if(knownAmount(b.amountPaid)&&b.amountPaid>estimate){
        warnings.push('ชำระแล้ว '+fmtMoney(b.amountPaid)+' สูงกว่าราคาใหม่ '+fmtMoney(estimate)+' · กดแก้ราคาหากต้องการปรับและคืนส่วนต่าง');
        customPriceKept=true;
      }else if(!same(estimate,b.quotedAmount)){
        patch.quotedAmount=estimate;
        updated.quotedAmount=estimate;
      }
    }else{
      customPriceKept=true;
      warnings.push('ราคาเดิมตั้งไว้เอง ('+fmtMoney(b.quotedAmount)+') ยังไม่ได้ปรับอัตโนมัติ กดแก้ราคาได้ก่อนยืนยัน');
    }
  }
  const rows=[row('ลูกค้า',b.customer??'ไม่ระบุ'),row('กล้อง',nameList(b.cameraIds,inventory))];
  const changes=Object.entries(patch).filter(([key])=>!['startDate','endDate'].includes(key)).map(([key,value])=>({label:fieldNames[key],before:displayField(key,b[key],inventory),after:displayField(key,value,inventory)}));
  if(termsChanged||promoChanged){
    if(own(patch,'startDate')||own(patch,'endDate'))changes.unshift({label:'ช่วงเช่า',before:fmtRange(b.startDate,b.endDate),after:fmtRange(updated.startDate,updated.endDate)});
    if(own(patch,'startDate')&&b.status==='Pending'){
      const resched=canReschedule(b,bangkokDate(now));
      if(!resched.eligible&&resched.rescheduleDeadline)warnings.push('เลยกำหนดเลื่อนวันเช่า (ต้องแจ้งล่วงหน้า 5 วัน · ภายใน '+fmtDate(resched.rescheduleDeadline)+')');
    }
    if(customPriceKept){
      changes.push({label:'ราคาตามเรทใหม่',before:fmtMoney(prevEstimate),after:fmtMoney(estimate)});
      rows.push(row('ยอดสุทธิ',fmtMoney(b.quotedAmount)+' (คงเดิม)'));
    }
    for(const note of promoNotes)warnings.push(note);
  }
  const oldPayment=derivePaymentState(b),newPayment=derivePaymentState(updated);
  if(own(patch,'quotedAmount')){
    changes.push({label:'สถานะการชำระ',before:oldPayment.label,after:newPayment.label});
    changes.push({label:'ค้างชำระ',before:fmtMoney(oldPayment.outstanding),after:fmtMoney(newPayment.outstanding)});
  }
  if(!own(patch,'startDate')&&!own(patch,'endDate'))rows.push(row('ช่วงเช่า',fmtRange(b.startDate,b.endDate)));
  if(patch.pickupScheduledAt===null||patch.returnScheduledAt===null)warnings.push('เวลานัดเดิมไม่ตรงวันใหม่ จึงล้างไว้ กรุณาตั้งเวลาใหม่หากทราบ');
  for(const c of changes.slice(8))rows.push(row(c.label,c.before+' → '+c.after));
  return {patch,updated,rows,warnings,expectedRates,estimate,termsChanged,changes:changes.slice(0,8)};
}
function parsePaymentInput(input,mode,b){
  let v=digits(input.trim()).toLowerCase();
  // A selected booking may already be named in a natural request; strip ONLY
  // its exact ref or explicitly named customer, never arbitrary text/amounts.
  if (b) {
    const ref=bookingRef(b).toLowerCase();
    const escaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    v=v.replace(new RegExp('(?:^|\\s)'+escaped(ref)+'(?=\\s|$)','g'),' ').trim();
    if(b.customer) v=v.replace(new RegExp('(?:ของ)?(?:ลูกค้า|คุณ)\\s*'+escaped(b.customer.toLowerCase())+'(?=\\s|$)','g'),' ').trim();
  }
  v=v.replace(/^(?:ช่วย|ขอ)\s*/,'').replace(/^(?:บันทึกการชำระ(?:เงิน)?|บันทึกยอดชำระ)\s*/,'').replace(/\s*(?:ครับ|ค่ะ|คะ)$/,'').trim();
  const full=/^(?:ชำระครบ(?:แล้ว)?|จ่ายครบ(?:แล้ว)?|ครบ(?:แล้ว)?|paid in full|full)(?:\s*ครับ|\s*ค่ะ)?$/.test(v);
  if(full)return {mode:'full'};
  // Explicitly supplied negotiated quote and cumulative amount; no guessing.
  const both=/^(?:ยอดตกลง|ยอดสุทธิ|ราคา)\s*[:：]?\s*(฿?\s*[\d,.]+\s*(?:บาท)?)\s*(?:[;|,]\s*|\s+)(?:ยอด(?:ชำระ)?สะสม|ชำระสะสม|ชำระแล้วทั้งหมด|ชำระแล้ว)\s*[:：]?\s*(฿?\s*[\d,.]+\s*(?:บาท)?)\s*$/.exec(v);
  if(both)return {mode:'cumulative',amount:amount(both[2]),quote:amount(both[1])};
  const extra=/^(?:รับเงินเพิ่ม|รับเพิ่ม|ชำระเพิ่ม|จ่ายเพิ่ม|เพิ่ม|additional|add)\s*[:：]?\s*(.+)$/.exec(v);
  if(extra)return {mode:'additional',amount:amount(extra[1])};
  const cumulative=/^(?:ยอดชำระสะสม|ยอดสะสม|ชำระสะสม|ยอดชำระทั้งหมด|ยอดชำระรวม|ชำระทั้งหมด|ยอดรวมชำระ|cumulative|total)\s*[:：]?\s*(.+)$/.exec(v);
  if(cumulative)return {mode:'cumulative',amount:amount(cumulative[1])};
  if(mode==='additional'||mode==='cumulative')return {mode,amount:amount(v)};
  return null;
}
function paymentPatch(b,parsed){
  if(b.status==='Cancelled')fail('รายการนี้ยกเลิกแล้ว ไม่สามารถบันทึกการชำระ');
  const agreed=parsed.quote??b.quotedAmount;
  if(!knownAmount(agreed))fail('ยังไม่ทราบยอดสุทธิ ระบุ เช่น ยอดสุทธิ 500 ชำระแล้ว 200');
  let paid;
  if(parsed.mode==='full')paid=agreed;
  else if(parsed.mode==='additional'){
    if(!knownAmount(b.amountPaid))fail('ไม่ทราบยอดชำระก่อนหน้า จึงคำนวณยอดเพิ่มไม่ได้ กรุณาระบุยอดชำระสะสมที่ตรวจแล้ว');
    paid=Math.round((b.amountPaid+parsed.amount)*100)/100;
  }else paid=parsed.amount;
  if(paid>agreed)fail('ชำระแล้ว '+fmtMoney(paid)+' สูงกว่ายอดสุทธิ '+fmtMoney(agreed)+' กรุณาตรวจสอบ');
  const patch={amountPaid:paid};
  if(parsed.quote!==undefined&&parsed.quote!==b.quotedAmount)patch.quotedAmount=agreed;
  return {patch,agreed,paid,delta:knownAmount(b.amountPaid)?moneySubtract(paid,b.amountPaid):null};
}
const PAY_MODES=new Set(['additional','cumulative','full']);
export function createMutationWorkflows({store,state,now=()=>new Date(),scope,stage,reads=()=>Promise.all([store.listInventory(),store.listBookings()]),intakeModel,readFlows}={}){
  if(!store||!state||!scope||!stage)throw Error('Missing mutation dependencies');
  const executor=createMutationExecutor({store,now});
  const sessionFor=src=>state.getSession(scope(src));
  const openSession=(src,purpose,data={})=>{const session={purpose,nonce:randomBytes(8).toString('hex'),...data};state.setSession(scope(src),session);return session;};
  const stillActive=(src,session)=>!session||sessionFor(src)?.nonce===session.nonce;
  const requireActive=(src,session)=>{if(!stillActive(src,session))fail('คำขอนี้เปลี่ยนแล้ว กรุณาเลือกการจองใหม่');};
  const clearMatching=(src,token)=>{if(sessionFor(src)?.token===token)state.clearSession(scope(src));};
  const contextualButtons=(ref)=>[button('ดูการจอง','bookingdetails',ref),button('ยกเลิกร่าง','cancel-workflow')];
  const mutationSession=purpose=>['mutation-edit','mutation-payment','mutation-edit-price'].includes(purpose);
  const selected=(src,purpose,b,extra={})=>{
    const existing=sessionFor(src);
    const returnOrigin=extra.returnOrigin??(existing?.bookingId===b.id?existing.returnOrigin:undefined);
    return openSession(src,purpose,{ref:bookingRef(b),bookingId:b.id,fingerprint:bookingFingerprint(b),...extra,...(returnOrigin?{returnOrigin}:{})});
  };
  const returnContext=(src,b,origin)=>origin??(sessionFor(src)?.bookingId===b.id?sessionFor(src)?.returnOrigin:null);
  const detailAction=(label,src,b,origin)=>{const target=typeof b==='string'?b:(b.id||bookingRef(b));return readFlows?.detailAction?.(label,target,origin,src)??action(label,'bookingdetails',target);};
  const recoveryActions=(src,b,origin)=>[detailAction('ดูการจอง',src,b,origin),readFlows?.navigationBack?.(origin,src)??action('งานวันนี้','today')].filter(Boolean);
  const readBooking=async(ref)=>{const [inventory,bookings]=await reads();return {inventory,bookings,b:findBooking(ref,bookings)};};
  async function currentSelected(src,session,{withBookings=false}={}){
    requireActive(src,session);
    const [inventory,bookings,b]=await Promise.all([store.listInventory(),withBookings?store.listBookings():[],store.getBooking(session.bookingId)]);
    requireActive(src,session);
    if(!b||b.id!==session.bookingId||bookingFingerprint(b)!==session.fingerprint)fail('รายการจองเปลี่ยนแล้ว กรุณาเปิดการจองอีกครั้ง');
    return {inventory,bookings,b};
  }
  function editPrompt(src,b,inventory,structured=false,origin){
    if(!active(b))fail('แก้ไขได้เฉพาะรายการรอรับกล้องหรือกำลังเช่า');
    selected(src,'mutation-edit',b,{structured,returnOrigin:origin});
    return cards.draftCard({title:'แก้ไขการจอง',rows:[...bookingHeader(b,inventory),row('ยอดสุทธิ',fmtMoney(b.quotedAmount))],
      prompt:structured?editFormText(b):'พิมพ์สิ่งที่ต้องการแก้ได้เลย\nเช่น เลื่อนวันคืนเป็น 10 ม.ค., ใช้โปรนักเรียน, ราคา 500',
      actions:[action(structured?'แก้ด้วยข้อความ':'แก้แบบฟอร์ม',structured?'edit':'editform',b.id),detailAction('ดูการจอง',src,b,returnContext(src,b,origin)),action('ยกเลิกร่าง','cancel-workflow')]});
  }
  function paymentPrompt(src,b,inventory,mode=null,issue=null,origin){
    if(b.status==='Cancelled')fail('รายการนี้ยกเลิกแล้ว ไม่สามารถบันทึกการชำระ');
    const payment=derivePaymentState(b);
    const canAdd=payment.paid!==null&&payment.agreed!==null&&payment.outstanding>0;
    if(mode==='additional'&&!canAdd){mode=null;issue='รับเงินเพิ่มไม่ได้ กรุณาตรวจยอดสุทธิและยอดที่ชำระก่อน';}
    selected(src,'mutation-payment',b,{mode,returnOrigin:origin});
    const prompt=payment.agreed===null?'ระบุยอดสุทธิและยอดที่ชำระ เช่น ราคา 500 ชำระสะสม 200'
      :payment.paid===null?'กรุณาระบุยอดชำระสะสมที่ตรวจสอบแล้ว เช่น ยอดชำระสะสม 100 บาท'
      :mode==='additional'?'ส่งยอดเงินที่รับเพิ่ม เช่น 100 บาท'
      :mode==='cumulative'?'ส่งยอดชำระสะสมทั้งหมด เช่น 100 บาท'
      :canAdd?'ระบุยอดรับเพิ่ม หรือยอดชำระสะสมที่ตรวจสอบแล้ว':'ระบุยอดชำระสะสมที่ตรวจสอบแล้วเพื่อแก้ไข';
    const fullLabel=payment.outstanding>0&&('ชำระครบ ('+fmtMoney(payment.outstanding)+')').length<=20?'ชำระครบ ('+fmtMoney(payment.outstanding)+')':'ชำระครบแล้ว';
    const actions=[
      ...(payment.agreed!==null&&payment.status!=='Paid'?[action(fullLabel,'paymentmode',b.id+'|full')]:[]),
      ...(canAdd?[action('รับเงินเพิ่ม','paymentmode',b.id+'|additional')]:[]),
      ...(payment.agreed!==null?[action('ยอดชำระสะสม','paymentmode',b.id+'|cumulative')]:[]),
      detailAction('ดูการจอง',src,b,returnContext(src,b,origin)),action('ยกเลิกร่าง','cancel-workflow')];
    return cards.draftCard({title:'บันทึกการชำระเงิน',rows:[...bookingHeader(b,inventory),row('ยอดสุทธิ',fmtMoney(payment.agreed)),row('ชำระแล้ว',fmtMoney(payment.paid)),row('ค้างชำระ',fmtMoney(payment.outstanding)),row('สถานะการชำระ',payment.label)],prompt,warnings:issue?[issue]:[],actions});
  }
  async function stageEdit(src,b,fields,inventory,bookings,{session,oldToken,patch:preparedPatch,origin}={}){
    requireActive(src,session);
    const patch=preparedPatch??toPatch(fields,b,inventory,now());
    let plan=prepareEditPatch(b,patch,inventory,bookings,now());
    const returnOrigin=returnContext(src,b,origin);
    const op={kind:'edit',bookingId:b.id,...(returnOrigin?{returnOrigin}:{}),expectedFingerprint:bookingFingerprint(b),patch:plan.patch,...(plan.expectedRates?{expectedRates:plan.expectedRates}:{})};
    const options={confirmLabel:'ยืนยันแก้ไข',cancelLabel:'ยกเลิกร่าง',includeCustomerFields:true,usePostback:true,kind:'edit',changes:plan.changes,
      actions:pending=>[action('แก้ราคา','editprice',pending.token),detailAction('ดูการจอง',src,b,returnOrigin)]};
    const card=await stage(src,op,'แก้ไขการจอง',plan.rows,plan.warnings,oldToken??null,options);
    if(stillActive(src,session)&&session)state.clearSession(scope(src));
    return card;
  }
  async function naturalEdit(src,b,input,inventory,bookings,session,origin){
    let result=await planNaturalAmendment(input,{inventory,booking:b,now:now(),model:intakeModel});
    requireActive(src,session);
    if(result.issues?.length||!result.fields||!Object.keys(result.fields).length){
      const existingFields={
        camera:nameList(b.cameraIds,inventory),
        ...(b.startDate?{startDate:b.startDate}:{}),
        ...(b.endDate?{endDate:b.endDate}:{}),
        ...(b.pickupMethod?{pickupMethod:b.pickupMethod}:{}),
        ...(b.returnMethod?{returnMethod:b.returnMethod}:{}),
        ...(knownAmount(b.quotedAmount)?{quotedAmount:String(b.quotedAmount)}:{}),
        ...(b.pickupScheduledAt?{pickupScheduledAt:b.pickupScheduledAt}:{}),
        ...(b.returnScheduledAt?{returnScheduledAt:b.returnScheduledAt}:{}),
        ...(b.basePromo?{basePromo:b.basePromo}:{}),
        ...(b.reviewPromo?{reviewPromo:b.reviewPromo}:{}),
      };
      const extracted=await parseBookingIntake(input,{inventory,now:now(),model:intakeModel,existingFields});
      requireActive(src,session);
      if(extracted.fields&&Object.keys(extracted.fields).length&&!Object.keys(extracted.fieldIssues??{}).length){
        result={fields:extracted.fields,issues:[]};
      }else if(Object.keys(extracted.fieldIssues??{}).length){
        result={fields:{},issues:Object.values(extracted.fieldIssues)};
      }
    }
    if(result.issues?.length||!result.fields||!Object.keys(result.fields).length)return msg('⚠️ '+(result.issues?.join('\n')||'ยังไม่ทราบว่าต้องการแก้ไขอะไร')+'\nส่งข้อมูลแก้ไขได้เลย ยังไม่ได้บันทึก',[button('แก้แบบฟอร์ม','editform',b.id),...contextualButtons(b.id)]);
    // No model may approve a write: check the record and inventory again after interpretation.
    const fresh=await readBooking(b.id);requireActive(src,session);
    if(bookingFingerprint(b)!==bookingFingerprint(fresh.b))fail('รายการจองเปลี่ยนระหว่างตีความ กรุณาลองใหม่');
    return stageEdit(src,fresh.b,result.fields,fresh.inventory,fresh.bookings,{session,origin});
  }
  async function stagePayment(src,b,parsed,inventory,session,origin){
    requireActive(src,session);
    const result=paymentPatch(b,parsed);
    const previous=derivePaymentState(b), resulting=derivePaymentState({...b,...result.patch});
    const rows=[...bookingHeader(b,inventory),row('ยอดสุทธิ',result.patch.quotedAmount!==undefined?fmtMoney(b.quotedAmount)+' → '+fmtMoney(result.agreed):fmtMoney(result.agreed)),
      ...(result.delta!==null?[row(parsed.mode==='additional'?'รับเพิ่ม':result.delta>=0?'ปรับยอดขึ้น':'ปรับยอดลง',fmtMoney(Math.abs(result.delta)))]:[row('การบันทึก','ยอดชำระก่อนหน้าไม่ทราบ — บันทึกยอดสะสมใหม่')])];
    const changes=[{label:'ชำระสะสม',before:fmtMoney(previous.paid),after:fmtMoney(resulting.paid)},
      {label:'ค้างชำระ',before:fmtMoney(previous.outstanding),after:fmtMoney(resulting.outstanding)},
      {label:'สถานะการชำระ',before:previous.label,after:resulting.label}];
    const warnings=[];
    if(previous.status==='Exceptional'||previous.status==='Overpaid')warnings.unshift('ยอดเดิมผิดปกติ กรุณาตรวจหลักฐานการชำระก่อนแก้ไข');
    if(result.delta!==null&&result.delta<0)warnings.unshift('ยอดชำระสะสมลดลง ตรวจสอบว่าเป็นการแก้ข้อมูลจริง');
    const returnOrigin=returnContext(src,b,origin);
    const card=await stage(src,{kind:'payment',bookingId:b.id,...(returnOrigin?{returnOrigin}:{}),expectedFingerprint:bookingFingerprint(b),patch:result.patch},'บันทึกการชำระเงิน',rows,warnings,null,{confirmLabel:'ยืนยันบันทึก',cancelLabel:'ยกเลิกร่าง',includeCustomerFields:true,usePostback:true,kind:'payment',changes});
    if(session&&stillActive(src,session))state.clearSession(scope(src));
    return card;
  }
  async function handover(src,actionName,b,inventory,bookings,origin){
    const ref=bookingRef(b),returnOrigin=returnContext(src,b,origin),kind=actionName==='cancelbooking'?'cancel':actionName;
    const deny=(title,message,edit=false)=>cards.noticeCard({title,message,details:bookingHeader(b,inventory),kind:'error',actions:[
      ...(edit&&active(b)?[action('แก้ไขวันส่งมอบ','edit',b.id)]:[]),...recoveryActions(src,b,returnOrigin)]});
    if(kind==='pickup'){
      try{preflightPickup({current:b,inventory,bookings,now});}
      catch(e){return deny('ยังส่งมอบกล้องไม่ได้',b.status==='Pending'&&b.startDate&&b.startDate>bangkokDate(now())?'กำหนดส่งมอบ '+fmtDate(b.startDate)+' — หากต้องรับก่อนกำหนด กรุณาแก้ไขวันรับแล้วตรวจคิวใหม่':String(e?.message||'กรุณาตรวจตารางเช่า').slice(0,200),b.status==='Pending');}
    }
    if(kind==='return'&&b.status!=='Renting')return deny('ยังรับคืนกล้องไม่ได้','สถานะ '+(statuses[b.status]??'ไม่ทราบ'));
    if(kind==='cancel'&&b.status!=='Pending')return deny('ยกเลิกการจองไม่ได้','ยกเลิกได้เฉพาะรายการรอรับกล้อง');
    const next=kind==='pickup'?'Renting':kind==='return'?'Completed':'Cancelled';
    const title=kind==='pickup'?'ยืนยันส่งมอบกล้อง':kind==='return'?'ยืนยันรับคืนกล้อง':'ยืนยันยกเลิกการจอง';
    const payment=derivePaymentState(b);
    const paymentText=payment.outstanding>0?payment.label+' · ค้าง '+fmtMoney(payment.outstanding)
      :(payment.status==='Overpaid'||payment.status==='Exceptional')&&payment.overpayment!==null?payment.label+' '+fmtMoney(payment.overpayment)
      :payment.label;
    const paymentColor=payment.status==='Paid'?'#16794D':payment.status==='Overpaid'||payment.status==='Exceptional'?'#B32635':'#A35C08';
    const warning=kind==='pickup'
      ?(payment.outstanding>0?'เก็บยอดค้าง '+fmtMoney(payment.outstanding)+' และตรวจสภาพ/อุปกรณ์ก่อนส่งมอบ':payment.status==='Unknown'?'ยังไม่ทราบยอดชำระ · ตรวจยอดและอุปกรณ์ก่อนส่งมอบ':'ตรวจอุปกรณ์ สภาพกล้อง และยอดชำระก่อนส่งมอบ')
      :kind==='return'
      ?(payment.outstanding>0?'เก็บยอดค้าง '+fmtMoney(payment.outstanding)+' และตรวจสภาพ/อุปกรณ์ก่อนรับคืน':payment.status==='Unknown'?'ยังไม่ทราบยอดชำระ · ตรวจสภาพและยอดชำระก่อนรับคืน':'ตรวจสภาพและอุปกรณ์ก่อนรับคืน')
      :'การยกเลิกนี้ไม่คืนเงินอัตโนมัติ';
    return stage(src,{kind,bookingId:b.id,...(returnOrigin?{returnOrigin}:{}),expectedFingerprint:bookingFingerprint(b),patch:{}},title,[...bookingHeader(b,inventory),row('สถานะ',statuses[b.status]+' → '+statuses[next]),...(kind==='pickup'||kind==='return'?[row('เวลานัด',cards.formatDateTime(kind==='pickup'?b.pickupScheduledAt:b.returnScheduledAt)),row('วิธี'+(kind==='pickup'?'ส่งมอบ':'รับคืน'),methodDisplay(kind==='pickup'?b.pickupMethod:b.returnMethod,kind)),{label:'สถานะการชำระ',value:paymentText,color:paymentColor}]:[])],[warning],null,{confirmLabel:kind==='pickup'?'ยืนยันส่งมอบ':kind==='return'?'ยืนยันรับคืน':'ยืนยันยกเลิก',cancelLabel:'ยกเลิกร่าง',includeCustomerFields:true,usePostback:true,kind});
  }
  async function confirm(src,input,event){
    const token=input.trim();if(!/^[A-Za-z0-9_-]{1,256}$/.test(token))return msg('กรุณากดยืนยันจากร่างที่ต้องการ');
    let entry;try{
      const activeSession=sessionFor(src);
      if(activeSession?.token===token&&(activeSession.processing||activeSession.loading))return msg('กำลังแก้ไขร่างนี้ กรุณารอผลก่อนยืนยัน');
      entry=state.begin(scope(src),token);
    }catch{return msg('ยังไม่ได้บันทึก: ไม่สามารถล็อกร่างได้ กรุณาลองอีกครั้ง');}
    if(entry.status!=='executing'){
      if(entry.status!=='in_progress')clearMatching(src,token);
      const labels={done:'รายการนี้บันทึกแล้ว',in_progress:'กำลังบันทึกรายการนี้',uncertain:'ผลการบันทึกยังไม่แน่นอน กรุณาตรวจ Notion ก่อนทำซ้ำ',expired:'ร่างหมดอายุ กรุณาสร้างใหม่',cancelled:'ร่างนี้ถูกยกเลิกหรือไม่ผ่านการตรวจสอบ',missing:'ไม่พบร่างของคุณ กรุณาสร้างใหม่'};
      return msg(labels[entry.status]??'ไม่สามารถดำเนินการได้',entry.result?.code?[button('ดูการจอง','bookingdetails',entry.result.code)]:[button('ตารางเช่า','calendar')]);
    }
    let saved,snapshot=null;
    try{saved=await executor.execute(entry.operation,{onSnapshot:s=>{snapshot=s;}});}
    catch(error){
      const uncertain=error?.uncertain!==false;
      try{state.fail(scope(src),token,{uncertain,result:{ok:false}});clearMatching(src,token);}catch{}
      const recovery=entry.operation.bookingId?recoveryActions(src,entry.operation.bookingId,entry.operation.returnOrigin).map(a=>({type:'action',action:a})):[button('ตารางเช่า','calendar')];
      if(uncertain)return msg('ผลการบันทึกยังไม่แน่นอน กรุณาตรวจรายการใน Notion ก่อนสร้างร่างใหม่ ห้ามยืนยันซ้ำ',recovery);
      return msg('ไม่ได้บันทึก: '+String(error?.message||'ข้อมูลไม่ผ่านเงื่อนไข').slice(0,230)+'\nกรุณาตรวจข้อมูลและสร้างร่างใหม่',recovery);
    }
    const b=saved.booking,ref=bookingRef(b);
    try{state.finish(scope(src),token,{ok:true,code:ref});clearMatching(src,token);}
    catch{return msg('อาจบันทึกแล้ว แต่บันทึกสถานะยืนยันไม่สำเร็จ กรุณาตรวจ Notion ก่อนทำซ้ำ',[button('ดูการจอง','bookingdetails',ref)]);}
    // Reuse the fresh inventory snapshot from executor when available to cut redundant reads.
    // Results remain explicit if one optional display read fails. Never report a successful write as failed.
    let detail=snapshot?.booking??b,inventory=snapshot?.inventory??[];
    if(!inventory.length){
      try{const [list,current]=await Promise.all([store.listInventory(),store.getBooking(b.id)]);inventory=list;detail=current??detail;}catch{}
    }
    const title=({create:'บันทึกการจองแล้ว',edit:'แก้ไขการจองแล้ว',payment:'บันทึกการชำระแล้ว',pickup:'ส่งมอบกล้องแล้ว',return:'รับคืนกล้องแล้ว',cancel:'ยกเลิกการจองแล้ว'})[entry.operation.kind]??'บันทึกใน Notion แล้ว';
    const payState=derivePaymentState(detail);
    const payValue=payState.outstanding>0?payState.label+' · ค้าง '+fmtMoney(payState.outstanding):payState.label;
    const payColor=payState.status==='Paid'?'#16794D':payState.status==='Overpaid'||payState.status==='Exceptional'?'#B32635':'#A35C08';
    const rows=[...(inventory.length?bookingHeader({...detail,customer:detail.customer??entry.operation.draft?.customer},inventory):[row('ช่วงเช่า',fmtRange(detail.startDate,detail.endDate))]),row('สถานะ',statuses[detail.status]??'ไม่ระบุ'),row('ยอดสุทธิ',fmtMoney(detail.quotedAmount)),row('ชำระแล้ว',fmtMoney(detail.amountPaid)),{label:'สถานะการชำระ',value:payValue,color:payColor},row('รหัสการจอง',ref)];
    const next=recoveryActions(src,b,entry.operation.returnOrigin);
    if(detail.status!=='Cancelled'&&derivePaymentState(detail).status!=='Paid')next.push(action('บันทึกชำระ','payment',b.id));
    const today=bangkokDate(now());
    if(detail.status==='Pending'&&detail.startDate<=today&&today<=detail.endDate)next.push(action('ส่งมอบกล้อง','pickup',b.id));
    if(detail.status==='Renting')next.push(action('รับคืนกล้อง','return',b.id));
    if(entry.operation.kind==='create')next.push(action('จองใหม่','book'));
    const notionUrl=detail.notionUrl??notionPageUrl(detail.id);
    if(notionUrl)next.push(cards.uriAction('ดูใน Notion',notionUrl));
    return operationResultCard({title,rows,warning:saved.warning,includeCustomerFields:true,actions:next});
  }
  async function handle(command,event){
    const {action:actionName}=command,src=event.source,input=String(command.input??'').trim(),origin=command.readOrigin??event.returnOrigin;
    if(!mutationActions.has(actionName))return null;
    if(actionName==='confirm')return confirm(src,input,event);
    if(actionName==='canceldraft'){
      // Inspect first, then cancel atomically. Only an actual pending, scoped
      // operation can lead to a fresh detail read; stale/missing tokens don't
      // disclose a record or touch another workflow.
      const op=state.inspect(scope(src),input),result=state.cancel(scope(src),input);
      if(result.status!=='in_progress')clearMatching(src,input);
      if(result.status==='cancelled'&&op?.bookingId){
        if(readFlows?.handle){
          try{
            const card=await readFlows.handle({action:'bookingdetails',input:op.bookingId,returnTo:op.returnOrigin,notice:'ยกเลิกร่างแล้ว ยังไม่ได้บันทึก'},event);
            if(card)return card;
          }catch{}
        }
        return cards.noticeCard({title:'ยกเลิกร่างแล้ว',message:'ยังไม่ได้บันทึก',kind:'info',actions:recoveryActions(src,op.bookingId,op.returnOrigin)});
      }
      if(result.status==='cancelled'&&op?.returnOrigin&&readFlows?.restoreOrigin){try{const card=await readFlows.restoreOrigin(op.returnOrigin,event,'ยกเลิกร่างแล้ว · ไม่ได้บันทึก');if(card)return card;}catch{}}
      if(result.status==='cancelled')return cards.noticeCard({title:'ยกเลิกร่างแล้ว',message:'ยังไม่ได้บันทึก',kind:'info',actions:[readFlows?.navigationBack?.(op?.returnOrigin,src)??action('สร้างการจอง','book'),action('ตารางเช่า','calendar')]});
      return msg(result.status==='done'?'รายการนี้บันทึกไปแล้ว':result.status==='in_progress'?'กำลังบันทึก ไม่สามารถยกเลิกได้':result.status==='uncertain'?'ผลการบันทึกยังไม่แน่นอน กรุณาตรวจ Notion ก่อนทำซ้ำ':'ไม่สามารถยกเลิกร่างนี้ได้',result.result?.code?[button('ดูการจอง','bookingdetails',result.result.code)]:[button('กลับงานวันนี้','today')]);
    }
    if(!input)return null; // selection lists belong to the read workflow
    let selectedBooking;
    try{
      if(actionName==='editprice'){
        const op=state.inspect(scope(src),input);
        if(!op||op.kind!=='edit')return msg('ไม่พบร่างที่แก้ราคาได้ กรุณาสร้างร่างใหม่');
        const [b,inventory]=await Promise.all([store.getBooking(op.bookingId),store.listInventory()]);selectedBooking=b;
        if(!b||bookingFingerprint(b)!==op.expectedFingerprint)fail('รายการจองเปลี่ยนแล้ว กรุณาสร้างร่างใหม่');
        selected(src,'mutation-edit-price',b,{token:input,returnOrigin:op.returnOrigin});
        return cards.draftCard({title:'แก้ราคา',rows:[...bookingHeader({...b,...op.patch},inventory),row('ยอดสุทธิเดิม',fmtMoney(b.quotedAmount))],prompt:'พิมพ์ราคาใหม่ เช่น 500',actions:[action('ยกเลิก','canceldraft',input),action('ดูการจอง','bookingdetails',b.id)]});
      }
      if(actionName==='payment'||actionName==='paymentmode'){
        const parts=input.split('|').map(s=>s.trim());
        if(parts.length>3)fail('ระบุการจองและยอดชำระสะสมให้ชัดเจน');
        const {inventory,b}=await readBooking(parts[0]);selectedBooking=b;
        if(actionName==='paymentmode'){
          if(parts.length!==2||!PAY_MODES.has(parts[1]))fail('เลือกรูปแบบยอดชำระใหม่');
          if(parts[1]==='full')return await stagePayment(src,b,{mode:'full'},inventory,null,origin);
          return paymentPrompt(src,b,inventory,parts[1],null,origin);
        }
        if(parts.length===1)return paymentPrompt(src,b,inventory,null,null,origin);
        // Old shortcut explicitly means cumulative amount; natural expressions also accepted.
        let parsed;
        try{parsed={mode:'cumulative',amount:amount(parts[1]),...(parts[2]?{quote:amount(parts[2])}:{})};}
        catch{if(parts.length===2)parsed=parsePaymentInput(parts[1],null,b);else fail('ยอดชำระหรือยอดตกลงไม่ถูกต้อง');}
        if(!parsed)return paymentPrompt(src,b,inventory,null,null,origin);
        return await stagePayment(src,b,parsed,inventory,null,origin);
      }
      if(['edit','editform','amendment'].includes(actionName)){
        const match=actionName==='amendment'?/^(\S+)(?:\s+([\s\S]+))?$/.exec(input):/^(\S+)(?:\r?\n([\s\S]+))?$/.exec(input);
        if(!match)fail('กรุณาเลือกการจองจากตารางเช่า');
        const {inventory,bookings,b}=await readBooking(match[1]);selectedBooking=b;if(!active(b))fail('แก้ไขได้เฉพาะรายการรอรับหรือกำลังเช่า');
        if(!match[2])return editPrompt(src,b,inventory,actionName==='editform',origin);
        return await (looksStructured(match[2])?stageEdit(src,b,parseFields(match[2]),inventory,bookings,{origin}):naturalEdit(src,b,match[2],inventory,bookings,null,origin));
      }
      const {inventory,bookings,b}=await readBooking(input);selectedBooking=b;
      return await handover(src,actionName,b,inventory,bookings,origin);
    }catch(e){const actions=selectedBooking?recoveryActions(src,selectedBooking,returnContext(src,selectedBooking,origin)):[action('ตารางเช่า','calendar')];return cards.noticeCard({title:'ยังไม่ได้บันทึก',message:e instanceof InputError?e.message:'ยังดำเนินการไม่ได้ กรุณาลองใหม่หรือตรวจข้อมูลใน Notion',kind:'error',actions});}
  }
  async function handleIncoming(event){
    // Internal explicit activation marker, set by the root only after verified command routing.
    if(event.activated!==true)return null;
    const src=event.source,input=event.message?.text;
    if(typeof input!=='string'||!input.trim()||input.trim().startsWith('#'))return null;
    let session=sessionFor(src);if(!mutationSession(session?.purpose))return null;
    if(session.processing)return msg('กำลังตรวจสอบข้อมูล กรุณารอสักครู่');
    // Explicit commands/mentions bypass operations.mjs bare-cancel interception; keep behavior consistent.
    if(['ยกเลิก','cancel'].includes(input.trim().toLowerCase())){
      return msg('ใช้ #ยกเลิกร่าง หรือกดปุ่มยกเลิกร่างเพื่อยกเลิกรายการ',[session.token?action('ยกเลิกร่าง','canceldraft',session.token):action('ยกเลิกร่าง','cancel-workflow'),detailAction('ดูการจอง',src,session.bookingId,session.returnOrigin)]);
    }
    session={...session,processing:true};
    state.setSession(scope(src),session);
    let selectedSnapshot;
    try{
      const {inventory,bookings,b}=selectedSnapshot=await currentSelected(src,session,{withBookings:session.purpose==='mutation-edit-price'||session.purpose==='mutation-edit'&&looksStructured(input)});
      if(session.purpose==='mutation-payment'){
        const parsed=parsePaymentInput(input,session.mode,b);if(!parsed)return paymentPrompt(src,b,inventory,null,'กรุณาระบุว่าเป็นยอดรับเพิ่มหรือยอดสะสม',session.returnOrigin);
        return await stagePayment(src,b,parsed,inventory,session,session.returnOrigin);
      }
      if(session.purpose==='mutation-edit-price'){
        const old=state.inspect(scope(src),session.token);
        if(!old||old.kind!=='edit'||old.bookingId!==b.id||old.expectedFingerprint!==bookingFingerprint(b))fail('ร่างหมดอายุหรือเปลี่ยนแล้ว กรุณาสร้างใหม่');
        return await stageEdit(src,b,null,inventory,bookings,{session,oldToken:session.token,patch:{...old.patch,quotedAmount:amount(input)},origin:session.returnOrigin});
      }
      if(looksStructured(input))return await stageEdit(src,b,parseFields(input),inventory,bookings,{session,origin:session.returnOrigin});
      if(session.structured&&typeof intakeModel!=='function')fail('ใช้ชื่อช่อง: ค่า หรือแก้ด้วยข้อความเมื่อ AI พร้อมใช้งาน');
      return await naturalEdit(src,b,input,inventory,bookings,session,session.returnOrigin);
    }catch(e){
      if(e instanceof InputError){
        if(session.purpose==='mutation-payment'&&stillActive(src,session)&&!/รายการจองเปลี่ยน|ร่างหมดอายุ/.test(e.message)){
          if(selectedSnapshot){const {b,inventory}=selectedSnapshot;return paymentPrompt(src,b,inventory,session.mode,e.message,session.returnOrigin);}
        }
        if(!stillActive(src,session))return msg(e.message);
        const stale=/รายการจองเปลี่ยน|ร่างหมดอายุ/.test(e.message);if(stale)state.clearSession(scope(src));
        return msg(e.message+'\n'+(stale?'กรุณาเปิดการจองใหม่ ยังไม่ได้บันทึก':'ลองส่งข้อมูลใหม่ ยังไม่ได้บันทึก'),stale?recoveryActions(src,session.bookingId,session.returnOrigin).map(action=>({type:'action',action})):contextualButtons(session.bookingId??session.ref));
      }
      return msg('ยังอ่านหรือแก้ข้อมูลไม่สำเร็จ กรุณาส่งข้อความอีกครั้ง ยังไม่ได้บันทึก',contextualButtons(session.bookingId??session.ref));
    }finally{
      if(stillActive(src,session)&&sessionFor(src)?.processing)state.setSession(scope(src),{...session,processing:false});
    }
  }
  return {handle,handleIncoming};
}
