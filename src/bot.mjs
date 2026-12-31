import { createHmac, timingSafeEqual } from 'node:crypto';
import {mainMenuCard} from './operation-cards.mjs';
export { extractBooking, validateExtraction } from './extraction.mjs';

export const WAKE = 'ค่อยเช่า';
export const COMMANDS = [
  ['today', 'วันนี้'], ['book', 'จองกล้อง'], ['available', 'เช็กกล้องว่าง'], ['calendar', 'ตารางเช่า'],
  ['stock', 'สต็อกกล้อง'], ['quote', 'คำนวณราคา'], ['pickup', 'รับกล้อง'], ['return', 'คืนกล้อง'],
  ['payment', 'ชำระเงิน'], ['revenue', 'สรุปรายได้'], ['businessquery', 'ถามร้าน'], ['help', 'ช่วยเหลือ']
];
const text = (value) => ({ type: 'text', text: value });
const hashtag = (action) => '#' + (COMMANDS.find(([key])=>key===action)?.[1] ??
  ({menu:'เมนู'})[action] ?? action);
// Public PNG assets are pinned to an immutable Git commit for stable LINE caching.
const iconBase = 'https://raw.githubusercontent.com/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/';
const iconFor = action => action==='businessquery'?'chat':action;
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
  if (remainder === 'สรุปวันนี้') return {action:'today'};
  const aliases = [['finance','การเงิน'],['stock','คลังกล้อง'],['today','งานวันนี้'],['available','เช็กวันว่าง'],['pickup','ส่งมอบกล้อง'],['return','รับคืนกล้อง'],['resume-workflow','ดำเนินการต่อ'],['booking-resume','ทำร่างต่อ'],['resume-input','ส่งข้อความ'],['available','ว่าง'],['edit','แก้ไขการจอง'],['editform','แก้แบบฟอร์ม'],['paymentmode','เลือกยอดชำระ'],['editprice','แก้ราคา'],['select-payment','รายการค้างชำระ'],['quote','ราคา'],['bookform','แบบฟอร์มจอง'],['cancelinput','ยกเลิก'],['createbooking','สร้างการจอง'],['editdraft','แก้ร่าง'],['bookingdetails','ดูการจอง'],['availabilityhelp','วิธีเช็กว่าง'],['allbookings','ดูบิลทั้งหมด'],['cancelbooking','ยกเลิกการจอง'],['amendment','แก้คิว'],['businessquery','ถามร้าน'],['businessquery','ถาม'],['confirm','ยืนยัน'],['canceldraft','ยกเลิกร่าง']];
  const found = [...COMMANDS,...aliases].find(([,label]) => label === remainder || remainder.startsWith(label+' ') || remainder.startsWith(label+'\n'));
  // Ordinary hashtags in the staff group are not bot commands.
  if (found) { const input=remainder.slice(found[1].length).trim(); return input?{action:found[0],input}:{action:found[0]}; }
  return tagged ? null : {action:'businessquery',input:remainder};
}
export function menu(options={}) { return mainMenuCard(options); }
function help() {
  return {
    ...text('จองกล้อง: วางข้อความลูกค้าได้เลย\nเช็กวันว่าง/คำนวณราคา: ถามได้โดยตรงในแชทส่วนตัว\nในกลุ่ม เลือกเมนู แท็กบอท หรือตอบข้อความบอทเพื่อส่งข้อมูล\nแก้ไข ส่งมอบ รับคืน หรือชำระเงิน: เลือกรายการจากตารางเช่า\nพิมพ์ ค่อยเช่า เพื่อกลับเมนู'),
    quickReply:{items:[button('กลับเมนู','menu')]}
  };
}
export function parsePostback(postback){
  if(typeof postback?.data!=='string'||postback.data.length>300)return null;
  const params=new URLSearchParams(postback.data),action=params.get('action');
  if(!action||!/^[-a-z]{1,40}$/.test(action))return null;
  const input=postback.params?.date??params.get('input')??'';
  if(typeof input!=='string'||input.length>2000)return null;
  const context=params.get('context');
  return context?{action,input,context}:{action,input};
}
export function createHandler(config, {reply, log = console.log, operations} = {}) {
  const tails=new Map(), ownReplies=new Map();
  const sourceKey=src=>JSON.stringify([src?.type,src?.groupId??'',src?.userId]);
  async function send(event,response){
    const result=await reply(event.replyToken,[response]);
    const now=Date.now();
    for(const [id,x] of ownReplies)if(x.expires<=now)ownReplies.delete(id);
    for(const m of (result?.sentMessages??[])){
      if(typeof m.id!=='string')continue;
      if(ownReplies.size>=1000)ownReplies.delete(ownReplies.keys().next().value);
      ownReplies.set(m.id,{key:sourceKey(event.source),expires:now+15*60*1000});
    }
  }
  function invocation(event){
    if(event.type!=='message'||event.message?.type!=='text')return event;
    const mentionees=event.message.mention?.mentionees;
    const mentions=Array.isArray(mentionees)?mentionees.filter(m=>m?.isSelf===true):[];
    const quote=ownReplies.get(event.message.quotedMessageId);
    const quoted=quote?.key===sourceKey(event.source)&&quote.expires>Date.now();
    if(!mentions.length&&!quoted)return event;
    let value=String(event.message.text??'');
    for(const m of mentions.sort((a,b)=>b.index-a.index)){
      if(Number.isSafeInteger(m.index)&&Number.isSafeInteger(m.length)&&m.index>=0&&m.length>0&&m.index+m.length<=value.length)value=value.slice(0,m.index)+value.slice(m.index+m.length);
    }
    return {...event,botInvoked:true,message:{...event.message,text:value.trim()}};
  }
  async function processEvent(event) {
    event=invocation(event);
    const command = event.type === 'message' && event.message?.type === 'text' ? matchCommand(event.message.text)
      : event.type === 'postback' ? parsePostback(event.postback) : null;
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
        if(response){await send(event,response);return true;}
      }
      return false;
    }
    if (operations) { response=await operations.handle(command,event);if(response){await send(event,response);return true;} }
    switch(command.action){
      case 'menu': response=menu();break;
      case 'help': response=help();break;
      case 'unknown': response={...text('ไม่พบคำสั่ง พิมพ์ #ช่วยเหลือ เพื่อดูคำสั่ง'),quickReply:{items:[button('กลับเมนู','menu')]}};break;
      default:
        // No synthetic booking path exists in the LINE runtime. If the real
        // operations service is unavailable, fail closed without using AI.
        response={...text('ระบบร้านยังไม่พร้อม กรุณาลองใหม่ภายหลัง'),quickReply:{items:[button('กลับเมนู','menu')]}};
    }
    await send(event,response);
    return true;
  }
  // LINE can deliver separate webhook requests concurrently. Serialize only
  // one staff/chat's interactions so a slow inference cannot overwrite a
  // newer action; other staff and groups never wait behind that user.
  return async event=>{
    if(!authorized(event.source,config)||!event.replyToken)return processEvent(event);
    const key=JSON.stringify([event.source.type,event.source.groupId??'',event.source.userId]);
    const previous=tails.get(key)??Promise.resolve();
    const task=previous.catch(()=>{}).then(()=>processEvent(event));
    tails.set(key,task);
    try{return await task;}finally{if(tails.get(key)===task)tails.delete(key);}
  };
}
