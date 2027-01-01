import { createHmac, timingSafeEqual } from 'node:crypto';
import {mainMenuCard,quickAction} from './operation-cards.mjs';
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
export function authorized(source, config = {}) {
  if (!source?.userId) return false;
  if (config.enforceAllowlist !== true) {
    return (
      source.type === 'user' ||
      (source.type === 'group' && Boolean(source.groupId)) ||
      (source.type === 'room' && Boolean(source.roomId))
    );
  }
  const listed=config.staffIds?.includes(source.userId)===true;
  if (source.type === 'user') return listed && config.allowStaffDm === true;
  return source.type === 'group' && Boolean(config.groupId) && source.groupId === config.groupId && (listed || config.allowGroupMembers===true);
}
export function matchCommand(input) {
  if (typeof input !== 'string') return null;
  const value = input.normalize('NFC').trim();
  if (value === WAKE) return { action: 'menu' };
  const tagged = value.startsWith('#');
  if (!tagged) return null;
  const remainder = value.slice(1).trim();
  for(const alias of ['จองกล้อง','จองคิว','จอง']) {
    if(remainder===alias)return {action:'book'};
    if(remainder.startsWith(alias+' ')||remainder.startsWith(alias+'\n'))return {action:'input',input:remainder.slice(alias.length).trim()};
  }
  if (remainder === 'เมนู' || remainder === 'กลับเมนู') return { action: 'menu' };
  if(remainder==='ยกเลิกร่าง')return {action:'cancel-workflow'};
  if (remainder === 'สรุปวันนี้') return {action:'today'};
  const aliases = [['finance','รายได้และการชำระเงิน'],['finance','การเงิน'],['quote','คำนวณค่าเช่า'],['stock','คลังกล้อง'],['today','งานวันนี้'],['available','เช็กวันว่าง'],['pickup','ส่งมอบกล้อง'],['return','รับคืนกล้อง'],['resume-workflow','ดำเนินการต่อ'],['booking-resume','ทำร่างต่อ'],['resume-input','ส่งข้อความ'],['available','ว่าง'],['edit','แก้ไขการจอง'],['editform','แก้แบบฟอร์ม'],['paymentmode','เลือกยอดชำระ'],['editprice','แก้ราคา'],['select-payment','รายการค้างชำระ'],['quote','ราคา'],['bookform','แบบฟอร์มจอง'],['cancelinput','ยกเลิก'],['createbooking','สร้างการจอง'],['editdraft','แก้ร่าง'],['bookingdetails','ดูการจอง'],['availabilityhelp','วิธีเช็กว่าง'],['allbookings','ดูบิลทั้งหมด'],['cancelbooking','ยกเลิกการจอง'],['amendment','แก้คิว'],['businessquery','ถามร้าน'],['businessquery','ถาม'],['confirm','ยืนยัน'],['canceldraft','ยกเลิกร่าง']];
  const found = [...COMMANDS,...aliases].find(([,label]) => label === remainder || remainder.startsWith(label+' ') || remainder.startsWith(label+'\n'));
  // Ordinary hashtags in the staff group are not bot commands.
  if (found) { const input=remainder.slice(found[1].length).trim(); return input?{action:found[0],input}:{action:found[0]}; }
  return null;
}
export function menu(options={}) { return mainMenuCard(options); }
function help() {
  return {...text('ใช้เมนู ค่อยเช่า หรือคำสั่ง #จองกล้อง #คำนวณราคา #ถามร้าน\nเปิดเมนูที่ต้องการแล้วส่งคำตอบได้เลย หรือกดตัวเลือก\nนอกขั้นตอนรับข้อมูล บอทจะไม่ตอบข้อความทั่วไป'),quickReply:{items:[quickAction('กลับเมนู','#เมนู')]}};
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
  const tails=new Map(), ownReplies=new Map(), inputWindows=new Map();
  const sourceKey=src=>JSON.stringify([src?.type,src?.groupId??src?.roomId??'',src?.userId]);
  async function send(event,response){
    const result=await reply(event.replyToken,[response]);
    const now=Date.now(),key=sourceKey(event.source);
    // Only a successfully delivered response for a current active text step
    // opens a scoped plain-text window. Completion/menu/review closes it.
    for(const [id,x] of ownReplies)if(x.expires<=now||x.key===key)ownReplies.delete(id);
    for(const [k,x] of inputWindows)if(x.expires<=now||k===key)inputWindows.delete(k);
    const promptKey=operations?.inputPromptKey?.(event.source);
    if(!promptKey)return;
    if(inputWindows.size>=1000)inputWindows.delete(inputWindows.keys().next().value);
    inputWindows.set(key,{promptKey,expires:now+15*60*1000});
    if(response.type!=='text'&&response.type!=='flex')return;
    for(const m of (result?.sentMessages??[])){
      if(typeof m.id!=='string')continue;
      if(ownReplies.size>=1000)ownReplies.delete(ownReplies.keys().next().value);
      ownReplies.set(m.id,{key,promptKey,expires:now+15*60*1000});
    }
  }
  function deliberateInput(event){
    if(event.type!=='message'||event.message?.type!=='text')return null;
    const raw=event.message.text;
    if(typeof raw!=='string'||!raw.trim()||raw.length>2200)return null;
    const mentionees=event.message.mention?.mentionees;
    const mentions=Array.isArray(mentionees)?mentionees.filter(m=>m?.isSelf===true&&Number.isSafeInteger(m.index)&&Number.isSafeInteger(m.length)&&m.index>=0&&m.length>0&&m.index+m.length<=raw.length&&raw[m.index]==='@'):[];
    if(mentions.length){
      let value=raw;
      for(const m of mentions.sort((a,b)=>b.index-a.index))value=value.slice(0,m.index)+value.slice(m.index+m.length);
      return value.trim()?{text:value.trim(),invocation:'mention'}:null;
    }
    // A quoted ID alone is NOT an invocation: it must match our latest
    // scoped text input prompt and the exact still-current input context.
    const quote=ownReplies.get(event.message.quotedMessageId);
    if(quote?.key===sourceKey(event.source)&&quote.expires>Date.now()&&operations?.inputPromptKey?.(event.source)===quote.promptKey){
      return {text:raw.trim(),invocation:'quote'};
    }
    // Unknown hashtags, unrelated human quotes/mentions and bare menu or
    // cancellation are not inputs. Only the owner's current open step is.
    const value=raw.trim();
    if(event.message.quotedMessageId||mentionees?.length||value.startsWith('#')||value.startsWith(WAKE)||['ยกเลิก','cancel','เมนู'].includes(value.toLowerCase()))return null;
    const key=sourceKey(event.source),window=inputWindows.get(key);
    if(window){
      if(window.expires>Date.now()&&operations?.inputPromptKey?.(event.source)===window.promptKey)return {text:value,invocation:'active-input'};
      inputWindows.delete(key);
    }
    return null;
  }
  async function processEvent(event) {
    const isText=event.type==='message'&&event.message?.type==='text';
    let command=isText?matchCommand(event.message.text):event.type==='postback'?parsePostback(event.postback):null;
    if (!authorized(event.source, config)) {
      if (config.discovery && !config.groupId && command?.action === 'menu' && event.source?.type === 'group') {
        log('Signed discovery event: group=' + event.source.groupId + ' staff=' + event.source.userId);
      }
      return false;
    }
    if(!event.replyToken)return false;
    // Uncommanded text is accepted only in a verified active input window,
    // or through an intentional self-mention/current prompt reply.
    let invocation=command?(isText?'command':'postback'):null;
    if(!command){
      const deliberate=deliberateInput(event);
      if(!deliberate)return false;
      invocation=deliberate.invocation;
      event={...event,message:{...event.message,text:deliberate.text}};
      command=matchCommand(deliberate.text);
      if(deliberate.text.startsWith('#')&&!command)return false;
    }
    if(command&&operations?.isRecognizedAction&&!operations.isRecognizedAction(command.action))return false;
    const accepted={...event,activated:true,invocation};
    if(!command){
      if(!operations?.handleIncoming)return false;
      const response=await operations.handleIncoming(accepted);
      if(response){await send(accepted,response);return true;}
      return false;
    }
    let response=operations?await operations.handle(command,accepted):null;
    if(response){await send(accepted,response);return true;}
    if(command.action==='menu')response=menu();
    else if(command.action==='help')response=help();
    else if(event.type==='postback'&&!operations?.isRecognizedAction)return false;
    else response={...text('ระบบร้านยังไม่พร้อม กรุณาลองใหม่ภายหลัง'),quickReply:{items:[quickAction('กลับเมนู','#เมนู')]}};
    await send(accepted,response);return true;
  }
  // LINE can deliver separate webhook requests concurrently. Serialize only
  // one staff/chat's interactions so a slow inference cannot overwrite a
  // newer action; other staff and groups never wait behind that user.
  return async event=>{
    if(!authorized(event.source,config)||!event.replyToken)return processEvent(event);
    const key=sourceKey(event.source);
    const previous=tails.get(key)??Promise.resolve();
    const task=previous.catch(()=>{}).then(()=>processEvent(event));
    tails.set(key,task);
    try{return await task;}finally{if(tails.get(key)===task)tails.delete(key);}
  };
}
