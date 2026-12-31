import { createHmac, timingSafeEqual } from 'node:crypto';
import { fields, fieldLabels, extractBooking, parseStructured, validateExtraction } from './extraction.mjs';
export { extractBooking, validateExtraction };

export const WAKE = 'ค่อยเช่า';
export const COMMANDS = [
  ['book', 'จองกล้อง'], ['available', 'เช็กกล้องว่าง'], ['calendar', 'ตารางเช่า'], ['stock', 'สต็อกกล้อง'],
  ['quote', 'คำนวณราคา'], ['pickup', 'รับกล้อง'], ['return', 'คืนกล้อง'],
  ['edit', 'แก้ไขการจอง'], ['payment', 'ชำระเงิน'],
  ['revenue', 'สรุปรายได้'], ['help', 'ช่วยเหลือ']
];
const fixtures = {
  fixture: 'กล้อง: DemoCam\nเริ่มเช่า: 5 มกราคม 2570\nคืนกล้อง: 7 มกราคม 2570\nวิธีรับ: นัดรับ\nวิธีคืน: ส่งพัสดุ',
  shorthand: 'กล้อง: DemoCam Plus\nวันรับ: ๕/๑/๒๕๗๐\nวันคืน: ๗ ม.ค. ๒๕๗๐\nรับ: รับเอง\nคืน: ส่งพัสดุ',
  incomplete: 'กล้อง: DemoCam\nวันรับ: 5 หรือ 6 มกราคม 2570\nวิธีรับ: นัดรับ',
  chat: 'ข้อมูลจำลอง: สนใจเช่ากล้อง DemoCam วันที่ 5 มกราคม 2570 คืน 7 มกราคม 2570 รับเองแล้วคืนส่งพัสดุค่ะ'
};
const text = (value) => ({ type: 'text', text: value });
const hashtag = (action) => '#' + (COMMANDS.find(([key])=>key===action)?.[1] ??
  ({menu:'เมนู',fixture:'ทดสอบ',shorthand:'ทดสอบสั้น',incomplete:'ทดสอบขาดข้อมูล',chat:'ทดสอบแชท',offline:'ทดสอบออฟไลน์'})[action] ?? action);
// Public PNG assets are pinned to an immutable Git commit for stable LINE caching.
const iconBase = 'https://raw.githubusercontent.com/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/';
const iconFor = action => ({fixture:'today',shorthand:'calendar'})[action] ?? action;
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
  if (!source?.userId || !config.staffIds.includes(source.userId)) return false;
  if (source.type === 'user') return config.allowStaffDm === true;
  return source.type === 'group' && Boolean(config.groupId) && source.groupId === config.groupId;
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
  if (remainder === 'ทดสอบ') return { action: 'fixture' };
  if (remainder === 'ทดสอบสั้น') return { action: 'shorthand' };
  if (remainder === 'ทดสอบขาดข้อมูล') return { action: 'incomplete' };
  if (remainder === 'ทดสอบแชท') return { action: 'chat' };
  if (remainder === 'ทดสอบออฟไลน์') return { action: 'offline' };
  if (remainder === 'เมนู' || remainder === 'กลับเมนู') return { action: 'menu' };
  if (remainder === 'วันนี้' || remainder === 'สรุปวันนี้') return null;
  const aliases = [['available','ว่าง'],['quote','ราคา'],['bookform','แบบฟอร์มจอง'],['createbooking','สร้างการจอง'],['editdraft','แก้ร่าง'],['bookingdetails','ดูการจอง'],['availabilityhelp','วิธีเช็กว่าง'],['allbookings','ดูบิลทั้งหมด'],['cancelbooking','ยกเลิกการจอง'],['amendment','แก้คิว'],['businessquery','ถามร้าน'],['businessquery','ถาม'],['confirm','ยืนยัน'],['canceldraft','ยกเลิกร่าง']];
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
function help(live=false) {
  return {
    ...text('คำสั่งค่อยเช่า\n'+COMMANDS.map(([,label])=>'#'+label).join('\n')+
      '\n\nพิมพ์ #เมนู เพื่อเปิดเมนูอีกครั้ง\n'+(live?'จองกล้องได้ทั้งกลุ่มร้านและแชทส่วนตัว ตรวจร่างก่อนยืนยันทุกครั้ง\n\n#แก้คิว รหัส ข้อความแก้ไข — แก้ร่างด้วย AI\n#ถามร้าน คำถาม — ค้นข้อมูลร้านด้วย AI':'โหมดทดสอบ: จองกล้องและช่วยเหลือพร้อมใช้งาน เมนูอื่นอยู่ระหว่างพัฒนา')),
    quickReply:{items:live?[{type:'action',imageUrl:iconBase+'help.png',action:{type:'message',label:'ถามร้าน',text:'#ถามร้าน'}},button('กลับเมนู','menu')]:[button('กลับเมนู','menu')]}
  };
}
function preview(booking) {
  const label = fieldLabels;
  const display = {meetup:'นัดรับ/คืน',shipping:'ส่งพัสดุ',other:'อื่น ๆ'};
  const contents = fields.map(key => ({type:'text',text:label[key]+': '+(display[booking[key]] ?? booking[key] ?? 'ยังไม่ระบุ'),wrap:true,size:'sm'}));
  if (booking.source === 'local') contents.push({type:'text',text:'ใช้ตัวอ่านแบบฟอร์มในระบบ (ไม่มีผลจาก AI) กรุณาตรวจสอบทุกช่อง',wrap:true,size:'xs',color:'#92400E'});
  if (booking.source === 'validated') contents.push({type:'text',text:'ตรวจข้อมูลกับช่องที่ระบุในแบบฟอร์มแล้ว',wrap:true,size:'xs',color:'#666666'});
  contents.push({type:'text',text:booking.issues.length ? 'ตรวจสอบ: '+booking.issues.join(', ') : 'กรุณาตรวจสอบความถูกต้อง',wrap:true,color:'#B45309',size:'sm'});
  return {
    type:'flex', altText:'ร่างการจอง (ทดลองเท่านั้น)',
    contents:{type:'bubble',header:{type:'box',layout:'vertical',backgroundColor:'#F0E9DF',contents:[{type:'text',text:'ร่างการจอง · TEST',weight:'bold',size:'lg'}]},
      body:{type:'box',layout:'vertical',spacing:'md',contents},
      footer:{type:'box',layout:'vertical',contents:[{type:'text',text:'ยังไม่ตรวจสต็อก ราคา หรือบันทึกใน Notion',wrap:true,size:'xs',color:'#666666'},{type:'button',style:'secondary',action:{type:'message',label:'กลับเมนู',text:'#เมนู'}}]}}
  };
}
export function createHandler(config, {reply, extract = extractBooking, log = console.log, operations} = {}) {
  return async (event) => {
    const command = event.type === 'message' && event.message?.type === 'text' ? matchCommand(event.message.text)
      : event.type === 'postback' ? {action:new URLSearchParams(event.postback?.data ?? '').get('action'),input:event.postback?.params?.date??''} : null;
    if (!authorized(event.source, config)) {
      if (config.discovery && !config.groupId && command?.action === 'menu' && event.source?.type === 'group') {
        log('Signed discovery event: group=' + event.source.groupId + ' staff=' + event.source.userId);
      }
      return false;
    }
    if (!command || !event.replyToken) return false;
    let response;
    if (operations) { response=await operations.handle(command,event);if(response){await reply(event.replyToken,[response]);return true;} }
    switch (command.action) {
      case 'menu': response = menu(); break;
      case 'help': response = help(config.notionReadEnabled===true); break;
      case 'book':
        response = {...text('ทดลองสร้างร่างการจองด้วยข้อมูลจำลองเท่านั้น ไม่มีการบันทึก Notion.' +
          (config.redactedTest ? '\nพิมพ์ #จอง ตามด้วยข้อความจำลอง/ที่ลบข้อมูลส่วนบุคคลแล้ว' : '')),
          quickReply:{items:[button('ทดสอบแบบฟอร์ม','fixture'),button('ทดสอบวันที่ย่อ','shorthand'),button('ข้อมูลไม่ครบ','incomplete'),button('ทดสอบแชท','chat'),button('อ่านแบบออฟไลน์','offline'),button('กลับเมนู','menu')]}};
        break;
      case 'input':
        if (config.notionReadEnabled || config.notionWriteEnabled || !config.redactedTest || !command.input || command.input.length>2000) {
          response = text('การรับข้อความกำหนดเองยังไม่เปิดใช้งาน ใช้ #ทดสอบ เพื่อทดลองข้อมูลจำลอง'); break;
        }
        // Additional guard for common identifiers; this does not replace staff redaction.
        if (/\b0(?:[\s-]?\d){8,9}\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(command.input.replace(/[๐-๙]/g,char=>String('๐๑๒๓๔๕๖๗๘๙'.indexOf(char))))) {
          response = text('พบข้อมูลที่อาจเป็นข้อมูลส่วนบุคคล กรุณาลบเบอร์โทรและอีเมลก่อนทดลอง'); break;
        }
        try { response = preview(await extract(command.input,config)); }
        catch { response = text('ไม่สามารถสร้างร่างได้ กรุณาลองอีกครั้งหรือกลับเมนู'); }
        break;
      case 'offline':
        response = preview(parseStructured(fixtures.fixture));
        break;
      case 'fixture':
      case 'shorthand':
      case 'incomplete':
      case 'chat':
        try { response = preview(await extract(fixtures[command.action],config)); }
        catch { response = {...text('AI ยังไม่พร้อมหรืออ่านข้อมูลไม่สำเร็จ ลองแบบฟอร์มหรือทดสอบออฟไลน์'),quickReply:{items:[button('อ่านแบบออฟไลน์','offline'),button('กลับเมนู','menu')]}}; }
        break;
      default:
        response = COMMANDS.some(([action])=>action===command.action)
          ? {...text('เมนูนี้อยู่ระหว่างพัฒนา ยังไม่มีการเรียก Notion'),quickReply:{items:[button('กลับเมนู','menu')]}}
          : {...text('ไม่พบคำสั่ง พิมพ์ #ช่วยเหลือ เพื่อดูคำสั่ง'),quickReply:{items:[button('กลับเมนู','menu')]}};
    }
    await reply(event.replyToken, [response]);
    return true;
  };
}
