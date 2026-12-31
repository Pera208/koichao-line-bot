// Display-only LINE messages. Domain checks and authorization belong to the caller.
// Staff-only detail views intentionally render selected customer fields, not raw records.
const MAX_LIST_ROWS = 8;
const MAX_GENERIC_ROWS = 12;
const MAX_QUICK_ACTIONS = 13;
const DARK = '#202020';
const MUTED = '#646464';
const LIGHT = '#F4F6F5';
const PALETTE = { green:'#16794D', amber:'#A35C08', blue:'#245B9E', red:'#B32635', gray:MUTED, primary:'#225E48' };

function clip(value, max) {
  const str = String(value ?? '').trim();
  if (!str) return '—';
  if (str.length <= max) return str;
  let out = '';
  for (const point of str) {
    if (out.length + point.length > max - 1) break;
    out += point;
  }
  return out + '…';
}
const safe = (value, max = 140) => clip(
  String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' '), max
);
const asArray = value => Array.isArray(value) ? value : [];
const sizeLimit = limit => Number.isSafeInteger(limit) ? Math.min(MAX_LIST_ROWS, Math.max(1, limit)) : MAX_LIST_ROWS;
const safeOffset = offset => Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
const statusKey = status => typeof status === 'string' ? status.trim().toLowerCase().replace(/\s+/g, '') : '';
const statusLabels = {
  available: 'พร้อมในคลัง', inuse: 'กำลังใช้งาน', maintenance: 'ซ่อมบำรุง',
  broken: 'ชำรุด', testing: 'กำลังทดสอบ', flawed: 'มีตำหนิ',
  pending: 'รอรับกล้อง', renting: 'กำลังเช่า', completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิก', canceled: 'ยกเลิก', paid: 'ชำระครบ',
  partial: 'ชำระบางส่วน', unpaid: 'ยังไม่ชำระ',
  perfect: 'สภาพดีมาก', good: 'สภาพดี', normal:'สภาพปกติ',
  overdue: 'เกินกำหนด', unavailable: 'ไม่ว่าง', unknown:'ไม่ทราบ',
};
const statusColors = {
 available:'green', completed:'green', paid:'green', perfect:'green', good:'green',
 pending:'amber', partial:'amber', unpaid:'amber', flawed:'amber',
 inuse:'blue', renting:'blue', testing:'amber', maintenance:'red', broken:'red', overdue:'red', unavailable:'red',
 cancelled:'gray', canceled:'gray', unknown:'gray'
};
export const formatStatus = value => statusLabels[statusKey(value)] ?? 'ไม่ทราบสถานะ';
const statusTone = value => PALETTE[statusColors[statusKey(value)] ?? 'gray'];
export function formatMethod(value,kind='pickup') {
  const key=statusKey(value);
  if (['inpersonpickup','inperson','meetup','รับเอง','นัดรับ','คืนเอง','นัดคืน'].includes(key)) return kind==='return'?'คืนเอง':'รับเอง';
  if (['lineman/grab','grab','lineman','grab/lineman'].includes(key))return 'LINE MAN / Grab';
  if (key==='ems')return 'EMS';
  return value?safe(value,60):'ยังไม่ระบุ';
}
export function formatMoney(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? '฿'+value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : 'ไม่ทราบ';
}
const count = value => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('en-US') : 'ไม่ทราบ';
const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MONTHS_LONG = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
function dayParts(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const ms=Date.parse(value+'T00:00:00Z');
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value)return null;
  const [year,month,day]=value.split('-').map(Number);
  return {year,month,day,ms};
}
export function formatDate(value,{year=true}={}) {
  const p=dayParts(value);
  return p?`${p.day} ${MONTHS_SHORT[p.month-1]}${year?' '+(p.year+543):''}`:'ไม่ระบุวันที่';
}
export function formatDateRange(start,end,{duration=false}={}) {
  const a=dayParts(start),b=dayParts(end);
  if(!a||!b||a.ms>b.ms)return [formatDate(start),formatDate(end)].join(' – ');
  let output;
  if(start===end)output=formatDate(start);
  else if(a.year===b.year&&a.month===b.month)output=`${a.day}–${b.day} ${MONTHS_SHORT[b.month-1]} ${b.year+543}`;
  else if(a.year===b.year)output=`${formatDate(start,{year:false})} – ${formatDate(end)}`;
  else output=`${formatDate(start)} – ${formatDate(end)}`;
  return output+(duration?` · ${(b.ms-a.ms)/86_400_000+1} วัน`:'');
}
function localParts(value) {
  const date=value instanceof Date?value:new Date(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)?value.replace(' ','T')+'+07:00':value);
  if(!Number.isFinite(date.getTime()))return null;
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  const map=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return {date:map.year+'-'+map.month+'-'+map.day,time:map.hour+':'+map.minute};
}
export function formatTime(value) {
  if(value===undefined||value===null||typeof value==='string'&&dayParts(value))return '';
  return localParts(value)?.time??'';
}
export function formatDateTime(value) {
  if(value===undefined||value===null)return 'ยังไม่ระบุ';
  if(typeof value==='string'&&dayParts(value))return formatDate(value);
  const parts=localParts(value);
  return parts?`${formatDate(parts.date)} · ${parts.time} น.`:'ยังไม่ระบุ';
}
const formatMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value??'')?`${MONTHS_LONG[Number(value.slice(5))-1]} ${Number(value.slice(0,4))+543}`:'ไม่ระบุเดือน';
function labelText(text, opts = {}) {
  const {maxChars=240,...style}=opts;
  return { type: 'text', text: safe(text,maxChars), color: DARK, wrap: true, size: 'sm', ...style };
}
function small(text,color=MUTED) {
  return labelText(text, { color, size: 'xs' });
}
function statusText(value) {
  return small(formatStatus(value), statusTone(value));
}
function detailLine(...items) {
  return items.filter(Boolean).join(' · ');
}
function vertical(items, opts={}) {
  return {type:'box',layout:'vertical',spacing:'xs',contents:items.filter(Boolean),...opts};
}
function pair(label,value,{color=DARK,bold=false}={}) {
  return {type:'box',layout:'horizontal',spacing:'sm',contents:[
    labelText(label,{size:'xs',color:MUTED,flex:3}),
    labelText(value,{size:'sm',color,weight:bold?'bold':'regular',flex:5,align:'end'}),
  ]};
}
function longField(label,value) {
  return vertical([small(label),labelText(value,{maxChars:400})]);
}
function row(title, ...detail) {
  return vertical([labelText(title, { weight: 'bold' }), ...detail.filter(Boolean).map(x=>typeof x==='string'?small(x):x)]);
}
function divider() { return { type: 'separator', color: '#E3E6E4' }; }
function listRows(values, limit, render, start=0) {
  const offset=safeOffset(start);
  const rows = values.slice(offset, offset+limit).flatMap((value,index)=>[...(index?[divider()]:[]),render(value,index+offset)].filter(Boolean));
  if(offset>=values.length&&values.length) rows.push(small('หน้านี้ไม่มีรายการ'));
  else if (offset || values.length > limit) rows.push(small(offset ? `แสดง ${offset+1}–${Math.min(offset+limit,values.length)} จาก ${values.length} รายการ` : `แสดง ${limit} จาก ${values.length} รายการ ยังมีอีก ${values.length - limit} รายการ`));
  return rows;
}
const action = (label, text) => ({ type: 'message', label: safe(label, 20), text: safe(text, 300) });
// NOTE: use short stable refs / IDs for postback input. An encoded LINE data field
// has a 300-char limit; never truncate a routing parameter and act on a different record.
export function postbackAction(label, intent, input='') {
  if(typeof intent!=='string'||!/^[-_a-z0-9]+$/i.test(intent))return null;
  const data=new URLSearchParams({action:intent,...(input!==''?{input:String(input)}:{})}).toString();
  return data.length<=300?{type:'postback',label:safe(label,20),data}:null;
}
export function uriAction(label,uri) {
  try{
    const value=new URL(uri);
    if(value.protocol!=='https:'||value.username||value.password||value.href.length>1000)return null;
    return {type:'uri',label:safe(label,20),uri:value.href};
  }catch{return null;}
}
const lineAction = value => value?.action??value;
function actionArray(values) {
  return (Array.isArray(values)?values:[values]).map(lineAction).filter(value=>value&&['message','postback','uri','datetimepicker'].includes(value.type)&&typeof value.label==='string');
}
export function flexButton(value,{primary=false}={}) {
  const act=actionArray(value)[0];if(!act)return null;
  return {type:'button',height:'sm',style:primary?'primary':'secondary',...(primary?{color:PALETTE.primary}:{}),action:act};
}
function footerButtons(actions,{primary=false,max=5}={}) {
  return actionArray(actions).slice(0,max).map((value,index)=>flexButton(value,{primary:primary&&index===0}));
}
function rowActions(values) {
  const actions=actionArray(values).slice(0,2);
  if(!actions.length)return null;
  // Links are persistent with each record and less prominent than confirmation.
  return {type:'box',layout:'horizontal',spacing:'xs',contents:actions.map(act=>({type:'button',height:'sm',style:'link',color:PALETTE.blue,flex:1,action:act}))};
}
export function textMessage(text) {
  return { type: 'text', text: safe(text, 5000) };
}
const iconRoot='https://raw.githubusercontent.com/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/';
const quickIcons=new Map([['#เมนู','menu'],['#วันนี้','today'],['#เช็กกล้องว่าง','available'],['#สต็อกกล้อง','stock'],['#ตารางเช่า','calendar'],['#จองกล้อง','book'],['#คำนวณราคา','quote'],['#แก้ไขการจอง','edit'],['#รับกล้อง','pickup'],['#คืนกล้อง','return'],['#ชำระเงิน','payment'],['#สรุปรายได้','revenue'],['#แบบฟอร์มจอง','today'],['#ถามร้าน','chat']]);
export function quickAction(label, text) {
  const key=String(text).split(/\s+/)[0], icon=quickIcons.get(key);
  return { type: 'action', ...(icon?{imageUrl:iconRoot+icon+'.png'}:{}), action: action(label, text) };
}
export function dateAction(label, intent, initial, input='') {
  return {type:'action',imageUrl:iconRoot+'calendar.png',action:{type:'datetimepicker',label:safe(label,20),data:new URLSearchParams({action:intent,...(input?{input}: {})}).toString(),mode:'date',...(initial?{initial}: {})}};
}
const menu = () => quickAction('กลับเมนู', '#เมนู');
export function withQuick(message, actions = []) {
  const compact = asArray(actions).filter(Boolean).map(item=>item.type==='action'?item:{type:'action',action:item});
  const seen=new Set();
  const unique=compact.filter(item=>{
    const a=item.action;if(!a||a.text==='#เมนู')return false;
    const key=a.type+':'+(a.text??a.data??a.uri??a.label??'');
    if(seen.has(key))return false;seen.add(key);return true;
  }).slice(0, MAX_QUICK_ACTIONS - 1);
  return { ...message, quickReply: { items: [...unique, menu()] } };
}
function card(title, subtitle, contents, quick = [], footer = [], {tone='gray'}={}) {
  const header = [labelText(title, { size: 'lg', weight: 'bold',maxChars:600 })];
  if (subtitle) header.push(small(subtitle,tone==='gray'?MUTED:PALETTE[tone]??MUTED));
  return withQuick({
    type: 'flex', altText: safe(subtitle ? `${title} · ${subtitle}` : title, 399),
    contents: {
      type: 'bubble', size: 'mega',
      header: vertical(header,{backgroundColor:LIGHT,spacing:'xs',paddingAll:'12px'}),
      body: vertical(contents.length ? contents : [small('ไม่มีรายการ')],{spacing:'sm',paddingAll:'12px'}),
      ...(footer.length ? { footer: vertical(footer,{spacing:'xs',paddingAll:'12px'}) } : {}),
    },
  }, quick);
}
const noteworthyCondition=condition=>['flawed','maintenance','broken','testing'].includes(statusKey(condition))?formatStatus(condition):null;

export function stockCard({ inventory, filter, limit, offset=0, actionFor, actions=[], quick } = {}) {
  let cameras = asArray(inventory);
  if (typeof filter === 'string' && filter.trim()) {
    const needle = statusKey(filter);
    cameras = cameras.filter(camera => [camera.name, camera.status, camera.condition, formatStatus(camera.status)]
      .some(field => statusKey(field).includes(needle)));
  }
  const contents = listRows(cameras, sizeLimit(limit), camera => row(
    safe(camera.name, 100), small(detailLine(formatStatus(camera.status),noteworthyCondition(camera.condition),formatMoney(camera.pricePerDay)+'/วัน'),noteworthyCondition(camera.condition)?PALETTE.amber:statusTone(camera.status)),
    rowActions(actionFor?.(camera))
  ),offset);
  if (!cameras.length) contents.push(small('ไม่พบกล้องที่ตรงกับรายการที่ขอ'));
  contents.push(small('สถานะในคลัง ไม่ได้ยืนยันว่ากล้องว่างตามวันเช่า'));
  return card('สต็อกกล้อง', `${cameras.length} ตัว`, contents, quick??[
    quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('ตารางเช่า', '#ตารางเช่า'),
  ], footerButtons(actions));
}

function reasonLabel(reason) {
  if(typeof reason!=='string')return '';
  if(/ทับซ้อน/.test(reason))return 'ติดจอง';
  if(/ไม่ได้ระบุกล้อง|วันที่ไม่สมบูรณ์|ช่วงวันที่ถูกต้อง/.test(reason))return 'ข้อมูลรายการจองไม่ครบ · ตรวจ Notion';
  if(/เลยวันคืน/.test(reason))return 'เลยกำหนดคืน · ยังไม่รับคืน';
  if(/Maintenance|Broken|Testing|ไม่พร้อมให้เช่า/i.test(reason))return 'กล้องไม่พร้อมใช้งาน';
  if(/In Use|ระหว่างใช้งาน/i.test(reason))return 'กล้องอยู่ระหว่างใช้งาน';
  if(/สถานะกล้องไม่ชัดเจน/.test(reason))return 'สถานะกล้องไม่ชัดเจน';
  return safe(reason,120);
}
export function availabilityCard({ startDate, endDate, results, offset=0, limit=6, actionFor, actions=[], quick } = {}) {
  // Ensure exception rows appear on the first page, including when a caller
  // provides an unsorted list. Slicing is intentionally performed after sorting.
  const entries = [...asArray(results)].sort((a,b)=>Number(a?.available===true)-Number(b?.available===true));
  const availableCount = entries.filter(entry => entry?.available === true).length;
  const unavailable=entries.length-availableCount;
  const contents = [vertical([
    labelText(`ว่าง ${availableCount} ตัว · ไม่ว่าง ${unavailable} ตัว`,{weight:'bold',color:unavailable?DARK:PALETTE.green}),
    ...(unavailable?[small('รายการที่ไม่ว่างแสดงก่อน',PALETTE.red)]:[])
  ])];
  contents.push(...listRows(entries, sizeLimit(limit), (entry,index) => {
    const reasons = [...new Set(asArray(entry.reasons).map(reasonLabel).filter(Boolean))];
    const warnings = asArray(entry.warnings).filter(warning => !String(warning).includes('custody/delivery buffer'));
    const conflicts = asArray(entry.conflicts);
    const conflictsWithDates=conflicts.filter(x=>dayParts(x.startDate)&&dayParts(x.endDate));
    const available=entry.available===true;
    const boundary=index===0||((entries[index-1]?.available===true)!==available);
    const lines=[
      ...(boundary?[small(available?'พร้อมให้เช่า':'ไม่ว่าง / ต้องตรวจสอบ',available?PALETTE.green:PALETTE.red)]:[]),
      labelText(safe(entry.camera?.name ?? entry.camera,100),{weight:'bold'}),
      available?small(formatMoney(entry.camera?.pricePerDay)+'/วัน',PALETTE.green):small(reasons.join(' · ')||'ยังยืนยันความว่างไม่ได้',PALETTE.red),
      ...(conflictsWithDates.length?[small('ติดจอง: '+conflictsWithDates.slice(0,2).map(c=>formatDateRange(c.startDate,c.endDate)).join(' · '))]:[]),
      ...(conflicts.length>2?[small(`อีก ${conflicts.length-2} รายการ`)]:[]),
      ...warnings.slice(0,1).map(w=>small(safe(w,125),PALETTE.amber)),
      rowActions(actionFor?.(entry))
    ];
    return vertical(lines);
  },offset));
  if(!entries.length)contents.push(small('ไม่พบกล้องที่ตรงกับรายการที่ขอ'));
  contents.push(small('ผลเช็กจากข้อมูลล่าสุด · ไม่ใช่การจอง · เผื่อเวลารับส่งด้วย'));
  return card('เช็กกล้องว่าง', formatDateRange(startDate,endDate), contents, quick??[
    quickAction('คำนวณราคา', '#คำนวณราคา'), quickAction('จองกล้อง', '#จองกล้อง'),
  ], footerButtons(actions));
}

const customerName=b=>b?.customer??b?.customerName??b?.name;
function refOf(b,bookingRef) {
  try {return typeof bookingRef==='function'?bookingRef(b):(b?.ref??null);}catch{return null;}
}
function cameraNames(b,byId) {
  const ids=asArray(b?.cameraIds);
  if(ids.length)return ids.slice(0,5).map(id=>safe(byId.get(id)??'ไม่พบชื่อกล้อง',100)).join(' + ')+(ids.length>5?` +${ids.length-5} ตัว`:'');
  if(typeof b?.camera==='string')return safe(b.camera,120);
  return 'ไม่ได้ระบุกล้อง';
}
const namesById=inventory=>new Map(asArray(inventory).map(camera=>[camera.id,camera.name]));
function paymentInfo(b) {
  const agreed=typeof b?.quotedAmount==='number'&&Number.isFinite(b.quotedAmount)&&b.quotedAmount>=0?b.quotedAmount:null;
  const paid=typeof b?.amountPaid==='number'&&Number.isFinite(b.amountPaid)&&b.amountPaid>=0?b.amountPaid:null;
  const due=agreed!==null&&paid!==null&&paid<=agreed?Math.round((agreed-paid)*100)/100:null;
  return {agreed,paid,due};
}
function bookingLine(booking,byId,{bookingRef,includeCustomerFields=false,actionFor,kind='schedule',groupLabel,compact=false}={}) {
  const name=cameraNames(booking,byId),customer=includeCustomerFields?customerName(booking):null;
  const ref=refOf(booking,bookingRef);
  const useReturn=kind==='return'||kind==='overdue'||kind==='return-overdue'||kind==='next'&&statusKey(booking.status)==='renting';
  const times=kind==='payment'?'':useReturn?formatTime(booking.returnScheduledAt):formatTime(booking.pickupScheduledAt);
  const overdue=['pickup-overdue','return-overdue','overdue'].includes(kind);
  const badge=overdue?(kind==='pickup-overdue'?'เลยกำหนดรับ':'เกินกำหนดคืน'):formatStatus(booking.status);
  const color=overdue?PALETTE.red:statusTone(booking.status);
  const {due,paid}=paymentInfo(booking);
  const payment=due>0?'ค้าง '+formatMoney(due):due===0?'ชำระครบ':paid!==null?'ชำระ '+formatMoney(paid)+' · ไม่ทราบยอดค้าง':kind==='payment'?'ไม่ทราบยอดชำระ':'';
  if(compact)return vertical([
    labelText(detailLine(times?times+' น.':'',name),{weight:'bold'}),
    small(detailLine(customer,badge,kind==='payment'?payment:undefined),color),
    ...((overdue||kind==='upcoming'||kind==='next')?[small(formatDate(useReturn?booking.endDate:booking.startDate))]:[]),
    rowActions(actionFor?.(booking))
  ]);
  const base=[
    labelText(detailLine(times?times+' น.':'',name),{weight:'bold'}),
    ...(customer?[small(customer)]:[]),
    small(formatDateRange(booking.startDate,booking.endDate,{duration:true})),
    small(detailLine(badge,payment),color),
    ...(groupLabel?[small(groupLabel)]:[]),
    ...(ref?[small('รหัส '+safe(ref,32))]:[]),
    rowActions(actionFor?.(booking))
  ];
  return vertical(base);
}
export function calendarCard({ startDate, endDate, bookings, inventory, bookingRef, offset=0, invalidCount=0, all=false,title,limit=MAX_LIST_ROWS,includeCustomerFields=false,actionFor,actions=[],quick } = {}) {
  const active = asArray(bookings);
  const byId = namesById(inventory);
  const contents=listRows(active,sizeLimit(limit),(b,i)=>vertical([
    ...(i===0||active[i-1]?.startDate!==b.startDate||i===offset?[small(formatDate(b.startDate),PALETTE.blue)]:[]),
    bookingLine(b,byId,{bookingRef,includeCustomerFields,actionFor})
  ]),offset);
  if (!active.length) contents.push(small('ไม่พบรายการจองในช่วงนี้'));
  if(invalidCount)contents.push(small(`มี ${invalidCount} รายการที่ข้อมูลวันที่หรือกล้องไม่ครบ กรุณาตรวจใน Notion`,PALETTE.amber));
  return card(title??(all?'รายการจองทั้งหมด':'ตารางเช่า'), all?`${active.length} รายการ`:formatDateRange(startDate,endDate), contents, quick??[
    quickAction(all?'ช่วงถัดไป':'ดูรายการทั้งหมด', all?'#ตารางเช่า':'#ตารางเช่า ทั้งหมด'), quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('สต็อกกล้อง', '#สต็อกกล้อง'),
  ],footerButtons(actions));
}
export function bookingSelectorCard({title='เลือกรายการจอง',subtitle,bookings,inventory,bookingRef,offset=0,limit=8,actionFor,includeCustomerFields=true,quick=[],actions=[],kind='schedule'}={}) {
  const rows=asArray(bookings),byId=namesById(inventory);
  const contents=listRows(rows,sizeLimit(limit),b=>bookingLine(b,byId,{bookingRef,includeCustomerFields,actionFor,kind}),offset);
  if(!rows.length)contents.push(small('ไม่มีรายการที่ตรงกัน'));
  return card(title,subtitle??`${rows.length} รายการ`,contents,quick,footerButtons(actions));
}
export function dashboardCard({today,date,sections,inventory,bookingRef,quick=[],actionFor,actions=[]}={}) {
  const byId=namesById(inventory);
  const groups=asArray(sections).slice(0,6);
  const contents=[];let hasRows=false,totalShown=0;
  for(const section of groups){
    const rows=asArray(section.bookings??section.rows);
    if(rows.length)hasRows=true;
    contents.push(labelText(`${safe(section.title,80)} (${rows.length})`,{weight:'bold',color:['pickup-overdue','return-overdue','overdue'].includes(section.kind)?PALETTE.red:DARK}));
    const max=Math.min(3,Math.max(0,8-totalShown));
    for(const b of rows.slice(0,max)){
      contents.push(bookingLine(b,byId,{bookingRef,includeCustomerFields:true,actionFor:section.actionFor??(row=>actionFor?.(row,section)),kind:section.kind,compact:true}));
      totalShown++;
    }
    if(rows.length>max)contents.push(small(`อีก ${rows.length-max} รายการ`));
    if(!rows.length)contents.push(small(section.emptyText??'ไม่มีรายการ'));
    contents.push(divider());
  }
  if(contents.length&&contents.at(-1)?.type==='separator')contents.pop();
  if(!hasRows)contents.unshift(small('วันนี้ไม่มีรายการที่ต้องดำเนินการ',PALETTE.green));
  return card('วันนี้',formatDate(today??date),contents,quick,footerButtons(actions));
}
export const dailyCard = dashboardCard;
export function cameraDetailCard({camera,actions=[],quick=[],notionUrl}={}) {
  if(!camera)return card('ไม่พบกล้อง',null,[small('กรุณาเลือกกล้องอีกครั้ง')],quick);
  const contents=[statusText(camera.status),pair('ค่าเช่าต่อวัน',formatMoney(camera.pricePerDay),{bold:true}),
    ...(camera.condition?[pair('สภาพ',statusLabels[statusKey(camera.condition)]??safe(camera.condition,60),{color:noteworthyCondition(camera.condition)?PALETTE.amber:MUTED})]:[]),
    small('สถานะคลังไม่ใช่ผลเช็กวันว่าง')
  ];
  return card(safe(camera.name,100),'รายละเอียดกล้อง',contents,quick,footerButtons([...actionArray(actions),uriAction('เปิดใน Notion',notionUrl??camera.notionUrl??camera.url)],{primary:true}));
}
function handoverLine(label,b,kind) {
  const at=kind==='pickup'?b.pickupScheduledAt:b.returnScheduledAt;
  const date=kind==='pickup'?b.startDate:b.endDate;
  const method=kind==='pickup'?b.pickupMethod:b.returnMethod;
  const time=formatTime(at),parts=at?localParts(at):null;
  const appointment=parts?.date??date;
  const sameYear=typeof appointment==='string'&&typeof date==='string'&&appointment.slice(0,4)===date.slice(0,4);
  const shownDate=formatDate(appointment,{year:!sameYear});
  return pair(label,detailLine(shownDate,time?time+' น.':'ไม่ระบุเวลา',formatMethod(method,kind)));
}
export function bookingDetailCard({booking,inventory,bookingRef,actions=[],quick=[],notionUrl,includeCustomerFields=true}={}) {
  if(!booking)return card('ไม่พบการจอง',null,[small('กรุณาลองค้นรายการอีกครั้ง')],quick);
  const b=booking,{agreed,paid,due}=paymentInfo(b),ref=refOf(b,bookingRef);
  const customer=includeCustomerFields?customerName(b):null;
  const contact=includeCustomerFields?(b.customerContact??b.contact??b.phone):null;
  const address=includeCustomerFields?(b.address??b.pickupLocation):null;
  const returnLocation=includeCustomerFields?b.returnLocation:null;
  const contents=[
    customer?labelText('ลูกค้า: '+safe(customer,100),{weight:'bold'}):null,
    statusText(b.status),
    small(formatDateRange(b.startDate,b.endDate,{duration:true})),
    divider(),handoverLine('รับกล้อง',b,'pickup'),handoverLine('คืนกล้อง',b,'return'),
    ...(contact?[String(contact).length>24?longField('ติดต่อ',contact):pair('ติดต่อ',safe(contact,150))]:[]),
    ...(address?[longField('จุดรับ',address)]:[]),
    ...(returnLocation?[longField('จุดคืน',returnLocation)]:[]),
    divider(),pair('ยอดตกลง',formatMoney(agreed),{bold:true}),
    pair('ชำระแล้ว',formatMoney(paid)),
    pair('ค้างชำระ',formatMoney(due),{bold:due>0,color:due>0?PALETTE.amber:due===0?PALETTE.green:MUTED}),
    ...(b.paymentStatus?[statusText(b.paymentStatus)]:[]),
    ...(ref?[small('รหัสการจอง '+safe(ref,80))]:[])
  ].filter(Boolean);
  const persistent=[...actionArray(actions),uriAction('เปิดใน Notion',notionUrl??b.notionUrl??b.url)];
  return card(cameraNames(b,namesById(inventory)),'รายละเอียดการจอง',contents,quick,footerButtons(persistent,{primary:true,max:6}));
}

export function quoteCard({ days, total, lines, startDate,endDate,actions=[],quick } = {}) {
  const entries = asArray(lines);
  return card('ราคาเช่าโดยประมาณ', startDate&&endDate?formatDateRange(startDate,endDate,{duration:true}):`เช่า ${count(days)} วัน`, [
    ...listRows(entries, MAX_LIST_ROWS, line => row(safe(line.cameraName, 100),
      pair(`${formatMoney(line.pricePerDay)} × ${count(line.days)} วัน`,formatMoney(line.total)))),
    divider(),small('รวมค่าเช่า'),labelText(formatMoney(total), { size: 'xl', weight: 'bold' }),
    small('ไม่รวมค่าจัดส่งหรือมัดจำ · ยังไม่ได้ระบุส่วนลด'),
  ], quick??[quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('จองกล้อง', '#จองกล้อง')],footerButtons(actions,{primary:true}));
}

export function revenueCard(summary = {}) {
  const { month, counts = {}, bookedEstimate, completedEstimate, recordedPayments,
    unknownPaymentCount, unknownEstimateCount, knownOutstanding, outstandingKnown, outstandingAmount, outstanding:dueTotal, unknownOutstandingCount, actions=[],quick=[] } = summary;
  const outstanding=knownOutstanding??outstandingKnown??outstandingAmount??dueTotal;
  return card('สรุปรายได้', month==='all'?'ทุกเดือนตามวันเริ่มเช่า':formatMonth(month), [
    small('มูลค่าการจอง (ประมาณการ/ตกลง)'),labelText(formatMoney(bookedEstimate),{size:'xl',weight:'bold'}),
    pair('รายการเสร็จสิ้น',formatMoney(completedEstimate)),divider(),
    pair('ยอดชำระที่บันทึกไว้',formatMoney(recordedPayments),{bold:true,color:PALETTE.green}),
    ...(outstanding!==undefined?[pair('ค้างชำระที่ทราบ',formatMoney(outstanding),{bold:true,color:PALETTE.amber})]:[]),
    ...(Number.isSafeInteger(unknownOutstandingCount)&&unknownOutstandingCount>0?[small(`ไม่ทราบยอดค้างชำระ ${count(unknownOutstandingCount)} รายการ`)]:[]),
    ...(Number.isSafeInteger(unknownPaymentCount)&&unknownPaymentCount>0?[small(`ไม่ทราบยอดชำระ ${count(unknownPaymentCount)} รายการ`)]:[]),
    ...(Number.isSafeInteger(unknownEstimateCount)&&unknownEstimateCount>0?[small(`ไม่ทราบมูลค่าการจอง ${count(unknownEstimateCount)} รายการ`)]:[]),
    divider(),
    small(`รอรับ ${count(counts.pending)} · กำลังเช่า ${count(counts.renting)} · เสร็จสิ้น ${count(counts.completed)}`),
    small('จัดกลุ่มตามเดือนเริ่มเช่า ไม่ใช่เดือนรับเงินจริง'),
  ],quick,footerButtons(actions));
}

// Generic cards only show explicit scalar operation fields. Allow the approved
// customer detail labels on staff-owned booking workflows, never IDs or secrets.
const privateLabel = /(?:customer|client|recipient|contact|address|phone|e-?mail|line.?id|user.?id|staff.?id|identity|ชื่อ.*(?:ลูกค้า|ผู้เช่า|ผู้รับ|ผู้ส่ง)|เบอร์|โทรศัพท์|(?:ที่อยู่|อีเมล|ไอดีไลน์|ลูกค้า|ติดต่อ|จุดรับ|จุดคืน|สถานที่รับ|สถานที่คืน|ข้อมูลส่วนตัว))/i;
const bookingReviewLabels=new Set(['ลูกค้า','ชื่อลูกค้า','ติดต่อ','ที่อยู่/จุดรับ','จุดคืน','ที่อยู่','เบอร์โทร','สถานที่รับ','สถานที่คืน','สถานที่นัดรับ','สถานที่นัดคืน']);
function displayField(label,value) {
  const raw=String(value??'').trim();
  if(['วิธีรับ','วิธีคืน'].includes(label))return formatMethod(raw,label==='วิธีคืน'?'return':'pickup');
  const range=/^(\d{4}-\d{2}-\d{2})\s*[–—-]\s*(\d{4}-\d{2}-\d{2})$/.exec(raw);
  if(range)return formatDateRange(range[1],range[2],{duration:true});
  if(/วัน|เวลา/.test(label)&&dayParts(raw))return formatDate(raw);
  const dateTime=/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?:\s*น\.)?$/.exec(raw);
  if(dateTime)return formatDate(dateTime[1])+' · '+dateTime[2]+' น.';
  if(/วัน|เวลา/.test(label)&&/^\d{4}-\d{2}-\d{2}T/.test(raw))return formatDateTime(raw);
  const baht=/^(\d[\d,]*(?:\.\d{1,2})?)\s*บาท$/.exec(raw);
  if(baht)return formatMoney(Number(baht[1].replace(/,/g,'')));
  if(typeof value==='number'&&/ยอด|ชำระ|ราคา|รับเพิ่ม/.test(label))return formatMoney(value);
  return raw;
}
function genericRows(rows,includeCustomerFields=false) {
  const entries=asArray(rows).filter(item=>typeof item?.label==='string'&&(!privateLabel.test(item.label)||(includeCustomerFields&&bookingReviewLabels.has(item.label)))&&['number','string','boolean'].includes(typeof item.value));
  const max=includeCustomerFields?16:MAX_GENERIC_ROWS;
  const ordered=[...entries].sort((a,b)=>Number(a.label==='รหัสการจอง')-Number(b.label==='รหัสการจอง'));
  const out=ordered.slice(0,max).map(item=>{
    const label=safe(item.label,80),maxValue=bookingReviewLabels.has(label)?400:180,value=safe(displayField(label,item.value),maxValue);
    if(label==='รหัสการจอง')return small(label+' '+value);
    if(value.length>50&&(/กล้อง/.test(label)||bookingReviewLabels.has(label)))return longField(label,value);
    return pair(label,value,{bold:/ยอดตกลง|ยอดชำระ|ค้างชำระ|ยอดรวม|ชำระสะสมใหม่|รับเพิ่ม/.test(label),color:typeof item.color==='string'&&/^#[0-9a-f]{6}$/i.test(item.color)?item.color:/ชำระสะสมใหม่|รับเพิ่ม/.test(label)?PALETTE.green:/ค้างชำระ/.test(label)?PALETTE.amber:DARK});
  });
  if(ordered.length>max)out.push(small(`แสดง ${max} จาก ${ordered.length} รายการ ยังมีอีก ${ordered.length-max} รายการ`));
  return out;
}
const confirmLabels={create:'ยืนยันการจอง',edit:'ยืนยันการแก้ไข',payment:'ยืนยันบันทึก',pickup:'ยืนยันส่งมอบ',return:'ยืนยันรับคืน',cancel:'ยืนยันยกเลิก'};
function compactWarnings(values) {
  return [...new Set(asArray(values).map(value=>String(value??'').trim()).filter(Boolean))].map(value=>{
    if(/ช่วงวันที่รวมวันแรกและวันสุดท้าย.*เผื่อ/.test(value)||/ช่วงวันที่รวมวันแรกและวันสุดท้าย/.test(value))return 'ช่วงเช่ารวมวันแรก–วันสุดท้ายและเวลาเผื่อรับส่ง';
    if(/ราคาคำนวณจาก Price \/ Day/.test(value))return 'ราคาไม่รวมค่าจัดส่ง/มัดจำ/ส่วนลดที่ยังไม่ได้ตกลง';
    return value;
  });
}
function createReviewRows(booking,inventory,estimate) {
  const b=booking;
  if(!b)return null;
  const {agreed}=paymentInfo(b);
  const customer=customerName(b);
  return [
    customer?labelText('ลูกค้า: '+safe(customer,100),{weight:'bold'}):null,
    labelText(cameraNames(b,namesById(inventory)),{weight:'bold',size:'md'}),
    small(formatDateRange(b.startDate,b.endDate,{duration:true})),
    divider(),handoverLine('รับกล้อง',b,'pickup'),handoverLine('คืนกล้อง',b,'return'),
    ...(b.customerContact?[String(b.customerContact).length>24?longField('ติดต่อ',b.customerContact):pair('ติดต่อ',safe(b.customerContact,150))]:[]),
    ...(b.address?[longField('จุดรับ',b.address)]:[]),
    ...(b.returnLocation?[longField('จุดคืน',b.returnLocation)]:[]),
    divider(),...(typeof estimate?.total==='number'?[pair('ราคาโดยประมาณ',formatMoney(estimate.total))]:[]),
    small('ยอดตกลง'),labelText(formatMoney(agreed),{size:'xl',weight:'bold'}),
    ...(b.ref?[small('รหัสการจอง '+safe(b.ref,80))]:[])
  ].filter(Boolean);
}
export function confirmCard({ title, rows, token, warnings, expiresAt, includeCustomerFields=false,kind,booking,inventory,estimate,confirmLabel,cancelLabel,actions=[],quick=[],usePostback=false,subtitle,changes } = {}) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(token)) throw new Error('Invalid confirmation token');
  const warningList=compactWarnings(warnings);
  const customCreate=kind==='create'&&includeCustomerFields?createReviewRows(booking,inventory,estimate):null;
  const differences=asArray(changes).filter(c=>typeof c?.label==='string'&&(!privateLabel.test(c.label)||includeCustomerFields&&bookingReviewLabels.has(c.label))).slice(0,8).map(c=>{
    const max=bookingReviewLabels.has(c.label)?400:160;
    return vertical([small(c.label),labelText('เดิม: '+safe(c.before??'ไม่ระบุ',max),{size:'xs',color:MUTED,maxChars:max+10}),
      labelText('ใหม่: '+safe(c.after??'ไม่ระบุ',max),{color:PALETTE.blue,weight:'bold',maxChars:max+10})]);
  });
  const expires=formatTime(expiresAt);
  const contents = [
    ...(customCreate??genericRows(rows,includeCustomerFields)),
    ...differences,
    ...warningList.slice(0,3).map(warning => small(`ควรตรวจ: ${safe(warning,170)}`,PALETTE.amber)),
    ...(warningList.length > 3 ? [small(`มีอีก ${warningList.length - 3} ข้อ`)] : []),
    small(expires?`ร่างหมดอายุ ${expires} น. · ยังไม่บันทึกการเปลี่ยนแปลง`:'ยังไม่บันทึกการเปลี่ยนแปลง โปรดตรวจสอบก่อนยืนยัน'),
  ];
  const label=confirmLabel??confirmLabels[kind]??'ยืนยัน';
  const confirmation=usePostback?postbackAction(label,'confirm',token):action(label,'#ยืนยัน '+token);
  const cancellation=usePostback?postbackAction(cancelLabel??'ยกเลิก','canceldraft',token):action(cancelLabel??'ยกเลิกร่าง','#ยกเลิกร่าง '+token);
  return card(safe(title ?? 'ยืนยันรายการ',100),subtitle??'ร่างรอยืนยัน',contents,quick,[
    flexButton(confirmation,{primary:true}),...footerButtons(actions,{max:2}),flexButton(cancellation),
  ].filter(Boolean),{tone:'amber'});
}
export function operationResultCard({ title, rows, warning, includeCustomerFields=false, actions=[], quick=[], subtitle } = {}) {
  const contents = genericRows(rows,includeCustomerFields);
  if (warning) contents.push(small(`ควรตรวจ: ${safe(warning,200)}`,PALETTE.amber));
  return card(safe(title??'ผลการดำเนินการ',100),subtitle??null,contents,quick,footerButtons(actions,{primary:true,max:6}),{tone:'green'});
}
