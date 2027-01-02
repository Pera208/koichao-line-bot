// Shared deterministic field normalization helpers for booking intake/edit flows.
// Pure functions with zero I/O or external dependencies.

export const FIELD_ALIASES = new Map(Object.entries({
  'ลูกค้า':'customer','ชื่อลูกค้า':'customer','ชื่อ':'customer','customer':'customer','ผู้เช่า':'customer',
  'กล้อง':'camera','camera':'camera','รุ่นกล้อง':'camera',
  'วันเริ่มเช่า':'startDate','วันรับ':'startDate','เริ่มเช่า':'startDate','start_date':'startDate',
  'วันคืน':'endDate','คืนกล้อง':'endDate','end_date':'endDate',
  'วิธีรับ':'pickupMethod','รับ':'pickupMethod','pickup_method':'pickupMethod',
  'วิธีคืน':'returnMethod','คืน':'returnMethod','return_method':'returnMethod',
  'ราคา':'quotedAmount','ยอดตกลง':'quotedAmount','quoted_amount':'quotedAmount',
  'ติดต่อ':'customerContact','เบอร์โทร':'customerContact','contact':'customerContact','customer_contact':'customerContact',
  'ที่อยู่':'address','address':'address','ที่อยู่/จุดรับ':'address',
  'สถานที่คืน':'returnLocation','สถานที่นัดคืน':'returnLocation','return_location':'returnLocation',
  'เวลานัดรับ':'pickupScheduledAt','scheduled_pickup':'pickupScheduledAt',
  'เวลานัดคืน':'returnScheduledAt','scheduled_return':'returnScheduledAt',
  'โปรโมชัน':'basePromo','โปรโมชั่น':'basePromo','โปร':'basePromo','โปรหลัก':'basePromo','ส่วนลด':'basePromo','promo':'basePromo','promotion':'basePromo','base promo':'basePromo','base_promo':'basePromo',
  'โปรรีวิว':'reviewPromo','รีวิว':'reviewPromo','ส่วนลดรีวิว':'reviewPromo','review promo':'reviewPromo','review_promo':'reviewPromo','review':'reviewPromo'
}));

export const METHOD_MAP = new Map(Object.entries({
  'in person pickup':'In person pickup','in person':'In person pickup',
  'นัดรับ':'In person pickup','นัดคืน':'In person pickup',
  'รับเอง':'In person pickup','คืนเอง':'In person pickup',
  'นัดรับ/คืน':'In person pickup','รับที่ร้าน':'In person pickup','คืนที่ร้าน':'In person pickup',
  'รับเองที่ร้าน':'In person pickup','คืนเองที่ร้าน':'In person pickup','ที่ร้าน':'In person pickup',
  'lm / grab / flash':'LM / Grab / Flash','lm/grab/flash':'LM / Grab / Flash','lm':'LM / Grab / Flash',
  'grab':'LM / Grab / Flash','line man':'LM / Grab / Flash','lineman':'LM / Grab / Flash',
  'lalamove':'LM / Grab / Flash','ลาล่ามูฟ':'LM / Grab / Flash',
  'แมส':'LM / Grab / Flash','ส่งแมส':'LM / Grab / Flash','เรียกแมส':'LM / Grab / Flash',
  'แมสเซนเจอร์':'LM / Grab / Flash','แมสเซ็นเจอร์':'LM / Grab / Flash','messenger':'LM / Grab / Flash',
  'line man / grab':'LM / Grab / Flash','grab/line man':'LM / Grab / Flash','grab / line man':'LM / Grab / Flash',
  'grab / line man / flash':'LM / Grab / Flash','grab/line man/flash':'LM / Grab / Flash',
  'grab / lineman / flash':'LM / Grab / Flash','grab/lineman/flash':'LM / Grab / Flash',
  'line man / grab / flash':'LM / Grab / Flash',
  'flash':'LM / Grab / Flash','flash express':'LM / Grab / Flash','flashexpress':'LM / Grab / Flash',
  'แกร็บ':'LM / Grab / Flash','ไลน์แมน':'LM / Grab / Flash',
  'แฟลช':'LM / Grab / Flash','แฟลชเอ็กซ์เพรส':'LM / Grab / Flash','แฟลช เอ็กซ์เพรส':'LM / Grab / Flash',
  'ems':'EMS','ไปรษณีย์':'EMS','ส่งไปรษณีย์':'EMS'
}));

export const toArabicDigits = value =>
  String(value).replace(/[๐-๙]/g, ch => String(ch.charCodeAt(0) - 0x0e50));

export function normalizeMethod(value) {
  if (typeof value !== 'string') return null;
  return METHOD_MAP.get(value.trim().toLowerCase()) ?? null;
}

export function parseThaiMoney(value, {max = 1000000} = {}) {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 0 && value <= max && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6) {
      return Math.round(value * 100) / 100;
    }
    throw new Error('ยอดเงินต้องเป็นตัวเลข 0–1,000,000 บาท (ทศนิยมไม่เกิน 2 ตำแหน่ง)');
  }
  if (typeof value !== 'string') {
    throw new Error('ยอดเงินต้องเป็นตัวเลข 0–1,000,000 บาท (ทศนิยมไม่เกิน 2 ตำแหน่ง)');
  }
  const normalized = toArabicDigits(value).trim().replace(/^(?:฿|thb)\s*/i, '').replace(/\s*(?:บาท|thb)$/i, '').trim();
  if (!/^(?:\d{1,7}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('ยอดเงินต้องเป็นตัวเลข 0–1,000,000 บาท (ทศนิยมไม่เกิน 2 ตำแหน่ง)');
  }
  const num = Number(normalized.replaceAll(',', ''));
  if (!Number.isFinite(num) || num > max) {
    throw new Error('ยอดเงินต้องเป็นตัวเลข 0–1,000,000 บาท (ทศนิยมไม่เกิน 2 ตำแหน่ง)');
  }
  return num;
}

function isRealIsoDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

export function normalizeScheduledTime(value, day, {allowClear = false, allowedDays} = {}) {
  if (allowClear && (value === null || ['ล้าง', 'ไม่ระบุ', '-'].includes(value))) return null;
  if (typeof value !== 'string') throw new Error('ระบุวันและเวลานัดให้ชัดเจน');
  const raw = toArabicDigits(value).trim();
  const timeMatch = /^([01]?\d|2[0-3]):([0-5]\d)(?:\s*น\.?)?$/.exec(raw);
  const iso = timeMatch && day
    ? `${day}T${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}:00+07:00`
    : raw;
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:00\+07:00$/.test(iso) ||
      !Number.isFinite(Date.parse(iso)) ||
      !isRealIsoDate(iso.slice(0, 10))) {
    throw new Error('วันหรือเวลานัดไม่ถูกต้อง');
  }
  const validDays = Array.isArray(allowedDays) && allowedDays.length ? allowedDays : (day ? [day] : []);
  if (validDays.length && !validDays.includes(iso.slice(0, 10))) {
    throw new Error('วันที่นัดไม่ตรงกับช่วงวันรับ/ส่งคืนตามเงื่อนไข');
  }
  return iso;
}

export function parseBasePromo(v){
  if(v===null)return null;
  const s=String(v??'').normalize('NFC').toLowerCase().trim();
  if(!s||/^(?:none|null|-|ไม่ใช้(?:โปร)?|ไม่มี(?:โปร)?|ล้าง(?:โปร)?|ไม่ระบุ|ยกเลิกโปร)$/.test(s))return null;
  if(/(?:congrats|ปัจฉิม|วันปัจฉิม)/i.test(s))return 'Congrats 20%';
  if(/(?:student|นักเรียน|นักศึกษา|นิสิต)/i.test(s))return 'Student 10%';
  return undefined;
}
export function parseReviewPromo(v){
  if(v===null)return null;
  const s=String(v??'').normalize('NFC').toLowerCase().trim();
  if(!s||/^(?:none|null|-|ไม่ใช้(?:โปร)?|ไม่มี(?:โปร)?|ล้าง(?:โปร)?|ไม่ระบุ|ยกเลิกโปร)$/.test(s))return null;
  if(/(?:review\s*post|รีวิว\s*(?:โพสต์|โพส)|ลงโพสต์|โพสต์\s*20%|post\s*20%|post|โพสต์|โพส)/i.test(s))return 'Review Post 20%';
  if(/(?:review\s*story|รีวิว\s*(?:สตอรี่|สตอรี|story)|ลงสตอรี่|สตอรี่\s*10%|story\s*10%|story|สตอรี่|สตอรี)/i.test(s))return 'Review Story 10%';
  return undefined;
}
export function detectPromosInText(text){
  const s=String(text??'').normalize('NFC').toLowerCase();
  const clearAll=/(?:ล้างโปร|ไม่ใช้โปร|ยกเลิกโปร|ไม่มีโปร|remove promo|clear promo|no promo)/i.test(s);
  const hasCongrats=/(?:congrats|ปัจฉิม|วันปัจฉิม)/i.test(s);
  const hasStudent=/(?:โปรนักเรียน|ส่วนลดนักเรียน|ส่วนลดนักศึกษา|โปรนักศึกษา|student\s*10%|student\s*promo|บัตรนักเรียน|บัตรนักศึกษา|student|นักเรียน|นักศึกษา)/i.test(s);
  const hasPost=/(?:review\s*post|รีวิว\s*(?:โพสต์|โพส|post)|ลงโพสต์|โพสต์\s*20%|post\s*20%)/i.test(s);
  const hasStory=/(?:review\s*story|รีวิว\s*(?:สตอรี่|สตอรี|story)|ลงสตอรี่|สตอรี่\s*10%|story\s*10%)/i.test(s);
  const basePromo=hasCongrats?'Congrats 20%':hasStudent?'Student 10%':(clearAll?null:undefined);
  const reviewPromo=hasPost?'Review Post 20%':hasStory?'Review Story 10%':(clearAll?null:undefined);
  return {
    ...(basePromo!==undefined?{basePromo}:{}),
    ...(reviewPromo!==undefined?{reviewPromo}:{}),
    conflictBase:hasCongrats&&hasStudent,
    conflictReview:hasPost&&hasStory,
  };
}
