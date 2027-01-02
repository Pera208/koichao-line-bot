// Display-only LINE messages. Domain checks and authorization belong to the caller.
// Staff-only detail views intentionally render selected customer fields, not raw records.
import {derivePaymentState,formatPromoSummary,resolveDailyRate,returnDueDateFor} from './rental-domain.mjs';
const MAX_LIST_ROWS = 10;
const MAX_GENERIC_ROWS = 12;
const MAX_QUICK_ACTIONS = 13;
const DARK = '#262520';
const MUTED = '#66635E';
const LIGHT = '#F7F5F0';
const BORDER='#E4E0D9';
const WHITE='#FFFFFF';
const SURFACES={green:'#E7F4EC',amber:'#FFF2DD',red:'#FCE9EA',gray:'#F4F2EE',blue:'#EAF0F8'};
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
  pending: 'รอส่งมอบ', renting: 'กำลังเช่า', completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิก', canceled: 'ยกเลิก', paid: 'ชำระครบแล้ว',
  partial: 'ชำระบางส่วน', unpaid: 'ยังไม่ชำระ',
  perfect: 'สภาพดีมาก', good: 'สภาพดี', normal:'สภาพปกติ',
  overdue: 'เกินกำหนด', unavailable: 'ไม่ว่าง', unknown:'ไม่ทราบสถานะ', overpaid:'ชำระเกินยอด', exceptional:'ยอดชำระผิดปกติ',
};
const statusColors = {
 available:'green', completed:'green', paid:'green', perfect:'green', good:'green',
 pending:'amber', partial:'amber', unpaid:'amber', flawed:'amber',
 inuse:'blue', renting:'blue', testing:'amber', maintenance:'red', broken:'red', overdue:'red', unavailable:'red',
 cancelled:'gray', canceled:'gray', unknown:'gray', overpaid:'red', exceptional:'red'
};
export const formatStatus = value => statusLabels[statusKey(value)] ?? 'ไม่ทราบสถานะ';
const statusTone = value => PALETTE[statusColors[statusKey(value)] ?? 'gray'];
export function formatMethod(value,kind='pickup') {
  const key=statusKey(value);
  if (['inpersonpickup','inperson','meetup','รับเอง','นัดรับ','คืนเอง','นัดคืน'].includes(key)) return kind==='return'?'คืนเอง':'รับเอง';
  if (['lm/grab/flash','lm','lineman/grab','grab','lineman','lalamove','grab/lineman','flash','flashexpress','grab/lineman/flash','lineman/grab/flash','messenger','แมส','แมสเซนเจอร์','แมสเซ็นเจอร์','ลาล่ามูฟ','แฟลช','แฟลชเอ็กซ์เพรส'].includes(key))return 'LM / Grab / Flash';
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
function filterLines(summary){
  const lines=typeof summary==='string'?[summary]:asArray(summary);
  const visible=[...new Set(lines.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()))]
    .filter(x=>!(/^(?:ทุกกล้อง|กล้องทั้งหมด|ทุกสถานะ|ทุกสภาพ|แสดงทุกสถานะ|เรียงชื่อ|เรียงตามวันเริ่มเช่า|ทุกยอดชำระ|ทุกการชำระเงิน|\d+ (?:ตัว|รายการ)|พบ \d+ รายการ|ว่าง \d+ ตัว · ไม่ว่าง \d+ ตัว)$/u.test(x))).slice(0,5);
  return visible.length?[small(visible.join(' · '))]:[];
}
function summaryMetric(label,value,tone='gray') {
  return vertical([small(label),labelText(count(value),{size:'xl',weight:'bold',color:PALETTE[tone]??DARK})],{flex:1,spacing:'xs',backgroundColor:tone==='gray'?LIGHT:(SURFACES[tone]??LIGHT),cornerRadius:'8px',paddingAll:'8px'});
}
export function formatFullDate(value){
  const p=dayParts(value);if(!p)return formatDate(value);
  return new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Bangkok'}).format(new Date(p.ms+43200000));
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
  const short=String(value??'').trim().length<=16;
  return {type:'box',layout:'horizontal',spacing:'sm',contents:[
    labelText(label,{size:'xs',color:MUTED,flex:short?3:2}),
    labelText(value,{size:'sm',color,weight:bold?'bold':'regular',flex:short?2:3,align:'end'}),
  ]};
}
function longField(label,value) {
  return vertical([small(label),labelText(value,{maxChars:400})]);
}
function row(title, ...detail) {
  return vertical([labelText(title, { weight: 'bold' }), ...detail.filter(Boolean).map(x=>typeof x==='string'?small(x):x)]);
}
function divider() { return { type: 'separator', color: BORDER }; }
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
export function postbackAction(label, intent, input='', displayText) {
  if(typeof intent!=='string'||!/^[-_a-z0-9]+$/i.test(intent))return null;
  const data=new URLSearchParams({action:intent,...(input!==''?{input:String(input)}:{})}).toString();
  return data.length<=300?{type:'postback',label:safe(label,20),data,displayText:safe(displayText??label,300)}:null;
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
  const seen=new Set();
  return (Array.isArray(values)?values:[values]).map(lineAction).filter(value=>{
    if(!value||!['message','postback','uri','datetimepicker'].includes(value.type)||typeof value.label!=='string')return false;
    const key=value.type+':'+(value.text??value.data??value.uri??value.label);if(seen.has(key))return false;seen.add(key);return true;
  });
}
function intentOf(act) {
  return act?.type==='postback'?new URLSearchParams(act.data).get('action'):null;
}
const destructive=act=>['cancelbooking','canceldraft','cancel-workflow'].includes(intentOf(act))||/^ยกเลิก(?:การจอง|ร่าง)?$/.test(String(act?.label??'').trim());
export function flexButton(value,{primary=false,tone,link=false}={}) {
  const act=actionArray(value)[0];if(!act)return null;
  const style=primary?'primary':link||destructive(act)?'link':'secondary';
  const color=style==='primary'?(PALETTE[tone]??PALETTE.primary)
    :style==='link'?(PALETTE[tone]??(destructive(act)?PALETTE.red:PALETTE.blue))
    :(tone?SURFACES[tone]??null:null);
  return {type:'button',height:'sm',style,...(color?{color}:{}),action:act};
}
const PILL_BORDERS={green:'#C2DEC9',amber:'#F0D5A6',blue:'#C2D6EE',red:'#F1C6CA',neutral:BORDER};
function pill(value,{tone='neutral',compact=false,tight=false,wrap=true,flex=1}={}){
  const act=actionArray(value)[0];if(!act)return null;
  if(destructive(act))return {...flexButton(act,{link:true}),...(flex?{flex}:{})};
  const bg=tone==='neutral'?WHITE:(SURFACES[tone]??WHITE);
  const textColor=tone==='neutral'?DARK:(PALETTE[tone]??DARK);
  return {
    type:'box',layout:'vertical',action:act,...(flex?{flex}:{flex:0}),
    backgroundColor:bg,borderColor:PILL_BORDERS[tone]??BORDER,borderWidth:'1px',
    cornerRadius:'8px',justifyContent:'center',alignItems:'center',
    paddingTop:tight?'4px':compact?'5px':'7px',paddingBottom:tight?'4px':compact?'5px':'7px',
    paddingStart:tight?'8px':'10px',paddingEnd:tight?'8px':'10px',
    contents:[labelText(act.label,{align:'center',weight:'bold',color:textColor,size:compact||tight?'xs':'sm',wrap,maxChars:40,flex:0})],
  };
}
function buttonRow(actions,{primary=false,links=true,compact=false,tones=[]}={}) {
  return {type:'box',layout:'horizontal',spacing:'xs',alignItems:'center',contents:actionArray(actions).map((act,index)=>primary&&index===0?{...flexButton(act,{primary:true}),flex:1}:links?{...flexButton(act,{link:true}),flex:1}:pill(act,{tone:tones[index]??'neutral',compact,flex:1}))};
}
function rowActions(values,{max=3}={}) {
  const actions=actionArray(values).slice(0,max);
  if(!actions.length)return null;
  return actions.length===3&&actions.some(a=>a.label.length>12)?vertical([buttonRow(actions.slice(0,2)),buttonRow(actions.slice(2))],{spacing:'none'}):buttonRow(actions);
}
function listFooter(actions,quick){
  const pages=actionArray(quick).filter(a=>/^หน้า(?:ก่อน|ถัดไป)$/.test(a.label));
  return [...(pages.length?[divider(),buttonRow(pages,{links:true})]:[]),...contextualFooter(actions,{primary:false})];
}
function contextualFooter(actions,{primary=true,max=6}={}) {
  const rows=actionArray(actions).slice(0,max);
  const uris=rows.filter(a=>a.type==='uri');
  const regular=rows.filter(a=>a.type!=='uri');
  const result=[];
  if(primary&&regular.length)result.push(flexButton(regular.shift(),{primary:true}));
  for(let i=0;i<regular.length;i+=2)result.push(buttonRow(regular.slice(i,i+2),{links:false}));
  if(uris.length){
    if(result.length)result.push(divider());
    result.push(buttonRow(uris.slice(0,2),{links:true}));
  }
  return result;
}
function horizontal(items,opts={}){return {type:'box',layout:'horizontal',spacing:'sm',contents:items.filter(Boolean),...opts};}
const NAV_ICON_ROOT='https://raw.githubusercontent.com/Pera208/koichao-line-bot/c361b649cc08a2c14ff03504bdf6d345a91046a6/assets/icons/';
const DETAIL_ICON_ROOT='https://raw.githubusercontent.com/Pera208/koichao-line-bot/main/assets/icons/';
const BRAND_LOGO_URL='https://raw.githubusercontent.com/Pera208/koichao-line-bot/main/assets/brand/koichao-logo.png';
const CAMERA_PHOTO_ROOT='https://raw.githubusercontent.com/Pera208/koichao-line-bot/main/assets/cameras/';
const CAMERA_PHOTO_SLUGS=[
  ['canon powershot a2300','canon-powershot-a2300'],
  ['fujifilm finepix j10','fujifilm-finepix-j10'],
  ['fujifilm super 120az','fujifilm-super-120az'],
  ['instax mini 12','instax-mini-12'],
  ['instax mini 9','instax-mini-9'],
  ['nikon coolpix s2600','nikon-coolpix-s2600'],
  ['nikon coolpix s6','nikon-coolpix-s6'],
  ['samsung dv 300f','samsung-dv-300f'],
  ['samsung dv300f','samsung-dv-300f'],
  ['samsung vega 77i','samsung-vega-77i'],
];
export function cameraPhotoUrl(name){
  const clean=String(name??'').trim().toLowerCase().replace(/\s+/g,' ');
  if(!clean)return null;
  for(const [key,slug] of CAMERA_PHOTO_SLUGS){
    if(clean===key||clean.includes(key))return CAMERA_PHOTO_ROOT+slug+'.jpg';
  }
  return null;
}
function cameraThumb(url,size=44,{bg=WHITE,radius='8px',pad=2,border=BORDER}={}){
  if(!url)return null;
  const inner=Math.max(24,size-pad*2);
  return vertical([{type:'image',url,size:inner+'px',aspectRatio:'1:1',aspectMode:'fit',align:'center',gravity:'center'}],{
    flex:0,width:size+'px',height:size+'px',backgroundColor:bg,borderColor:border,borderWidth:'1px',
    cornerRadius:radius,justifyContent:'center',alignItems:'center',
  });
}
function bookingCameraPhotos(booking,byId,rows){
  const urls=[];
  const add=name=>{const url=cameraPhotoUrl(name);if(url&&!urls.includes(url))urls.push(url);};
  for(const id of asArray(booking?.cameraIds))add(byId?.get?.(id));
  if(!urls.length&&typeof booking?.camera==='string')for(const part of booking.camera.split('+'))add(part);
  if(!urls.length&&Array.isArray(rows)){
    const row=rows.find(r=>r?.label==='กล้อง'&&typeof r?.value==='string');
    if(row)for(const part of row.value.split('+'))add(part);
  }
  return urls;
}
function headerPhotoNode(urls,size=72){
  if(!urls?.length)return null;
  if(urls.length===1)return cameraThumb(urls[0],size,{bg:WHITE,radius:'12px',pad:4});
  return horizontal(urls.slice(0,2).map(u=>cameraThumb(u,48,{bg:WHITE,radius:'8px',pad:2})),{flex:0,spacing:'xs',alignItems:'center'});
}
const DETAIL_ICONS=new Set(['phone','map-pin']);
function icon(name,size=20){return {type:'image',url:(DETAIL_ICONS.has(name)?DETAIL_ICON_ROOT:NAV_ICON_ROOT)+name+'.png',size:size+'px',aspectRatio:'1:1',aspectMode:'fit',align:'center',gravity:'center',flex:0};}
function chevron(){return labelText('›',{size:'lg',color:MUTED,flex:0,gravity:'center'});}
function tappable(items,act,opts={}){
 const action=actionArray(act)[0];return horizontal([...items,action?chevron():null],{...opts,...(action?{action}:{}),paddingTop:'4px',paddingBottom:'4px'});
}
function tile(act,iconName,{primary=false,inline=false,subtle=false}={}){
 const action=actionArray(act)[0];if(!action)return null;
 const label=labelText(action.label,{align:'center',weight:subtle?'regular':'bold',color:primary?WHITE:subtle?MUTED:DARK,size:'sm',...(inline?{flex:0}: {})});
 const picture=icon(iconName,subtle?17:20);
 return {...(inline?horizontal([picture,label],{justifyContent:'center',alignItems:'center',spacing:'xs'}):vertical([picture,label],{alignItems:'center',spacing:'xs'})),action,flex:1,
 paddingAll:subtle?'6px':'8px',backgroundColor:primary?PALETTE.primary:subtle?WHITE:LIGHT,...(primary?{borderColor:PALETTE.primary,borderWidth:'1px'}:subtle?{}:{borderColor:BORDER,borderWidth:'1px'}),cornerRadius:'8px',height:subtle?'34px':inline?'42px':'52px',justifyContent:'center'};
}
function metric(label,value,tone,act,{surface=false}={}){
 const action=actionArray(act)[0];
 return vertical([small(label),labelText(count(value),{size:'xxl',weight:'bold',color:PALETTE[tone]??DARK})],{flex:1,spacing:'xs',...(surface?{backgroundColor:tone==='gray'?SURFACES.gray:(SURFACES[tone]??SURFACES.gray),cornerRadius:'8px',paddingAll:'9px'}:{}),...(action?{action}: {})});
}
function badge(text,tone='gray'){return labelText(text,{size:'xs',color:PALETTE[tone]??MUTED,weight:'bold',align:'end',flex:0});}
function statusPill(text,tone='gray',{solid=false}={}){const bg=solid?(PALETTE[tone]??MUTED):(SURFACES[tone]??SURFACES.gray);const color=solid?WHITE:(PALETTE[tone]??MUTED);return {type:'box',layout:'vertical',flex:0,backgroundColor:bg,cornerRadius:solid?'8px':'6px',paddingTop:solid?'3px':'2px',paddingBottom:solid?'3px':'2px',paddingStart:solid?'9px':'7px',paddingEnd:solid?'9px':'7px',justifyContent:'center',alignItems:'center',contents:[labelText(text,{size:'xs',color,weight:'bold',align:'center',flex:0,wrap:false})]};}
function findAction(links,regexp){return actionArray(links).find(a=>regexp.test(a.label))??null;}
function relabel(act,label){return act?{...act,label:safe(label,20),...(act.type==='postback'?{displayText:safe(label,300)}:{})}:null;}
function actionKey(a){return a?.type+':'+(a?.data??a?.text??a?.uri??a?.label);}
function collectActions(node,out=new Set()){if(!node||typeof node!=='object')return out;if(node.action)out.add(actionKey(node.action));for(const key of ['header','body','footer','hero'])if(node[key])collectActions(node[key],out);for(const child of Array.isArray(node.contents)?node.contents:[])collectActions(child,out);return out;}
export function textMessage(text) {
  return { type: 'text', text: safe(text, 5000) };
}
const iconRoot='https://raw.githubusercontent.com/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/';
const BASE_ICONS=new Set(['book','available','calendar','quote','pickup','return','edit','payment','today','revenue','stock','help','menu','incomplete','chat','offline']);
const NAV_ICONS=new Set(['calendar-plus','calendar-plus-light','calendar-search','camera','brand-camera','arrow-up-right','arrow-down-left','wallet','clock']);
function iconUrlFor(name){
  if(!name)return null;
  if(BASE_ICONS.has(name))return iconRoot+name+'.png';
  if(NAV_ICONS.has(name))return NAV_ICON_ROOT+name+'.png';
  return DETAIL_ICON_ROOT+name+'.png';
}
const quickIcons=new Map([['#เมนู','menu'],['#วันนี้','today'],['#เช็กกล้องว่าง','available'],['#สต็อกกล้อง','stock'],['#คลังกล้อง','camera'],['#ตารางเช่า','calendar'],['#จองกล้อง','book'],['#คำนวณราคา','quote'],['#แก้ไขการจอง','edit'],['#รับกล้อง','pickup'],['#ส่งมอบกล้อง','arrow-up-right'],['#คืนกล้อง','return'],['#รับคืนกล้อง','arrow-down-left'],['#ชำระเงิน','payment'],['#การเงิน','wallet'],['#สรุปรายได้','revenue'],['#แบบฟอร์มจอง','today'],['#ถามร้าน','chat'],['#ช่วยเหลือ','help'],['#ยกเลิก','x'],['#ยกเลิกร่าง','x']]);
function quickIconName(act){
  if(!act)return null;
  if(act.type==='datetimepicker')return 'calendar';
  if(act.type==='message'){
    const key=String(act.text??'').split(/\s+/)[0];
    if(quickIcons.has(key))return quickIcons.get(key);
  }
  const label=String(act.label??'').trim();
  const verb=intentOf(act)??'';
  if(/^ลอง/.test(label))return 'refresh';
  if(/^ยกเลิก/.test(label)||['cancel-workflow','cancelinput','canceldraft','cancelbooking'].includes(verb))return 'x';
  if(label==='หน้าก่อน')return 'arrow-left';
  if(label==='หน้าถัดไป')return 'arrow-right';
  if(/^(?:กลับ|ย้อนกลับ)/.test(label))return label==='กลับเมนู'?'menu':'arrow-left';
  if(/^(?:เปลี่ยนช่วงวัน|เลือกช่วงวัน|เลือกช่วงอื่น)$/.test(label))return 'calendar';
  if(label==='ตัวกรอง'||verb.endsWith('-filter'))return 'filter';
  if(label==='ค้นหา'||verb.endsWith('-search'))return 'available';
  if(label==='เกินกำหนด')return 'incomplete';
  if(verb==='menu')return 'menu';
  if(verb==='calendar'||verb==='allbookings')return 'calendar';
  if(verb==='today')return 'today';
  if(['available','available-context','available-ranges','conflicts'].includes(verb))return 'calendar-search';
  if(verb==='stock'||verb==='inventorydetail')return 'camera';
  if(['quote','quote-context','quote-available'].includes(verb))return 'quote';
  if(verb==='select-pickup'||verb==='pickup')return 'arrow-up-right';
  if(verb==='select-return'||verb==='return')return 'arrow-down-left';
  if(['select-payment','payment','finance'].includes(verb))return 'wallet';
  if(verb==='revenue'||verb==='revenue-context')return 'revenue';
  if(['select-edit','edit','editdraft'].includes(verb))return 'edit';
  if(['book','book-context','booking-resume'].includes(verb))return 'calendar-plus';
  if(verb==='bookform')return 'today';
  if(verb==='bookingdetails')return 'available';
  if(verb==='businessquery')return 'chat';
  if(verb==='booking-choice'){
    if(/รับเอง|คืนเอง/.test(label))return 'map-pin';
    if(/ข้าม|ไม่ระบุ/.test(label))return 'arrow-right';
    return 'calendar';
  }
  if(verb==='read-jump'){
    if(/จอง/.test(label))return 'calendar-plus';
    if(/ราคา/.test(label))return 'quote';
    if(/ดูคิว|ว่าง/.test(label))return 'calendar-search';
    if(/ชำระ/.test(label))return 'wallet';
    if(/ส่งมอบ/.test(label))return 'arrow-up-right';
    if(/รับคืน/.test(label))return 'arrow-down-left';
    if(/แก้/.test(label))return 'edit';
  }
  return 'arrow-right';
}
export function quickAction(label, text) {
  const key=String(text).split(/\s+/)[0], url=iconUrlFor(quickIcons.get(key));
  return { type: 'action', ...(url?{imageUrl:url}:{}), action: action(label, text) };
}
export function dateAction(label, intent, initial, input='') {
  return {type:'action',imageUrl:iconRoot+'calendar.png',action:{type:'datetimepicker',label:safe(label,20),data:new URLSearchParams({action:intent,...(input?{input}: {})}).toString(),mode:'date',...(initial?{initial}: {})}};
}
const menu = () => quickAction('กลับเมนู', '#เมนู');
export function withQuick(message, actions = []) {
  const compact = asArray(actions).filter(Boolean).map(item=>{
    const wrapped=item.type==='action'?item:{type:'action',action:item};
    if(wrapped.imageUrl)return wrapped;
    const url=iconUrlFor(quickIconName(wrapped.action));
    return url?{...wrapped,imageUrl:url}:wrapped;
  });
  const attached=collectActions(message.contents),seen=new Set(),seenLabels=new Set(['กลับเมนู']);
  const unique=compact.filter(item=>{
    const a=item.action;
    if(!a||a.text==='#เมนู'||intentOf(a)==='menu'||attached.has(actionKey(a)))return false;
    const label=(a.label??'').trim();
    if(label==='เมนู'&&(!a.text||a.text==='#เมนู'||intentOf(a)==='menu'))return false;
    const key=actionKey(a);if(seen.has(key)||(label&&seenLabels.has(label)))return false;
    seen.add(key);if(label)seenLabels.add(label);return true;
  });
  // Filter panels are an intentional selector and may have more choices; regular
  // read cards prioritize navigation, then use 3–5 immediate context actions.
  const advanced=/ตัวกรอง|เลือก|ฉบับร่าง|ยืนยัน|ร่างรอยืนยัน|ค้นหาและเลือก/.test(message.altText??message.text??'');
  const set=advanced?unique.slice(0,MAX_QUICK_ACTIONS-1):[...unique].sort((a,b)=>{
   const priority=x=>/^(หน้า|ถัดไป|ก่อนหน้า|ดูเพิ่ม|ย้อนกลับ|กลับไป|กลับผล|เปลี่ยน|ตัวกรอง|ค้นหา|ส่งข้อความ)/.test(x.action.label)?0:1;
   return priority(a)-priority(b);
  }).slice(0,4);
  return { ...message, quickReply: { items: [...set, menu()] } };
}
function card(title, subtitle, contents, quick = [], footer = [], {tone='gray',showMenu=true,customHeader,altText}={}) {
  const header = customHeader??[labelText(title, { size: 'xl', weight: 'bold',maxChars:600 }),subtitle?small(subtitle,tone==='gray'?MUTED:PALETTE[tone]??MUTED):null];
  const message={
    type: 'flex', altText: safe(altText??(subtitle ? `${title} · ${subtitle}` : title), 399),
    contents: {
      type: 'bubble', size: 'mega',
      header: vertical(header,{backgroundColor:WHITE,spacing:'xs',paddingAll:'14px',paddingBottom:'8px'}),
      body: vertical(contents.length ? contents : [small('ไม่มีรายการ')],{backgroundColor:WHITE,spacing:'sm',paddingAll:'14px',paddingTop:'6px'}),
      ...(footer.length ? { footer: vertical(footer,{backgroundColor:WHITE,spacing:'xs',paddingAll:'14px',paddingTop:'6px'}) } : {}),
    },
  };
  if(showMenu)return withQuick(message,quick);
  const compact=asArray(quick).filter(Boolean).map(item=>item.type==='action'?item:{type:'action',action:item}).slice(0,MAX_QUICK_ACTIONS);
  return compact.length?{...message,quickReply:{items:compact}}:message;
}
export function mainMenuCard({today,metrics,summary,metricActions={},nextTask,resumeDraft=false,resumeWorkflow=false,dataUnavailable=false,quick,actions=[]}={}){
  const live=metrics??summary;
  const nav=[['เช็กกล้องว่าง','#เช็กกล้องว่าง','calendar-search'],['ตารางเช่า','#ตารางเช่า','calendar'],['คลังกล้อง','#คลังกล้อง','camera'],['คำนวณราคา','#คำนวณราคา','quote'],['ส่งมอบกล้อง','#ส่งมอบกล้อง','arrow-up-right'],['รับคืนกล้อง','#รับคืนกล้อง','arrow-down-left']];
  const next=nextTask&&{name:nextTask.cameraNames??nextTask.camera??'รายการจอง',time:formatTime(/return/.test(nextTask.kind)?nextTask.booking?.returnScheduledAt:nextTask.booking?.pickupScheduledAt),label:/return/.test(nextTask.kind)?'รับคืน':'ส่งมอบ'};
  const m=live??{},taskAction=metricActions.pickup||metricActions.return||metricActions.overdue;
  const fallback=postbackAction('งานวันนี้','today');
  const metricsRow=horizontal([
    metric('ส่งมอบวันนี้',m.pickups,m.pickups>0?'amber':'gray',metricActions.pickup??fallback,{surface:true}),
    metric('รับคืนวันนี้',m.returns,m.returns>0?'blue':'gray',metricActions.return??fallback,{surface:true}),
    metric('เกินกำหนด',m.overdue,m.overdue>0?'red':m.overdue===0?'green':'gray',metricActions.overdue??fallback,{surface:true})
  ],{spacing:'xs'});
  const nextRow=tappable([icon('clock',17),vertical([labelText(next?detailLine(next.time?next.time+' น.':'',next.label+' '+(Array.isArray(next.name)?next.name.join(' + '):next.name)):dataUnavailable?'เปิดงานวันนี้':'ไม่มีงานถัดไปวันนี้',{weight:'bold',size:'sm'}),small(next?(nextTask.date===today?'งานถัดไปวันนี้':nextTask.date&&today&&nextTask.date<today?'เกินกำหนด · '+formatDate(nextTask.date):'งานถัดไป · '+formatDate(nextTask.date)):dataUnavailable?'ลองโหลดงานอีกครั้ง':'ดูรายการงานทั้งหมด')],{flex:1})],nextTask?.action??fallback,{backgroundColor:nextTask?.date&&today&&nextTask.date<today?SURFACES.red:LIGHT,cornerRadius:'7px',paddingAll:'8px'});
  const resume=[resumeDraft?postbackAction('กลับไปยังฉบับร่าง','booking-resume'):null,resumeWorkflow?postbackAction('ทำรายการต่อ','resume-workflow'):null].filter(Boolean);
  const body=[divider(),small(today?formatFullDate(today):'งานวันนี้'),...(live&&!dataUnavailable?[metricsRow,...(m.overdue>0&&((m.latePickup??0)>0||(m.overdueReturn??0)>0)?[small(detailLine(m.latePickup?'เลยกำหนดส่งมอบ '+count(m.latePickup):'',m.overdueReturn?'เลยกำหนดคืน '+count(m.overdueReturn):''),PALETTE.red)]:[])]:[small('โหลดสรุปงานไม่สำเร็จ',PALETTE.amber)]),nextRow,
    ...resume.map(act=>flexButton(act,{link:true})),tile(action('สร้างการจอง','#จองกล้อง'),'calendar-plus-light',{primary:true,inline:true}),
    ...Array.from({length:3},(_,i)=>horizontal(nav.slice(i*2,i*2+2).map(([label,intent,name])=>tile(action(label,intent),name)),{spacing:'xs'})),divider(),
    tappable([icon('wallet',19),labelText('รายได้และการชำระเงิน',{weight:'bold',flex:1})],action('รายได้และการชำระเงิน','#การเงิน')),
    horizontal([tile(action('ถามร้าน','#ถามร้าน'),'chat',{inline:true,subtle:true}),tile(action('ช่วยเหลือ','#ช่วยเหลือ'),'help',{inline:true,subtle:true})],{spacing:'xs'}),...contextualFooter(actions,{primary:false})];
  const header=[horizontal([vertical([{type:'image',url:BRAND_LOGO_URL,size:'40px',aspectRatio:'1:1',aspectMode:'fit',align:'center',gravity:'center'}],{flex:0,width:'46px',height:'46px',backgroundColor:WHITE,borderColor:BORDER,borderWidth:'1px',cornerRadius:'10px',justifyContent:'center',alignItems:'center'}),vertical([labelText('ค่อยเช่า',{weight:'bold',size:'xxl'}),small('ระบบจัดการร้าน')],{flex:1,spacing:'none'})],{alignItems:'center',spacing:'sm'})];
  return card('ค่อยเช่า 📷',null,body,quick??[],[],{showMenu:false,customHeader:header,altText:'ค่อยเช่า 📷 · เมนูจัดการร้าน'});
}
export function financeMenuCard({actions,summary,quick=[]}={}){
  const nav=actions??[postbackAction('รายการค้างชำระ','select-payment'),postbackAction('บันทึกการชำระ','payment'),postbackAction('สรุปรายได้','revenue')];
  const contents=[];
  if(summary){
    const outstanding=summary.outstandingCount,unknown=summary.unknownCount,exceptional=summary.exceptionalCount;
    contents.push(horizontal([
      metric('ค้างชำระ',outstanding,outstanding>0?'amber':'gray',nav[0],{surface:true}),
      metric('ไม่ทราบยอด',unknown,'gray',nav[1],{surface:true}),
    ],{spacing:'xs'}));
    if(Number.isSafeInteger(exceptional)&&exceptional>0){
      contents.push(small(`ยอดชำระผิดปกติ/เกินยอด ${count(exceptional)} รายการ`,PALETTE.red));
    }
    contents.push(divider());
  }
  contents.push(...contextualFooter(nav,{primary:false}));
  return card('การเงิน','ตรวจยอดและบันทึกการชำระ',contents,quick);
}
const noteworthyCondition=condition=>['flawed','maintenance','broken','testing'].includes(statusKey(condition))?formatStatus(condition):null;

export function stockCard({ inventory, totals, filter, filterSummary, emptyText, limit, offset=0, actionFor, actions=[], quick } = {}) {
  let cameras = asArray(inventory);
  if (typeof filter === 'string' && filter.trim()) {
    const needle = statusKey(filter);
    cameras = cameras.filter(camera => [camera.name, camera.status, camera.condition, formatStatus(camera.status)]
      .some(field => statusKey(field).includes(needle)));
  }
  const contents=[...filterLines(filterSummary??(filter?['สถานะ/ค้นหา: '+filter]:[]))];
  const entries=cameras.slice(safeOffset(offset),safeOffset(offset)+sizeLimit(limit));
  const known=entries.filter(c=>typeof (c.availabilityToday?.available??c.availabilityToday)==='boolean');
  if(totals)contents.push(small(`ว่างวันนี้ ${count(totals.available)} · ไม่ว่าง ${count(totals.unavailable)}`));
  else if(known.length)contents.push(small(`หน้านี้ว่าง ${known.filter(c=>(c.availabilityToday?.available??c.availabilityToday)===true).length} · ไม่ว่าง ${known.filter(c=>(c.availabilityToday?.available??c.availabilityToday)===false).length}`));
  const stockNav=actionArray(quick).filter(a=>/^(ค้นหา|ตัวกรอง)$/.test(a.label)).slice(0,2).map(a=>relabel(a,a.label==='ค้นหา'?'ค้นหากล้อง':a.label));
  if(stockNav.length)contents.push(buttonRow(stockNav,{links:false}),divider());
  contents.push(...listRows(cameras,sizeLimit(limit),camera=>{
    const links=actionArray(actionFor?.(camera)),detail=findAction(links,/รายละเอียด/)??links[0];
    const available=camera.availabilityToday?.available??camera.availabilityToday;
    const selection=detail?.label?.includes('เอากล้องนี้ออก')?'เลือกแล้ว':detail?.label?.includes('เลือกกล้องนี้')?'เลือก':null;
    const physical=camera.physicalStatus??camera.status;
    const sub=detailLine(camera.category??camera.type,noteworthyCondition(camera.condition),formatMoney(camera.pricePerDay)+'/วัน',formatStatus(physical));
    const photo=cameraThumb(cameraPhotoUrl(camera.name),54,{bg:LIGHT,radius:'10px',pad:4})??icon('camera',23);
    return vertical([tappable([photo,vertical([labelText(safe(camera.name,140),{weight:'bold'}),small(sub)],{flex:1}),badge(selection??(available===true?'ว่างวันนี้':available===false?(camera.operationalLabel?.includes('ติดจอง')?'ติดจอง':'ไม่ว่าง'):camera.operationalLabel??'ยังไม่เช็ก'),selection?(selection==='เลือกแล้ว'?'green':'blue'):available===true?'green':available===false?'amber':'gray')],detail,{alignItems:'center'}),
       ...(links.length>1?[rowActions(links.filter(a=>a!==detail),{max:2})]:[])]);
  },offset));
  if(!cameras.length) contents.push(labelText(emptyText??'ไม่พบกล้องที่ตรงกับตัวกรอง ลองเปลี่ยนตัวกรอง'));
  if(entries.some(c=>!c.operationalLabel&&typeof c.availabilityToday!=='boolean'&&typeof c.availabilityToday?.available!=='boolean'))contents.push(small('สถานะคลัง ≠ คิวว่างตามวันเช่า'));
  return card('คลังกล้อง',`${cameras.length} ตัว`,contents,quick??[],listFooter(actions,quick));
}

function reasonLabel(reason) {
  if(typeof reason!=='string')return '';
  if(/ทับซ้อน/.test(reason))return 'ติดจอง';
  if(/ไม่ได้ระบุกล้อง|วันที่ไม่สมบูรณ์|ช่วงวันที่ถูกต้อง/.test(reason))return 'ข้อมูลรายการจองไม่ครบ · ตรวจ Notion';
  if(/เลยวันคืน|เลยกำหนดคืน/.test(reason))return 'เลยกำหนดคืน · ยังไม่รับคืน';
  if(/Maintenance|Broken|Testing|ไม่พร้อมให้เช่า/i.test(reason))return 'กล้องไม่พร้อมใช้งาน';
  if(/In Use|ระหว่างใช้งาน/i.test(reason))return 'กล้องอยู่ระหว่างใช้งาน';
  if(/สถานะกล้องไม่ชัดเจน/.test(reason))return 'สถานะกล้องไม่ชัดเจน';
  return safe(reason,120);
}
export function availabilityCard({ startDate, endDate, results, totals, filterSummary, emptyText, offset=0, limit=10, actionFor, metricActions={}, actions=[], quick } = {}) {
  // Staff primarily use availability to find a camera to rent. Show free rows
  // first, while the summary and conflict filter preserve blocked exceptions.
  const entries = [...asArray(results)].sort((a,b)=>Number(b?.available===true)-Number(a?.available===true));
  const filteredAvailable=entries.filter(entry => entry?.available === true).length;
  const availableCount=totals?.available??filteredAvailable;
  const unavailable=totals?.unavailable??(entries.length-filteredAvailable);
  const startParts=dayParts(startDate),endParts=dayParts(endDate);
  const days=startParts&&endParts&&endParts.ms>=startParts.ms?Math.round((endParts.ms-startParts.ms)/86_400_000)+1:1;
  const contents=[...filterLines(filterSummary),horizontal([metric('ว่างให้เช่า',availableCount,availableCount>0?'green':'gray',metricActions.available,{surface:true}),metric('ไม่ว่าง',unavailable,unavailable>0?'amber':'gray',metricActions.unavailable,{surface:true})],{spacing:'xs'})];
  const allNav=actionArray(quick),dateNav=allNav.find(a=>/เปลี่ยนวัน|เปลี่ยนช่วงวัน|เลือกช่วงวัน/.test(a.label)),filterNav=allNav.find(a=>a.label==='ตัวกรอง');
  const nav=[relabel(dateNav,'เปลี่ยนวัน'),filterNav].filter(Boolean);
  if(nav.length)contents.push(buttonRow(nav,{links:false,compact:true}));
  contents.push(divider(),...listRows(entries,sizeLimit(limit),(entry)=>{
    const reasons=[...new Set(asArray(entry.reasons).map(reasonLabel).filter(Boolean))],conflicts=asArray(entry.conflicts);
    const dateList=conflicts.filter(c=>dayParts(c.startDate)&&dayParts(c.endDate)).slice(0,2).map(c=>formatDateRange(c.startDate,c.endDate,{duration:false}));
    const available=entry.available===true;
    let perDay=entry.camera?.pricePerDay,tierTag='';
    try{const r=resolveDailyRate(entry.camera,days);perDay=r.cents/100;if(r.tier!=='base')tierTag=` (${r.tier})`;}catch{}
    const rateText=days>1&&typeof perDay==='number'&&Number.isFinite(perDay)?`${formatMoney(perDay)}/วัน${tierTag} · ${count(days)} วัน ${formatMoney(perDay*days)}`:`${formatMoney(perDay)}/วัน`;
    const conflictText=dateList.length?'ติดจอง: '+dateList.join(' · '):reasons.join(' · ')||'ยังยืนยันความว่างไม่ได้';
    const links=actionArray(actionFor?.(entry)),detail=findAction(links,/รายละเอียด/),conflict=findAction(links,/ดูคิว|ติดจอง/),main=available?detail:conflict??detail;
    const exception=!available&&reasons.some(r=>!/ติดจอง/.test(r));
    const statusLine={type:'text',size:'xs',wrap:true,contents:[
      {type:'span',text:available?'ว่าง':'ไม่ว่าง',color:available?PALETTE.green:exception?PALETTE.red:PALETTE.amber,weight:'bold'},
      {type:'span',text:' · '+(available?rateText:conflictText),color:MUTED},
    ]};
    const info=vertical([
      labelText(safe(entry.camera?.name??entry.camera,140),{weight:'bold'}),
      statusLine,
      ...(conflicts.length>2?[small(`อีก ${conflicts.length-2} รายการ`)]:[]),
      ...(exception&&dateList.length?[small(reasons.filter(r=>r!=='ติดจอง').join(' · '),PALETTE.red)]:[]),
    ],{flex:1,spacing:'none',...(main?{action:main}:{})});
    const remaining=links.filter(a=>a!==main).filter(a=>available||a!==detail);
    const rowActionList=available?remaining.filter(a=>a!==detail).slice(0,2).map(a=>relabel(a,/จอง/.test(a.label)?'จอง':'ราคา')):remaining.slice(0,1);
    const pills=rowActionList.map((act,i)=>pill(act,{tone:available&&(/จอง/.test(act.label)||i===0)?'green':'neutral',compact:true,tight:true,wrap:false,flex:0})).filter(Boolean);
    const photo=cameraThumb(cameraPhotoUrl(entry.camera?.name??entry.camera),40,{bg:WHITE,radius:'8px',pad:2});
    const rowParts=[photo,info,pills.length?horizontal(pills,{flex:0,spacing:'xs',alignItems:'center'}):null].filter(Boolean);
    const row=rowParts.length>1?horizontal(rowParts,{alignItems:'center',spacing:'xs'}):info;
    const critical=asArray(entry.warnings).filter(w=>!/custody\/delivery buffer|ช่วงวันที่รวมวันแรก|เผื่อเวลารับส่ง|ไม่รวมวันเผื่อจัดส่ง/.test(String(w))).slice(0,1);
    return critical.length?vertical([row,...critical.map(w=>small(w,PALETTE.amber))],{spacing:'xs'}):row;
  },offset));
  if(!entries.length)contents.push(labelText(emptyText??'ไม่พบกล้องที่ตรงกับตัวกรอง ลองเปลี่ยนตัวกรอง'));
  else contents.push(small('แตะชื่อกล้องเพื่อดูรายละเอียด'));
  return card('เช็กกล้องว่าง',formatDateRange(startDate,endDate,{duration:true}),contents,quick??[],listFooter(actions,quick));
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
function paymentInfo(b) { return derivePaymentState(b); }
function paymentSummary(p) {
  if(p.status==='Unknown')return p.paid===null?p.label:detailLine(p.label,'บันทึกแล้ว '+formatMoney(p.paid));
  if(p.status==='Exceptional')return p.label;
  if(p.status==='Overpaid')return p.label+' '+formatMoney(p.overpayment);
  if(p.outstanding>0)return p.label+' · ค้าง '+formatMoney(p.outstanding);
  return p.label;
}
function overdueDaysLabel(eventDate,today,kind) {
  const e=dayParts(eventDate),t=dayParts(today);
  if(!e||!t||e.ms>=t.ms)return null;
  const days=Math.round((t.ms-e.ms)/86_400_000);
  if(days<=0)return null;
  return (kind==='pickup-overdue'?'เลยวันรับ ':'เกินคืน ')+count(days)+' วัน';
}
function bookingLine(booking,byId,{bookingRef,includeCustomerFields=false,actionFor,kind='schedule',groupLabel,compact=false,showDirect=false,showRef,today}={}) {
  const name=cameraNames(booking,byId),customer=includeCustomerFields?customerName(booking):null;
  const ref=refOf(booking,bookingRef);
  const useReturn=kind==='return'||kind==='overdue'||kind==='return-overdue'||(kind==='next'||kind==='schedule')&&statusKey(booking.status)==='renting';
  const eventKind=useReturn?'return':'pickup';
  const times=kind==='payment'?'':formatTime(useReturn?booking.returnScheduledAt:booking.pickupScheduledAt);
  const overdue=['pickup-overdue','return-overdue','overdue'].includes(kind);
  const p=paymentInfo(booking),pay=paymentSummary(p),eventDate=useReturn?booking.endDate:booking.startDate;
  const lateLabel=overdue?overdueDaysLabel(eventDate,today,kind):null;
  const statusText=overdue?(lateLabel??(kind==='pickup-overdue'?'เลยกำหนดส่งมอบ':'เกินกำหนดคืน')):formatStatus(booking.status);
  const statusToneKey=overdue?'red':statusColors[statusKey(booking.status)]??'gray';
  const links=actionFor?.(booking);
  const allLinks=actionArray(links),detail=findAction(allLinks,/รายละเอียด|เปิดรายการ/)??null;
  // Tapping any row consistently opens booking details (or the sole action if no detail link exists).
  const primary=detail??allLinks[0]??null;
  const directAction=allLinks.find(a=>a!==primary)??null;
  const parts=dayParts(eventDate);
  const dateBox=parts?vertical([small(MONTHS_SHORT[parts.month-1]),labelText(String(parts.day),{size:'xl',weight:'bold',align:'center'})],{flex:0,width:'44px',height:'48px',backgroundColor:SURFACES[overdue?'red':statusKey(booking.status)==='pending'?'amber':'gray'],...(overdue?{borderColor:'#F1C6CA',borderWidth:'1px'}:{}),cornerRadius:'8px',paddingAll:'4px',alignItems:'center',justifyContent:'center'}):null;
  const photo=cameraThumb(bookingCameraPhotos(booking,byId)[0],38,{bg:WHITE,radius:'7px',pad:2});
  if(compact){
    const method=formatMethod(useReturn?booking.returnMethod:booking.pickupMethod,eventKind);
    const meta=kind==='payment'?paymentSummary(p):kind==='logistics'?booking.logisticsNote??booking.logisticsLabel??'ข้อมูลนัดรับส่งไม่ครบ':detailLine(times?times+' น.':'เวลาไม่ระบุ',method);
    const topLine=lateLabel?horizontal([labelText(name,{weight:'bold',flex:1}),badge(lateLabel,'red')],{alignItems:'center'}):labelText(name,{weight:'bold'});
    const row=tappable([dateBox,photo,vertical([topLine,small(detailLine(customer,meta),kind==='payment'?statusTone(p.status):MUTED),...(kind!=='payment'&&p.status!=='Paid'?[small(pay,statusTone(p.status))]:[])],{flex:1,spacing:'xs'})],primary,{alignItems:'center',spacing:'xs',paddingTop:'3px',paddingBottom:'3px'});
    return showDirect&&directAction?vertical([row,pill(directAction,{tone:'green',compact:true})],{spacing:'xs'}):row;
  }
  const details=vertical([
    horizontal([labelText(name,{weight:'bold',flex:1}),badge(statusText,statusToneKey)],{alignItems:'flex-start'}),
    small(detailLine(customer,formatDateRange(booking.startDate,booking.endDate))),
    ...(kind!=='payment'?[small(detailLine(kind==='schedule'&&useReturn?'คืนกล้อง':'',times?times+' น.':'เวลาไม่ระบุ',formatMethod(useReturn?booking.returnMethod:booking.pickupMethod,eventKind)))]:[]),
    small(pay,statusTone(p.status)),
    ...(kind==='logistics'?[small(booking.logisticsNote??booking.logisticsLabel??'ข้อมูลนัดรับส่งไม่ครบ',PALETTE.amber)]:[]),
    ...(groupLabel?[small(groupLabel)]:[]),...(ref&&(showRef??!allLinks.length)?[small('รหัส '+safe(ref,32))]:[])
  ],{flex:1,spacing:'none'});
  return vertical([
    tappable([dateBox,photo,details],primary,{alignItems:'center',spacing:'xs',paddingTop:'3px',paddingBottom:'3px'}),
    ...(directAction?[pill(directAction,{tone:kind!=='schedule'||/ส่งมอบ|รับคืน/.test(directAction.label)?'green':'neutral',compact:true})]:[]),
  ],{spacing:'xs'});
}

export function calendarCard({ startDate, endDate, bookings, inventory, bookingRef, offset=0, invalidCount=0, all=false,title,limit=MAX_LIST_ROWS,filterSummary,emptyText,showRef,includeCustomerFields=false,actionFor,actions=[],quick,today } = {}) {
  const active = asArray(bookings);
  const byId = namesById(inventory);
  const contents=[...filterLines(filterSummary),...listRows(active,sizeLimit(limit),(b)=>vertical([
    bookingLine(b,byId,{bookingRef,includeCustomerFields,actionFor,showRef,today})
  ]),offset)];
  if (!active.length) contents.push(labelText(emptyText??'ไม่พบรายการจองที่ตรงกับตัวกรอง ลองปรับช่วงเวลาหรือสถานะ'));
  if(invalidCount)contents.push(small(`มี ${invalidCount} รายการที่ข้อมูลวันที่หรือกล้องไม่ครบ กรุณาตรวจใน Notion`,PALETTE.amber));
  return card(title??(all?'รายการจองทั้งหมด':'ตารางเช่า'), all?`ทุกช่วงเวลา · พบ ${active.length} รายการ`:detailLine(formatDateRange(startDate,endDate),`พบ ${active.length} รายการ`), contents, quick??[
    quickAction(all?'ช่วงถัดไป':'ดูรายการทั้งหมด', all?'#ตารางเช่า':'#ตารางเช่า ทั้งหมด'), quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('สต็อกกล้อง', '#สต็อกกล้อง'),
  ],listFooter(actions,quick));
}
export function bookingSelectorCard({title='เลือกรายการจอง',subtitle,bookings,inventory,bookingRef,offset=0,limit=8,actionFor,includeCustomerFields=true,quick=[],actions=[],kind='schedule',filterSummary,emptyText,showRef,today}={}) {
  const rows=asArray(bookings),byId=namesById(inventory);
  const contents=[...filterLines(filterSummary),...listRows(rows,sizeLimit(limit),b=>bookingLine(b,byId,{bookingRef,includeCustomerFields,actionFor,kind,showRef,today}),offset)];
  if(!rows.length)contents.push(labelText(emptyText??'ไม่มีรายการที่ตรงกัน ลองเปลี่ยนตัวกรองหรือค้นหาใหม่'));
  return card(title,detailLine(subtitle,`พบ ${rows.length} รายการ`),contents,quick,listFooter(actions,quick));
}
export function dashboardCard({today,date,task,todayOnly=false,sections,inventory,bookingRef,summary={},quick=[],actionFor,actions=[]}={}) {
  const byId=namesById(inventory);
  const kinds=['overdue','return-overdue','pickup-overdue','pickup','return','logistics','payment','next','upcoming'];
  const groups=[...asArray(sections)].sort((a,b)=>(kinds.indexOf(a.kind)<0?100:kinds.indexOf(a.kind))-(kinds.indexOf(b.kind)<0?100:kinds.indexOf(b.kind))).slice(0,8);
  const rowsOf=s=>asArray(s.bookings??s.rows);
  const totalFor=(...keys)=>groups.filter(s=>keys.includes(s.kind)).reduce((n,s)=>n+rowsOf(s).length,0);
  const pickups=summary.pickups??totalFor('pickup'),returns=summary.returns??totalFor('return'),overdue=summary.overdue??totalFor('overdue','pickup-overdue','return-overdue');
  const actualOverdue=summary.actualOverdue??overdue;
  const payments=summary.paymentAttention??totalFor('payment'),logistics=summary.logistics??totalFor('logistics');
  const metricItems=task==='overdue'?[summaryMetric('เกินกำหนด',overdue,overdue?'red':'green')]
    :task==='pickup'?[summaryMetric(todayOnly?'ส่งมอบวันนี้':'ส่งมอบ',pickups,pickups?'amber':'gray'),...(!todayOnly?[summaryMetric('เกินกำหนด',overdue,overdue?'red':'gray')]:[])]
    :task==='return'?[summaryMetric(todayOnly?'รับคืนวันนี้':'รับคืน',returns,returns?'blue':'gray'),...(!todayOnly?[summaryMetric('เกินกำหนด',overdue,overdue?'red':'gray')]:[])]
    :[summaryMetric('ส่งมอบ',pickups,pickups?'amber':'gray'),summaryMetric('รับคืน',returns,returns?'blue':'gray'),summaryMetric('เกินกำหนด',overdue,overdue?'red':'gray')];
  const contents=[{type:'box',layout:'horizontal',spacing:'sm',contents:metricItems}];
  if(todayOnly&&actualOverdue>0&&task!=='overdue'){
    const overdueAction=actionArray(quick).find(a=>/เกินกำหนด/.test(a.label));
    const note=small(`มีงานเกินกำหนด ${count(actualOverdue)} รายการ`,PALETTE.red);
    contents.push(overdueAction?tappable([note],overdueAction):note);
  }
  if(payments||logistics){
    const additionalPayment=totalFor('payment'),additionalLogistics=totalFor('logistics');
    const attention=(label,total,extra)=>!total?'':label+' '+count(total)+' รายการ'+(total>extra?' (รวมงานที่แสดงแล้ว)':'');
    contents.push(small(detailLine(attention('ตรวจยอดชำระ',payments,additionalPayment),attention('ตรวจนัดรับส่ง',logistics,additionalLogistics)),PALETTE.amber));
  }
  if(!pickups&&!returns&&!overdue)contents.push(small(task==='pickup'?'ไม่มีงานส่งมอบวันนี้':task==='return'?'ไม่มีงานรับคืนวันนี้':task==='overdue'?'ไม่มีงานเกินกำหนด':'ไม่มีงานส่งมอบหรือรับคืนวันนี้',PALETTE.green));
  const seen=new Set();let totalShown=0;
  for(const section of groups) {
    const rows=rowsOf(section);if(!rows.length)continue;
    const urgent=['overdue','pickup-overdue','return-overdue'].includes(section.kind);
    const heading=safe(section.title,90);
    const max=Math.min(3,Math.max(0,6-totalShown));
    if(max===0&&section.viewAllAction){contents.push(divider(),tappable([labelText(heading+' · '+count(rows.length)+' รายการ',{weight:'bold',flex:1})],section.viewAllAction));continue;}
    const headingLabel=labelText(heading+' ('+count(rows.length)+')',{weight:'bold',color:urgent?PALETTE.red:section.kind==='payment'||section.kind==='logistics'?PALETTE.amber:DARK,flex:1});
    contents.push(divider(),section.viewAllAction?tappable([headingLabel],section.viewAllAction,{paddingTop:'2px',paddingBottom:'2px'}):headingLabel);
    for(const b of rows.slice(0,max)){
      const key=b.id??b.ref??b;
      const next=section.actionFor??(row=>actionFor?.(row,section));
      if(seen.has(key)){
        const p=paymentInfo(b);
        const links=actionArray(next?.(b));contents.push(tappable([labelText(detailLine(customerName(b),section.kind==='payment'?paymentSummary(p):section.kind==='logistics'?'ตรวจข้อมูลนัดรับส่ง':cameraNames(b,byId)),{size:'xs',flex:1,color:section.kind==='payment'?statusTone(p.status):MUTED})],findAction(links,/รายละเอียด/)??links[0]));
      }else{
        contents.push(bookingLine(b,byId,{bookingRef,includeCustomerFields:true,actionFor:next,kind:section.kind,compact:true,showDirect:Boolean(task),today:today??date}));
        seen.add(key);
      }
      totalShown++;
    }
    if(rows.length>max){
      contents.push(small('อีก '+count(rows.length-max)+' รายการ'));
    }
  }
  const subtitle=[formatFullDate(today??date),task==='overdue'?'เฉพาะงานเกินกำหนด':task==='pickup'?(todayOnly?'เฉพาะส่งมอบวันนี้':'เฉพาะงานส่งมอบ'):task==='return'?(todayOnly?'เฉพาะรับคืนวันนี้':'เฉพาะงานรับคืน'):null].filter(Boolean).join(' · ');
  return card('งานวันนี้',subtitle,contents,quick,contextualFooter(actions,{primary:false}));
}
export const dailyCard = dashboardCard;
export function cameraDetailCard({camera,availabilityToday,selectedAvailability,selectedRange,nextBooking,nextAvailableDate,asOfDate,availabilityNote,actions=[],quick=[],notionUrl}={}) {
  if(!camera)return noticeCard({title:'ไม่พบกล้อง',message:'กรุณาเลือกกล้องอีกครั้ง',kind:'empty',quick});
  const physical=camera.physicalStatus??camera.status;
  const result=availabilityToday??camera.availabilityToday;
  const today=typeof result==='boolean'?result:result?.available;
  const selected=selectedAvailability;
  const selectedOk=typeof selected==='boolean'?selected:selected?.available;
  const selectedReason=Array.isArray(selected?.reasons)?selected.reasons.map(reasonLabel).filter(Boolean).join(' · '):'';
  const selectedConflicts=asArray(selected?.conflicts).filter(c=>dayParts(c.startDate)&&dayParts(c.endDate)).slice(0,2).map(c=>formatDateRange(c.startDate,c.endDate));
  const next=nextBooking??camera.nextBooking;
  const nextDate=nextAvailableDate??camera.nextAvailableDate;
  const reason=Array.isArray(result?.reasons)?result.reasons.map(reasonLabel).filter(Boolean).join(' · '):'';
  const tierText=[camera.pricePerDay3Plus!=null?`3+: ${formatMoney(camera.pricePerDay3Plus)}`:null,camera.pricePerDay5Plus!=null?`5+: ${formatMoney(camera.pricePerDay5Plus)}`:null,camera.pricePerDay7Plus!=null?`7+: ${formatMoney(camera.pricePerDay7Plus)}`:null].filter(Boolean).join(' · ');
  const photoUrl=cameraPhotoUrl(camera.name);
  const photoCard=photoUrl?vertical([{type:'image',url:photoUrl,size:'full',aspectRatio:'4:3',aspectMode:'fit'}],{backgroundColor:WHITE,borderColor:BORDER,borderWidth:'1px',cornerRadius:'10px',paddingAll:'8px'}):null;
  const contents=[...(photoCard?[photoCard]:[]),statusText(physical),pair('ราคาเช่าพื้นฐาน',formatMoney(camera.pricePerDay)+'/วัน',{bold:true}),...(tierText?[small('เรทเช่าหลายวัน: '+tierText)]:[]),
    ...(camera.condition?[pair('สภาพ',statusLabels[statusKey(camera.condition)]??safe(camera.condition,60),{color:noteworthyCondition(camera.condition)?PALETTE.amber:MUTED})]:[]),
    divider(),
    ...(selected? [
      pair(selectedRange?'ช่วง '+selectedRange:'ช่วงที่เลือก',selectedOk===true?'ว่าง':selectedOk===false?'ไม่ว่าง':'ยังยืนยันไม่ได้',{color:selectedOk===true?PALETTE.green:selectedOk===false?PALETTE.red:MUTED,bold:true}),
      ...(selectedConflicts.length?[small('ติดจอง: '+selectedConflicts.join(' · '),PALETTE.red)]:[]),
      ...(selectedReason&&!selectedConflicts.length?[small(selectedReason,PALETTE.red)]:[]),
      divider()
    ]:[]),
    pair('วันว่าง'+(asOfDate?' '+formatDate(asOfDate,{year:false}):'วันนี้'),today===true?'ว่าง':today===false?'ไม่ว่าง':'ยังไม่ได้เช็ก',{color:today===true?PALETTE.green:today===false?PALETTE.red:MUTED,bold:true}),
    ...(reason?[small(reason,PALETTE.red)]:[]),
    ...(next&&next.startDate&&next.endDate?[pair('คิวถัดไป',formatDateRange(next.startDate,next.endDate))]:[]),
    ...(nextDate?[pair('คาดว่าว่างตามกำหนด',formatDate(nextDate),{color:PALETTE.blue}),small('ขึ้นอยู่กับการรับคืนตามกำหนด')]:[]),
    ...((availabilityNote??camera.availabilityNote)?[small(availabilityNote??camera.availabilityNote,PALETTE.amber)]:[]),
    ...(today===undefined?[small('สถานะคลังไม่ใช่ผลเช็กวันว่าง')]:[])
  ];
  return card(safe(camera.name,100),'รายละเอียดกล้อง',contents,quick,contextualFooter([...actionArray(actions),uriAction('ดูใน Notion',notionUrl??camera.notionUrl??camera.url)]));
}
function handoverBlock(b){
 const dueDate=returnDueDateFor(b);
 const columns=['pickup','return'].map(kind=>{
   const at=kind==='pickup'?b.pickupScheduledAt:b.returnScheduledAt, day=kind==='pickup'?b.startDate:b.endDate;
   const parts=at?localParts(at):null, time=formatTime(at);
   const displayDay=parts?.date??day;
   const showDue=kind==='return'&&dueDate&&dueDate!==displayDay;
   return vertical([
     horizontal([icon(kind==='pickup'?'arrow-up-right':'arrow-down-left',13),labelText(kind==='pickup'?'ส่งมอบ':'รับคืน',{size:'xs',color:MUTED,weight:'bold',flex:1})],{alignItems:'center',spacing:'xs'}),
     labelText(formatDate(displayDay),{weight:'bold',flex:0}),
     ...(showDue?[labelText('คืนภายใน '+formatDate(dueDate,{year:false}),{size:'xs',color:PALETTE.blue,weight:'bold',flex:0})]:[]),
     horizontal([icon('clock',12),labelText(time?time+' น.':'เวลาไม่ระบุ',{size:'xs',color:DARK,flex:1})],{alignItems:'center',spacing:'xs'}),
     labelText(formatMethod(kind==='pickup'?b.pickupMethod:b.returnMethod,kind),{size:'xs',color:MUTED,flex:0})
   ],{flex:1,spacing:'xs'});
 });
 return horizontal([columns[0],divider(),columns[1]],{spacing:'sm',backgroundColor:LIGHT,cornerRadius:'8px',paddingAll:'10px'});
}
function priceBlock(label,value,tone='green',extra){
 return horizontal([vertical([labelText(label,{weight:'bold'}),extra?small(extra):null],{flex:1}),labelText(formatMoney(value),{size:value==null?'md':'xxl',weight:'bold',color:PALETTE[tone]??DARK,flex:1,align:'end',gravity:'center'})],{alignItems:'center'});
}
export function bookingDetailCard({booking,inventory,bookingRef,actions=[],quick=[],notionUrl,includeCustomerFields=true,showRef=true,eligibilityNote,warning,notice}={}) {
  if(!booking)return card('ไม่พบการจอง',null,[small('กรุณาลองค้นรายการอีกครั้ง')],quick);
  const b=booking,p=paymentInfo(b),{agreed,paid,outstanding:due}=p,ref=refOf(b,bookingRef);
  const customer=includeCustomerFields?customerName(b):null;
  const contact=includeCustomerFields?(b.customerContact??b.contact??b.phone):null;
  const address=includeCustomerFields?(b.address??b.pickupLocation):null;
  const returnLocation=includeCustomerFields?b.returnLocation:null;
  const contents=[
    notice?small(notice,PALETTE.blue):null,
    handoverBlock(b),
    ...(contact?[horizontal([icon('phone',14),vertical([small('ติดต่อ'),labelText(safe(contact,150))],{flex:1,spacing:'none'})],{alignItems:'flex-start',spacing:'xs'})]:[]),
    ...(address?[horizontal([icon('map-pin',14),vertical([small('จุดรับ'),labelText(address,{maxChars:400})],{flex:1,spacing:'none'})],{alignItems:'flex-start',spacing:'xs'})]:[]),
    ...(returnLocation?[horizontal([icon('map-pin',14),vertical([small('จุดคืน'),labelText(returnLocation,{maxChars:400})],{flex:1,spacing:'none'})],{alignItems:'flex-start',spacing:'xs'})]:[]),
    ...(b.depositStatus||b.customerIdStatus?[horizontal([
      ...(b.depositStatus?[statusPill('มัดจำ: '+({Pending:'รอโอน','With-Customer':'฿200',Returned:'คืนแล้ว'}[b.depositStatus]??b.depositStatus),b.depositStatus==='Returned'?'green':b.depositStatus==='With-Customer'?'blue':'amber')]:[]),
      ...(b.customerIdStatus?[statusPill('บัตร ปชช.: '+({'Not Taken':'ยังไม่เก็บ',Taken:'ตรวจแล้ว',Deleted:'ลบแล้ว'}[b.customerIdStatus]??b.customerIdStatus),b.customerIdStatus==='Taken'?'green':'gray')]:[])
    ],{spacing:'xs'})]:[]),
    vertical([horizontal([labelText('การชำระเงิน',{weight:'bold',flex:1}),labelText(p.label,{color:statusTone(p.status),size:'xs',align:'end',flex:1})]),
     ...(formatPromoSummary(b.basePromo,b.reviewPromo)?[pair('โปรโมชัน',formatPromoSummary(b.basePromo,b.reviewPromo),{color:PALETTE.green})]:[]),
     pair('ยอดสุทธิ',formatMoney(agreed),{bold:true}),pair('ชำระแล้ว',formatMoney(paid)),divider(),
     priceBlock('ค้างชำระ',due,due>0?'amber':due===0?'green':'gray'),
     p.overpayment!==null?pair('ชำระเกิน',formatMoney(p.overpayment),{color:PALETTE.red,bold:true}):null
    ],{backgroundColor:LIGHT,cornerRadius:'8px',paddingAll:'10px',spacing:'xs'}),
    ...((eligibilityNote??warning)?[vertical([small(eligibilityNote??warning,PALETTE.amber)],{backgroundColor:SURFACES.amber,borderColor:'#F0D5A6',borderWidth:'1px',cornerRadius:'8px',paddingAll:'8px'})]:[]),
    ...(ref&&showRef?[small('รหัสการจอง '+safe(ref,80))]:[])
  ].filter(Boolean);
  const persistent=actionArray([...actionArray(actions),uriAction('ดูใน Notion',notionUrl??b.notionUrl??b.url)]);
  const custody=persistent.find(a=>/ส่งมอบ|รับคืน/.test(a.label));
  const positives=persistent.filter(a=>a!==custody&&!destructive(a)&&a.type!=='uri');
  const secondary=persistent.filter(a=>destructive(a)||a.type==='uri');
  const primary=custody??positives.shift();
  const footer=[primary?flexButton(primary,{primary:true}):null,...contextualFooter(positives,{primary:false,max:4}),...(secondary.length?[divider(),buttonRow(secondary.slice(0,2))]:[])].filter(Boolean);
  const byId=namesById(inventory);
  const title=cameraNames(b,byId);
  const headerLines=[horizontal([statusPill(formatStatus(b.status),statusColors[statusKey(b.status)]??'gray',{solid:true})],{alignItems:'center'}),labelText(title,{size:'xl',weight:'bold'}),customer?small(customer):null].filter(Boolean);
  const photoNode=headerPhotoNode(bookingCameraPhotos(b,byId),72);
  const header=photoNode?[horizontal([vertical(headerLines,{flex:1,spacing:'xs'}),photoNode],{alignItems:'center',spacing:'sm'})]:headerLines;
  return card(title,'รายละเอียดการจอง',contents,quick,footer,{customHeader:header});
}

export function quoteCard({ days, subtotal, discountAmount = 0, total, basePromo = null, reviewPromo = null, promoNotes = [], lines, startDate,endDate,actions=[],quick,verifiedAvailable,availabilityState,availabilityNote } = {}) {
  const entries = asArray(lines);
  const verified=verifiedAvailable??(typeof availabilityState==='boolean'?availabilityState:availabilityState?.available);
  const savings=entries.reduce((sum,line)=>sum+(typeof line.basePricePerDay==='number'&&typeof line.pricePerDay==='number'&&line.basePricePerDay>line.pricePerDay?(line.basePricePerDay-line.pricePerDay)*(line.days??days??1):0),0);
  const promoLabel=formatPromoSummary(basePromo,reviewPromo);
  const summaryBox=vertical([
    ...(discountAmount>0&&typeof subtotal==='number'?[pair('ราคาก่อนส่วนลด',formatMoney(subtotal)),pair(promoLabel||'ส่วนลดโปรโมชัน','-'+formatMoney(discountAmount),{color:PALETTE.green})]:[]),
    priceBlock(discountAmount>0?'ยอดสุทธิหลังส่วนลด':'ยอดสุทธิ',total,verified===false?'amber':'green'),
    ...(savings>0?[small(`ประหยัด ${formatMoney(savings)} จากเรทเช่าหลายวัน`,PALETTE.green)]:[]),
    ...asArray(promoNotes).map(n=>small(n,PALETTE.amber)),
    ...(verified===true?[small(availabilityNote||'ว่างช่วงนี้ · ยังไม่ได้จอง',PALETTE.green)]:verified===false?[small(availabilityNote||'ไม่ว่างช่วงนี้',PALETTE.red)]:availabilityNote?[small(availabilityNote,PALETTE.amber)]:[]),
  ],{backgroundColor:verified===true?SURFACES.green:LIGHT,borderColor:verified===true?'#C2DEC9':BORDER,borderWidth:'1px',cornerRadius:'8px',paddingAll:'10px',spacing:'xs'});
  const content=[...entries.slice(0,8).map(line=>{const tierNote=line.tier&&line.tier!=='base'?` (เรท ${line.tier} วัน)`:'';const lineBody=vertical([labelText(safe(line.cameraName,100),{weight:'bold'}),entries.length===1?pair('ราคาเช่าต่อวัน'+tierNote,formatMoney(line.pricePerDay)):pair(`${formatMoney(line.pricePerDay)} × ${count(line.days)} วัน${tierNote}`,formatMoney(line.total))],{flex:1});const photo=cameraThumb(cameraPhotoUrl(line.cameraName),44,{bg:WHITE,radius:'8px',pad:2});return photo?horizontal([photo,lineBody],{alignItems:'center',spacing:'sm'}):lineBody;}),
     summaryBox,
     small('มัดจำ ฿200 (คืนหลังตรวจกล้อง) · ไม่รวมค่าจัดส่ง')];
  return card('คำนวณราคา',startDate&&endDate?formatDateRange(startDate,endDate,{duration:true}):`เช่า ${count(days)} วัน`,content,quick??[],contextualFooter(actions,{primary:true}));
}

export function revenueCard(summary = {}) {
  const { month, counts = {}, bookedEstimate, completedEstimate, recordedPayments,
    unknownPaymentCount, unknownEstimateCount, knownOutstanding, outstandingKnown, outstandingAmount, outstanding:dueTotal, unknownOutstandingCount, unknownBalanceCount, exceptionalPaymentCount, filterSummary, actions=[],quick=[] } = summary;
  const outstanding=knownOutstanding??outstandingKnown??outstandingAmount??dueTotal;
  const unknownBalance=unknownBalanceCount??unknownOutstandingCount;
  return card('สรุปรายได้', month==='all'?'ทุกเดือนตามวันเริ่มเช่า':formatMonth(month), [
    ...filterLines(filterSummary),
    vertical([
      small('ยอดจองรวม'),
      labelText(formatMoney(bookedEstimate),{size:'xxl',weight:'bold'}),
      pair('เสร็จสิ้นแล้ว',formatMoney(completedEstimate)),
      divider(),
      pair('รับชำระแล้ว',formatMoney(recordedPayments),{bold:true,color:recordedPayments===0&&unknownPaymentCount>0?MUTED:PALETTE.green}),
      ...(outstanding!==undefined?[pair('ค้างชำระ',formatMoney(outstanding),{bold:true,color:outstanding>0?PALETTE.amber:PALETTE.green})]:[]),
    ],{backgroundColor:LIGHT,cornerRadius:'8px',paddingAll:'10px',spacing:'xs'}),
    ...(recordedPayments===0&&unknownPaymentCount>0?[small('รวมเฉพาะยอดที่บันทึกไว้',PALETTE.amber)]:[]),
    ...(Number.isSafeInteger(unknownBalance)&&unknownBalance>0?[small(`ไม่ทราบยอดค้าง ${count(unknownBalance)} รายการ`)]:[]),
    ...(Number.isSafeInteger(unknownPaymentCount)&&unknownPaymentCount>0?[small(`ไม่ทราบยอดชำระ ${count(unknownPaymentCount)} รายการ`)]:[]),
    ...(Number.isSafeInteger(unknownEstimateCount)&&unknownEstimateCount>0?[small(`ไม่ทราบยอดจอง ${count(unknownEstimateCount)} รายการ`)]:[]),
    ...(exceptionalPaymentCount>0?[small('ยอดชำระผิดปกติ/เกินยอด '+count(exceptionalPaymentCount)+' รายการ',PALETTE.red)]:[]),
    divider(),
    small(`รอส่งมอบ ${count(counts.pending)} · กำลังเช่า ${count(counts.renting)} · เสร็จสิ้น ${count(counts.completed)}`),
    small('นับตามเดือนเริ่มเช่า'),
  ],quick,contextualFooter(actions,{primary:false}));
}

// Generic cards only show explicit scalar operation fields. Allow the approved
// customer detail labels on staff-owned booking workflows, never IDs or secrets.
const privateLabel = /(?:customer|client|recipient|contact|address|phone|e-?mail|line.?id|user.?id|staff.?id|identity|ชื่อ.*(?:ลูกค้า|ผู้เช่า|ผู้รับ|ผู้ส่ง)|เบอร์|โทรศัพท์|(?:ที่อยู่|อีเมล|ไอดีไลน์|ลูกค้า|ติดต่อ|จุดรับ|จุดคืน|สถานที่รับ|สถานที่คืน|ข้อมูลส่วนตัว))/i;
const bookingReviewLabels=new Set(['ลูกค้า','ชื่อลูกค้า','ติดต่อ','ที่อยู่/จุดรับ','จุดคืน','ที่อยู่','เบอร์โทร','สถานที่รับ','สถานที่คืน','สถานที่นัดรับ','สถานที่นัดคืน','ยอดที่ตกลงกับลูกค้า']);
function displayField(label,value) {
  if(value===null||value===undefined)return /ยอด|ราคา|ชำระ|ค้าง/.test(label)?'ไม่ทราบ':'ยังไม่ระบุ';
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
  const entries=asArray(rows).filter(item=>typeof item?.label==='string'&&(!privateLabel.test(item.label)||(includeCustomerFields&&bookingReviewLabels.has(item.label)))&&(item.value==null||['number','string','boolean'].includes(typeof item.value)));
  const max=includeCustomerFields?16:MAX_GENERIC_ROWS;
  const ordered=[...entries].sort((a,b)=>Number(a.label==='รหัสการจอง')-Number(b.label==='รหัสการจอง'));
  const out=ordered.slice(0,max).map(item=>{
    const label=safe(item.label,80),maxValue=bookingReviewLabels.has(label)?400:180,value=safe(displayField(label,item.value),maxValue);
    if(label==='รหัสการจอง')return small(label+' '+value);
    if(value.length>50&&(/กล้อง/.test(label)||bookingReviewLabels.has(label)))return longField(label,value);
    return pair(label,value,{bold:/ยอดสุทธิ|ยอดตกลง|ยอดชำระ|ค้างชำระ|ยอดรวม|ชำระสะสมใหม่|รับเพิ่ม/.test(label),color:typeof item.color==='string'&&/^#[0-9a-f]{6}$/i.test(item.color)?item.color:/ชำระสะสมใหม่|รับเพิ่ม/.test(label)?PALETTE.green:/ค้างชำระ/.test(label)?PALETTE.amber:DARK});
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
function createReviewRows(booking,inventory,estimate,priceSource,verifiedAvailable) {
  const b=booking;if(!b)return null;
  const p=paymentInfo(b),{agreed}=p;
  const customer=customerName(b);
  const promoSummary=formatPromoSummary(b.basePromo,b.reviewPromo);
  const priceSummary=vertical([
    ...(promoSummary&&typeof estimate?.discountAmount==='number'&&estimate.discountAmount>0?[pair(promoSummary,'-'+formatMoney(estimate.discountAmount),{color:PALETTE.green})]:promoSummary?[pair('โปรโมชัน',promoSummary,{color:PALETTE.green})]:[]),
    ...(typeof estimate?.total==='number'&&estimate.total!==agreed?[pair('ราคาตามเรท',formatMoney(estimate.total))]:[]),
    priceBlock('ยอดสุทธิ',agreed,'green',priceSource==='agreed'?'ราคาตั้งเอง':priceSource==='quote'?'ตามใบเสนอราคา':'คำนวณอัตโนมัติ'),
    small(p.label,statusTone(p.status))
  ],{backgroundColor:LIGHT,cornerRadius:'8px',paddingAll:'10px',spacing:'xs'});
  return [
    handoverBlock(b),
    small('เช่า '+((dayParts(b.startDate)&&dayParts(b.endDate))?count((dayParts(b.endDate).ms-dayParts(b.startDate).ms)/86400000+1)+' วัน':'ไม่ระบุช่วงเช่า')),
    divider(),customer?pair('ลูกค้า',safe(customer,100),{bold:true}):null,
    ...(b.customerContact?[String(b.customerContact).length>24?longField('ติดต่อ',b.customerContact):pair('ติดต่อ',safe(b.customerContact,150))]:[]),
    ...(b.address?[longField('จุดรับ',b.address)]:[]),
    ...(b.returnLocation?[longField('จุดคืน',b.returnLocation)]:[]),
    ...(verifiedAvailable===true?[pair('สถานะกล้อง','ว่างตลอดช่วงเช่า',{color:PALETTE.green,bold:true})]:[]),
    priceSummary
  ].filter(Boolean);
}
export function confirmCard({ title, rows, token, warnings, expiresAt, includeCustomerFields=false,kind,booking,inventory,estimate,priceSource,explicitQuote,seedEstimate,confirmLabel,cancelLabel,actions=[],quick=[],usePostback=false,subtitle,changes,subject,primaryTone,verifiedAvailable } = {}) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(token)) throw new Error('Invalid confirmation token');
  const warningList=compactWarnings(warnings);
  const source=priceSource??(explicitQuote===true?'agreed':seedEstimate!==undefined&&seedEstimate!==null?'quote':'auto');
  const customCreate=kind==='create'&&includeCustomerFields?createReviewRows(booking,inventory,estimate,source,verifiedAvailable):null;
  const differences=asArray(changes).filter(c=>String(c?.before??'')!==String(c?.after??'')&&typeof c?.label==='string'&&(!privateLabel.test(c.label)||includeCustomerFields&&bookingReviewLabels.has(c.label))).slice(0,8).map(c=>{
    const max=bookingReviewLabels.has(c.label)?400:160;
    const before=safe(c.before??'ไม่ระบุ',max),after=safe(c.after??'ไม่ระบุ',max);
    if(before.length+after.length<=28){
      return vertical([small(c.label),{type:'text',size:'sm',wrap:true,contents:[
        {type:'span',text:before,color:MUTED,decoration:'line-through'},
        {type:'span',text:'  →  ',color:MUTED},
        {type:'span',text:after,color:PALETTE.blue,weight:'bold'},
      ]}],{spacing:'none'});
    }
    return vertical([small(c.label),labelText(before,{size:'xs',color:MUTED,decoration:'line-through',maxChars:max}),
      labelText(after,{color:PALETTE.blue,weight:'bold',maxChars:max})],{spacing:'none'});
  });
  const diffBox=differences.length?vertical(differences.flatMap((d,i)=>[...(i?[divider()]:[]),d]),{backgroundColor:LIGHT,borderColor:BORDER,borderWidth:'1px',cornerRadius:'8px',paddingAll:'10px',spacing:'xs'}):null;
  const filteredWarnings=warningList.filter(w=>!/custody\/delivery buffer|ไม่รวมวันเผื่อจัดส่ง/.test(String(w)));
  const warningBox=filteredWarnings.length?vertical([
    ...filteredWarnings.slice(0,3).map(warning => small(safe(warning,170),PALETTE.amber)),
    ...(filteredWarnings.length > 3 ? [small(`อีก ${filteredWarnings.length - 3} รายการ`,PALETTE.amber)] : []),
  ],{backgroundColor:SURFACES.amber,borderColor:'#F0D5A6',borderWidth:'1px',cornerRadius:'8px',paddingAll:'9px',spacing:'xs'}):null;
  const expires=formatTime(expiresAt);
  const identityRows=kind==='edit'&&differences.length?asArray(rows).filter(row=>['ลูกค้า','ชื่อลูกค้า','กล้อง'].includes(row.label)):[];
  const reviewRows=identityRows.length?asArray(rows).filter(row=>!identityRows.includes(row)):rows;
  const contents = [
    ...(subject?[labelText(asArray(subject).length?subject.join(' · '):subject,{weight:'bold'})]:[]),
    ...(customCreate??(kind==='edit'&&diffBox?[...genericRows(identityRows,includeCustomerFields),diffBox,...(asArray(reviewRows).length?[...genericRows(reviewRows,includeCustomerFields)]:[])]:genericRows(rows,includeCustomerFields))),
    ...(kind!=='edit'&&diffBox?[diffBox]:[]),
    ...(warningBox?[warningBox]:[]),
    ...(expires?[small(`ยืนยันก่อน ${expires} น.`)]:!customCreate?[small('ยังไม่บันทึก')]:[]),
  ];
  const label=confirmLabel??confirmLabels[kind]??'ยืนยัน';
  const confirmation=usePostback?postbackAction(label,'confirm',token):action(label,'#ยืนยัน '+token);
  const cancellation=usePostback?postbackAction(cancelLabel??'ยกเลิกร่าง','canceldraft',token):action(cancelLabel??'ยกเลิกร่าง','#ยกเลิกร่าง '+token);
  const cancelBtn=kind==='cancel'?flexButton(cancellation,{link:true,tone:'gray'}):flexButton(cancellation);
  const byId=namesById(inventory);
  const confirmPhoto=headerPhotoNode(bookingCameraPhotos(booking,byId,rows),72);
  const createHeaderLines=[small('รอยืนยันการจอง',PALETTE.amber),labelText(cameraNames(booking,byId),{weight:'bold',size:'xl'}),small('ฉบับร่าง · ยังไม่ได้บันทึก')];
  const stdHeaderLines=[labelText(safe(title ?? 'ยืนยันรายการ',100),{weight:'bold',size:'xl'}),small(subtitle??'รอยืนยัน · ยังไม่บันทึก',PALETTE.amber)];
  const customHeader=customCreate
    ?(confirmPhoto?[horizontal([vertical(createHeaderLines,{flex:1,spacing:'xs'}),confirmPhoto],{alignItems:'center',spacing:'sm'})]:createHeaderLines)
    :(confirmPhoto?[horizontal([vertical(stdHeaderLines,{flex:1,spacing:'xs'}),confirmPhoto],{alignItems:'center',spacing:'sm'})]:undefined);
  return card(safe(title ?? 'ยืนยันรายการ',100),subtitle??'รอยืนยัน · ยังไม่บันทึก',contents,quick,[
    flexButton(confirmation,{primary:true,tone:primaryTone??(kind==='cancel'?'red':undefined)}),...(actionArray(actions).length?[buttonRow([...actionArray(actions).slice(0,1),cancellation],{links:false})]:[cancelBtn]),
  ].filter(Boolean),{tone:'amber',...(customHeader?{customHeader}:{})});
}
export function operationResultCard({ title, rows, warning, includeCustomerFields=false, actions=[], quick=[], subtitle } = {}) {
  const contents = genericRows(rows,includeCustomerFields);
  if (warning) contents.push(vertical([small(safe(warning,200),PALETTE.amber)],{backgroundColor:SURFACES.amber,borderColor:'#F0D5A6',borderWidth:'1px',cornerRadius:'8px',paddingAll:'9px'}));
  return card(safe(title??'ผลการดำเนินการ',100),subtitle??null,contents,quick,contextualFooter(actions,{primary:true,max:6}),{tone:'green'});
}

// Purpose-specific short messages: use the same formatting/action hierarchy on
// all workflows. Callers supply only verified data and contextual actions.
export function noticeCard({title='ดำเนินการไม่สำเร็จ',message,details=[],kind='error',actions=[],quick=[],subtitle,primary=true}={}){
  const tone=kind==='success'?'green':kind==='conflict'||kind==='error'?'red':kind==='warning'||kind==='draft'?'amber':kind==='info'?'blue':'gray';
  const body=[message?labelText(message,{weight:'bold',color:PALETTE[tone],maxChars:500}):null,...asArray(details).filter(x=>typeof x==='string'&&x.trim()).slice(0,6).map(x=>labelText(x,{size:'sm',maxChars:400})),...genericRows(asArray(details).filter(x=>typeof x?.label==='string'),true)].filter(Boolean);
  return card(title,subtitle,body,quick,contextualFooter(actions,{primary}),{tone});
}
function filterChoice(item){
  const isEntry=item&&typeof item==='object'&&item.action&&typeof item.active==='boolean';
  const act=actionArray(isEntry?item.action:item)[0];
  if(!act)return null;
  if(isEntry&&item.active){
    const label=safe('✓ '+act.label,20);
    return vertical([labelText(label,{align:'center',weight:'bold',color:WHITE,size:'sm'})],{
      action:{...act,label},flex:1,paddingAll:'8px',backgroundColor:PALETTE.blue,borderColor:PALETTE.blue,borderWidth:'1px',cornerRadius:'7px',justifyContent:'center',alignItems:'center'
    });
  }
  return pill(act,{tone:'neutral',compact:false,flex:1});
}
export function filterCard({title='ตัวกรอง',subtitle='ปรับเงื่อนไขการแสดงรายการ',details=[],choices=[],footer=[],quick=[]}={}){
  const raw=(Array.isArray(choices)?choices:[choices]).filter(Boolean);
  const seen=new Set();
  const entries=raw.filter(item=>{
    const act=lineAction(item?.action&&typeof item.active==='boolean'?item.action:item);
    if(!act||!['message','postback','uri','datetimepicker'].includes(act.type)||typeof act.label!=='string')return false;
    const key=actionKey(act);if(seen.has(key))return false;seen.add(key);return true;
  });
  const grid=[];
  for(let i=0;i<Math.min(entries.length,12);i+=2){
    const pair=entries.slice(i,i+2).map(filterChoice).filter(Boolean);
    grid.push(pair.length===2?horizontal(pair,{spacing:'xs'}):pair[0]);
  }
  const body=[...genericRows(asArray(details).filter(x=>typeof x?.label==='string'),true),...(grid.length?[...(asArray(details).length?[divider()]:[]),...grid]:[])];
  const overflow=entries.slice(12).map(item=>item?.action&&typeof item.active==='boolean'?item.action:item);
  const footerRows=actionArray(footer).slice(0,2);
  return card(title,subtitle,body,[...overflow,...asArray(quick)],footerRows.length?[buttonRow(footerRows,{links:true})]:[],{tone:'blue',altText:`${title} · ${subtitle}`});
}
export function draftCard({title='สร้างการจอง',summary,rows, prompt,warnings,issueDetails,actions=[],quick=[],subtitle,optionalText,primary=true}={}){
  const fields=typeof summary==='string'?[summary]:asArray(summary);
  const collected=[...fields.filter(Boolean).slice(0,6).map(x=>labelText(x,{size:'sm',maxChars:300})),...genericRows(rows,true)];
  const alerts=[...asArray(warnings),...asArray(issueDetails)].filter(Boolean).slice(0,4);
  const body=[
    ...(collected.length?[vertical(collected,{backgroundColor:LIGHT,borderColor:BORDER,borderWidth:'1px',cornerRadius:'8px',paddingAll:'9px',spacing:'xs'})]:[]),
    ...(prompt?[labelText(prompt,{weight:'bold',color:PALETTE.amber,maxChars:400})]:[]),
    ...(alerts.length?[vertical(alerts.map(x=>small(x,PALETTE.amber)),{backgroundColor:SURFACES.amber,borderColor:'#F0D5A6',borderWidth:'1px',cornerRadius:'8px',paddingAll:'8px',spacing:'xs'})]:[]),
    ...(optionalText?[small(optionalText)]:[])
  ];
  return card(title,subtitle??'ฉบับร่าง · ยังไม่บันทึก',body,quick,contextualFooter(actions,{primary}),{tone:'amber'});
}
