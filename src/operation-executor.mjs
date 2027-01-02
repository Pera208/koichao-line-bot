import { createHash } from 'node:crypto';
import { addDays, checkAvailability, quote, bookingRef, dateRange, derivePaymentState, returnDueDateFor, BASE_PROMOS, REVIEW_PROMOS } from './rental-domain.mjs';

const methods = ['LM / Grab / Flash', 'EMS', 'In person pickup'];
const statuses = ['Pending', 'Renting', 'Completed', 'Cancelled'];
const has = (obj, key) => Object.hasOwn(obj, key);
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const validText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
const validMoney = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value - Math.round(value * 100) / 100) < 1e-8;
const sorted = value => Array.isArray(value) ? [...value].sort() : null;
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const equalField = (key, a, b) => {
  if (key === 'cameraIds') return same(sorted(a), sorted(b));
  if (['pickedUpAt', 'returnedAt','pickupScheduledAt','returnScheduledAt'].includes(key) && a != null && b != null) return Number.isFinite(Date.parse(a)) && Date.parse(a) === Date.parse(b);
  return same(a, b);
};
const matches = (row, wanted) => !!row && Object.entries(wanted).every(([key, value]) => equalField(key, row[key], value));
const require = (condition, message) => { if (!condition) throw failure(message, false); };
function failure(message, uncertain) { return Object.assign(new Error(message), { uncertain }); }
function keys(object, allowed) {
  require(object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(k => allowed.includes(k)), 'คำสั่งมีข้อมูลที่ระบบไม่รองรับ');
}
function cameraIds(value) {
  require(Array.isArray(value) && value.length > 0 && value.length <= 100 && value.every(safeId) && new Set(value).size === value.length, 'รหัสกล้องไม่ถูกต้องหรือซ้ำกัน');
}
function method(value) { require(methods.includes(value), 'วิธีรับหรือคืนกล้องไม่ถูกต้อง'); }
function money(value) { require(validMoney(value), 'ยอดเงินไม่ถูกต้อง'); }
function paymentStatus(amount, quoted) { const {status}=derivePaymentState({amountPaid:amount,quotedAmount:quoted}); return ['Paid','Unpaid','Partial'].includes(status)?status:null; }
const fingerprintFields = ['id', 'cameraIds', 'startDate', 'endDate', 'status', 'pickupMethod', 'returnMethod', 'quotedAmount', 'amountPaid', 'paymentStatus', 'pickedUpAt', 'returnedAt','pickupScheduledAt','returnScheduledAt','basePromo','reviewPromo'];
export function bookingFingerprint(booking) {
  const fields = [...fingerprintFields,'customer','customerContact','address','returnLocation'];
  return createHash('sha256').update(JSON.stringify(Object.fromEntries(fields.map(key => [key, key === 'cameraIds' ? sorted(booking?.[key]) : booking?.[key] ?? null])))).digest('hex');
}
function cleanBooking(row) {
  return Object.fromEntries([...fingerprintFields, 'ref', 'totalRevenueEstimate'].map(key => [key, key === 'cameraIds' ? [...(row[key] ?? [])] : row[key] ?? null]));
}
function result(row, warning) { return {booking: cleanBooking(row), ...(warning ? {warning} : {})}; }
function uncertain(error) {
  const status = error?.status ?? error?.statusCode ?? error?.response?.status;
  return !(Number.isInteger(status) && status >= 400 && status < 500 && ![408, 499].includes(status));
}
function todayBangkok(date) {
  require(date instanceof Date && Number.isFinite(date.getTime()), 'ไม่สามารถตรวจสอบเวลาปัจจุบันได้');
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(date);
  const pick = type => parts.find(p => p.type === type)?.value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}
function findRef(bookings, ref) {
  return bookings.filter(row => {
    try { return bookingRef(row).toLowerCase() === ref.toLowerCase(); } catch { return false; }
  });
}
function createIdentity(draft) { return Object.fromEntries(['customer','customerContact','address','returnLocation','cameraIds','startDate','endDate','pickupMethod','returnMethod','quotedAmount','pickupScheduledAt','returnScheduledAt','basePromo','reviewPromo'].filter(k=>has(draft,k)).map(k=>[k,draft[k]])); }
function scheduled(value,day,extraDay=null){if(value!=null){const allowed=[day,extraDay].filter(Boolean);require(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:00\+07:00$/.test(value)&&Number.isFinite(Date.parse(value))&&allowed.includes(value.slice(0,10)),'เวลานัดไม่ตรงช่วงวันรับ/ส่งคืนตามเงื่อนไข');}}
function verifyAvailability({inventory, bookings, draft, excludeBookingId, expectedRates, checkRates = true, referenceDate}) {
  cameraIds(draft.cameraIds);
  dateRange(draft.startDate, draft.endDate);
  const cameras = draft.cameraIds.map(id => {
    const options = inventory.filter(camera => camera.id === id);
    require(options.length === 1, 'ไม่พบกล้องที่ต้องการหรือข้อมูลกล้องซ้ำ');
    const camera = options[0];
    const status = String(camera.status ?? '').toLowerCase().replace(/\s+/g, '');
    require(['available','inuse','flawed','maintenance','broken','testing'].includes(status), 'สถานะกล้องไม่ชัดเจน');
    const check = checkAvailability({camera, bookings, startDate:draft.startDate, endDate:draft.endDate, excludeBookingId,referenceDate});
    require(check.available, check.reasons.join('; ') || 'กล้องไม่ว่าง');
    return camera;
  });
  if (checkRates) {
    quote({cameras, startDate:draft.startDate, endDate:draft.endDate});
    if (expectedRates !== undefined) {
      require(Array.isArray(expectedRates) && expectedRates.length === cameras.length, 'ข้อมูลราคาไม่ครบถ้วน');
      for (const camera of cameras) {
        const expected = expectedRates.filter(rate => rate?.id === camera.id);
        const sameTier = (a, b) => (a ?? null) === (b ?? null);
        require(expected.length === 1 && validMoney(expected[0].pricePerDay) && expected[0].pricePerDay === camera.pricePerDay
          && sameTier(expected[0].pricePerDay3Plus, camera.pricePerDay3Plus)
          && sameTier(expected[0].pricePerDay5Plus, camera.pricePerDay5Plus)
          && sameTier(expected[0].pricePerDay7Plus, camera.pricePerDay7Plus),
          'ราคากล้องเปลี่ยนแล้ว กรุณาตรวจสอบและยืนยันใหม่');
      }
    }
  }
}
// Identical eligibility at preview and final execution; final reads are always fresh.
export function preflightPickup({current, inventory, bookings, now = () => new Date()}) {
  require(current?.status === 'Pending', 'ส่งมอบกล้องได้เฉพาะรายการรอรับกล้อง');
  const timestamp = now();
  const today = todayBangkok(timestamp);
  dateRange(current.startDate,current.endDate);
  require(today <= (returnDueDateFor(current) ?? current.endDate), 'เลยกำหนดวันเช่าแล้ว กรุณาแก้ไขวันที่ก่อนส่งมอบกล้อง');
  require(today >= addDays(current.startDate, -1), 'ยังไม่ถึงช่วงวันส่งมอบ (ส่งมอบล่วงหน้าได้ 1 วันก่อนวันเริ่มเช่า)');
  require(!bookings.some(row => row.id !== current.id && row.status === 'Renting' && row.cameraIds?.some(id => current.cameraIds?.includes(id))), 'กล้องยังอยู่กับลูกค้ารายอื่น');
  verifyAvailability({inventory,bookings,draft:current,excludeBookingId:current.id,checkRates:false,referenceDate:today});
  return timestamp;
}

export function createMutationExecutor({store, now = () => new Date(), onSnapshot: defaultOnSnapshot} = {}) {
  let tail = Promise.resolve();
  async function create(operation, onSnapshot) {
    const {draft, expectedRates} = operation;
    keys(draft, ['ref','customer','cameraIds','startDate','endDate','pickupMethod','returnMethod','quotedAmount','customerContact','address','returnLocation','pickupScheduledAt','returnScheduledAt','depositAmount','termsAccepted','basePromo','reviewPromo']);
    require(safeId(draft.ref) && validText(draft.customer), 'ข้อมูลการจองไม่ครบถ้วน');
    cameraIds(draft.cameraIds);
    dateRange(draft.startDate, draft.endDate);
    method(draft.pickupMethod); method(draft.returnMethod); money(draft.quotedAmount);
    if (draft.depositAmount != null) money(draft.depositAmount);
    if (draft.termsAccepted !== undefined) require(typeof draft.termsAccepted === 'boolean', 'ข้อมูลการยอมรับเงื่อนไขไม่ถูกต้อง');
    if (draft.basePromo != null) require(BASE_PROMOS.includes(draft.basePromo), 'โปรโมชันหลักไม่ถูกต้อง');
    if (draft.reviewPromo != null) require(REVIEW_PROMOS.includes(draft.reviewPromo), 'โปรโมชันรีวิวไม่ถูกต้อง');
    for (const key of ['customerContact','address','returnLocation']) if (draft[key] != null) require(validText(draft[key]), 'ข้อมูลการจองไม่ถูกต้อง');
    scheduled(draft.pickupScheduledAt,draft.startDate,addDays(draft.startDate,-1));scheduled(draft.returnScheduledAt,draft.endDate,addDays(draft.endDate,1));
    const [inventory, bookings] = await Promise.all([store.listInventory(),store.listBookings()]);
    const existing = findRef(bookings, draft.ref);
    const identity = createIdentity(draft);
    if (existing.length) {
      require(existing.length === 1 && matches(existing[0], identity), 'รหัสอ้างอิงซ้ำกับการจองที่ข้อมูลต่างกัน');
      return result(existing[0], 'พบรายการที่สร้างไว้แล้ว ไม่สร้างซ้ำ');
    }
    verifyAvailability({inventory, bookings, draft, expectedRates,referenceDate:todayBangkok(now())});
    // Check at execution, not just when the staff drafts the operation. A
    // confirmation or a slow inventory read can cross midnight in Bangkok.
    require(draft.startDate >= todayBangkok(now()), 'วันเริ่มเช่าในอดีต กรุณาแก้ไขวันที่และยืนยันใหม่');
    try {
      const row = await store.createBooking(draft);
      if (!safeId(row?.id) || !matches(row, {...identity,ref:draft.ref,status:'Pending',paymentStatus:null,amountPaid:null})) throw failure('ผลบันทึกไม่ตรงกับข้อมูลที่ยืนยัน', true);
      if (typeof onSnapshot === 'function') { try { onSnapshot({inventory, bookings, booking: row}); } catch {} }
      return result(row);
    } catch (error) {
      const definite = error?.uncertain === false || !uncertain(error);
      try {
        const rows = findRef(await store.listBookings(), draft.ref);
        if (rows.length === 1 && safeId(rows[0].id) && matches(rows[0], identity)) return result(rows[0], 'ตรวจพบรายการที่บันทึกแล้ว ไม่ส่งซ้ำ');
      } catch { /* reconciliation unavailable; do not retry */ }
      if (definite) throw failure('Notion ปฏิเสธการสร้างรายการ', false);
      throw failure('ไม่ทราบผลการสร้างรายการ กรุณาตรวจสอบ Notion ก่อนทำรายการใหม่', true);
    }
  }
  async function update(operation, onSnapshot) {
    const {kind, bookingId, expectedFingerprint, expectedRates} = operation;
    const input = operation.patch ?? {};
    require(safeId(bookingId) && typeof expectedFingerprint === 'string', 'รหัสรายการหรือข้อมูลยืนยันไม่ครบถ้วน');
    // Only custody/term/rate-sensitive operations need inventory and the full active booking snapshot.
    // Payment, return, cancellation and contact-only corrections still read the authoritative record
    // immediately before saving, without unrelated database pagination. No cached reads are used.
    const needsSnapshot=kind==='pickup'||kind==='edit'&&(['cameraIds','startDate','endDate'].some(key=>has(input,key))||expectedRates!==undefined);
    const [inventory,bookings,current]=await Promise.all([needsSnapshot?store.listInventory():[],needsSnapshot?store.listBookings():[],store.getBooking(bookingId)]);
    require(current && current.id === bookingId && statuses.includes(current.status) && bookingFingerprint(current) === expectedFingerprint, 'รายการเปลี่ยนแล้ว กรุณาตรวจสอบและยืนยันใหม่');
    let patch;
    let warning;
    switch (kind) {
      case 'edit': {
        keys(input, ['cameraIds','startDate','endDate','pickupMethod','returnMethod','quotedAmount','pickupScheduledAt','returnScheduledAt','customer','customerContact','address','returnLocation','depositStatus','customerIdStatus','basePromo','reviewPromo']);
        require(Object.keys(input).length > 0 && ['Pending','Renting'].includes(current.status), 'แก้ไขได้เฉพาะรายการรอรับหรือกำลังเช่า');
        patch = {...input};
        if (has(patch,'customer')) require(validText(patch.customer) && patch.customer.length<=100, 'ชื่อลูกค้าไม่ถูกต้อง');
        for (const [key,max] of [['customerContact',150],['address',400],['returnLocation',400]]) {
          if (has(patch,key)) require(patch[key]===null || (validText(patch[key]) && patch[key].length<=max), 'ข้อมูลติดต่อหรือสถานที่ไม่ถูกต้อง');
        }
        if (has(patch,'pickupMethod')) method(patch.pickupMethod);
        if (has(patch,'returnMethod')) method(patch.returnMethod);
        if (has(patch,'basePromo') && patch.basePromo !== null) require(BASE_PROMOS.includes(patch.basePromo), 'โปรโมชันหลักไม่ถูกต้อง');
        if (has(patch,'reviewPromo') && patch.reviewPromo !== null) require(REVIEW_PROMOS.includes(patch.reviewPromo), 'โปรโมชันรีวิวไม่ถูกต้อง');
        if (has(patch,'quotedAmount')) {
          money(patch.quotedAmount);
          if (current.amountPaid != null) {
            money(current.amountPaid); require(current.amountPaid <= patch.quotedAmount, 'ยอดชำระเกินราคาที่แก้ไข');
            patch.paymentStatus = paymentStatus(current.amountPaid, patch.quotedAmount);
          } else patch.paymentStatus = null;
        }
        const revisedTimes={...current,...patch};
        if(has(patch,'pickupScheduledAt'))scheduled(patch.pickupScheduledAt,revisedTimes.startDate,addDays(revisedTimes.startDate,-1));
        if(has(patch,'returnScheduledAt'))scheduled(patch.returnScheduledAt,revisedTimes.endDate,addDays(revisedTimes.endDate,1));
        if(has(patch,'startDate')&&current.pickupScheduledAt&&patch.startDate!==current.startDate&&!has(patch,'pickupScheduledAt'))require(false,'วันที่รับเปลี่ยนแต่ยังไม่ได้แก้เวลานัดรับ');
        if(has(patch,'endDate')&&current.returnScheduledAt&&patch.endDate!==current.endDate&&!has(patch,'returnScheduledAt'))require(false,'วันที่คืนเปลี่ยนแต่ยังไม่ได้แก้เวลานัดคืน');
        if (['cameraIds','startDate','endDate'].some(key => has(patch,key))) {
          const revised = {...current,...patch};
          if (current.status === 'Renting') require(equalField('cameraIds', current.cameraIds, revised.cameraIds), 'ไม่สามารถเปลี่ยนกล้องที่ส่งมอบไปแล้ว');
          verifyAvailability({inventory,bookings,draft:revised,excludeBookingId:bookingId,expectedRates,referenceDate:todayBangkok(now())});
          if (has(patch,'startDate') || has(patch,'endDate')) {patch.startDate=revised.startDate; patch.endDate=revised.endDate;}
        } else if (expectedRates !== undefined) verifyAvailability({inventory,bookings,draft:current,excludeBookingId:bookingId,expectedRates,referenceDate:todayBangkok(now())});
        break;
      }
      case 'pickup': {
        keys(input, []);
        const timestamp = preflightPickup({current,inventory,bookings,now});
        patch = {status:'Renting',pickedUpAt:timestamp.toISOString()};
        break;
      }
      case 'return':
        keys(input, []);
        require(current.status === 'Renting', 'รับคืนกล้องได้เฉพาะรายการกำลังเช่า');
        patch = {status:'Completed',returnedAt:now().toISOString()};
        break;
      case 'cancel':
        keys(input, []);
        require(current.status === 'Pending', 'ยกเลิกได้เฉพาะรายการรอรับ');
        patch = {status:'Cancelled'};
        if (current.amountPaid > 0) warning = 'มีข้อมูลยอดชำระแล้ว กรุณาจัดการคืนเงินแยกต่างหาก';
        break;
      case 'payment': {
        keys(input, ['amountPaid','quotedAmount']);
        require(current.status !== 'Cancelled' && has(input,'amountPaid'), 'ต้องระบุยอดชำระจริงและไม่ใช่รายการยกเลิก');
        money(input.amountPaid);
        const quotedAmount = has(input,'quotedAmount') ? input.quotedAmount : current.quotedAmount;
        money(quotedAmount);
        require(input.amountPaid <= quotedAmount, 'ยอดชำระเกินราคาที่ตกลงไว้ กรุณาตรวจสอบราคา');
        patch = {...input, paymentStatus:paymentStatus(input.amountPaid,quotedAmount)};
        break;
      }
      default: throw failure('ไม่รู้จักคำสั่ง',false);
    }
    try {
      const row = await store.updateBooking(bookingId, patch);
      if (row?.id !== bookingId || !matches(row,patch)) throw failure('ผลบันทึกไม่ตรงกับข้อมูลที่ยืนยัน',true);
      if (needsSnapshot && typeof onSnapshot === 'function') { try { onSnapshot({inventory, bookings, booking: row}); } catch {} }
      return result(row,warning);
    } catch (error) {
      if (error?.uncertain === false || !uncertain(error)) throw failure('Notion ปฏิเสธการแก้ไขรายการ',false);
      try {
        const row = await store.getBooking(bookingId);
        if (row?.id === bookingId && matches(row,patch)) return result(row, ['ตรวจพบผลที่บันทึกแล้ว ไม่ส่งซ้ำ',warning].filter(Boolean).join(' · '));
      } catch { /* do not retry */ }
      throw failure('ไม่ทราบผลการแก้ไขรายการ กรุณาตรวจสอบ Notion ก่อนทำรายการใหม่',true);
    }
  }
  async function run(operation, onSnapshot) {
    try {
      require(operation && typeof operation === 'object' && ['create','edit','pickup','return','cancel','payment'].includes(operation.kind), 'ไม่รู้จักคำสั่ง');
      return await (operation.kind === 'create' ? create(operation, onSnapshot) : update(operation, onSnapshot));
    } catch (error) {
      if (typeof error?.uncertain === 'boolean') throw error;
      // Unexpected errors before the write are definite no-write outcomes.
      throw failure('ไม่สามารถตรวจสอบข้อมูลก่อนบันทึก กรุณาตรวจสอบและลองใหม่',false);
    }
  }
  return { execute(operation, {onSnapshot = defaultOnSnapshot} = {}) {
    const work = tail.then(() => run(operation, onSnapshot));
    tail = work.catch(() => {});
    return work;
  }};
}
