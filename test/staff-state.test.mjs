import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStaffState } from '../src/staff-state.mjs';

function fixture(t, options = {}) {
  let time = 1000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'koichao-state-test-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const filePath = path.join(dir,'staff.json');
  const config = {filePath, now: () => time, ttlMs: 100, ...options};
  return {filePath,dir,config,advance:delta=>{time+=delta;},store:()=>createStaffState(config)};
}
const staffA = 'group:DEMO_GROUP:DEMO_A';
const staffB = 'group:DEMO_GROUP:DEMO_B';
const staffDm = 'user:DEMO_A';

test('sessions are isolated, cloned, and expire without sliding renewal', t => {
  const f = fixture(t), s = f.store();
  const data = {action:'quote',values:{days:3}};
  s.setSession(staffA,data);
  data.values.days=8;
  assert.deepEqual(s.getSession(staffA),{action:'quote',values:{days:3}});
  s.getSession(staffA).values.days=9;
  assert.equal(s.getSession(staffA).values.days,3);
  assert.equal(s.getSession(staffB),null);
  assert.equal(s.getSession(staffDm),null);
  f.advance(99);
  assert.equal(s.getSession(staffA).action,'quote');
  f.advance(1);
  assert.equal(s.getSession(staffA),null);
  assert.equal(fs.readFileSync(f.filePath,'utf8').includes('quote'),false);
  s.setSession(staffA,{action:'book'});
  assert.equal(s.clearSession(staffA),true);
  assert.equal(s.clearSession(staffA),false);
});

test('one-time confirmation, safe metadata and source isolation', t => {
  const f = fixture(t), s = f.store();
  const draft = {action:'book',fakePayload:'SYNTHETIC_ONLY',days:3};
  const {token,expiresAt} = s.stage(staffA,draft);
  const second = s.stage(staffA,{action:'test'});
  assert.match(token,/^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(second.token,token);
  assert.equal(expiresAt,1100);
  draft.days=10;
  assert.equal(s.inspect(staffA,token).days,3);
  s.inspect(staffA,token).days=9;
  assert.equal(s.inspect(staffB,token),null);
  assert.equal(s.inspect(staffDm,token),null);
  assert.deepEqual(s.begin(staffB,token),{status:'missing'});
  assert.deepEqual(s.cancel(staffB,token),{status:'missing'});
  assert.deepEqual(s.begin(staffA,token),{status:'executing',operation:{action:'book',fakePayload:'SYNTHETIC_ONLY',days:3}});
  assert.equal(s.inspect(staffA,token),null);
  assert.deepEqual(s.begin(staffA,token),{status:'in_progress'});
  assert.deepEqual(s.cancel(staffA,token),{status:'in_progress'});
  assert.deepEqual(s.finish(staffA,token,{id:'demo_123',success:true, payload:'SYNTHETIC_ONLY',error:'EXAMPLE_NOT_METADATA'}),{status:'done',result:{id:'demo_123',success:true}});
  assert.deepEqual(s.begin(staffA,token),{status:'done',result:{id:'demo_123',success:true}});
  const raw = fs.readFileSync(f.filePath,'utf8');
  assert.ok(!raw.includes('SYNTHETIC_ONLY'));
  assert.ok(!raw.includes('EXAMPLE_NOT_METADATA'));
  assert.equal(fs.statSync(f.filePath).mode & 0o777,0o600);
});

test('restart restores drafts/sessions and marks previously executing writes uncertain', t => {
  const f = fixture(t), s = f.store();
  s.setSession(staffA,{action:'quote'});
  const pending = s.stage(staffA,{action:'quote'});
  const danger = s.stage(staffA,{action:'book',payload:'DEMO_UNCERTAIN'});
  assert.equal(s.begin(staffA,danger.token).status,'executing');
  const restored = f.store();
  assert.equal(restored.getSession(staffA).action,'quote');
  assert.deepEqual(restored.inspect(staffA,pending.token),{action:'quote'});
  assert.equal(restored.inspect(staffA,danger.token),null);
  assert.deepEqual(restored.begin(staffA,danger.token),{status:'uncertain'});
  assert.equal(fs.readFileSync(f.filePath,'utf8').includes('DEMO_UNCERTAIN'),false);
  assert.deepEqual(restored.finish(staffA,danger.token,{pageId:'demo-reconciled'}),{status:'done',result:{pageId:'demo-reconciled'}});
  assert.equal(f.store().begin(staffA,danger.token).status,'done');
});

test('expiry, cancellations, failures, and bounded expiry of terminal metadata', t => {
  const f = fixture(t), s = f.store();
  const expired = s.stage(staffA,{example:'EXPIRE_DEMO'});
  f.advance(100);
  assert.equal(s.inspect(staffA,expired.token),null);
  assert.deepEqual(s.begin(staffA,expired.token),{status:'expired'});
  assert.equal(fs.readFileSync(f.filePath,'utf8').includes('EXPIRE_DEMO'),false);
  const cancelled=s.stage(staffA,{example:'CANCEL_DEMO'});
  assert.deepEqual(s.cancel(staffA,cancelled.token),{status:'cancelled'});
  assert.deepEqual(s.begin(staffA,cancelled.token),{status:'cancelled'});
  const failed=s.stage(staffA,{example:'FAIL_DEMO'});
  s.begin(staffA,failed.token);
  assert.deepEqual(s.fail(staffA,failed.token,{result:{code:'KNOWN_FAILURE'}}),{status:'cancelled',result:{code:'KNOWN_FAILURE'}});
  const unsure=s.stage(staffA,{example:'UNSURE_DEMO'});
  s.begin(staffA,unsure.token);
  assert.deepEqual(s.fail(staffA,unsure.token,{uncertain:true,result:{code:'TIMEOUT'}}),{status:'uncertain',result:{code:'TIMEOUT'}});
  assert.deepEqual(s.begin(staffA,unsure.token),{status:'uncertain',result:{code:'TIMEOUT'}});
  const raw=fs.readFileSync(f.filePath,'utf8');
  for(const sentinel of ['CANCEL_DEMO','FAIL_DEMO','UNSURE_DEMO']) assert.ok(!raw.includes(sentinel));
  f.advance(100);
  s.purge();
  assert.deepEqual(s.begin(staffA,expired.token),{status:'missing'});
  assert.equal(JSON.parse(fs.readFileSync(f.filePath,'utf8')).operations.length,0);
});

test('executing token becomes uncertain on timeout, never pending again', t => {
  const f = fixture(t), s=f.store();
  const {token}=s.stage(staffA,{example:'DEMO'});
  s.begin(staffA,token);
  f.advance(100);
  assert.deepEqual(s.begin(staffA,token),{status:'uncertain'});
  assert.deepEqual(s.cancel(staffA,token),{status:'uncertain'});
  assert.equal(fs.readFileSync(f.filePath,'utf8').includes('"operation"'),false);
});

test('invalid or insecure persisted file fails closed without replacing it',t=>{
  const f=fixture(t);
  const invalid='{"version":1,"sessions":[],"operations":[{"status":"done","operation":{"data":"DEMO"}}]}';
  fs.writeFileSync(f.filePath,invalid,{mode:0o600});
  assert.throws(()=>f.store(),/Invalid staff state file/);
  assert.equal(fs.readFileSync(f.filePath,'utf8'),invalid);
  fs.chmodSync(f.filePath,0o644);
  assert.throws(()=>f.store(),/owner-only file/);
  assert.equal(fs.readFileSync(f.filePath,'utf8'),invalid);
  fs.chmodSync(f.dir,0o755);
  assert.throws(()=>f.store(),/private directory/);
});

test('persistence errors poison instance; begin never returns executing without durable commit',t=>{
  const f=fixture(t),s=f.store();
  const {token}=s.stage(staffA,{action:'demo'});
  // Remove the private directory to deterministically force open failure.
  fs.renameSync(f.dir,f.dir+'-moved');
  t.after(()=>fs.rmSync(f.dir+'-moved',{recursive:true,force:true}));
  assert.throws(()=>s.begin(staffA,token));
  assert.throws(()=>s.begin(staffA,token),/restart required/);
});

test('test token factory collision fails closed; memory-only store needs no file',()=>{
  const s=createStaffState({tokenFactory:()=> 'synthetic_token_123'});
  const {token}=s.stage(staffA,{action:'demo'});
  assert.throws(()=>s.stage(staffB,{action:'demo'}),/unique confirmation token/);
  assert.equal(s.begin(staffA,token).status,'executing');
  assert.equal(s.begin(staffA,token).status,'in_progress');
});

test('capacity is bounded and existing records are not silently evicted',()=>{
  let sequence=0, time=1000;
  const s=createStaffState({now:()=>time,ttlMs:100,tokenFactory:()=>`demo_${++sequence}`});
  let initial;
  for(let i=0;i<1000;i++){
    s.setSession(`demo_scope_${i}`,{action:'demo'});
    const staged=s.stage('demo_scope',{count:i});
    if(i===0) initial=staged.token;
  }
  assert.throws(()=>s.setSession('extra_scope',{action:'demo'}),/session limit/);
  assert.throws(()=>s.stage('demo_scope',{count:1000}),/operation limit/);
  assert.deepEqual(s.inspect('demo_scope',initial),{count:0});
  s.setSession('demo_scope_0',{action:'updated'});
  assert.equal(s.getSession('demo_scope_0').action,'updated');
  time+=200;
  s.purge();
  assert.ok(s.stage('demo_scope',{count:1000}).token);
  assert.equal(s.getSession('demo_scope_0'),null);
});

test('replacePending is atomic and only the first replacement can win',async t=>{
  const f=fixture(t),s=f.store();
  const old=s.stage(staffA,{data:'OLD_DRAFT'});
  assert.equal(s.replacePending(staffB,old.token,{data:'UNAUTHORIZED'}),null);
  const contenders=await Promise.all([
    Promise.resolve().then(()=>s.replacePending(staffA,old.token,{data:'NEW_A'})),
    Promise.resolve().then(()=>s.replacePending(staffA,old.token,{data:'NEW_B'}))
  ]);
  assert.equal(contenders.filter(Boolean).length,1);
  const successor=contenders.find(Boolean);
  assert.notEqual(successor.token,old.token);
  assert.equal(s.begin(staffA,old.token).status,'cancelled');
  const persisted=f.store();
  assert.equal(persisted.begin(staffA,old.token).status,'cancelled');
  assert.deepEqual(persisted.inspect(staffA,successor.token),{data:'NEW_A'});
  assert.ok(!fs.readFileSync(f.filePath,'utf8').includes('OLD_DRAFT'));
  assert.equal(JSON.parse(fs.readFileSync(f.filePath,'utf8')).operations.length,2);
});

test('replacement cannot revive an executing, finished, expired or cancelled draft',t=>{
  const f=fixture(t),s=f.store();
  const running=s.stage(staffA,{action:'running'});
  s.begin(staffA,running.token);
  assert.equal(s.replacePending(staffA,running.token,{action:'not allowed'}),null);
  s.finish(staffA,running.token);
  assert.equal(s.replacePending(staffA,running.token,{action:'not allowed'}),null);
  const cancelled=s.stage(staffA,{action:'cancelled'});
  s.cancel(staffA,cancelled.token);
  assert.equal(s.replacePending(staffA,cancelled.token,{action:'not allowed'}),null);
  const expired=s.stage(staffA,{action:'expires'});
  f.advance(100);
  assert.equal(s.replacePending(staffA,expired.token,{action:'not allowed'}),null);
  assert.equal(s.begin(staffA,expired.token).status,'expired');
  assert.ok(!fs.readFileSync(f.filePath,'utf8').includes('not allowed'));
});

test('startup deletes only regular owned private orphans with exact reserved temp filenames',t=>{
  const f=fixture(t);
  f.store().stage(staffA,{action:'demo'});
  const name=suffix=>path.join(f.dir,'.staff-state-'+suffix.repeat(36)+'.tmp');
  const orphan=name('a'), symlink=name('b'), nonprivate=name('c'), linked=name('d');
  const unrelated=path.join(f.dir,'.staff-state-other.tmp');
  const regular=path.join(f.dir,'unrelated.txt');
  fs.writeFileSync(orphan,'SYNTHETIC_ORPHAN',{mode:0o600});
  fs.writeFileSync(regular,'SYNTHETIC_KEEP',{mode:0o600});
  fs.symlinkSync(regular,symlink);
  fs.writeFileSync(nonprivate,'SYNTHETIC_KEEP',{mode:0o644});
  fs.writeFileSync(unrelated,'SYNTHETIC_KEEP',{mode:0o600});
  fs.linkSync(regular,linked);
  f.store();
  assert.ok(!fs.existsSync(orphan));
  for(const p of [regular,symlink,nonprivate,unrelated,linked]) assert.ok(fs.existsSync(p),p);
  assert.equal(fs.readFileSync(regular,'utf8'),'SYNTHETIC_KEEP');
});

test('restart unblocks abandoned inference and retains valid pending drafts without re-executing', t=>{
 const f=fixture(t),s=f.store(),pending=s.stage(staffA,{kind:'create',draft:{customer:'fictional'}});
 s.setSession(staffA,{purpose:'booking-draft',token:pending.token,fields:{camera:'DemoCam'},processing:true});
 s.setSession(staffB,{purpose:'booking-draft',token:'old',loading:true});
 const restored=f.store();
 assert.equal(restored.getSession(staffA).processing,false);
 assert.equal(restored.getSession(staffA).fields.camera,'DemoCam');
 assert(restored.inspect(staffA,pending.token));
 assert.equal(restored.getSession(staffB),null);
 assert.equal(f.store().getSession(staffA).processing,false);
});
