// Private, single-process state machine. All calls are synchronous, and a durable
// begin must succeed before the caller attempts any external mutation. Never
// configure multiple workers/processes to use the same state file.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const DEFAULT_TTL = 15 * 60 * 1000;
const MAX_SESSIONS = 1000;
const MAX_OPERATIONS = 1000;
const MAX_VALUE_BYTES = 32 * 1024;
const MAX_FILE_BYTES = 80 * 1024 * 1024;
const ACTIVE = new Set(['pending', 'executing']);
const TERMINAL = new Set(['done', 'expired', 'uncertain', 'cancelled']);
const VALID_STATUS = new Set([...ACTIVE, ...TERMINAL]);
const safeId = /^[A-Za-z0-9_-]{1,256}$/;
const scopeValid = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const stampValid = value => Number.isSafeInteger(value) && value >= 0;

function jsonCopy(value) {
  const encoded = JSON.stringify(value);
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded) > MAX_VALUE_BYTES) {
    throw new TypeError('Invalid or oversized private state value');
  }
  return JSON.parse(encoded);
}

// Results are intentionally metadata only. No free-form text, customer objects,
// original request, error messages, stack traces, or external API payloads.
function safeResult(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result = {};
  for (const key of ['id', 'pageId', 'recordId', 'bookingId', 'code', 'status']) {
    if (typeof value[key] === 'string' && safeId.test(value[key])) result[key] = value[key];
  }
  for (const key of ['ok', 'success', 'dryRun', 'testMode']) {
    if (typeof value[key] === 'boolean') result[key] = value[key];
  }
  for (const key of ['count']) {
    if (Number.isSafeInteger(value[key]) && value[key] >= 0) result[key] = value[key];
  }
  return Object.keys(result).length ? result : undefined;
}
const fresh = () => ({version: 1, sessions: [], operations: []});
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const clone = value => structuredClone(value);

function checkKeys(record, allowed) {
  return record && typeof record === 'object' && !Array.isArray(record) &&
    Object.keys(record).every(key => allowed.includes(key));
}

function validateState(value) {
  const bad = () => { throw new Error('Invalid staff state file; refusing to overwrite'); };
  if (!checkKeys(value, ['version','sessions','operations']) || value.version !== 1 ||
      !Array.isArray(value.sessions) || !Array.isArray(value.operations) ||
      value.sessions.length > MAX_SESSIONS || value.operations.length > MAX_OPERATIONS) bad();
  const scopes = new Set(), tokens = new Set();
  for (const s of value.sessions) {
    if (!checkKeys(s, ['scope','data','expiresAt']) || !scopeValid(s.scope) ||
        scopes.has(s.scope) || !stampValid(s.expiresAt) || !own(s, 'data')) bad();
    jsonCopy(s.data);
    scopes.add(s.scope);
  }
  for (const entry of value.operations) {
    if (!checkKeys(entry, ['scope','token','status','expiresAt','operation','result']) ||
        !scopeValid(entry.scope) || typeof entry.token !== 'string' || !safeId.test(entry.token) ||
        tokens.has(entry.token) || !VALID_STATUS.has(entry.status) || !stampValid(entry.expiresAt)) bad();
    if (ACTIVE.has(entry.status)) {
      if (!entry.operation || typeof entry.operation !== 'object' || Array.isArray(entry.operation) ||
          own(entry,'result')) bad();
      jsonCopy(entry.operation);
    } else {
      if (own(entry,'operation')) bad();
      if (own(entry,'result') && JSON.stringify(entry.result) !== JSON.stringify(safeResult(entry.result))) bad();
    }
    tokens.add(entry.token);
  }
  return value;
}

function privateDirectory(filePath) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, {recursive: true, mode: 0o700});
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid())) {
    throw new Error('Staff state requires an owner-only private directory (mode 0700)');
  }
  return dir;
}

function readState(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 ||
        (process.getuid && stat.uid !== process.getuid()) || stat.size > MAX_FILE_BYTES) {
      throw new Error('Staff state must be a regular owner-only file (mode 0600)');
    }
    const raw = fs.readFileSync(fd, 'utf8');
    try { return validateState(JSON.parse(raw)); }
    catch { throw new Error('Invalid staff state file; refusing to overwrite'); }
  } catch (err) {
    if (fd === undefined && err.code === 'ENOENT') return fresh();
    throw err;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Startup only: a crash before rename can leave a private temporary copy.
// This exact filename pattern is reserved for this store in its dedicated
// directory; never follow symlinks or touch unrelated entries.
function cleanOrphanTemps(filePath, dir) {
  let removed = false;
  const uid = process.getuid?.();
  if (uid === undefined) return;
  for (const name of fs.readdirSync(dir)) {
    if (!/^\.staff-state-[a-f0-9]{36}\.tmp$/.test(name)) continue;
    const candidate = path.join(dir, name);
    if (candidate === filePath) continue;
    const stat = fs.lstatSync(candidate);
    if (!stat.isFile() || stat.uid !== uid || stat.nlink !== 1 ||
        (stat.mode & 0o777) !== 0o600) continue;
    fs.unlinkSync(candidate);
    removed = true;
  }
  if (removed) {
    const dirFd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
  }
}

function writeState(filePath, dir, value) {
  const temp = path.join(dir, '.staff-state-' + randomBytes(18).toString('hex') + '.tmp');
  let fd;
  let renamed = false;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, filePath);
    renamed = true;
    const dirFd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (!renamed) try { fs.unlinkSync(temp); } catch {}
  }
}

export function createStaffState({
  filePath = null, now = Date.now, ttlMs = DEFAULT_TTL,
  tokenFactory = () => randomBytes(24).toString('base64url')
} = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new TypeError('ttlMs must be a positive integer');
  if (typeof now !== 'function' || typeof tokenFactory !== 'function') throw new TypeError('Invalid state provider');
  if (filePath !== null && (typeof filePath !== 'string' || !filePath.trim())) throw new TypeError('Invalid state file path');
  if (filePath !== null) filePath = path.resolve(filePath);
  const dir = filePath === null ? null : privateDirectory(filePath);
  let state = filePath === null ? fresh() : readState(filePath);
  if (filePath !== null) cleanOrphanTemps(filePath, dir);
  // After a persistence failure, disk state may have advanced further than memory.
  // Prevent any further external writes until the process restarts and reloads.
  let poisoned = false;
  function timestamp() {
    const t = now();
    if (!stampValid(t) || !stampValid(t + ttlMs)) throw new Error('Invalid staff state clock');
    return t;
  }
  function commit(next) {
    if (filePath !== null) {
      try { writeState(filePath, dir, next); }
      catch (error) { poisoned = true; throw error; }
    }
    state = next;
  }
  function terminal(entry, status, t, result = undefined) {
    const out = {scope:entry.scope, token:entry.token, status, expiresAt:t + ttlMs};
    const metadata = safeResult(result);
    if (metadata !== undefined) out.result = metadata;
    return out;
  }
  function swept(t, restart = false) {
    const next = {
      ...state,
      sessions: state.sessions.flatMap(s=>{
        if(s.expiresAt<=t)return [];
        // A restarted process cannot finish an old in-flight read/inference.
        // Retain known fields, but unblock recoverable processing; loading
        // contexts may not yet contain complete fields, so discard only them.
        if(restart&&s.data?.loading===true)return [];
        if(restart&&s.data?.processing===true)return [{...s,data:{...s.data,processing:false}}];
        return [s];
      }),
      operations: state.operations.flatMap(entry => {
        if (entry.status === 'executing' && (restart || entry.expiresAt <= t)) {
          return [terminal(entry, 'uncertain', t)];
        }
        if (entry.status === 'pending' && entry.expiresAt <= t) {
          // Expired tombstones retain no operation and are evicted after TTL.
          if (entry.expiresAt + ttlMs <= t) return [];
          return [terminal(entry, 'expired', entry.expiresAt)];
        }
        if (TERMINAL.has(entry.status) && entry.expiresAt <= t) return [];
        return [entry];
      })
    };
    if (next.sessions.length !== state.sessions.length ||
        next.sessions.some((entry,i)=>entry!==state.sessions[i]) ||
        next.operations.length !== state.operations.length ||
        next.operations.some((entry, index) => entry !== state.operations[index])) commit(next);
  }
  function access() {
    if (poisoned) throw new Error('Staff state persistence failed; restart required');
    const t = timestamp();
    swept(t);
    return t;
  }
  function scopeCheck(scope) {
    if (!scopeValid(scope)) throw new TypeError('Invalid staff scope');
  }
  function find(scope, token) {
    return typeof token === 'string' ? state.operations.find(e => e.scope === scope && e.token === token) : undefined;
  }
  function reply(entry) {
    if (!entry) return {status:'missing'};
    const out = {status: entry.status === 'executing' ? 'in_progress' : entry.status};
    if (own(entry,'result')) out.result = clone(entry.result);
    return out;
  }
  function replace(oldEntry, newEntry) {
    commit({...state, operations:state.operations.map(entry => entry === oldEntry ? newEntry : entry)});
  }
  function complete(scope, token, status, result) {
    scopeCheck(scope);
    const t = access();
    const entry = find(scope, token);
    if (!entry || !['executing','uncertain'].includes(entry.status)) return reply(entry);
    const next = terminal(entry, status, t, result);
    replace(entry, next);
    return reply(next);
  }
  function newPending(scope, operation, t) {
    if (!operation || typeof operation !== 'object' || Array.isArray(operation)) throw new TypeError('Invalid staged operation');
    const draft = jsonCopy(operation);
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new TypeError('Invalid staged operation');
    if (state.operations.length >= MAX_OPERATIONS) throw new Error('Staff operation limit reached');
    let token;
    for (let attempts = 0; attempts < 16; ++attempts) {
      token = tokenFactory();
      if (typeof token !== 'string' || !safeId.test(token)) throw new TypeError('Invalid confirmation token');
      if (!state.operations.some(e => e.token === token)) break;
      token = undefined;
    }
    if (!token) throw new Error('Unable to issue unique confirmation token');
    return {scope, token, status:'pending', operation:draft, expiresAt:t + ttlMs};
  }
  // Startup clears recovered executing operations without re-running them.
  swept(timestamp(), true);
  return Object.freeze({
    setSession(scope, data) {
      scopeCheck(scope);
      const t = access();
      const replacement = {scope, data:jsonCopy(data), expiresAt:t + ttlMs};
      if (state.sessions.length >= MAX_SESSIONS && !state.sessions.some(s => s.scope === scope)) {
        throw new Error('Staff session limit reached');
      }
      commit({...state, sessions:[...state.sessions.filter(s => s.scope !== scope), replacement]});
    },
    getSession(scope) {
      scopeCheck(scope); access();
      const session = state.sessions.find(s => s.scope === scope);
      return session ? clone(session.data) : null;
    },
    // Activation validation may look at the current prompt without sweeping or
    // mutating persistent session state, including when a quote has expired.
    peekSession(scope) {
      scopeCheck(scope);
      if(poisoned)return null;
      const t=timestamp(),session=state.sessions.find(s=>s.scope===scope&&s.expiresAt>t);
      return session?clone(session.data):null;
    },
    clearSession(scope) {
      scopeCheck(scope); access();
      if (state.sessions.some(s => s.scope === scope)) {
        commit({...state, sessions:state.sessions.filter(s => s.scope !== scope)});
        return true;
      }
      return false;
    },
    stage(scope, operation) {
      scopeCheck(scope);
      const t = access();
      const entry = newPending(scope, operation, t);
      commit({...state, operations:[...state.operations,entry]});
      return {token:entry.token, expiresAt:entry.expiresAt};
    },
    replacePending(scope, oldToken, operation) {
      scopeCheck(scope);
      const t = access();
      const old = find(scope, oldToken);
      if (old?.status !== 'pending') return null;
      const entry = newPending(scope, operation, t);
      // Compare/replace happens synchronously in one state transaction.
      // Keep the old token's tombstone, but immediately erase its payload.
      const cancelled = terminal(old, 'cancelled', t);
      const operations = state.operations.map(item => item === old ? cancelled : item);
      commit({...state, operations:[...operations,entry]});
      return {token:entry.token, expiresAt:entry.expiresAt};
    },
    inspect(scope, token) {
      scopeCheck(scope); access();
      const entry = find(scope,token);
      return entry?.status === 'pending' ? clone(entry.operation) : null;
    },
    begin(scope, token) {
      scopeCheck(scope); access();
      const entry = find(scope,token);
      if (!entry || entry.status !== 'pending') return reply(entry);
      const next = {...entry,status:'executing'};
      replace(entry,next);
      return {status:'executing',operation:clone(next.operation)};
    },
    finish(scope, token, result) { return complete(scope,token,'done',result); },
    fail(scope, token, {uncertain = false, result} = {}) {
      // A known failure is terminal too; a new draft needs separate approval.
      return complete(scope,token,uncertain ? 'uncertain' : 'cancelled',result);
    },
    cancel(scope, token) {
      scopeCheck(scope);
      const t = access();
      const entry = find(scope,token);
      if (!entry || entry.status !== 'pending') return reply(entry);
      const next = terminal(entry, 'cancelled', t);
      replace(entry,next);
      return reply(next);
    },
    purge() { access(); }
  });
}
