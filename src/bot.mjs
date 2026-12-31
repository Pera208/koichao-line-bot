import { createHmac, timingSafeEqual } from 'node:crypto';
export { extractBooking, validateExtraction } from './extraction.mjs';

export const WAKE = 'ค่อยเช่า';
export const COMMANDS = [
  ['book', 'จองกล้อง'], ['available', 'เช็กกล้องว่าง'], ['calendar', 'ตารางเช่า'], ['stock', 'สต็อกกล้อง'],
  ['quote', 'คำนวณราคา'], ['pickup', 'รับกล้อง'], ['return', 'คืนกล้อง'],
  ['edit', 'แก้ไขการจอง'], ['payment', 'ชำระเงิน'],
  ['revenue', 'สรุปรายได้'], ['help', 'ช่วยเหลือ']
];
const text = (value) => ({ type: 'text', text: value });
const hashtag = (action) => '#' + (COMMANDS.find(([key])=>key===action)?.[1] ??
  ({menu:'เมนู'})[action] ?? action);
// Public PNG assets are pinned to an immutable Git commit for stable LINE caching.
const iconBase = 'https://raw.githubusercontent.com/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/';
const iconFor = action => action;
const button = (label, action) => ({
  type: 'action', imageUrl: iconBase + iconFor(action) + '.png',
  action: { type: 'message', label, text: hashtag(action) }
});
export function verifySignature(raw, signature, secret) {
  if (typeof signature !== 'string' || !secret) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  const supplied = Buffer.from(signature, 'base64');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
export function authorized(source, config) {
  if (!source?.userId) return false;
  const listed=config.staffIds?.includes(source.userId)===true;
  if (source.type === 'user') return listed && config.allowStaffDm === true;
  return source.type === 'group' && Boolean(config.groupId) && source.groupId === config.groupId && (listed || config.allowGroupMembers===true);
}
export function matchCommand(input) {
  if (typeof input !== 'string') return null;
  const value = input.normalize('NFC').trim();
  if (value === WAKE) return { action: 'menu' };
  const tagged = value.startsWith('#');
  if (!tagged && !value.startsWith(WAKE + ' ')) return null;
  const remainder = value.slice(tagged ? 1 : WAKE.length).trim();
  for(const alias of ['จองกล้อง','จองคิว','จอง']) {
    if(remainder===alias)return {action:'book'};
    if(remainder.startsWith(alias+' ')||remainder.startsWith(alias+'\n'))return {action:'input',input:remainder.slice(alias.length).trim()};
  }
  if (remainder === 'เมนู' || remainder === 'กลับเมนู') return { action: 'menu' };
  if (remainder === 'วันนี้' || remainder === 'สรุปวันนี้') return null;
  const aliases = [['available','ว่าง'],['quote','ราคา'],['bookform','แบบฟอร์มจอง'],['cancelinput','ยกเลิก'],['createbooking','สร้างการจอง'],['editdraft','แก้ร่าง'],['bookingdetails','ดูการจอง'],['availabilityhelp','วิธีเช็กว่าง'],['allbookings','ดูบิลทั้งหมด'],['cancelbooking','ยกเลิกการจอง'],['amendment','แก้คิว'],['businessquery','ถามร้าน'],['businessquery','ถาม'],['confirm','ยืนยัน'],['canceldraft','ยกเลิกร่าง']];
  const found = [...COMMANDS,...aliases].find(([,label]) => label === remainder || remainder.startsWith(label+' ') || remainder.startsWith(label+'\n'));
  // Ordinary hashtags in the staff group are not bot commands.
  if (found) { const input=remainder.slice(found[1].length).trim(); return input?{action:found[0],input}:{action:found[0]}; }
  return tagged ? null : {action:'unknown'};
}
export function menu() {
  return {
    ...text('ค่อยเช่า 📷 เลือกเมนูได้เลย'),
    quickReply: { items: COMMANDS.map(([action,label]) => button(label, action)) }
  };
}
function help() {
  return {
    ...text('คำสั่งค่อยเช่า\n'+COMMANDS.map(([,label])=>'#'+label).join('\n')+
      '\n\nพิมพ์ #เมนู เพื่อเปิดเมนูอีกครั้ง\n'+'จองกล้องได้ทั้งกลุ่มร้านและแชทส่วนตัว ตรวจร่างก่อนยืนยันทุกครั้ง\n\n#แก้คิว รหัส ข้อความแก้ไข — แก้ร่างด้วย AI\n#ถามร้าน คำถาม — ค้นข้อมูลร้านด้วย AI'),
    quickReply:{items:[{type:'action',imageUrl:iconBase+'help.png',action:{type:'message',label:'ถามร้าน',text:'#ถามร้าน'}},button('กลับเมนู','menu')]}
  };
}
export function createHandler(config, {reply, log = console.log, operations} = {}) {
  return async (event) => {
    const command = event.type === 'message' && event.message?.type === 'text' ? matchCommand(event.message.text)
      : event.type === 'postback' ? {action:new URLSearchParams(event.postback?.data ?? '').get('action'),input:event.postback?.params?.date??''} : null;
    if (!authorized(event.source, config)) {
      if (config.discovery && !config.groupId && command?.action === 'menu' && event.source?.type === 'group') {
        log('Signed discovery event: group=' + event.source.groupId + ' staff=' + event.source.userId);
      }
      return false;
    }
    if (!event.replyToken) return false;
    let response;
    if (!command) {
      if(event.type==='message'&&event.message?.type==='text'&&operations?.handleIncoming){
        response=await operations.handleIncoming(event);
        if(response){await reply(event.replyToken,[response]);return true;}
      }
      return false;
    }
    if (operations) { response=await operations.handle(command,event);if(response){await reply(event.replyToken,[response]);return true;} }
    switch(command.action){
      case 'menu': response=menu();break;
      case 'help': response=help();break;
      case 'unknown': response={...text('ไม่พบคำสั่ง พิมพ์ #ช่วยเหลือ เพื่อดูคำสั่ง'),quickReply:{items:[button('กลับเมนู','menu')]}};break;
      default:
        // No synthetic booking path exists in the LINE runtime. If the real
        // operations service is unavailable, fail closed without using AI.
        response={...text('ระบบร้านยังไม่พร้อม กรุณาลองใหม่ภายหลัง'),quickReply:{items:[button('กลับเมนู','menu')]}};
    }
    await reply(event.replyToken, [response]);
    return true;
  };
}
