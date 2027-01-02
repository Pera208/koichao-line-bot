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
  assert.equal(assetFiles.length,32);
  for(const file of assetFiles){
    const png=readFileSync(new URL(file,assetDirectory));
    assert.deepEqual(png.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));
    assert.equal(png.readUInt32BE(16),128);assert.equal(png.readUInt32BE(20),128);
    assert.equal(png[25],6);assert(png.length<1024*1024); // RGBA, LINE size limit
  }
  assert.equal(menu().type,'flex');
  if(menu().quickReply?.items?.length)check(menu().quickReply.items.filter(item=>item.imageUrl));
  const imgs=[];function walk(n){if(n&&typeof n==='object'){if(n.type==='image'&&n.url)imgs.push(n.url);for(const v of Object.values(n))walk(v);}}walk(menu());
  for(const name of ['calendar-plus-light','calendar-search','wallet','arrow-up-right','arrow-down-left'])assert(imgs.some(x=>x.endsWith('/'+name+'.png')),name);
  assert(imgs.some(x=>x.endsWith('/main/assets/brand/koichao-logo.png')),'koichao-logo');
  const logo=readFileSync(new URL('../assets/brand/koichao-logo.png',import.meta.url));
  assert.deepEqual(logo.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));
  assert(imgs.every(x=>x.includes('/c361b649cc08a2c14ff03504bdf6d345a91046a6/')||x.includes('/f1e60640da32f2d47b16f70be61f87c81ee34e89/')||x.endsWith('/main/assets/brand/koichao-logo.png')));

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

test('all postback and message quick replies receive matching icon URLs for existing assets',async()=>{
  const {withQuick,textMessage,postbackAction}=await import('../src/operation-cards.mjs');
  const card=withQuick(textMessage('ทดสอบ'),[
    postbackAction('เปลี่ยนช่วงวัน','calendar-filter','x'),
    postbackAction('ตัวกรอง','calendar-filter','y'),
    postbackAction('ค้นหา','calendar-search','z'),
    postbackAction('ยกเลิกการค้นหา','cancelinput',''),
  ]);
  const allowedPrefixes=[
    '/Pera208/koichao-line-bot/f1e60640da32f2d47b16f70be61f87c81ee34e89/assets/icons/',
    '/Pera208/koichao-line-bot/c361b649cc08a2c14ff03504bdf6d345a91046a6/assets/icons/',
    '/Pera208/koichao-line-bot/main/assets/icons/',
  ];
  assert.equal(card.quickReply.items.length,5);
  for(const item of card.quickReply.items){
    assert.ok(item.imageUrl,'Missing imageUrl on '+item.action.label);
    const url=new URL(item.imageUrl);
    const matched=allowedPrefixes.find(p=>url.pathname.startsWith(p));
    assert.ok(matched,'Unexpected icon path: '+url.pathname);
    assert.ok(assetFiles.includes(url.pathname.slice(matched.length)),'Missing asset file: '+url.pathname);
  }
});

test('all 9 real camera photo assets are valid JPEGs under 1MB and resolve via cameraPhotoUrl',async()=>{
  const {cameraPhotoUrl}=await import('../src/operation-cards.mjs');
  const camDir=new URL('../assets/cameras/',import.meta.url);
  const camFiles=readdirSync(camDir).filter(f=>f.endsWith('.jpg')).sort();
  assert.equal(camFiles.length,9);
  for(const file of camFiles){
    const buf=readFileSync(new URL(file,camDir));
    assert.equal(buf[0],0xff,file+' missing JPEG SOI byte 0');
    assert.equal(buf[1],0xd8,file+' missing JPEG SOI byte 1');
    assert(buf.length>1024&&buf.length<1024*1024,file+' unexpected size: '+buf.length);
  }
  const names=[
    'Canon Powershot A2300','Fujifilm Finepix J10','Fujifilm Super 120az',
    'Instax Mini 12','Instax Mini 9','Nikon Coolpix s2600',
    'Nikon Coolpix s6','Samsung DV 300F','Samsung Vega 77i',
  ];
  for(const name of names){
    const url=new URL(cameraPhotoUrl(name));
    assert.equal(url.protocol,'https:');
    assert.equal(url.hostname,'raw.githubusercontent.com');
    const slug=url.pathname.split('/').pop();
    assert.ok(camFiles.includes(slug),'Missing camera file for '+name+': '+slug);
  }
});

