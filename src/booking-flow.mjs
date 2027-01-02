// Staff-scoped draft creation and incremental booking correction.
// Keep extraction, business validation, and confirmed database writes separate.
import {randomUUID,createHash} from 'node:crypto';
import {bangkokDate,normalizeDate} from './extraction.mjs';
import {parseBookingIntake,scanDateExpressions} from './booking-intake.mjs';
import {addDays,bookingRef,checkAvailability,dateRange,formatPromoSummary,quote,rateSnapshot,resolveCamera,termsSchedule} from './rental-domain.mjs';
import {confirmCard,draftCard,noticeCard,textMessage,quickAction,withQuick,postbackAction,formatDateRange,formatDate,formatTime,formatMethod,formatMoney} from './operation-cards.mjs';
import {FIELD_ALIASES as aliases,METHOD_MAP as methodMap,parseThaiMoney,normalizeScheduledTime,parseBasePromo,parseReviewPromo} from './booking-fields.mjs';

const labels=Object.freeze({
  customer:'ชื่อลูกค้า',camera:'กล้อง',startDate:'วันรับ',endDate:'วันคืน',
  pickupMethod:'วิธีรับ',returnMethod:'วิธีคืน',quotedAmount:'ราคา',
  customerContact:'ติดต่อ',address:'ที่อยู่/จุดรับ',returnLocation:'จุดคืน',
  pickupScheduledAt:'เวลานัดรับ',returnScheduledAt:'เวลานัดคืน',
  basePromo:'โปรโมชัน',reviewPromo:'โปรรีวิว (on-top)'
});
const required=['customer','camera','startDate','endDate','pickupMethod','returnMethod'];
const keys=Object.keys(labels);
const formText=[
  '🔖 ฟอร์มรายละเอียดการเช่ากล้อง',
  '˖ ࣪  รบกวนลูกค้ากรอกข้อมูลให้ครบถ้วน และตรวจสอบข้อมูลให้ถูกต้องก่อนส่งนะคะ ( ˆ͈̑꒳ˆ͈̑ )੭♡',
  '',
  'ชื่อ : ',
  'เบอร์โทร : ',
  'กล้อง : Canon Powershot A2300',
  'วันที่เช่า :  ',
  'รูปแบบการรับกล้อง : ',
  'วัน / เวลารับกล้อง : ',
  'ที่อยู่จัดส่ง / สถานที่นัดรับ : ',
  'รูปแบบการคืนร้าน : ',
  'วัน / เวลาส่งคืน :'
].join('\n');
const cancelButton=()=>postbackAction('ยกเลิกร่าง','cancel-workflow');
const sendExample=example=>example;
const suggestions=()=>[quickAction('แบบฟอร์มจอง','#แบบฟอร์มจอง'),cancelButton()];
const msg=(text,actions=[])=>withQuick(textMessage(text),actions);
const fail=message=>{throw Error(message);};
const has=(object,key)=>Object.hasOwn(object??{},key);
const present=value=>value!==undefined&&value!==null&&value!=='';
const inputDigest=input=>createHash('sha256').update(input.normalize('NFC').trim()).digest('hex');
const isBookingSession=session=>['booking-input','booking-draft'].includes(session?.purpose);
const reasonThai=reason=>String(reason).replace(/Pending\/Renting/g,'รอรับหรือกำลังเช่า').replace(/Renting/g,'กำลังเช่า').replace(/\s*\(Maintenance\/Broken\/Testing\)/g,'').replace(/\s*\(In Use\)/g,'').replace(/\s*\(Flawed\)/g,'');
const clampIssues=list=>[...new Set(list.filter(Boolean))].slice(0,12);
const compactFields=(fields={})=>Object.fromEntries(keys.filter(k=>present(fields[k])).map(k=>[k,fields[k]]));
function fieldText(value,max,label){
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))fail(label+' ไม่ถูกต้องหรือยาวเกินไป');
  return value.trim();
}
function price(value){
  return parseThaiMoney(value);
}
function method(value){
  const m=typeof value==='string'&&methodMap.get(value.trim().toLowerCase());
  if(!m)fail('วิธีรับ/คืนต้องระบุให้ชัด: รับเอง, Grab / LINE MAN / Flash หรือ EMS');return m;
}
function resolveDate(value,today,existingFields={},key){
  if(typeof value!=='string')fail('วันที่ไม่ชัดเจน');
  const date=normalizeDate(value.trim()), found=date?[date]:scanDateExpressions(value,today,{...existingFields,requestedFields:key?[key]:[],anchorExisting:true}).dates;
  if(found.length!==1)fail('วันที่ไม่ชัดเจน กรุณาระบุวันและเดือนให้ชัด');
  return found[0];
}
function scheduledTime(value,day,extraDay){
  return normalizeScheduledTime(value,day,{allowedDays:[day,extraDay].filter(Boolean)});
}
function cameraList(value,inventory){
  if(typeof value!=='string')fail('ระบุชื่อกล้องก่อน');
  const names=value.split('+').map(x=>x.trim()).filter(Boolean);
  if(!names.length||names.length>5)fail('ระบุกล้อง 1–5 ตัว ใช้ + คั่นหลายตัว');
  const cameras=names.map(name=>{
    const {match,candidates}=resolveCamera(name,inventory);
    if(!match)fail(candidates.length?'ชื่อกล้องไม่ชัดเจน: '+candidates.slice(0,5).map(c=>c.name).join(', '):'ไม่พบกล้องในคลัง กรุณาระบุชื่อรุ่นอีกครั้ง');
    return match;
  });
  if(new Set(cameras.map(c=>c.id)).size!==cameras.length)fail('กล้องซ้ำกันในรายการ');
  return cameras;
}
function fieldMap(input){
  const lines=input.split(/\r?\n|;/).filter(s=>s.trim());
  return lines.map(line=>{const m=/^\s*([^:：]+)[:：]\s*(.*?)\s*$/.exec(line);return m?{key:aliases.get(m[1].trim().toLowerCase()),value:m[2]}:null;});
}
const harmlessLine=/^(?:[-=–—_*•·\s]+|[-=–—_*•·\s]*(?:รายละเอียดการจอง|สรุปการจอง|ข้อมูลการจอง|แบบฟอร์มจอง|จองกล้อง|ขอจอง(?:กล้อง)?|สวัสดี(?:ครับ|ค่ะ|คะ|นะคะ|นะครับ)?|ขอบคุณ(?:ครับ|ค่ะ|คะ|นะคะ|นะครับ)?|รบกวน(?:ด้วย)?(?:ครับ|ค่ะ|คะ)?)[-—–=_*•·\s]*)$/u;
function structured(input){
  if(typeof input!=='string'||input.length>2000)return false;
  const lines=fieldMap(input),raw=input.split(/\r?\n|;/).filter(s=>s.trim());
  if(!lines.length)return false;
  if(lines.every(x=>x?.key))return true;
  const labelledCount=lines.filter(x=>x?.key).length;
  return labelledCount>=3&&lines.every((x,i)=>x?.key||harmlessLine.test(raw[i].trim()));
}
function parseStructured(input){
  const fields={},fieldIssues={},seen=new Set(),issues=[];
  const raw=input.split(/\r?\n|;/).filter(s=>s.trim());
  const mapped=fieldMap(input);
  for(let i=0;i<mapped.length;i++){
    const line=mapped[i];
    if(!line?.key){
      if(harmlessLine.test(raw[i].trim()))continue;
      issues.push('ใช้ชื่อช่องตามแบบฟอร์มต่อบรรทัด');continue;
    }
    if(seen.has(line.key)){delete fields[line.key];fieldIssues[line.key]=[labels[line.key]+': พบช่องซ้ำ กรุณาระบุเพียงครั้งเดียว'];continue;}
    seen.add(line.key);
    if(line.value.trim())fields[line.key]=line.value.trim();
  }
  return {fields,fieldIssues,issues,warnings:[],usedModel:false};
}
function sourceIssues(parsed){
  const fields={};
  const prefixes={
    customerContact:['customerContact','ติดต่อ','เบอร์โทร'],customer:['customer','ชื่อลูกค้า','ลูกค้า','ชื่อ'],
    camera:['camera','กล้อง'],startDate:['startDate','วันรับ','วันเริ่มเช่า'],endDate:['endDate','วันคืน'],
    pickupMethod:['pickupMethod','วิธีรับ'],returnMethod:['returnMethod','วิธีคืน'],quotedAmount:['quotedAmount','ราคา','ยอดตกลง'],
    pickupScheduledAt:['pickupScheduledAt','เวลานัดรับ'],returnScheduledAt:['returnScheduledAt','เวลานัดคืน'],
    address:['address','ที่อยู่','จุดรับ/ที่อยู่'],returnLocation:['returnLocation','สถานที่คืน','จุดคืน'],range:['range','ช่วงเช่า']
  };
  const canonical=(key,value)=>{
    const str=String(value),prefix=(prefixes[key]??[]).find(p=>str.startsWith(p+':'));
    return (labels[key]??'ช่วงเช่า')+': '+(prefix?str.slice(prefix.length+1).trim():str);
  };
  for(const [k,v] of Object.entries(parsed.fieldIssues??{}))if(keys.includes(k)||k==='range')fields[k]=(Array.isArray(v)?v:[v]).map(x=>canonical(k,x));
  const generic=[];
  // Parsers expose structured field issues as well as user-visible messages.
  // Normalize both to a single label/message to avoid repeating an ambiguity.
  for(const issue of parsed.issues??[]){
    const match=Object.entries(prefixes).find(([,names])=>names.some(p=>String(issue).startsWith(p+':')));
    if(match){
      const key=match[0],value=canonical(key,issue);
      if(!(fields[key]??[]).includes(value))(fields[key]??=[]).push(value);
    }else if(!Object.values(fields).flat().some(v=>v===issue||v.endsWith(': '+issue)))generic.push(issue);
  }
  return {fields,generic};
}
function normalizeSeed(seed={}){
  const fields=compactFields(seed);
  let durationDays=Number(seed.durationDays);
  if(!Number.isSafeInteger(durationDays)||durationDays<1||durationDays>3660)durationDays=null;
  const estimate=Number(seed.estimatedAmount);
  const seedEstimate=present(seed.estimatedAmount)&&Number.isFinite(estimate)&&estimate>=0&&estimate<=1000000?estimate:null;
  const returnOrigin=seed.returnTo&&typeof seed.returnTo==='object'&&!Array.isArray(seed.returnTo)?structuredClone(seed.returnTo):undefined;
  return {fields,durationDays,seedEstimate,returnOrigin};
}
function draftFields(op,inventory){
  const draft=op.draft;
  const camera=draft.cameraIds?.map(id=>inventory.find(c=>c.id===id)?.name).filter(Boolean);
  return {
    ...compactFields(draft),
    ...(camera?.length===draft.cameraIds?.length?{camera:camera.join(' + ')}:{}),
    ...(op.explicitQuote===false?{quotedAmount:undefined}:{})
  };
}
function matchesRef(ref,bookings){
  return bookings.some(b=>{try{return bookingRef(b).toLowerCase()===String(ref).toLowerCase();}catch{return false;}});
}

/** Every value in normalized fields was validated individually. Invalid or
 * unavailable ranges never generate a confirmable draft, but other fields can
 * survive an incremental correction. */
function validate(fields,inventory,bookings,current,durationDays,anchorFields={}){
  const normalized={},issues=[],invalid={},missing=[];
  const today=bangkokDate(current);
  let cameras,estimate,range,availability=[];
  const attempt=(key,fn)=>{
    if(!present(fields[key])){if(required.includes(key))missing.push(key);return undefined;}
    try{const v=fn(fields[key]);normalized[key]=key==='camera'?v.map(c=>c.name).join(' + '):v;return v;}
    catch(e){(invalid[key]??=[]).push(labels[key]+': '+(e.message||'ข้อมูลไม่ถูกต้อง'));return undefined;}
  };
  attempt('customer',v=>fieldText(v,100,labels.customer));
  cameras=attempt('camera',v=>cameraList(v,inventory));
  // A selected duration is a convenience, not a competing business rule.
  // Derive one date only if the other was provided and the missing date was not
  // explicitly invalid. Once both dates are known, staff can change either.
  let start=attempt('startDate',v=>resolveDate(v,today,anchorFields,'startDate')),end=attempt('endDate',v=>resolveDate(v,today,anchorFields,'endDate'));
  if(durationDays&&start&&!present(fields.endDate)&&!invalid.endDate){
    try{end=addDays(start,durationDays-1);normalized.endDate=end;missing.splice(missing.indexOf('endDate'),1);}catch{}
  }else if(durationDays&&end&&!present(fields.startDate)&&!invalid.startDate){
    try{start=addDays(end,1-durationDays);normalized.startDate=start;missing.splice(missing.indexOf('startDate'),1);}catch{}
  }
  if(start&&start<today)(invalid.startDate??=[]).push('วันรับ: วันเริ่มเช่าในอดีต กรุณาแก้ไขวันที่');
  if(start&&end){try{range=dateRange(start,end);}catch(e){issues.push(e.message);}}
  attempt('pickupMethod',method);attempt('returnMethod',method);
  attempt('quotedAmount',price);
  attempt('customerContact',v=>fieldText(v,150,labels.customerContact));
  attempt('address',v=>fieldText(v,400,labels.address));
  attempt('returnLocation',v=>fieldText(v,400,labels.returnLocation));
  attempt('pickupScheduledAt',v=>scheduledTime(v,start,start?addDays(start,-1):null));
  attempt('returnScheduledAt',v=>scheduledTime(v,end,end?addDays(end,1):null));
  attempt('basePromo',v=>{const p=parseBasePromo(v);if(p===undefined)throw Error('รองรับ โปรนักเรียน 10% หรือ โปรปัจฉิม 20%');return p;});
  attempt('reviewPromo',v=>{const p=parseReviewPromo(v);if(p===undefined)throw Error('รองรับ รีวิว Story 10% หรือ รีวิว Post 20%');return p;});
  if(cameras?.length&&range&&start>=today){
    availability=cameras.map(camera=>checkAvailability({camera,startDate:start,endDate:end,bookings,referenceDate:today}));
    for(let i=0;i<availability.length;i++)if(!availability[i].available){
      issues.push(...availability[i].reasons.map(reason=>cameras[i].name+': '+reasonThai(reason)));
      for(const conflict of availability[i].conflicts.slice(0,3))
        if(conflict.startDate&&conflict.endDate)issues.push('ช่วงที่จองแล้ว: '+formatDateRange(conflict.startDate,conflict.endDate));
    }
    try{estimate=quote({cameras,startDate:start,endDate:end,basePromo:normalized.basePromo??null,reviewPromo:normalized.reviewPromo??null});}
    catch(e){issues.push('ราคาเช่า: '+(e.message||'ยังคำนวณไม่ได้'));}
  }
  return {normalized,invalid,missing,cameras,start,end,range,estimate,availability,issues};
}
function missingLabel(k){return labels[k]??k;}

function compactSummary(fields={},estimate=null,duration=null){
  const dates=fields.startDate&&fields.endDate?formatDateRange(fields.startDate,fields.endDate,{duration:true}):
    fields.startDate?'รับ '+formatDate(fields.startDate):fields.endDate?'คืน '+formatDate(fields.endDate):duration?duration+' วัน':null;
  return [
    [fields.camera,dates].filter(Boolean).join(' · '),
    [fields.customer,present(fields.quotedAmount)?'ยอดสุทธิ '+formatMoney(fields.quotedAmount):estimate!=null?'ยอดสุทธิ '+formatMoney(estimate):null].filter(Boolean).join(' · '),
    [fields.pickupMethod?'รับ: '+formatMethod(fields.pickupMethod,'pickup'):null,
    fields.returnMethod?'คืน: '+formatMethod(fields.returnMethod,'return'):null].filter(Boolean).join(' · ')
  ].filter(Boolean);
}
function choiceItems(key,{inventory=[],fields={},estimate=null,today,notes=[]}={}){
  const choice=(label,value)=>({label,value});
  if(key==='pickupMethod'||key==='returnMethod'){
    const base=[choice(key==='pickupMethod'?'รับเอง':'คืนเอง','In person pickup'),choice('LM / Grab / Flash','LM / Grab / Flash'),choice('EMS','EMS')];
    if(key==='returnMethod'&&fields.pickupMethod){
      const match=base.find(c=>c.value===fields.pickupMethod);
      const shortName=fields.pickupMethod==='In person pickup'?'รับเอง':fields.pickupMethod==='LM / Grab / Flash'?'LM/Grab/Flash':'EMS';
      if(match)return [choice('เหมือนรับ ('+shortName+')',match.value),...base.filter(c=>c!==match)];
    }
    return base;
  }
  if(key==='camera'){
    return inventory.filter(c=>c.id&&typeof c.name==='string').sort((a,b)=>Number(notes.some(note=>String(note).includes(b.name)))-Number(notes.some(note=>String(note).includes(a.name)))).slice(0,10).map(c=>choice(c.name,c.name));
  }
  if(key==='startDate'||key==='endDate'){
    const dates=[today,addDays(today,1),key==='endDate'?fields.startDate:null,key==='startDate'?fields.endDate:null].filter(Boolean);
    return [...new Set(dates)].filter(date=>date>=today&&(key!=='endDate'||!fields.startDate||date>=fields.startDate)&&(key!=='startDate'||!fields.endDate||date<=fields.endDate)).map(date=>choice(date===today?'วันนี้':date===addDays(today,1)?'พรุ่งนี้':formatDate(date),date));
  }
  if(key==='quotedAmount'&&estimate!=null)return [choice('ใช้ราคา '+formatMoney(estimate),String(estimate))];
  return [];
}
function clarificationPrompt(session,{inventory=[],estimate=null,notes=[],today,initial=false}={}){
  const fields=session.fields??{},requested=session.requestedFields??[];
  const target=session.conflict&&requested.includes('camera')?'camera':requested.find(k=>['pickupMethod','returnMethod','camera','startDate','endDate','quotedAmount'].includes(k));
  const chosen=target?choiceItems(target,{fields,estimate,today,inventory,notes}):[];
  session.choices=target&&chosen.length?{field:target,items:chosen}:null;
  const summary=compactSummary(fields,estimate??session.seedEstimate,session.durationDays);
  const unresolved=requested.filter(k=>!present(fields[k])||session.fieldIssues?.[k]);
  const missing=unresolved.length?'ขอข้อมูลเพิ่มเติม: '+unresolved.map(missingLabel).join(', '):session.conflict?'เปลี่ยนช่วงเช่าหรือเลือกกล้องอื่นเพื่อแก้คิวชน':requested.length?'กรุณาตรวจสอบ: '+requested.map(missingLabel).join(', '):'กรุณาตรวจข้อมูลการจอง';
  const instruction=target==='pickupMethod'?'ลูกค้าจะรับกล้องด้วยวิธีใด?':target==='returnMethod'?'ลูกค้าจะคืนกล้องด้วยวิธีใด?':target==='camera'?'เลือกกล้อง หรือพิมพ์ชื่อรุ่น (หลายตัวใช้ + คั่น)':target==='startDate'?'ระบุวันรับกล้อง':target==='endDate'?'ระบุวันคืนกล้อง':target==='quotedAmount'?'ระบุราคาที่ตกลง หรือเลือกราคาที่คำนวณได้':null;
  const actions=chosen.map((item,index)=>postbackAction(item.label,'booking-choice',session.nonce+'|'+target+'|'+index));
  const examples={customer:'ลูกค้า: สมชาย',camera:'กล้อง: Instax Mini 12',startDate:'วันรับ: 8 ม.ค.',endDate:'วันคืน: 9 ม.ค.',pickupMethod:'วิธีรับ: นัดรับ',returnMethod:'วิธีคืน: EMS',quotedAmount:'ราคา: 500',pickupScheduledAt:'เวลานัดรับ: 14:00',returnScheduledAt:'เวลานัดคืน: 16:30',address:'ที่อยู่: จุดนัดรับ',returnLocation:'สถานที่คืน: จุดนัดคืน',customerContact:'ติดต่อ: เบอร์ติดต่อ'};
  const example=examples[unresolved[0]??target]??'วันคืน: 9 ม.ค.';
  const guidance=(actions.length?'เลือกปุ่ม หรือส่ง: ':'ส่ง: ')+sendExample(example);
  return draftCard({
    summary,
    prompt:[missing,instruction].filter(Boolean).join('\n'),
    issueDetails:notes,
    optionalText:[initial?'วางข้อความการจองจากลูกค้าได้เลย':null,guidance].filter(Boolean).join('\n'),
    quick:[...actions,...(actions.length&&(!initial||actions.length>2)?[cancelButton()]:suggestions())]
  });
}

function receiptRows(draft,inventory,estimate,range,explicitQuote=true){
  return [
    {label:'กล้อง',value:draft.cameraIds.map(id=>inventory.find(c=>c.id===id)?.name??'ไม่พบกล้อง').join(' + ')},
    {label:'ลูกค้า',value:draft.customer},{label:'ช่วงเช่า',value:formatDateRange(draft.startDate,draft.endDate,{duration:true})},
    {label:'วิธีรับ',value:formatMethod(draft.pickupMethod,'pickup')},{label:'วิธีคืน',value:formatMethod(draft.returnMethod,'return')},
    ...(draft.pickupScheduledAt?[{label:'เวลานัดรับ',value:formatDate(draft.pickupScheduledAt.slice(0,10))+' '+formatTime(draft.pickupScheduledAt)+' น.'}]:[]),
    ...(draft.returnScheduledAt?[{label:'เวลานัดคืน',value:formatDate(draft.returnScheduledAt.slice(0,10))+' '+formatTime(draft.returnScheduledAt)+' น.'}]:[]),
    ...(()=>{try{const t=termsSchedule({startDate:draft.startDate,endDate:draft.endDate});return [{label:'กำหนดคืน/ส่งขนส่ง',value:formatDate(t.returnDueDate)+' (วันถัดไป)'},{label:'เลื่อนวันได้ถึง',value:formatDate(t.rescheduleDeadline)},{label:'มัดจำตามเงื่อนไข',value:formatMoney(t.depositAmount)+' (คืนหลังตรวจกล้อง)'}];}catch{return [];}})(),
    ...(formatPromoSummary(draft.basePromo,draft.reviewPromo)?[{label:'โปรโมชัน',value:formatPromoSummary(draft.basePromo,draft.reviewPromo)}]:[]),
    ...(estimate.discountAmount>0?[{label:'ส่วนลดโปรโมชัน (ลดต่อยอด)',value:'-'+formatMoney(estimate.discountAmount)}]:[]),
    ...(explicitQuote&&draft.quotedAmount!==estimate.total?[{label:'ราคาตามเรท'+(estimate.lines?.some(l=>l.tier&&l.tier!=='base')?' ('+estimate.lines.find(l=>l.tier&&l.tier!=='base').tier+' วัน)':''),value:formatMoney(estimate.total)}]:[]),{label:'ยอดสุทธิ',value:formatMoney(draft.quotedAmount)},
    ...(draft.customerContact?[{label:'ติดต่อ',value:draft.customerContact}]:[]),...(draft.address?[{label:'ที่อยู่/จุดรับ',value:draft.address}]:[]),...(draft.returnLocation?[{label:'จุดคืน',value:draft.returnLocation}]:[]),
    {label:'รหัสการจอง',value:draft.ref}
  ];
}

export function createBookingFlow({reads,store,state,now=()=>new Date(),refFactory,intakeModel,scope}={}){
  if(!state||typeof scope!=='function'||typeof refFactory!=='function')throw new Error('Missing booking workflow dependencies');
  const read=reads??(()=>Promise.all([store.listInventory(),store.listBookings()]));
  const currentSession=src=>state.getSession(scope(src));
  const set=(src,data)=>state.setSession(scope(src),data);
  function start(src,{seed={},structured:showForm=false}={}){
    const id=scope(src),prior=currentSession(src),provided=normalizeSeed(seed);
    if(!showForm&&isBookingSession(prior)&&!Object.keys(seed).length)return resume(src);
    // Opening the structured fallback should not discard the current partial
    // workflow or previously extracted fields. A new book/context starts fresh.
    const session=showForm&&isBookingSession(prior)&&!prior.loading
      ?{...prior,purpose:'booking-input',nonce:randomUUID(),structured:true}
      :{purpose:'booking-input',nonce:randomUUID(),fields:provided.fields,durationDays:provided.durationDays,seedEstimate:provided.seedEstimate,...(provided.returnOrigin?{returnOrigin:provided.returnOrigin}:{}),fieldIssues:{},requestedFields:[],structured:showForm};
    // A structured booking form must not inherit an unrelated edit/payment
    // confirmation token from another workflow. The spread above retains
    // the token only when the prior session is actually a booking session.
    const seeded=Object.keys(provided.fields).length>0||provided.durationDays!==null;
    if(seeded&&!(showForm&&isBookingSession(prior)&&!prior.loading)){
      session.requestedFields=required.filter(k=>!present(session.fields[k]));
      // Carry a quote duration without requesting a redundant second date.
      if(session.durationDays){
        if(!session.fields.endDate)session.requestedFields=session.requestedFields.filter(k=>k!=='endDate');
        else if(!session.fields.startDate)session.requestedFields=session.requestedFields.filter(k=>k!=='startDate');
      }
    }
    if(!showForm&&isBookingSession(prior)&&prior.token)state.cancel(id,prior.token);
    set(src,session);
    if(showForm){
      const requested=(session.requestedFields??[]).filter(k=>keys.includes(k));
      const formLabel=k=>k==='customer'?'ลูกค้า':k==='address'?'ที่อยู่':k==='returnLocation'?'สถานที่คืน':labels[k];
      const filledKeys=keys.filter(k=>present(session.fields?.[k])&&!requested.includes(k));
      const optionalKeys=keys.filter(k=>!required.includes(k)&&!requested.includes(k)&&!present(session.fields?.[k]));
      const headerNote=filledKeys.length?'ข้อมูลที่มีแล้ว: '+filledKeys.map(k=>formLabel(k)+' = '+session.fields[k]).join(' · ')+'\n':'';
      if(!requested.length&&!headerNote)return msg(formText,[cancelButton(),quickAction('เมนู','#เมนู')]);
      const fieldLines=requested.length
        ?[...requested.map(k=>formLabel(k)+': '),...(optionalKeys.length?['', 'ช่องเพิ่มเติม (ถ้ามี):', ...optionalKeys.map(k=>formLabel(k)+': ')]:[])].join('\n')
        :formText;
      return msg('คัดลอกแบบฟอร์ม กรอกเฉพาะข้อมูลที่ต้องการเพิ่มหรือแก้ไข แล้วส่งได้เลย\n'+headerNote+'\n'+fieldLines,[cancelButton(),quickAction('เมนู','#เมนู')]);
    }
    if(seeded&&session.requestedFields.length){
      const response=clarificationPrompt(session,{estimate:session.seedEstimate,today:bangkokDate(now()),notes:isBookingSession(prior)?['เริ่มร่างใหม่แทนร่างก่อนหน้า']:[],initial:true});
      set(src,session);
      return response;
    }
    return draftCard({
      title:'จองกล้อง',
      subtitle:'วางข้อความจากลูกค้า หรือเปิดแบบฟอร์มด้านล่าง',
      summary:['ตัวอย่าง: เช่า Instax Mini 12 วันที่ 8–9 ม.ค. ลูกค้าแพรว รับเอง คืน Grab'],
      prompt:'พิมพ์หรือวางข้อความการจองในแชทนี้ได้เลย',
      actions:[quickAction('แบบฟอร์มจอง','#แบบฟอร์มจอง').action,cancelButton()],
      quick:[quickAction('เช็กกล้องว่าง','#เช็กกล้องว่าง'),cancelButton()],
      primary:false
    });
  }
  async function edit(src,token,input=''){
    const id=scope(src),existing=state.inspect(id,token);
    if(!existing||existing.kind!=='create')return msg('ไม่พบร่างที่แก้ไขได้หรือร่างหมดอายุ กรุณาจองใหม่',[quickAction('จองกล้อง','#จองกล้อง')]);
    const old=currentSession(src);
    if(old?.token===token&&(old.processing||old.loading))return msg('กำลังแก้ไขร่างนี้ กรุณารอสักครู่');
    let session;
    if(isBookingSession(old)&&old.token===token)session={...old,purpose:'booking-draft',structured:false,nonce:randomUUID(),explicitEdit:true};
    else{
      const nonce=randomUUID();
      set(src,{purpose:'booking-draft',nonce,token,fields:{},fieldIssues:{},requestedFields:[],loading:true,...(existing.returnOrigin?{returnOrigin:existing.returnOrigin}:{})});
      let inventory;
      try { [inventory]=await read(); }catch{
        if(currentSession(src)?.nonce===nonce){state.clearSession(id);return msg('ยังอ่านข้อมูลจาก Notion ไม่ได้ กรุณาลองใหม่',[postbackAction('แก้ไขร่าง','editdraft',token)]);}
        return null;
      }
      if(currentSession(src)?.nonce!==nonce)return null;
      if(!state.inspect(id,token)){state.clearSession(id);return msg('ร่างเปลี่ยนแล้ว กรุณาเริ่มใหม่');}
      session={purpose:'booking-draft',nonce:randomUUID(),fields:compactFields(draftFields(existing,inventory)),fieldIssues:{},requestedFields:[],token,ref:existing.draft.ref,structured:false,explicitEdit:true,...(existing.returnOrigin?{returnOrigin:existing.returnOrigin}:{})};
    }
    set(src,session);
    if(!input.trim())return msg('แก้ไขร่างการจอง\nส่งเฉพาะสิ่งที่เปลี่ยน เช่น '+sendExample('วันคืน: 10 ม.ค.')+'\nหรือ '+sendExample('วิธีคืน: EMS'),suggestions());
    return submit(src,input,{session,oldToken:token});
  }
  function cancel(src,session=currentSession(src)){
    if(isBookingSession(session)){
      if(session.token)state.cancel(scope(src),session.token);
      state.clearSession(scope(src));
    }
    return msg('ยกเลิกการจองที่กำลังจัดทำแล้ว');
  }
  async function submit(src,input,{session,oldToken,chosenField}={}){
    if(typeof input!=='string'||!input.trim())return start(src);
    if(input.length>2000)return msg('ข้อความยาวเกิน 2,000 ตัวอักษร กรุณาแบ่งข้อมูลและส่งอีกครั้ง',suggestions());
    const id=scope(src);
    if(session&&!isBookingSession(session))session=undefined;
    if(session?.token&&!state.inspect(id,session.token)){
      state.clearSession(id);
      return msg('ร่างนี้เปลี่ยนสถานะหรือหมดอายุแล้ว กรุณาจองใหม่',[quickAction('จองกล้อง','#จองกล้อง')]);
    }
    if(!session)session={purpose:'booking-input',fields:{},fieldIssues:{},requestedFields:[]};
    const digest=inputDigest(input);
    if(session.token&&session.lastInputDigest===digest)return null;
    const nonce=randomUUID(),before={...session.fields},token=oldToken??session.token;
    const processing={...session,nonce,processing:true};
    set(src,processing);
    const stillCurrent=()=>currentSession(src)?.nonce===nonce;
    const finishProcessing=()=>{if(!stillCurrent())return false;set(src,{...processing,processing:false});return true;};
    try {
    let inventory,bookings;
    try{[inventory,bookings]=await read();}
    catch{
      return finishProcessing()?msg('ยังอ่านข้อมูลจาก Notion ไม่ได้ ข้อมูลที่กรอกไว้ยังอยู่ ส่งอีกครั้งได้เลย',suggestions()):null;
    }
    if(!stillCurrent())return null;
    let parsed;
    try{
      // Structured input already identifies fields; validate those values locally.
      // Free-form booking prose alone requires semantic extraction.
      if(chosenField)parsed={fields:{[chosenField.key]:chosenField.value},fieldIssues:{},issues:[],warnings:[],usedModel:false};
      else if(structured(input))parsed=parseStructured(input);
      else{
        parsed=await parseBookingIntake(input,{inventory,now:now(),model:intakeModel,existingFields:compactFields(before),requestedFields:session.requestedFields??[]});
        if(!parsed.usedModel&&!parsed.handledLocally&&structured(input))parsed=parseStructured(input);
      }
    }catch{
      if(!finishProcessing())return null;
      return msg('ตอนนี้ยังอ่านข้อความอัตโนมัติไม่ได้ ข้อมูลเดิมยังอยู่ ลองส่งข้อความอีกครั้ง หรือใช้แบบฟอร์มจอง',suggestions());
    }
    if(!stillCurrent())return null;
    const changes=compactFields(parsed.fields),issues=sourceIssues(parsed);
    const changed=Object.keys(changes);
    const ambiguous=Object.keys(issues.fields).length>0;
    if(!changed.length&&!ambiguous){
      // This route is reached only after explicit activation in operations.
      // An unrecognized intentional correction should explain recovery without
      // invalidating a still-confirmable draft.
      if(!finishProcessing())return null;
      if(token)return msg('ยังไม่พบข้อมูลที่ต้องแก้ไข ร่างเดิมยังอยู่\nลอง '+sendExample('วันคืน: 10 ม.ค.'),[postbackAction('ดูร่างเดิม','booking-resume'),cancelButton()]);
      return msg((parsed.usedModel?'ยังอ่านข้อมูลเพิ่มเติมไม่ได้':'ตอนนี้ยังอ่านข้อมูลอัตโนมัติไม่ได้')+' ข้อมูลเดิมยังอยู่ '+((session.requestedFields??[]).length?'กรุณาระบุ '+session.requestedFields.map(missingLabel).join(', '):'ส่งข้อมูลจองอีกครั้งหรือใช้แบบฟอร์ม')+'',suggestions());
    }
    const merged={...before,...changes};
    // Once date changes, a previous scheduled handover on the wrong date
    // cannot remain silently attached. Clear old appointment only, not its
    // location/method; staff can supply a new one separately.
    const appointmentWarnings=[];
    for(const [dateKey,timeKey] of [['startDate','pickupScheduledAt'],['endDate','returnScheduledAt']]){
      if(has(changes,dateKey)&&changes[dateKey]!==before[dateKey]&&!has(changes,timeKey)&&merged[timeKey]&&merged[timeKey].slice(0,10)!==changes[dateKey]){
        delete merged[timeKey];appointmentWarnings.push('วันที่เปลี่ยน: กรุณาระบุเวลานัดใหม่ถ้าทราบ');
      }
    }
    const result=validate(merged,inventory,bookings,now(),session.durationDays,before);
    // Only clear ambiguity once the specific field was corrected. Otherwise
    // an unrelated follow-up could revive a draft with a previously disputed
    // value. Business validation itself is recalculated on every message.
    const unresolved={...(session.fieldIssues??{})};
    for(const key of changed)delete unresolved[key];
    if(changed.some(k=>k==='startDate'||k==='endDate'))delete unresolved.range;
    for(const [k,v] of Object.entries(issues.fields))unresolved[k]=v;
    for(const [k,v] of Object.entries(result.invalid))unresolved[k]=v;
    const requested=[...new Set([...result.missing,...Object.keys(unresolved).flatMap(k=>k==='range'?['startDate','endDate']:[k])])];
    if(result.availability.some(a=>!a.available))requested.push('startDate','endDate','camera');
    if(result.start&&result.end&&!result.range){requested.push('startDate','endDate');}
    const sourceWarning=(parsed.warnings??[]).filter(w=>!/AI อ่านข้อความแล้ว/.test(w));
    const validationIssues=clampIssues([...Object.values(unresolved).flat(),...issues.generic,...result.issues]);
    const cannotStage=validationIssues.length||requested.length||!result.estimate||!result.cameras?.length;
    const fields=compactFields(result.normalized);
    if(cannotStage){
      if(token){
        const outcome=state.cancel(id,token);
        if(outcome.status!=='cancelled'){
          if(stillCurrent())state.clearSession(id);
          return msg('ร่างก่อนหน้าเปลี่ยนแล้ว กรุณาตรวจสอบหรือเริ่มจองใหม่');
        }
      }
      const next={purpose:'booking-input',nonce:randomUUID(),fields,fieldIssues:unresolved,requestedFields:[...new Set(requested)],durationDays:session.durationDays??null,seedEstimate:session.seedEstimate??null,...(session.returnOrigin?{returnOrigin:session.returnOrigin}:{}),ref:session.ref,structured:false};
      next.conflict=result.availability.some(a=>!a.available);
      const response=clarificationPrompt(next,{inventory,estimate:result.estimate?.total,notes:validationIssues,today:bangkokDate(now())});
      set(src,next);
      return response;
    }
    // A repeated/no-op correction must not cancel a still-valid review card.
    // Compare canonical values after validation, rather than raw wording.
    const prior=token?state.inspect(id,token):null;
    const sameTierRate=(a,b)=>(a??null)===(b??null); const unchangedRates=prior?.expectedRates?.length===result.cameras.length&&result.cameras.every(c=>prior.expectedRates.some(x=>x.id===c.id&&x.pricePerDay===c.pricePerDay&&sameTierRate(x.pricePerDay3Plus,c.pricePerDay3Plus)&&sameTierRate(x.pricePerDay5Plus,c.pricePerDay5Plus)&&sameTierRate(x.pricePerDay7Plus,c.pricePerDay7Plus)));
    if(token&&unchangedRates&&Object.keys({...before,...fields}).every(k=>before[k]===fields[k])){
      set(src,{...processing,purpose:'booking-draft',processing:false,lastInputDigest:digest});
      return msg('ข้อมูลตรงกับร่างเดิม ยังไม่มีการเปลี่ยนแปลง');
    }
    // Allocate only after complete validation; every ref gets checked against
    // the authoritative records again at final confirmation by the executor.
    let ref=session.ref??(token?state.inspect(id,token)?.draft.ref:undefined);
    if(!ref){
      for(let i=0;i<8;i++){const candidate=refFactory();if(typeof candidate==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(candidate)&&!matchesRef(candidate,bookings)){ref=candidate;break;}}
    }
    if(!ref||matchesRef(ref,bookings)){
      finishProcessing();
      return msg('รหัสการจองซ้ำ กรุณาเริ่มจองใหม่',[quickAction('จองกล้อง','#จองกล้อง')]);
    }
    const draft={ref,customer:fields.customer,cameraIds:result.cameras.map(c=>c.id),startDate:result.start,endDate:result.end,pickupMethod:fields.pickupMethod,returnMethod:fields.returnMethod,quotedAmount:has(fields,'quotedAmount')?fields.quotedAmount:result.estimate.total};
    for(const key of ['customerContact','address','returnLocation','pickupScheduledAt','returnScheduledAt','basePromo','reviewPromo'])if(present(fields[key]))draft[key]=fields[key];
    const operation={kind:'create',draft,expectedRates:result.cameras.map(rateSnapshot),explicitQuote:has(fields,'quotedAmount'),...(session.returnOrigin?{returnOrigin:session.returnOrigin}:{})};
    const pending=token?state.replacePending(id,token,operation):state.stage(id,operation);
    if(!pending){
      if(stillCurrent())state.clearSession(id);
      return msg('ร่างเดิมเปลี่ยนสถานะหรือหมดอายุ กรุณาจองใหม่');
    }
    set(src,{purpose:'booking-draft',nonce:randomUUID(),token:pending.token,ref,fields,fieldIssues:{},requestedFields:[],durationDays:session.durationDays??null,seedEstimate:session.seedEstimate??null,...(session.returnOrigin?{returnOrigin:session.returnOrigin}:{}),structured:false,lastInputDigest:digest});
    const warnings=clampIssues([
      ...appointmentWarnings,...sourceWarning,...(result.estimate?.promoNotes??[]),
      ...(session.seedEstimate!=null&&session.seedEstimate!==result.estimate.total?['ราคาโดยประมาณจากหน้าคำนวณ '+formatMoney(session.seedEstimate)+' → '+formatMoney(result.estimate.total)+' ตามข้อมูลล่าสุด']:[]),
      ...(operation.explicitQuote&&changed.some(k=>['camera','startDate','endDate'].includes(k))&&!has(changes,'quotedAmount')?['ราคาที่ตั้งไว้เองยังไม่เปลี่ยน กรุณาตรวจสอบก่อนยืนยัน']:[]),
      ...new Set(result.availability.flatMap(x=>x.warnings).filter(w=>!String(w).includes('custody/delivery buffer'))),
      ...(fields.pickupMethod!=='In person pickup'||fields.returnMethod!=='In person pickup'?['รวมวันรับส่ง/จัดส่งไว้ในช่วงเช่าแล้วหรือยัง']:[])
    ]);
    const rows=receiptRows(draft,inventory,result.estimate,result.range,operation.explicitQuote);
    // Buttons are tied to this exact draft token. Old command shortcuts still
    // resolve by token, while modern clients can use postbacks directly.
    const card=confirmCard({title:'ตรวจสอบการจอง',rows,token:pending.token,warnings,expiresAt:new Date(pending.expiresAt),includeCustomerFields:true,kind:'create',booking:draft,inventory,estimate:result.estimate,verifiedAvailable:result.availability.length>0&&result.availability.every(a=>a.available===true),priceSource:operation.explicitQuote?'agreed':session.seedEstimate!=null?'quote':'auto',actions:[postbackAction('แก้ไขข้อมูล','editdraft',pending.token)],usePostback:true});
    return withQuick(card);
    } finally {
      // Unexpected inventory/card errors must not strand a live token in
      // processing state. A persistence error still fails closed in state.
      try{const live=currentSession(src);if(live?.nonce===nonce&&live.processing)finishProcessing();}catch{}
    }
  }
  // Internal intentional-input route: operations verifies command activation
  // and scope before calling this function. Never expose as ambient handler.
  async function handleIncoming(src,input,session=currentSession(src)){
    if(!isBookingSession(session)||typeof input!=='string'||!input.trim()||input.trim().startsWith('#'))return null;
    if(['ยกเลิก','cancel'].includes(input.trim().toLowerCase()))return cancel(src,session);
    if(session.loading||session.processing)return msg('กำลังอ่านข้อความก่อนหน้า กรุณารอสักครู่');
    return submit(src,input,{session});
  }
  async function choose(src,input){
    const session=currentSession(src),parts=String(input??'').split('|');
    const [nonce,field,index]=parts;
    const item=session?.choices?.items?.[Number(index)];
    if(parts.length!==3||!/^\d{1,2}$/.test(index??'')||!isBookingSession(session)||session.nonce!==nonce||session.choices?.field!==field||!session.requestedFields?.includes(field)||!item||session.processing||session.loading)
      return msg('ตัวเลือกนี้หมดอายุหรือไม่ตรงกับร่างปัจจุบัน',[postbackAction('เปิดร่างปัจจุบัน','booking-resume')]);
    return submit(src,labels[field]+': '+item.value,{session,chosenField:{key:field,value:item.value}});
  }
  async function resume(src){
    const session=currentSession(src),id=scope(src);
    if(!isBookingSession(session))return msg('ไม่มีร่างการจองที่ยังใช้งานได้',[quickAction('จองกล้อง','#จองกล้อง')]);
    if(session.processing||session.loading)return msg('กำลังอ่านข้อความก่อนหน้า กรุณารอสักครู่');
    let inventory,bookings;
    try{[inventory,bookings]=await read();}catch{return msg('ยังอ่านข้อมูลจาก Notion ไม่ได้ ร่างยังอยู่',[postbackAction('เปิดร่างอีกครั้ง','booking-resume'),cancelButton()]);}
    if(currentSession(src)?.nonce!==session.nonce)return null;
    if(session.token){
      let op=state.inspect(id,session.token);
      if(!op||op.kind!=='create'){state.clearSession(id);return msg('ร่างนี้หมดอายุหรือดำเนินการแล้ว กรุณาจองใหม่',[quickAction('จองกล้อง','#จองกล้อง')]);}
      const result=validate(draftFields(op,inventory),inventory,bookings,now(),session.durationDays);
      if(result.issues.length||Object.keys(result.invalid).length||result.missing.length||!result.estimate)return withQuick(noticeCard({
        title:'ต้องตรวจร่างเดิมก่อนยืนยัน',
        message:'เปิดร่างเดิมได้ แต่ข้อมูลปัจจุบันเปลี่ยนไปแล้ว',
        kind:'conflict',
        details:[...new Set([...result.issues,...Object.values(result.invalid).flat(),...result.missing.map(k=>'ขาด'+missingLabel(k))])].slice(0,6),
        actions:[postbackAction('แก้ไขข้อมูล','editdraft',session.token),cancelButton()]
      }));
      // A new review binds freshly checked rates; invalidate the old token
      // before displaying any changed estimate. Preserve explicit agreed price.
      let reviewToken=session.token,expiresAt;
      const rates=result.cameras.map(rateSnapshot);
      const sameTier=(a,b)=>(a??null)===(b??null);
      const changedRates=rates.length!==op.expectedRates?.length||rates.some(c=>!op.expectedRates?.some(old=>old.id===c.id&&old.pricePerDay===c.pricePerDay&&sameTier(old.pricePerDay3Plus,c.pricePerDay3Plus)&&sameTier(old.pricePerDay5Plus,c.pricePerDay5Plus)&&sameTier(old.pricePerDay7Plus,c.pricePerDay7Plus)));
      if(changedRates){
        const revised={...op,draft:{...op.draft,quotedAmount:op.explicitQuote?op.draft.quotedAmount:result.estimate.total},expectedRates:rates};
        const pending=state.replacePending(id,session.token,revised);
        if(!pending)return msg('ร่างเดิมเปลี่ยนสถานะ กรุณาตรวจสอบอีกครั้ง');
        op=revised;reviewToken=pending.token;expiresAt=new Date(pending.expiresAt);
        set(src,{...session,token:reviewToken,nonce:randomUUID()});
      }
      const warnings=clampIssues([
        ...(changedRates?['ราคากล้องเปลี่ยนแล้ว ตรวจสอบราคาล่าสุดก่อนยืนยัน']:[]),
        ...(op.draft.quotedAmount!==result.estimate.total?['ยอดสุทธิในร่างต่างจากเรทปัจจุบัน กรุณาตรวจสอบ']:[]),
        ...result.availability.flatMap(x=>x.warnings).filter(w=>!String(w).includes('custody/delivery buffer')),
        ...(op.draft.pickupMethod!=='In person pickup'||op.draft.returnMethod!=='In person pickup'?['รวมวันรับส่ง/จัดส่งไว้ในช่วงเช่าแล้วหรือยัง']:[])
      ]);
      return withQuick(confirmCard({title:'ตรวจสอบการจอง',rows:receiptRows(op.draft,inventory,result.estimate,result.range,op.explicitQuote),token:reviewToken,warnings,expiresAt,includeCustomerFields:true,kind:'create',booking:op.draft,inventory,estimate:result.estimate,verifiedAvailable:result.availability.length>0&&result.availability.every(a=>a.available===true),priceSource:op.explicitQuote?'agreed':session.seedEstimate!=null?'quote':'auto',actions:[postbackAction('แก้ไขข้อมูล','editdraft',reviewToken)],usePostback:true}));
    }
    const result=validate(session.fields??{},inventory,bookings,now(),session.durationDays);
    const conflict=result.availability.some(a=>!a.available);
    const next={...session,nonce:randomUUID(),conflict,fieldIssues:{...session.fieldIssues,...result.invalid},requestedFields:[...new Set([...(session.requestedFields??[]),...result.missing,...Object.keys(result.invalid),...(conflict?['camera','startDate','endDate']:[])])]};
    const response=clarificationPrompt(next,{inventory,estimate:result.estimate?.total,notes:clampIssues([...Object.values(session.fieldIssues??{}).flat(),...result.issues]),today:bangkokDate(now())});
    set(src,next);return response;
  }
  return {start,submit,edit,handleIncoming,cancel,choose,resume};
}
