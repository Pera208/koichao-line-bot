import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {menu,createHandler,matchCommand} from '../src/bot.mjs';

const assetDirectory=new URL('../assets/icons/',import.meta.url);
const assetFiles=readdirSync(assetDirectory).sort();
const sha='f1e60640da32f2d47b16f70be61f87c81ee34e89';
const prefix=`/Pera208/koichao-line-bot/${sha}/assets/icons/`;
const check=(items)=>{
  assert(items.length<=13);
  for(const item of items){
    const url=new URL(item.imageUrl);
    assert.equal(url.protocol,'https:');assert.equal(url.hostname,'raw.githubusercontent.com');
    assert(url.pathname.startsWith(prefix));assert(assetFiles.includes(url.pathname.slice(prefix.length)));
    assert(!/\p{Extended_Pictographic}/u.test(item.action.label));
    assert.equal(item.action.type,'message');assert(matchCommand(item.action.text));assert(item.action.label.length<=20);
  }
};

test('monochrome icon assets are square transparent PNGs and main menu uses pinned URLs',()=>{
  assert.equal(assetFiles.length,25);
  for(const file of assetFiles){
    const png=readFileSync(new URL(file,assetDirectory));
    assert.deepEqual(png.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));
    assert.equal(png.readUInt32BE(16),128);assert.equal(png.readUInt32BE(20),128);
    assert.equal(png[25],6);assert(png.length<1024*1024); // RGBA, LINE size limit
  }
  assert.equal(menu().type,'flex');
  if(menu().quickReply?.items?.length)check(menu().quickReply.items.filter(item=>item.imageUrl));
  const imgs=[];function walk(n){if(n&&typeof n==='object'){if(n.type==='image'&&n.url)imgs.push(n.url);for(const v of Object.values(n))walk(v);}}walk(menu());
  for(const name of ['calendar-plus-light','calendar-search','brand-camera','wallet','arrow-up-right','arrow-down-left'])assert(imgs.some(x=>x.endsWith('/'+name+'.png')),name);
  assert(imgs.every(x=>x.includes('/c361b649cc08a2c14ff03504bdf6d345a91046a6/')||x.includes('/f1e60640da32f2d47b16f70be61f87c81ee34e89/')));

});

test('booking, help, placeholder and error quick replies use icon assets with existing commands',async()=>{
  const config={staffIds:['fake'],allowStaffDm:true,groupId:'fake-group',redactedTest:false};
  const replies=[];
  const handler=createHandler(config,{reply:async(_,messages)=>replies.push(...messages),extract:async()=>{throw new Error('mock model failure');}});
  for(const text of ['#จองกล้อง','#ช่วยเหลือ','#สต็อกกล้อง']){
    await handler({type:'message',source:{type:'user',userId:'fake'},replyToken:'fake-reply',message:{type:'text',text}});
    check(replies.at(-1).quickReply.items);
  }
  assert.equal(replies[0].quickReply.items[0].action.text,'#เมนู');
});
