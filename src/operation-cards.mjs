// Display-only LINE messages. Domain checks/authorization belong to the caller.
// Use operational fields only; never render raw booking messages or identity records.
const MAX_LIST_ROWS = 8;
const MAX_GENERIC_ROWS = 12;
const MAX_QUICK_ACTIONS = 13;
const DARK = '#202020';
const GRAY = '#646464';
const LIGHT = '#F4F4F4';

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
  available: 'พร้อมในคลัง', inuse: 'กำลังใช้งาน', maintenance: 'บำรุงรักษา',
  broken: 'ชำรุด', testing: 'กำลังทดสอบ', flawed: 'มีตำหนิ',
  pending: 'รอรับกล้อง', renting: 'กำลังเช่า', completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิก', canceled: 'ยกเลิก', paid: 'ชำระแล้ว',
  partial: 'ชำระบางส่วน', unpaid: 'ยังไม่ชำระ',
};
const status = value => statusLabels[statusKey(value)] ?? 'ไม่ทราบสถานะ';
function money(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' บาท'
    : 'ไม่ระบุ';
}
function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('en-US') : 'ไม่ระบุ';
}
function date(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : 'ไม่ระบุวันที่';
}
const range = (start, end) => `${date(start)} – ${date(end)}`;
function labelText(text, opts = {}) {
  return { type: 'text', text: safe(text, 240), color: DARK, wrap: true, size: 'sm', ...opts };
}
function small(text) {
  return labelText(text, { color: GRAY, size: 'xs' });
}
function row(title, ...detail) {
  return { type: 'box', layout: 'vertical', spacing: 'xs', contents: [
    labelText(title, { weight: 'bold' }), ...detail.filter(Boolean).map(small),
  ] };
}
function divider() { return { type: 'separator', color: '#DDDDDD' }; }
function listRows(values, limit, render, start=0) {
  const offset=safeOffset(start);const rows = values.slice(offset, offset+limit).flatMap((value, index) => [ ...(index ? [divider()] : []), render(value) ]);
  if(offset>=values.length&&values.length) rows.push(small('หน้านี้ไม่มีรายการ'));
  else if (offset || values.length > limit) rows.push(small(offset ? `แสดง ${offset+1}–${Math.min(offset+limit,values.length)} จาก ${values.length} รายการ` : `แสดง ${limit} จาก ${values.length} รายการ ยังมีอีก ${values.length - limit} รายการ`));
  return rows;
}
const action = (label, text) => ({ type: 'message', label: safe(label, 20), text: safe(text, 300) });
export function textMessage(text) {
  return { type: 'text', text: safe(text, 5000) };
}
const iconRoot='https://raw.githubusercontent.com/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/';
const quickIcons=new Map([['#เมนู','menu'],['#เช็กกล้องว่าง','available'],['#สต็อกกล้อง','stock'],['#ตารางเช่า','calendar'],['#จองกล้อง','book'],['#คำนวณราคา','quote'],['#แก้ไขการจอง','edit'],['#รับกล้อง','pickup'],['#คืนกล้อง','return'],['#ชำระเงิน','payment'],['#สรุปรายได้','revenue'],['#แบบฟอร์มจอง','today']]);
export function quickAction(label, text) {
  const key=String(text).split(/\s+/)[0], icon=quickIcons.get(key);
  return { type: 'action', ...(icon?{imageUrl:iconRoot+icon+'.png'}:{}), action: action(label, text) };
}
export function dateAction(label, intent, initial) {
  return {type:'action',imageUrl:iconRoot+'calendar.png',action:{type:'datetimepicker',label:safe(label,20),data:'action='+intent,mode:'date',...(initial?{initial}: {})}};
}
const menu = () => quickAction('กลับเมนู', '#เมนู');
export function withQuick(message, actions = []) {
  const compact = asArray(actions).filter(Boolean).slice(0, MAX_QUICK_ACTIONS - 1);
  const unique = compact.filter((item, i) => item.action?.text !== '#เมนู' &&
    compact.findIndex(candidate => candidate.action?.text === item.action?.text) === i);
  return { ...message, quickReply: { items: [...unique, menu()] } };
}
function card(title, subtitle, contents, quick = [], footer = []) {
  const header = [labelText(title, { size: 'lg', weight: 'bold' })];
  if (subtitle) header.push(small(subtitle));
  return withQuick({
    type: 'flex', altText: safe(subtitle ? `${title} · ${subtitle}` : title, 399),
    contents: {
      type: 'bubble', size: 'mega',
      header: { type: 'box', layout: 'vertical', backgroundColor: LIGHT, spacing: 'sm', paddingAll: '16px', contents: header },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px', contents: contents.length ? contents : [small('ไม่มีรายการ')] },
      ...(footer.length ? { footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', contents: footer } } : {}),
    },
  }, quick);
}

export function stockCard({ inventory, filter, limit, offset=0 } = {}) {
  let cameras = asArray(inventory);
  if (typeof filter === 'string' && filter.trim()) {
    const needle = statusKey(filter);
    cameras = cameras.filter(camera => [camera.name, camera.status, camera.condition, status(camera.status)]
      .some(field => statusKey(field).includes(needle)));
  }
  const contents = listRows(cameras, sizeLimit(limit), camera => row(
    safe(camera.name, 100), `สถานะ: ${status(camera.status)} · ${money(camera.pricePerDay)}/วัน`,
    camera.condition ? `สภาพ: ${statusLabels[statusKey(camera.condition)] ?? safe(camera.condition,30)}` : undefined
  ),offset);
  if (!cameras.length) contents.push(small('ไม่พบกล้องที่ตรงกับรายการที่ขอ'));
  contents.push(small('สถานะตามข้อมูลคลัง ไม่ได้ยืนยันว่ากล้องว่างตามช่วงวันที่เช่า'));
  return card('สต็อกกล้อง', `${cameras.length} รายการ`, contents, [
    quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('ตารางเช่า', '#ตารางเช่า'),
  ]);
}

export function availabilityCard({ startDate, endDate, results, offset=0 } = {}) {
  const entries = asArray(results);
  const availableCount = entries.filter(entry => entry?.available === true).length;
  const contents = [labelText(`ผ่านการเช็ก ${availableCount}/${entries.length} รายการ`, { weight: 'bold' })];
  contents.push(...listRows(entries, 6, entry => {
    const reasons = asArray(entry.reasons);
    const warnings = asArray(entry.warnings);
    const conflicts = asArray(entry.conflicts);
    return row(safe(entry.camera?.name ?? entry.camera, 100),
      entry.available === true ? 'ไม่พบข้อขัดแย้งตามข้อมูลล่าสุด' : 'ยังยืนยันความว่างไม่ได้',
      conflicts.length ? `รายการทับซ้อน/วันที่ไม่สมบูรณ์: ${conflicts.length}` : undefined,
      ...reasons.slice(0, 2).map(reason => `• ${safe(reason, 125)}`),
      reasons.length > 2 ? `มีอีก ${reasons.length - 2} ข้อ` : undefined,
      ...warnings.filter(warning => !String(warning).includes('custody/delivery buffer')).slice(0, 1).map(warning => `ควรตรวจ: ${safe(warning, 125)}`)
    );
  },offset));
  contents.push(small('เช็กจากข้อมูลล่าสุดเท่านั้น ไม่ใช่การจอง ต้องเผื่อเวลาเดินทาง/รับส่ง/จัดส่งในช่วงที่เช็กเอง'));
  return card('เช็กกล้องว่าง', range(startDate, endDate), contents, [
    quickAction('คำนวณราคา', '#คำนวณราคา'), quickAction('จองกล้อง', '#จองกล้อง'),
  ]);
}

export function calendarCard({ startDate, endDate, bookings, inventory, bookingRef, offset=0, invalidCount=0, all=false } = {}) {
  const active = asArray(bookings);
  const byId = new Map(asArray(inventory).map(camera => [camera.id, camera.name]));
  const contents = listRows(active, MAX_LIST_ROWS, booking => {
    let ref = 'ไม่พบรหัสอ้างอิง';
    try {
      if (typeof bookingRef === 'function') ref = safe(bookingRef(booking), 32);
    } catch { /* missing display reference */ }
    const ids = asArray(booking.cameraIds);
    const cameras = ids.slice(0, 3).map(id => safe(byId.get(id) ?? 'ไม่พบชื่อกล้อง', 55));
    const names = cameras.length ? cameras.join(', ') + (ids.length > 3 ? ` +${ids.length - 3} ตัว` : '') : 'ไม่ได้ระบุกล้อง';
    return row(`${ref} · ${status(booking.status)}`, range(booking.startDate, booking.endDate), safe(names, 180));
  },offset);
  if (!active.length) contents.push(small('ไม่พบรายการจองในช่วงนี้จากข้อมูลล่าสุด'));
  if(invalidCount)contents.push(small(`มี ${invalidCount} รายการที่ข้อมูลวันที่หรือกล้องไม่ครบ กรุณาตรวจใน Notion`));
  contents.push(small('ตารางช่วงวันที่ที่ระบุ ไม่ใช่การรับรองความว่างของกล้อง'));
  return card(all?'รายการจองทั้งหมด':'ตารางเช่า', all?`${active.length} รายการ`:range(startDate,endDate), contents, [
    quickAction(all?'ช่วงถัดไป':'ดูรายการทั้งหมด', all?'#ตารางเช่า':'#ตารางเช่า ทั้งหมด'), quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('สต็อกกล้อง', '#สต็อกกล้อง'),
  ]);
}

export function quoteCard({ days, total, lines } = {}) {
  const entries = asArray(lines);
  return card('คำนวณราคา', `เช่า ${count(days)} วัน`, [
    labelText(money(total), { size: 'xl', weight: 'bold' }),
    ...listRows(entries, MAX_LIST_ROWS, line => row(safe(line.cameraName, 100),
      `${money(line.pricePerDay)}/วัน × ${count(line.days)} วัน`, `รวม ${money(line.total)}`)),
    small('ราคาเช่าโดยประมาณ ไม่รวมค่าจัดส่ง/มัดจำหรือส่วนลดที่ยังไม่ได้ระบุ'),
  ], [quickAction('เช็กกล้องว่าง', '#เช็กกล้องว่าง'), quickAction('จองกล้อง', '#จองกล้อง')]);
}

export function revenueCard(summary = {}) {
  const { month, counts = {}, bookedEstimate, completedEstimate, recordedPayments,
    unknownPaymentCount, unknownEstimateCount } = summary;
  return card('สรุปรายได้', month==='all'?'ทุกเดือนตามวันเริ่มเช่า':/^\d{4}-\d{2}$/.test(month ?? '') ? `เดือนเริ่มเช่า ${month}` : 'ไม่ระบุเดือน', [
    row('ยอดประมาณการรวม', money(bookedEstimate), `รายการเสร็จสิ้น: ${money(completedEstimate)}`),
    divider(),
    row('ยอดชำระที่บันทึกไว้', money(recordedPayments), `ไม่ทราบยอดชำระ: ${count(unknownPaymentCount)} รายการ`),
    divider(),
    row('จำนวนรายการ', `รอรับกล้อง ${count(counts.pending)} · กำลังเช่า ${count(counts.renting)} · เสร็จสิ้น ${count(counts.completed)}`,
      `ไม่ทราบยอดประมาณการ: ${count(unknownEstimateCount)} รายการ`),
    small('จัดกลุ่มตามเดือนเริ่มเช่า ไม่ใช่เดือนรับเงินจริง; ยอดประมาณการไม่เท่ากับยอดชำระ'),
  ]);
}

// Confirmation/result rows are explicit operation fields only. Ignore likely PII
// labels, and do not print raw objects, user identifiers or free-form messages.
const privateLabel = /(?:customer|client|recipient|contact|address|phone|e-?mail|line.?id|user.?id|staff.?id|identity|ชื่อ.*(?:ลูกค้า|ผู้เช่า|ผู้รับ|ผู้ส่ง)|เบอร์|โทรศัพท์|(?:ที่อยู่|อีเมล|ไอดีไลน์|ชื่อลูกค้า|ข้อมูลส่วนตัว))/i;
const bookingReviewLabels=new Set(['ลูกค้า','ติดต่อ','ที่อยู่/จุดรับ','จุดคืน']);
function genericRows(rows,includeCustomerFields=false) {
  const entries = asArray(rows).filter(item => typeof item?.label === 'string' && (!privateLabel.test(item.label)||(includeCustomerFields&&bookingReviewLabels.has(item.label))) &&
    ['number', 'string', 'boolean'].includes(typeof item.value));
  return listRows(entries, includeCustomerFields?16:MAX_GENERIC_ROWS, item => row(safe(item.label, 80), safe(item.value, 180)));
}

function button(label, text) {
  return { type: 'button', height: 'sm', style: 'secondary', action: action(label, text) };
}
export function confirmCard({ title, rows, token, warnings, expiresAt, includeCustomerFields=false } = {}) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(token)) throw new Error('Invalid confirmation token');
  const contents = [
    ...genericRows(rows,includeCustomerFields),
    ...asArray(warnings).slice(0, 3).map(warning => small(`ควรตรวจ: ${safe(warning, 170)}`)),
    ...(asArray(warnings).length > 3 ? [small(`มีอีก ${warnings.length - 3} ข้อ`)] : []),
    ...(expiresAt ? [small(`ร่างหมดอายุ: ${safe(expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt, 60)}`)] : []),
    small('ยังไม่บันทึกการเปลี่ยนแปลง โปรดตรวจสอบก่อนยืนยัน'),
  ];
  return card(safe(title ?? 'ยืนยันรายการ', 100), 'ร่างรอการยืนยัน', contents, [], [
    button('ยืนยัน', '#ยืนยัน ' + token),
    button('ยกเลิกร่าง', '#ยกเลิกร่าง ' + token),
  ]);
}

export function operationResultCard({ title, rows, warning } = {}) {
  const contents = genericRows(rows);
  if (warning) contents.push(small(`ควรตรวจ: ${safe(warning, 200)}`));
  return card(safe(title ?? 'ผลการดำเนินการ', 100), null, contents);
}
