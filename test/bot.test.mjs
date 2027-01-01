import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {verifySignature,authorized,matchCommand,menu,validateExtraction,extractBooking,createHandler,parsePostback} from '../src/bot.mjs';
import {createServer,readConfig} from '../src/server.mjs';
const config={groupId:'test-group',staffIds:['test-staff'],channelSecret:'fake-secret',channelToken:'fake-token',llmKey:'fake-key',llmBase:'https://example.invalid/v1/',llmModel:'test-model',redactedTest:false};
const source={type:'group',groupId:'test-group',userId:'test-staff'};
const event=(value,from=source)=>({type:'message',source:from,replyToken:'fake-reply',message:{type:'text',text:value}});
const booking={camera:'DemoCam',start_date:'2027-01-05',end_date:'2027-01-07',pickup_method:'meetup',return_method:'shipping'};
test('HMAC signs the original bytes',()=>{
  const raw=Buffer.from('{"events":[]}');
  const sig=createHmac('sha256',config.channelSecret).update(raw).digest('base64');
  assert(verifySignature(raw,sig,config.channelSecret));assert(!verifySignature(Buffer.from('other'),sig,config.channelSecret));assert(!verifySignature(raw,'bad',config.channelSecret));
});
test('allowlist fails closed when LINE_ENFORCE_ALLOWLIST is enabled',()=>{
  const strict={...config,enforceAllowlist:true};
  assert(authorized(source,strict));assert(!authorized({...source,userId:'other'},strict));
  assert(!authorized({...source,groupId:'other'},strict));assert(!authorized({...source,type:'user'},strict));assert(!authorized(source,{...strict,staffIds:[]}));
});
test('staff DMs require explicit opt-in and existing staff membership when allowlist is enforced',()=>{
  const strict={...config,enforceAllowlist:true};
  const dm={type:'user',userId:'test-staff'};
  assert(!authorized(dm,strict));
  assert(authorized(dm,{...strict,allowStaffDm:true}));
  assert(!authorized({...dm,userId:'stranger'},{...strict,allowStaffDm:true}));
  assert(!authorized({type:'room',roomId:'r1',userId:'test-staff'},{...strict,allowStaffDm:true}));
  assert(!authorized(dm,{...strict,allowStaffDm:true,staffIds:[]}));
  assert.equal(readConfig({}).allowStaffDm,false);
});
function allActions(node,out=[]){
 if(node&&typeof node==='object'){if(node.type==='postback')out.push(new URLSearchParams(node.data).get('action'));if(node.type==='message'&&matchCommand(node.text))out.push(matchCommand(node.text).action);for(const v of Object.values(node))allActions(v,out);}return out;
}
test('menu has six primary persistent routes plus secondary actions, and ignores ordinary chat',()=>{
 const m=menu();assert.equal(m.type,'flex');
 const actions=allActions(m);for(const a of ['book','available','today','calendar','stock','finance','quote','businessquery','help','pickup','return'])assert(actions.includes(a),a);
 assert.equal(matchCommand('ค่อยเช่า').action,'menu');assert.equal(matchCommand('#จองกล้อง').action,'book');
 assert.equal(matchCommand('#เมนู').action,'menu');assert.equal(matchCommand('#ช่วยเหลือ').action,'help');
 assert.equal(matchCommand('#จอง synthetic').input,'synthetic');assert.equal(matchCommand('#มหาลัย'),null);
 assert.equal(matchCommand('ค่อยเช่า วันนี้'),null);assert.equal(matchCommand('#สรุปวันนี้').action,'today');assert.equal(matchCommand('#วันนี้').action,'today');assert.equal(matchCommand('ค่อยเช่า จอง test'),null);
 assert.equal(matchCommand('วันนี้กินไร'),null);
 assert.equal(matchCommand('#การเงิน').action,'finance');
});
test('validation rejects invalid dates, picks out fields, flags conflict',()=>{
  assert.deepEqual(validateExtraction(booking),{...booking,issues:[]});
  const invalid=validateExtraction({...booking,start_date:'2027-02-30',end_date:'2026-12-10',return_method:'xyz',secret:'not displayed'});
  assert.equal(invalid.start_date,null);assert.equal(invalid.return_method,null);assert(!('secret' in invalid));
  assert(validateExtraction({...booking,end_date:'2027-01-01'}).issues.length);
});
test('Gemma extraction validates a simulated OpenAI response',async()=>{
  const result=await extractBooking('synthetic example',config,async(url,opts)=>{
    assert.equal(url,'https://example.invalid/v1/chat/completions');assert.equal(JSON.parse(opts.body).model,'test-model');
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(booking)}}]})};
  });
  assert.deepEqual(result,{...booking,issues:[]});
});
test('webhook handler offers only operational menu and ignores legacy demo commands',async()=>{
  const replies=[];let count=0;
  const handle=createHandler({...config,enforceAllowlist:true},{reply:async(_,messages)=>replies.push(messages[0]),extract:async()=>{count++;throw Error('never call model');}});
  assert.equal(await handle(event('ค่อยเช่า',{...source,userId:'other'})),false);
  assert.equal(await handle(event('random chat')),false);
  await handle(event('ค่อยเช่า'));assert.equal(replies[0].type,'flex');assert(allActions(replies[0]).includes('finance'));
  await handle(event('ค่อยเช่า จอง test'));assert.equal(count,0);
  await handle(event('#จองกล้อง'));assert.equal(replies.at(-1).quickReply.items[0].action.text,'#เมนู');
  const before=replies.length;
  for(const command of ['#ทดสอบ','#ทดสอบสั้น','#ทดสอบขาดข้อมูล','#ทดสอบแชท','#ทดสอบออฟไลน์']){
    assert.equal(matchCommand(command),null);assert.equal(await handle(event(command)),false);
  }
  assert.equal(replies.length,before);assert.equal(count,0);
  await handle(event('#เมนู'));assert.equal(replies.at(-1).type,'flex');
  await handle(event('#ช่วยเหลือ'));assert(replies.at(-1).text.includes('จองกล้อง'));assert(!JSON.stringify(replies).includes('ทดสอบ'));
});
test('signed HTTP requests, unsigned rejection and health endpoint',async(t)=>{
  let received=0;
  const server=createServer(config,{handler:async()=>{received++;}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/healthz')).status,200);
  const raw=JSON.stringify({events:[{webhookEventId:'test-event'}]});
  const headers={'x-line-signature':createHmac('sha256',config.channelSecret).update(raw).digest('base64')};
  assert.equal((await fetch(base+'/line/webhook',{method:'POST',body:raw})).status,401);
  assert.equal((await fetch(base+'/line/webhook',{method:'POST',body:raw,headers})).status,200);
  assert.equal((await fetch(base+'/line/webhook',{method:'POST',body:raw,headers})).status,200);
  assert.equal(received,1);
});
test('webhook error log records safe static category without leaking message or secret',async(t)=>{
  const logs=[];
  const server=createServer(config,{log:m=>logs.push(m),handler:async event=>{
    if(event.webhookEventId==='timeout-ev')throw Object.assign(new Error('secret-customer-phone-0812345678'),{name:'TimeoutError'});
    if(event.webhookEventId==='notion-ev')throw Object.assign(new Error('token-leak-xyz'),{name:'NotionStoreError'});
    if(event.webhookEventId==='line-ev')throw new Error('LINE reply status 500');
    throw new Error('private-note-leak');
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const raw=JSON.stringify({events:[{webhookEventId:'timeout-ev'},{webhookEventId:'notion-ev'},{webhookEventId:'line-ev'},{webhookEventId:'other-ev'}]});
  const headers={'x-line-signature':createHmac('sha256',config.channelSecret).update(raw).digest('base64')};
  assert.equal((await fetch(base+'/line/webhook',{method:'POST',body:raw,headers})).status,200);
  await server.drain();
  assert.deepEqual(logs,[
    'Webhook event could not be completed (timeout)',
    'Webhook event could not be completed (notion_error)',
    'Webhook event could not be completed (line_reply_error)',
    'Webhook event could not be completed (unexpected_error)',
  ]);
});
test('safe defaults',()=>{const c=readConfig({});assert.equal(c.port,3100);assert.equal(c.appMode,'production');assert.equal(c.discovery,false);assert.equal(c.llmModel,'gemini-3.5-flash-lite');});

test('group-wide member authorization is explicit and limited to the configured group when allowlist is enforced',()=>{
 const cfg={...config,enforceAllowlist:true,allowGroupMembers:true,allowStaffDm:true},member={...source,userId:'unlisted-group-member'};
 assert(authorized(member,cfg));assert(!authorized({...member,groupId:'other'},cfg));assert(!authorized({...member,type:'user'},cfg));
 assert(!authorized({...member,userId:null},cfg));assert(!authorized(member,{...cfg,groupId:''}));
 assert(!authorized(member,{...cfg,allowGroupMembers:false}));
 assert.equal(readConfig({LINE_ALLOW_GROUP_MEMBERS:'true'}).allowGroupMembers,true);assert.equal(readConfig({}).allowGroupMembers,false);
});

test('allowlist is disabled by default across DMs, any group, and multi-person rooms',()=>{
 assert.equal(readConfig({}).enforceAllowlist,false);
 assert.equal(readConfig({LINE_ENFORCE_ALLOWLIST:'true'}).enforceAllowlist,true);
 assert.equal(readConfig({LINE_DISABLE_ALLOWLIST:'false'}).enforceAllowlist,true);
 const openCfg=readConfig({});
 assert(authorized({type:'user',userId:'any-user'},openCfg));
 assert(authorized({type:'group',groupId:'group-a',userId:'any-user'},openCfg));
 assert(authorized({type:'group',groupId:'group-b',userId:'other-user'},openCfg));
 assert(authorized({type:'room',roomId:'room-1',userId:'any-user'},openCfg));
 assert(!authorized({type:'group',groupId:'',userId:'any-user'},openCfg));
 assert(!authorized({type:'room',roomId:'',userId:'any-user'},openCfg));
 assert(!authorized({type:'user',userId:null},openCfg));
 assert(!authorized({type:'unknown',userId:'any-user'},openCfg));
});

test('postback action carries contextual input alongside dates without a visible command',()=>{
 assert.deepEqual(parsePostback({data:'action=bookingdetails&input=KC-7F2A'}),{action:'bookingdetails',input:'KC-7F2A'});
 assert.deepEqual(parsePostback({data:'action=pick-available-start',params:{date:'2027-01-08'}}),{action:'pick-available-start',input:'2027-01-08'});
 assert.equal(parsePostback({data:'action=admin&input='+'x'.repeat(301)}),null);
 assert.equal(parsePostback({data:'input=foo'}),null);
});

test('concurrent webhooks serialize only the same staff member and chat',async()=>{
 const gate=Promise.withResolvers(),started=Promise.withResolvers(),seen=[];
 const handler=createHandler({...config,allowGroupMembers:true},{reply:async()=>{},operations:{
  handle:async(cmd,e)=>{seen.push([e.source.userId,cmd.action]);if(e.source.userId==='test-staff'&&cmd.action==='businessquery'){started.resolve();await gate.promise;}return {type:'text',text:'ok'};}
 }});
 const first=handler(event('#ถามร้าน Question'));
 await started.promise;
 const next=handler(event('#จองกล้อง'));
 await handler(event('#จองกล้อง',{...source,userId:'other-staff'}));
 assert.deepEqual(seen,[['test-staff','businessquery'],['other-staff','book']]);
 gate.resolve();await Promise.all([first,next]);assert.deepEqual(seen.at(-1),['test-staff','book']);
});

test('plain input only during a current scoped prompt; other quotes and unknown actions never enter operations',async()=>{
 const events=[],replies=[],cmds=[];let promptKey='step-1';const h=createHandler({...config,allowGroupMembers:true},{reply:async(_,messages)=>{replies.push(messages[0]);return {sentMessages:[{id:'bot-message-'+replies.length}]};},operations:{
   isRecognizedAction:a=>['book','menu'].includes(a),
   inputPromptKey:()=>promptKey,
   handle:async(cmd,e)=>{assert(e.activated);cmds.push(cmd);return {type:'text',text:'พิมพ์ #ส่งข้อความ ตามด้วยข้อมูล'};},
   handleIncoming:async e=>{events.push(e);assert(e.activated);return {type:'text',text:'พิมพ์ #ส่งข้อความ ตามด้วยคำตอบ'};}
 }});
 await h(event('#จองกล้อง'));assert.equal(cmds.length,1);
 await h({...event('ชื่อสมมติ'),message:{type:'text',text:'ชื่อสมมติ',quotedMessageId:'bot-message-1'}});
 assert.equal(events.at(-1).invocation,'quote');assert.equal(events.length,1);
 // Previous prompt superseded by new response; quote of another staff's bot
 // response, unrelated human message and bare text do not invoke operations.
 await h({...event('old'),message:{type:'text',text:'old',quotedMessageId:'bot-message-1'}});
 await h({...event('other',{...source,userId:'other'}),message:{type:'text',text:'other',quotedMessageId:'bot-message-2'}});
 await h(event('คำนวณราคา Canon FTb 3 วัน'));assert.equal(events.at(-1).invocation,'active-input');await h(event('ยกเลิก'));await h(event('ค่อยเช่า unknown'));
 await h({type:'postback',source,replyToken:'fake',postback:{data:'action=admin'}});assert.equal(events.length,2);assert.equal(cmds.length,1);
 promptKey='step-2';
 await h({...event('expired'),message:{type:'text',text:'expired',quotedMessageId:'bot-message-2'}});assert.equal(events.length,2);
 await h({...event('@Bot กล้องว่างพรุ่งนี้'),message:{type:'text',text:'@Bot กล้องว่างพรุ่งนี้',mention:{mentionees:[{type:'user',isSelf:true,index:0,length:4}]}}});
 assert.equal(events.at(-1).message.text,'กล้องว่างพรุ่งนี้');assert.equal(events.at(-1).invocation,'mention');
 await h({...event('กล้องว่างพรุ่งนี้'),message:{type:'text',text:'กล้องว่างพรุ่งนี้',mention:{mentionees:[{type:'user',isSelf:false,index:0,length:4}]}}});
 assert.equal(events.length,3);
});
test('flex prompt message IDs are recorded in ownReplies when active prompt window is open',async()=>{
 const events=[],replies=[];
 const h=createHandler({...config,allowGroupMembers:true},{reply:async(_,messages)=>{replies.push(messages[0]);return {sentMessages:[{id:'flex-prompt-'+replies.length}]};},operations:{
  isRecognizedAction:a=>['book'].includes(a),
  inputPromptKey:()=>'prompt-key-1',
  handle:async()=>({type:'flex',altText:'กรอกข้อมูล',contents:{type:'bubble',body:{type:'box',layout:'vertical',contents:[]}}}),
  handleIncoming:async e=>{events.push(e);return {type:'text',text:'รับข้อมูลแล้ว'};}
 }});
 await h(event('#จองกล้อง'));
 await h({...event('คำตอบผ่านการตอบกลับ'),message:{type:'text',text:'คำตอบผ่านการตอบกลับ',quotedMessageId:'flex-prompt-1'}});
 assert.equal(events.length,1);
 assert.equal(events[0].invocation,'quote');
});

