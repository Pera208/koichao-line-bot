// Pure rental-domain functions. All dates are calendar dates in YYYY-MM-DD,
// independent of runtime timezone; rental start and end are both inclusive.
const DAY_MS = 86_400_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function formatThaiDate(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS_SHORT[month - 1]} ${year + 543}`;
}
const normalize = value => typeof value === 'string'
  ? value.trim().toLowerCase().replace(/\s+/gu, '')
  : '';
const statusOf = value => normalize(value);
const isActive = booking => ['pending', 'renting'].includes(statusOf(booking?.status));
const isAssociated = (booking, cameraId) => Array.isArray(booking?.cameraIds)
  && booking.cameraIds.includes(cameraId);

const parseDateCache = new Map();
function parseDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value) || value.startsWith('0000-')) {
    throw new Error('วันที่ไม่ถูกต้อง: ใช้รูปแบบ YYYY-MM-DD');
  }
  const cached = parseDateCache.get(value);
  if (cached !== undefined) return cached;
  const ms = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new Error('วันที่ไม่ถูกต้อง: ใช้วันที่จริงในรูปแบบ YYYY-MM-DD');
  }
  if (parseDateCache.size >= 4096) parseDateCache.delete(parseDateCache.keys().next().value);
  parseDateCache.set(value, ms);
  return ms;
}

export function dateRange(start, end) {
  const first = parseDate(start);
  const last = parseDate(end);
  if (last < first) throw new Error('วันคืนต้องไม่ก่อนวันเริ่มเช่า');
  return { start, end, days: (last - first) / DAY_MS + 1 };
}

export function addDays(date, days) {
  const ms = parseDate(date);
  if (!Number.isSafeInteger(days)) throw new Error('จำนวนวันที่เพิ่มต้องเป็นจำนวนเต็ม');
  const shifted = new Date(ms + days * DAY_MS);
  if (!Number.isFinite(shifted.getTime())) throw new Error('วันที่อยู่นอกช่วงที่รองรับ');
  const result = shifted.toISOString().slice(0, 10);
  parseDate(result);
  return result;
}

function byCandidates(candidates) {
  return { match: candidates.length === 1 ? candidates[0] : null, candidates };
}

export function isLegacyCamera(camera) {
  return camera?.legacy === true || statusOf(camera?.status) === 'legacy';
}

export function activeCameras(inventory) {
  return Array.isArray(inventory) ? inventory.filter(item => !isLegacyCamera(item)) : [];
}

export function resolveCamera(query, inventory, { includeLegacy = false } = {}) {
  const needle = normalize(query);
  if (!needle || !Array.isArray(inventory)) return byCandidates([]);
  const pool = includeLegacy ? inventory : activeCameras(inventory);
  const named = pool.filter(item => normalize(item?.name));
  const exact = named.filter(item => normalize(item.name) === needle);
  if (exact.length) return byCandidates(exact);
  const sub = named.filter(item => normalize(item.name).includes(needle));
  if (sub.length) return byCandidates(sub);
  const compact = s => normalize(s).replace(/[\s\-_.()]/g, '');
  const compactNeedle = compact(needle);
  const byCompact = named.filter(item => compact(item.name).includes(compactNeedle));
  if (byCompact.length) return byCandidates(byCompact);
  const tokenize = s => typeof s === 'string'
    ? s.trim().toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z0-9ก-๙]+/i).filter(Boolean)
    : [];
  const tokens = tokenize(query);
  if (tokens.length) {
    const tokenMatches = named.filter(item => {
      const itemTokens = tokenize(item.name);
      return tokens.every(t =>
        itemTokens.some(it =>
          it === t
          || (/^\d{2,}$/.test(t) && new RegExp('^[a-z]{1,2}' + t + '$', 'i').test(it))
          || (/^[a-z]{1,2}\d{2,}$/i.test(t) && it === t.replace(/^[a-z]{1,2}/i, ''))
        )
      );
    });
    if (tokenMatches.length) return byCandidates(tokenMatches);
  }
  return byCandidates([]);
}

export function bookingRef(booking) {
  if (typeof booking?.ref === 'string' && booking.ref.trim()) return booking.ref.trim();
  const compactId = typeof booking?.id === 'string' ? booking.id.trim().replace(/-/g, '') : '';
  if (!/^[0-9a-f]{8,}$/i.test(compactId)) throw new Error('ไม่สามารถสร้างรหัสอ้างอิงการจองได้');
  return 'B-' + compactId.slice(0, 8).toUpperCase();
}

export function resolveBooking(query, bookings) {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!needle || !Array.isArray(bookings)) return byCandidates([]);
  return byCandidates(bookings.filter(booking => {
    if (typeof booking?.id === 'string' && booking.id.toLowerCase() === needle) return true;
    try { return bookingRef(booking).toLowerCase() === needle; }
    catch { return false; }
  }));
}

function validRange(booking) {
  try { return dateRange(booking?.startDate, booking?.endDate); }
  catch { return null; }
}

const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;
export const RENTAL_TERMS = Object.freeze({
  depositAmount: 200,
  rescheduleMinDaysBefore: 5,
  returnDueOffsetDays: 1,
  couriers: Object.freeze(['ไปรษณีย์ไทย', 'แฟลชเอ็กซ์เพรส']),
});

export function termsSchedule({ startDate, endDate }) {
  const range = dateRange(startDate, endDate);
  return {
    startDate: range.start,
    endDate: range.end,
    days: range.days,
    returnDueDate: addDays(range.end, RENTAL_TERMS.returnDueOffsetDays),
    rescheduleDeadline: addDays(range.start, -RENTAL_TERMS.rescheduleMinDaysBefore),
    depositAmount: RENTAL_TERMS.depositAmount,
  };
}

export function canReschedule(booking, referenceDate) {
  const range = validRange(booking);
  if (!range) return { eligible: false, rescheduleDeadline: null, daysUntilStart: null };
  const refMs = parseDate(referenceDate);
  const startMs = parseDate(range.start);
  const daysUntilStart = (startMs - refMs) / DAY_MS;
  const rescheduleDeadline = addDays(range.start, -RENTAL_TERMS.rescheduleMinDaysBefore);
  return {
    eligible: daysUntilStart >= RENTAL_TERMS.rescheduleMinDaysBefore,
    rescheduleDeadline,
    daysUntilStart,
  };
}

export function returnDueDateFor(booking) {
  if (typeof booking?.returnDueDate === 'string' && DATE_PATTERN.test(booking.returnDueDate)) {
    try { parseDate(booking.returnDueDate); return booking.returnDueDate; } catch {}
  }
  const range = validRange(booking);
  return range ? addDays(range.end, RENTAL_TERMS.returnDueOffsetDays) : null;
}

export function rateSnapshot(camera) {
  return {
    id: camera.id,
    pricePerDay: camera.pricePerDay,
    ...(camera.pricePerDay3Plus != null ? { pricePerDay3Plus: camera.pricePerDay3Plus } : {}),
    ...(camera.pricePerDay5Plus != null ? { pricePerDay5Plus: camera.pricePerDay5Plus } : {}),
    ...(camera.pricePerDay7Plus != null ? { pricePerDay7Plus: camera.pricePerDay7Plus } : {}),
  };
}

export function resolveDailyRate(camera, days) {
  const base = moneyCents(camera?.pricePerDay);
  if (base === null) throw new Error('ราคาต่อวันของกล้องไม่ถูกต้อง');
  const tier7 = moneyCents(camera?.pricePerDay7Plus);
  const tier5 = moneyCents(camera?.pricePerDay5Plus);
  const tier3 = moneyCents(camera?.pricePerDay3Plus);
  if (days >= 7 && tier7 !== null && tier7 > 0) return { cents: tier7, baseCents: base, tier: '7+' };
  if (days >= 5 && tier5 !== null && tier5 > 0) return { cents: tier5, baseCents: base, tier: '5+' };
  if (days >= 3 && tier3 !== null && tier3 > 0) return { cents: tier3, baseCents: base, tier: '3+' };
  return { cents: base, baseCents: base, tier: 'base' };
}

const SHIPPING_WARNING = 'กำหนดคืน/ส่งขนส่งภายในวันถัดไปนับจากวันเช่าวันสุดท้าย (ตามเงื่อนไขร้าน); ช่วงเช่าที่บันทึกยังไม่รวมวันเผื่อจัดส่งอัตโนมัติ';

export function checkAvailability({ camera, startDate, endDate, bookings, excludeBookingId, referenceDate }) {
  if (!camera?.id) throw new Error('ไม่พบกล้องที่ต้องการตรวจสอบ');
  if (!Array.isArray(bookings)) throw new Error('ไม่สามารถตรวจสอบรายการจองได้');
  const requested = dateRange(startDate, endDate);
  if(referenceDate!==undefined)parseDate(referenceDate);
  const reasons = [];
  const warnings = [SHIPPING_WARNING];
  const conflicts = [];
  const cameraStatus = statusOf(camera.status);
  const condition = statusOf(camera.condition);

  if (isLegacyCamera(camera)) {
    reasons.push('กล้องนี้ยกเลิกให้บริการแล้ว (Legacy)');
  }
  if ([cameraStatus, condition].some(value => ['maintenance', 'broken', 'testing'].includes(value))) {
    reasons.push('กล้องไม่พร้อมให้เช่า (Maintenance/Broken/Testing)');
  }
  if ([cameraStatus, condition].includes('flawed')) warnings.push('กล้องมีตำหนิ (Flawed): ตรวจสภาพก่อนอนุมัติ');

  const active = bookings.filter(booking => isActive(booking) && isAssociated(booking, camera.id));
  // A missing relation on an active record means the affected camera is unknown,
  // so no availability check can safely assume the record belongs elsewhere.
  for (const booking of bookings) {
    if (!isActive(booking) || (excludeBookingId != null && booking.id === excludeBookingId)) continue;
    if (!Array.isArray(booking.cameraIds) || !booking.cameraIds.length
      || booking.cameraIds.some(id => typeof id !== 'string' || !id.trim())) {
      conflicts.push(booking);
      reasons.push('มีรายการจอง Pending/Renting ที่ไม่ได้ระบุกล้องครบถ้วน จึงยังยืนยันความว่างไม่ได้');
    }
  }
  // A valid Renting record is required to justify an In Use inventory status.
  // The excluded booking still counts as supporting evidence for edits, but never as a conflict.
  if (cameraStatus === 'inuse') {
    const renting = active.filter(booking => statusOf(booking.status) === 'renting' && validRange(booking));
    if (!renting.length) {
      reasons.push('กล้องอยู่ระหว่างใช้งาน (In Use) แต่ไม่มีรายการ Renting ที่มีช่วงวันที่ถูกต้อง');
    } else if (renting.some(booking =>
      booking.id !== excludeBookingId && requested.end < booking.startDate
    )) {
      reasons.push('กล้องอยู่ระหว่างใช้งาน (In Use): ตรวจสอบวันคืนก่อนยืนยันช่วงก่อนรายการ Renting');
    }
  }

  for (const booking of active) {
    if (excludeBookingId != null && booking.id === excludeBookingId) continue;
    const range = validRange(booking);
    if (!range) {
      if (!conflicts.includes(booking)) conflicts.push(booking);
      reasons.push('มีรายการจอง Pending/Renting ที่วันที่ไม่สมบูรณ์ จึงยังยืนยันความว่างไม่ได้');
    } else if (referenceDate && statusOf(booking.status)==='renting' && (returnDueDateFor(booking) ?? range.end) < referenceDate) {
      if (!conflicts.includes(booking)) conflicts.push(booking);
      reasons.push('รายการเช่าเลยกำหนดคืนแล้วแต่ยังไม่บันทึกคืน จึงยังยืนยันความว่างไม่ได้');
    } else if (overlaps(range, requested)) {
      if (!conflicts.includes(booking)) conflicts.push(booking);
      reasons.push('ช่วงวันที่ทับซ้อนกับรายการจอง Pending/Renting');
    } else {
      const returnDue = returnDueDateFor(booking);
      if (returnDue && returnDue >= requested.start && range.end < requested.start) {
        warnings.push(`คิวก่อนหน้ามีกำหนดคืน/ส่งขนส่งภายใน ${formatThaiDate(returnDue)} (วันถัดจากวันเช่าสุดท้าย) กรุณาตรวจสอบเวลานัดรับ`);
      }
    }
  }
  // An active or damaged camera must never be accidentally marked available
  // by an unrecognized inventory label.
  if (!['available', 'inuse', 'maintenance', 'broken', 'testing', 'flawed'].includes(cameraStatus)) {
    reasons.push('สถานะกล้องไม่ชัดเจน จึงยังยืนยันความว่างไม่ได้');
  }
  return { available: reasons.length === 0, conflicts, reasons: [...new Set(reasons)], warnings };
}

function moneyCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const cents = Math.round((value + Number.EPSILON) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}
// Payment truth comes from recorded, valid currency amounts, never a legacy
// select label. Invalid data is exceptional; absent data is unknown.
export function derivePaymentState(booking) {
  const strictCents = v => {
    const n = moneyCents(v);
    return n !== null && Math.abs(v - n / 100) < 1e-8 ? n : null;
  };
  const paidCents = strictCents(booking?.amountPaid);
  const agreedCents = strictCents(booking?.quotedAmount);
  const invalid = (booking?.amountPaid != null && paidCents === null)
    || (booking?.quotedAmount != null && agreedCents === null);
  let status = 'Unknown', outstanding = null, overpayment = null;
  if (invalid) status = 'Exceptional';
  else if (paidCents !== null && agreedCents !== null) {
    outstanding = Math.max(0, agreedCents - paidCents) / 100;
    if (paidCents > agreedCents) {
      status = 'Overpaid'; overpayment = (paidCents - agreedCents) / 100;
    } else if (paidCents === agreedCents) status = 'Paid';
    else if (paidCents === 0) status = 'Unpaid';
    else status = 'Partial';
  }
  const label = {Unknown:paidCents===null?'ยังไม่ทราบยอดชำระ':'ยังไม่ทราบยอดค้างชำระ',Unpaid:'ยังไม่ชำระ',Partial:'ชำระบางส่วน',
    Paid:'ชำระครบแล้ว',Overpaid:'ชำระเกินยอดตกลง',Exceptional:'ยอดชำระผิดปกติ'}[status];
  return {status,label,paid:paidCents===null?null:paidCents/100,agreed:agreedCents===null?null:agreedCents/100,outstanding,overpayment};
}

// A Notion formula can return a currency label; parse only the known format,
// not arbitrary user text, numeric strings, symbols, or other currencies.
function estimateCents(value) {
  if (typeof value !== 'string') return moneyCents(value);
  const match = /^THB[ ]+((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?)$/.exec(value);
  return match ? moneyCents(Number(match[1].replace(/,/g, ''))) : null;
}
function safeAdd(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new Error('ยอดเงินเกินช่วงที่ระบบรองรับ');
  return sum;
}


export const BASE_PROMOS = Object.freeze(['Student 10%', 'Congrats 20%']);
export const REVIEW_PROMOS = Object.freeze(['Review Story 10%', 'Review Post 20%']);
export const CONGRATS_WINDOW = Object.freeze({ start: '2027-01-01', end: '2027-03-31' });
export const PROMO_RATES = Object.freeze({
  'Student 10%': 0.10,
  'Congrats 20%': 0.20,
  'Review Story 10%': 0.10,
  'Review Post 20%': 0.20,
});
export const PROMO_LABELS_TH = Object.freeze({
  'Student 10%': 'โปรนักเรียน/นักศึกษา (-10%)',
  'Congrats 20%': 'โปรปัจฉิม (-20%)',
  'Review Story 10%': 'รีวิว Story (-10% on-top)',
  'Review Post 20%': 'รีวิว Post (-20% on-top)',
});

export function promoDiscountRate(name) {
  return name && Object.hasOwn(PROMO_RATES, name) ? PROMO_RATES[name] : 0;
}

export function formatPromoSummary(basePromo, reviewPromo) {
  const parts = [];
  if (basePromo && PROMO_LABELS_TH[basePromo]) parts.push(PROMO_LABELS_TH[basePromo]);
  if (reviewPromo && PROMO_LABELS_TH[reviewPromo]) parts.push(PROMO_LABELS_TH[reviewPromo]);
  return parts.join(' + ');
}

export function validatePromos({ basePromo = null, reviewPromo = null, startDate, endDate } = {}) {
  const b = basePromo || null;
  const r = reviewPromo || null;
  if (b !== null && !BASE_PROMOS.includes(b)) throw new Error('โปรโมชันหลักไม่ถูกต้อง');
  if (r !== null && !REVIEW_PROMOS.includes(r)) throw new Error('โปรโมชันรีวิวไม่ถูกต้อง');
  const notes = [];
  if (b === 'Student 10%' || b === 'Congrats 20%') {
    notes.push('ต้องแสดงหลักฐานการเป็นนักเรียน/นักศึกษา');
  }
  if (b === 'Congrats 20%' && startDate) {
    const checkEnd = endDate || startDate;
    if (startDate < CONGRATS_WINDOW.start || checkEnd > CONGRATS_WINDOW.end) {
      notes.push('หมายเหตุ: โปรปัจฉิมมีผล 1 ม.ค. – 31 มี.ค. 2570');
    }
  }
  return { basePromo: b, reviewPromo: r, notes };
}

export function quote({ cameras, startDate, endDate, days, basePromo = null, reviewPromo = null }) {
  if (!Array.isArray(cameras) || !cameras.length) throw new Error('กรุณาระบุกล้องอย่างน้อยหนึ่งตัว');
  if (startDate !== undefined || endDate !== undefined) {
    const derived = dateRange(startDate, endDate).days;
    if (days !== undefined && days !== derived) throw new Error('จำนวนวันไม่ตรงกับช่วงวันที่เช่า');
    days = derived;
  }
  if (!Number.isSafeInteger(days) || days <= 0) throw new Error('จำนวนวันเช่าต้องเป็นจำนวนเต็มบวก');
  let total = 0;
  const seen = new Set();
  const lines = cameras.map(camera => {
    if (!camera?.id || seen.has(camera.id)) throw new Error('รายการกล้องไม่สมบูรณ์หรือซ้ำกัน');
    seen.add(camera.id);
    const { cents: rate, baseCents, tier } = resolveDailyRate(camera, days);
    const amount = rate * days;
    if (!Number.isSafeInteger(amount)) throw new Error('ยอดเงินเกินช่วงที่ระบบรองรับ');
    total = safeAdd(total, amount);
    return { cameraId: camera.id, cameraName: camera.name, pricePerDay: rate / 100, basePricePerDay: baseCents / 100, tier, days, total: amount / 100 };
  });
  const promoCheck = validatePromos({ basePromo, reviewPromo, startDate, endDate });
  const baseRate = promoDiscountRate(promoCheck.basePromo);
  const reviewRate = promoDiscountRate(promoCheck.reviewPromo);
  const afterBase = baseRate > 0 ? Math.round(total * (1 - baseRate)) : total;
  const finalTotal = reviewRate > 0 ? Math.round(afterBase * (1 - reviewRate)) : afterBase;
  const discountCents = total - finalTotal;
  if (!promoCheck.basePromo && !promoCheck.reviewPromo) {
    return { days, total: total / 100, lines };
  }
  return {
    days,
    subtotal: total / 100,
    discountAmount: discountCents / 100,
    total: finalTotal / 100,
    basePromo: promoCheck.basePromo,
    reviewPromo: promoCheck.reviewPromo,
    promoNotes: promoCheck.notes,
    lines,
  };
}

// Calendar returns only active rows with valid date ranges; malformed-date rows
// cannot appear on a dated calendar and should be surfaced by availability checks.
export function calendarBookings({ bookings, startDate, endDate }) {
  if (!Array.isArray(bookings)) throw new Error('ไม่สามารถตรวจสอบรายการจองได้');
  const requested = dateRange(startDate, endDate);
  return bookings.filter(booking => {
    if (!isActive(booking)) return false;
    const range = validRange(booking);
    return range && overlaps(range, requested);
  }).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
}

// Rental start month, not cash receipt month. No payment inferred from status,
// quoted price, estimated revenue, pickup, or rental completion.
export function revenueSummary({ bookings, month }) {
  if (!Array.isArray(bookings)) throw new Error('ไม่สามารถตรวจสอบรายการจองได้');
  if (month!=='all' && (typeof month !== 'string' || !MONTH_PATTERN.test(month) || month.startsWith('0000-'))) {
    throw new Error('เดือนไม่ถูกต้อง: ใช้รูปแบบ YYYY-MM');
  }
  const counts = { completed: 0, renting: 0, pending: 0 };
  let bookedEstimate = 0, completedEstimate = 0, recordedPayments = 0;
  let unknownPaymentCount = 0, unknownEstimateCount = 0, knownOutstanding = 0, unknownBalanceCount = 0, exceptionalPaymentCount = 0;
  for (const booking of bookings) {
    const status = statusOf(booking?.status);
    if (!Object.hasOwn(counts, status)) continue;
    try { parseDate(booking?.startDate); } catch { continue; }
    if (month!=='all' && !booking.startDate.startsWith(month + '-')) continue;
    counts[status]++;
    const estimate = moneyCents(booking.quotedAmount) ?? estimateCents(booking.totalRevenueEstimate);
    if (estimate === null) unknownEstimateCount++;
    else {
      bookedEstimate = safeAdd(bookedEstimate, estimate);
      if (status === 'completed') completedEstimate = safeAdd(completedEstimate, estimate);
    }
    const payment = derivePaymentState(booking);
    const paid = moneyCents(payment.paid);
    if (payment.outstanding === null) unknownBalanceCount++;
    else knownOutstanding = safeAdd(knownOutstanding, moneyCents(payment.outstanding));
    if (['Exceptional','Overpaid'].includes(payment.status)) exceptionalPaymentCount++;
    if (paid === null) unknownPaymentCount++;
    else recordedPayments = safeAdd(recordedPayments, paid);
  }
  return {
    month, counts, bookedEstimate: bookedEstimate / 100, completedEstimate: completedEstimate / 100,
    recordedPayments: recordedPayments / 100, unknownPaymentCount, unknownEstimateCount,
    knownOutstanding: knownOutstanding / 100, unknownBalanceCount, exceptionalPaymentCount,
  };
}
