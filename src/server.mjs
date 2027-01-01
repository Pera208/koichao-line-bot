import http from 'node:http';
import { createHandler, verifySignature } from './bot.mjs';
import { pathToFileURL } from 'node:url';
import {createNotionStore} from './notion-store.mjs';
import {createStaffState} from './staff-state.mjs';
import {createOperations} from './operations.mjs';
import {createIntakeModel} from './booking-intake.mjs';

export function readConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3100),
    channelSecret: env.LINE_CHANNEL_SECRET || '',
    channelToken: env.LINE_CHANNEL_ACCESS_TOKEN || '',
    groupId: env.LINE_ALLOWED_GROUP_ID?.trim() || '',
    staffIds: (env.LINE_ALLOWED_STAFF_IDS || '').split(',').map(s=>s.trim()).filter(Boolean),
    discovery: env.LINE_DISCOVERY_MODE === 'true',
    allowStaffDm: env.LINE_ALLOW_STAFF_DM === 'true',
    allowGroupMembers: env.LINE_ALLOW_GROUP_MEMBERS === 'true',
    enforceAllowlist: env.LINE_ENFORCE_ALLOWLIST === 'true' || env.LINE_DISABLE_ALLOWLIST === 'false',
    appMode: env.APP_MODE || 'production',
    llmKey: env.LLM_API_KEY || '',
    llmBase: env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/',
    llmModel: env.LLM_MODEL || 'gemini-3.5-flash-lite',
    llmFallbackModel: env.LLM_FALLBACK_MODEL || '',
    notionToken: env.NOTION_TOKEN?.trim() || '',
    inventoryDataSourceId: env.NOTION_INVENTORY_DATA_SOURCE_ID?.trim() || '',
    bookingsDataSourceId: env.NOTION_BOOKINGS_DATA_SOURCE_ID?.trim() || '',
    notionVersion: env.NOTION_API_VERSION || '2026-03-11',
    notionReadEnabled: env.NOTION_READ_ENABLED === 'true',
    notionWriteEnabled: env.NOTION_WRITE_ENABLED === 'true',
    stateFile: env.BOT_STATE_FILE?.trim() || null
  };
}
export function createServer(config, {fetchImpl = fetch, handler, log = console.log} = {}) {
  if (!config.channelSecret || !config.channelToken) throw new Error('LINE channel secret and access token are required');
  if (config.discovery && config.groupId) throw new Error('Disable discovery once the group ID is configured');
  const reply = async (replyToken,messages) => {
    const r = await fetchImpl('https://api.line.me/v2/bot/message/reply',{
      method:'POST',headers:{authorization:'Bearer '+config.channelToken,'content-type':'application/json'},
      body:JSON.stringify({replyToken,messages}),signal:AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error('LINE reply status '+r.status);
    // LINE returns message IDs for quoteable replies. The handler tracks them
    // by exact staff/chat scope; no content, token or ID goes into logs.
    try{return await r.json();}catch{return null;}
  };
  if (config.notionWriteEnabled && (!config.notionReadEnabled || !config.stateFile)) throw new Error('Live booking writes require Notion read access and a private durable state file');
  const state = !handler && config.notionReadEnabled ? createStaffState({filePath:config.stateFile}) : null;
  const operations = state ? createOperations(config,{store:createNotionStore(config,{fetchImpl}),state,intakeModel:createIntakeModel(config,fetchImpl)}) : null;
  const handle = handler ?? createHandler(config,{reply,log,operations});
  const seen = new Map();
  const inflight=new Set();
  const server = http.createServer(async (req,res)=>{
    if (req.method==='GET' && req.url==='/healthz') {
      res.writeHead(200,{'content-type':'application/json'}); return res.end('{"ok":true}');
    }
    if (req.method!=='POST' || req.url!=='/line/webhook') { res.writeHead(404); return res.end(); }
    try {
      const chunks=[]; let bytes=0;
      for await (const chunk of req) {
        bytes+=chunk.length;
        if (bytes>262144) {res.writeHead(413);res.end();return;}
        chunks.push(chunk);
      }
      const raw=Buffer.concat(chunks);
      if (!verifySignature(raw,req.headers['x-line-signature'],config.channelSecret)) {
        res.writeHead(401);return res.end();
      }
      let payload;
      try { payload=JSON.parse(raw.toString('utf8')); } catch {res.writeHead(400); return res.end();}
      if (!Array.isArray(payload.events)) {res.writeHead(400);return res.end();}
      // Respond promptly, then handle events. No message contents or token values enter logs.
      res.writeHead(200);res.end();
      const work=(async()=>{
        for (const [id,time] of seen) if (Date.now()-time>300000) seen.delete(id);
        for (const event of payload.events) {
          if (!event || typeof event!=='object') continue;
          const id=event.webhookEventId;
          if (id && seen.has(id)) continue;
          if (id) {
            if(seen.size>=2000) seen.delete(seen.keys().next().value);
            seen.set(id,Date.now());
          }
          try { await handle(event); } catch (error) {
            const category = error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.status === 504
              ? 'timeout'
              : error?.name === 'NotionStoreError'
                ? 'notion_error'
                : typeof error?.message === 'string' && error.message.startsWith('LINE reply status ')
                  ? 'line_reply_error'
                  : 'unexpected_error';
            log(`Webhook event could not be completed (${category})`);
          }
        }
      })();
      inflight.add(work);try{await work;}finally{inflight.delete(work);}
    } catch {
      if (!res.headersSent) {res.writeHead(400);res.end();}
      else log('Webhook processing failed');
    }
  });
  if(state){
    const cleanup=setInterval(()=>{try{state.purge();}catch{log('Staff state cleanup failed');}},60000);
    cleanup.unref();server.on('close',()=>clearInterval(cleanup));
  }
  server.drain=async()=>{while(inflight.size)await Promise.allSettled([...inflight]);};
  return server;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const config=readConfig();
  if (!Number.isInteger(config.port) || config.port<1 || config.port>65535) throw new Error('Invalid PORT');
  const server=createServer(config);
  server.listen(config.port,'127.0.0.1',()=>console.log('Koichao bot listening on 127.0.0.1:'+config.port+(config.notionReadEnabled?' (Notion operations enabled)':' (Notion operations disabled)')));
  let stopping=false;
  const shutdown=async()=>{if(stopping)return;stopping=true;
    const stop=new Promise(resolve=>server.close(resolve));
    const timeout=new Promise(resolve=>{const t=setTimeout(resolve,45000);t.unref();});
    await Promise.race([stop.then(()=>server.drain()),timeout]);
    process.exit(0);
  };
  process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}
