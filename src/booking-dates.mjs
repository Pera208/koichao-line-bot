// Calendar evidence for Thai/English staff prose. This does not replace the
// model's field assignment. It recognizes common date expressions, including
// endpoints that share a month/year, and applies calendar arithmetic in Bangkok.
import {normalizeDate} from './extraction.mjs';
import {addDays} from './rental-domain.mjs';

const months=[
 ['january','jan','มกราคม','มกรา','ม.ค.','ม.ค','มค'],
 ['february','feb','กุมภาพันธ์','กุมภา','ก.พ.','ก.พ','กพ'],
 ['march','mar','มีนาคม','มีนา','มี.ค.','มี.ค','มีค'],
 ['april','apr','เมษายน','เมษา','เม.ย.','เม.ย','เมย'],
 ['may','พฤษภาคม','พฤษภา','พ.ค.','พ.ค','พค'],
 ['june','jun','มิถุนายน','มิถุนา','มิ.ย.','มิ.ย','มิย'],
 ['july','jul','กรกฎาคม','กรกฎา','ก.ค.','ก.ค','กค'],
 ['august','aug','สิงหาคม','สิงหา','ส.ค.','ส.ค','สค'],
 ['september','sept','sep','กันยายน','กันยา','ก.ย.','ก.ย','กย'],
 ['october','oct','ตุลาคม','ตุลา','ต.ค.','ต.ค','ตค'],
 ['november','nov','พฤศจิกายน','พฤศจิกา','พ.ย.','พ.ย','พย'],
 ['december','dec','ธันวาคม','ธันวา','ธ.ค.','ธ.ค','ธค']
];
const weekdays=[
 ['sunday','sun','วันอาทิตย์','อาทิตย์'], ['monday','mon','วันจันทร์','จันทร์'],
 ['tuesday','tue','วันอังคาร','อังคาร'], ['wednesday','wed','วันพุธ','พุธ'],
 ['thursday','thu','วันพฤหัสบดี','วันพฤหัส','พฤหัสบดี','พฤหัส'],
 ['friday','fri','วันศุกร์','ศุกร์'], ['saturday','sat','วันเสาร์','เสาร์']
];
const digitize=s=>String(s??'').normalize('NFC').toLowerCase().replace(/[๐-๙]/g,x=>String('๐๑๒๓๔๕๖๗๘๙'.indexOf(x)));
const monthKey=s=>s.replace(/\./g,'').replace(/\s/g,'');
const monthMap=new Map(months.flatMap((aliases,i)=>aliases.map(a=>[monthKey(a),i+1])));
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const monthPattern=months.flat().sort((a,b)=>b.length-a.length).map(esc).join('|');
const units=['','หนึ่ง','สอง','สาม','สี่','ห้า','หก','เจ็ด','แปด','เก้า'];
const dayWords=new Map(units.slice(1).map((w,i)=>[w,i+1]));
dayWords.set('สิบ',10);dayWords.set('ยี่สิบ',20);dayWords.set('สามสิบ',30);
for(let ten=1;ten<=3;ten++)for(let unit=1;unit<=9;unit++){const val=ten*10+unit;if(val>31)continue;const prefix=ten===1?'สิบ':ten===2?'ยี่สิบ':'สามสิบ';dayWords.set(prefix+(unit===1?'เอ็ด':units[unit]),val);}
const dayPattern='(?:\\d{1,2}|'+[...dayWords.keys()].sort((a,b)=>b.length-a.length).map(esc).join('|')+')';
const dayNumber=s=>/^\d+$/.test(s)?+s:dayWords.get(s);
const weekdayMap=new Map(weekdays.flatMap((aliases,i)=>aliases.map(a=>[a,i])));
const weekdayPattern=weekdays.flat().sort((a,b)=>b.length-a.length).map(esc).join('|');
const make=(src,flags='giu')=>new RegExp(src,flags);
const yearPat='(?:\\s*(?:พ\\.?ศ\\.?|ค\\.?ศ\\.?|be|ce|ad)?\\s*(\\d{4}))?';
const isoPat='\\d{4}-\\d{1,2}-\\d{1,2}';
const slashPat='\\d{1,2}\\s*/\\s*\\d{1,2}(?:\\s*/\\s*\\d{4})?';
const namedPat=dayPattern+'\\s*(?:'+monthPattern+')(?:\\s*(?:พ\\.?ศ\\.?|ค\\.?ศ\\.?|be|ce|ad)?\\s*\\d{4})?';
const endpoint='(?:'+isoPat+'|'+slashPat+'|'+namedPat+')';
const sep='\\s*(?:[-–—−~]|ถึง(?:วันที่)?|จนถึง|through|until|\\bto\\b)\\s*';
const startBoundary='(?<![\\d/])',endBoundary='(?![a-z\\d/])';
const makeDate=(y,m,d)=>normalizeDate([y,m,d].join('-'));
const ceYear=y=>y>=2400&&y<=2699?y-543:y;
const parts=s=>{
 const text=s.trim();
 let m=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
 if(m)return {year:ceYear(+m[1]),month:+m[2],day:+m[3],explicit:true};
 m=/^(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{4}))?$/.exec(text);
 if(m)return {year:m[3]?ceYear(+m[3]):null,month:+m[2],day:+m[1],explicit:!!m[3]};
 m=make('^('+dayPattern+')\\s*('+monthPattern+')'+yearPat+'$','iu').exec(text);
 if(m)return {year:m[3]?ceYear(+m[3]):null,month:monthMap.get(monthKey(m[2])),day:dayNumber(m[1]),explicit:!!m[3]};
 return null;
};
function nextDate(part,today,anchor){
 if(!part)return null;
 // An explicitly selected endpoint supplies a calendar anchor for corrections.
 // Pick the nearest year to that endpoint rather than silently moving an
 // existing December/January booking into an unrelated calendar year.
 if(!part.year&&anchor&&normalizeDate(anchor)===anchor){
  const y=Number(anchor.slice(0,4)),ms=Date.parse(anchor+'T00:00:00Z');
  const candidates=[y-1,y,y+1].map(year=>makeDate(year,part.month,part.day)).filter(Boolean);
  candidates.sort((a,b)=>Math.abs(Date.parse(a+'T00:00:00Z')-ms)-Math.abs(Date.parse(b+'T00:00:00Z')-ms));
  return candidates[0]??null;
 }
 const y=part.year??Number(today.slice(0,4));let date=makeDate(y,part.month,part.day);
 if(!part.year&&date&&date<today)date=makeDate(y+1,part.month,part.day);
 // A calendar-invalid day is not silently rolled into a different month/year.
 return date;
}
function pair(a,b,today,context={}){
 if(!a||!b)return null;
 let ay=a.year,by=b.year;
 if(ay===null&&by!==null)ay=by-(a.month>b.month?1:0);
 if(ay!==null&&by===null)by=ay+(b.month<a.month?1:0);
 if(ay===null){
  const anchor=context.anchorExisting?(context.startDate??context.endDate):null;
  const first=nextDate(a,today,anchor);if(!first)return null;
  ay=+first.slice(0,4);by=ay+(b.month<a.month?1:0);
 }
 const first=makeDate(ay,a.month,a.day),last=makeDate(by,b.month,b.day);
 return first&&last&&first<=last?[first,last]:null;
}
const dayOf=s=>new Date(s+'T00:00:00Z').getUTCDay();
const dateField=(s,start,context)=>{
 // Last nearby explicit direction wins. For a bare answer, use the sole
 // requested date field. This avoids anchoring a return-day correction to the
 // start month when a selected booking already crosses a month boundary.
 const prior=s.slice(Math.max(0,start-38),start);
 const cues=[...prior.matchAll(/วันรับ|วันคืน|วันที่รับ|วันที่คืน|รับ(?:กล้อง)?|คืน(?:กล้อง)?|pickup date|return date|start date|end date/gi)];
 const cue=cues.at(-1)?.[0];
 if(cue)return /คืน|return|end/i.test(cue)?'endDate':'startDate';
 const requested=context.requestedFields?.filter(k=>k==='startDate'||k==='endDate')??[];
 return requested.length===1?requested[0]:null;
};
function dayOnly(a,b,today,context={},field=null){
 const opposite=field==='startDate'?'endDate':'startDate';
 // Use the selected endpoint's own month. If one endpoint is missing,
 // the other anchors it and an obvious month rollover is allowed.
 const contextDate=(field?context[field]??context[opposite]:context.startDate??context.endDate)??null;
 const anchor=contextDate&&normalizeDate(contextDate)===contextDate?contextDate:today;
 let y=Number(anchor.slice(0,4)),m=Number(anchor.slice(5,7));
 let first=makeDate(y,m,a);
 const moveMonth=offset=>{m+=offset;if(m===13){m=1;y++;}if(m===0){m=12;y--;}first=makeDate(y,m,a);};
 if(first&&first<today&&!contextDate)moveMonth(1);
 else if(b==null&&field&&!context[field]&&context[opposite]){
  if(field==='endDate'&&a<Number(context.startDate.slice(8,10)))moveMonth(1);
  else if(field==='startDate'&&a>Number(context.endDate.slice(8,10)))moveMonth(-1);
 }
 // A backward day-only range without months is genuinely ambiguous.
 const end=b==null?first:makeDate(y,m,b);
 if(!first||!end||first>end)return null;
 return b==null?[first]:[first,end];
}
function weekdayDate(alias,today,modifier){
 const w=weekdayMap.get(alias);if(w===undefined)return null;
 const current=dayOf(today);
 if(modifier==='next'){
  const mondayOffset=(current+6)%7;
  return addDays(today,7-mondayOffset+(w+6)%7);
 }
 const delta=(w-current+7)%7;
 // Explicit "this Monday" on Monday is today; a bare same weekday is
 // ambiguous in a booking and needs clarification.
 if(delta===0&&modifier!=='this')return null;
 return addDays(today,delta);
}
const unique=values=>[...new Set(values)];
const shortYearAfter=(s,m)=>/^\s+\d{2}(?!\d|:|\s*(?:am|pm|น\.|โมง|บาท))(?=\s*(?:$|[,;\n]|รับ|คืน|ส่ง))/i.test(s.slice(m.index+m[0].length));
export function scanDateExpressions(input,today,context={}){
 const s=digitize(input), occupied=[],entries=[],issues=[];
 if(normalizeDate(today)!==today)return {dates:[],ranges:[],issues:['วันที่อ้างอิงไม่ถูกต้อง'],entries:[]};
 const overlap=(a,b)=>occupied.some(([start,end])=>start<b&&end>a);
 const put=(m,dates,{range=false,invalidMessage='วันที่ไม่ถูกต้องหรือไม่ชัดเจน'}={})=>{
  const start=m.index,end=start+m[0].length;
  if(overlap(start,end))return;
  occupied.push([start,end]);
  if(!dates?.length||dates.some(d=>!d)){issues.push(invalidMessage);entries.push({start,end,dates:[],range,invalid:true});return;}
  entries.push({start,end,dates,range});
 };
 // Short slash years are ambiguous, not missing date evidence. Occupy them
 // before parsing any neighbouring partial date.
 for(const m of s.matchAll(make('(?<![\\d/])\\d{1,2}\\s*/\\s*\\d{1,2}\\s*/\\s*\\d{2}(?![\\d/])'))){
  put(m,null,{invalidMessage:'ปีแบบย่อไม่ชัดเจน กรุณาระบุปีเต็ม'});
 }
 // Shared month/year: 8–9 ม.ค. 2570, 8 ถึง 9 มกราคม, 8-9 jan.
 const compact=make(startBoundary+'('+dayPattern+')'+sep+'('+dayPattern+')\\s*('+monthPattern+')'+yearPat+endBoundary);
 for(const m of s.matchAll(compact)){
  const p={year:m[4]?ceYear(+m[4]):null,month:monthMap.get(monthKey(m[3])),day:dayNumber(m[1])};
  put(m,shortYearAfter(s,m)?null:pair(p,{...p,day:dayNumber(m[2])},today,context),{range:true});
 }
 // Complete endpoint pairs, including slash dates or cross-year month names.
 for(const m of s.matchAll(make(startBoundary+'('+endpoint+')'+sep+'('+endpoint+')'+endBoundary))){
  put(m,shortYearAfter(s,m)?null:pair(parts(m[1]),parts(m[2]),today,context),{range:true});
 }
 for(const m of s.matchAll(make(startBoundary+'('+endpoint+')'+endBoundary))){
  // 2-digit explicit years are not silently interpreted as yearless dates.
  const shortYear=shortYearAfter(s,m);
  const key=context.anchorExisting?dateField(s,m.index,context):null;
  const anchor=key?context[key]:null;
  put(m,shortYear?null:[nextDate(parts(m[1]),today,anchor)],{invalidMessage:'วันที่หรือปีไม่ชัดเจน กรุณาระบุปีเต็ม'});
 }
 // Relative day words, and weekend in the next occurrence of Saturday–Sunday.
 for(const m of s.matchAll(make('สุดสัปดาห์(?:นี้)?|(?:วัน)?เสาร์\\s*[-–/]?\\s*(?:วัน)?อาทิตย์(?:นี้)?|\\b(?:this\\s+)?weekend\\b'))){
  const explicitThis=/นี้|\bthis\b/i.test(m[0]);
  const offset=dayOf(today)===0&&explicitThis?-1:(6-dayOf(today)+7)%7;
  const sat=addDays(today,offset);put(m,[sat,addDays(sat,1)],{range:true});
 }
 const relatives=[['วันมะรืน',2],['มะรืน',2],['day after tomorrow',2],['พรุ่งนี้',1],['tomorrow',1],['วันนี้',0],['today',0]];
 for(const [term,offset] of relatives){
  const pattern=/^[a-z]/.test(term)?'\\b'+esc(term)+'\\b':esc(term);
  for(const m of s.matchAll(make(pattern)))put(m,[addDays(today,offset)]);
 }
 // Explicit "in N days" relative phrasing attached to a pickup/return
 // or date cue. Duration-only rental statements are not interpreted as dates.
 for(const m of s.matchAll(make('(?:วันที่|วันรับ(?:กล้อง)?|วันคืน(?:กล้อง)?|รับ(?:กล้อง)?|คืน(?:กล้อง)?|เริ่มเช่า)\\s*(?:เป็น)?\\s*(?:อีก\\s*('+dayPattern+')\\s*วัน|in\\s+(\\d{1,2})\\s+days?)'))){
  const days=m[1]?dayNumber(m[1]):+m[2];if(days>=1&&days<=90)put(m,[addDays(today,days)]);
 }
 for(const m of s.matchAll(make('(?:\\b(next|this)\\s+)?('+weekdayPattern+')(หน้า|นี้)?'))){
  // Don't read a weekday inside a longer English word.
  if(/^[a-z]/.test(m[2])&&(/[a-z]/.test(s[m.index-1]??'')||/[a-z]/.test(s[m.index+m[0].length]??'')))continue;
  const modifier=m[1]??(m[3]==='หน้า'?'next':m[3]==='นี้'?'this':null);
  put(m,[weekdayDate(m[2],today,modifier)],{invalidMessage:'วันในสัปดาห์ไม่ชัดเจน กรุณาระบุวันที่'});
 }
 // A compact day-only numeric range requires a rental/date/availability cue
 // or existing selected dates, to avoid camera numbers and phone numbers.
 for(const m of s.matchAll(make('(?<![\\d/.-])(\\d{1,2})'+sep+'(\\d{1,2})(?![\\d/.-])'))){
  const before=s.slice(Math.max(0,m.index-48),m.index);
  if(context.startDate||context.endDate||/(?:วันที่|วันรับ|วันคืน|ช่วงเช่า|เช่าวัน|ว่าง|date|rent)[^\n]{0,18}$/i.test(before))
    put(m,dayOnly(+m[1],+m[2],today,context),{range:true});
 }
 // Bare individual day in a date field, only when clearly labelled.
 for(const m of s.matchAll(make('(?:วันรับ(?:กล้อง)?|วันคืน(?:กล้อง)?|วันที่|วันที่รับ|วันที่คืน)\\s*(?:เปลี่ยนเป็น|เป็นวันที่|เป็น)?\\s*[:：]?\\s*(\\d{1,2})(?![\\d/.-])(?=\\s*(?:$|[,;\n]|รับ|คืน|ส่ง))'))){
  const key=dateField(s,m.index+m[0].length-String(m[1]).length,context);
  put(m,dayOnly(+m[1],null,today,context,key));
 }
 // Standalone day answer is valid only with a prior date anchoring the month.
 if(!entries.length&&(context.startDate||context.endDate)&&context.requestedFields?.some(k=>k==='startDate'||k==='endDate')){
  const m=/^\s*(\d{1,2})\s*$/.exec(s);if(m)put(m,dayOnly(+m[1],null,today,context,dateField(s,m.index,context)));
 }
 entries.sort((a,b)=>a.start-b.start);
 return {dates:unique(entries.flatMap(e=>e.dates)),ranges:entries.filter(e=>e.range&&e.dates.length===2).map(e=>({startDate:e.dates[0],endDate:e.dates[1]})),issues:unique(issues),entries};
}
export function datesIn(input,today,context){return scanDateExpressions(input,today,context).dates;}
