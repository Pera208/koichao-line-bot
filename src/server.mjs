import http from 'node:http';
import { createHandler, verifySignature } from './bot.mjs';
import { pathToFileURL } from 'node:url';

export function readConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3100),
    channelSecret: env.LINE_CHANNEL_SECRET || '',
    channelToken: env.LINE_CHANNEL_ACCESS_TOKEN || '',
    groupId: env.LINE_ALLOWED_GROUP_ID?.trim() || '',
    staffIds: (env.LINE_ALLOWED_STAFF_IDS || '').split(',').map(s=>s.trim()).filter(Boolean),
    discovery: env.LINE_DISCOVERY_MODE === 'true',
    allowStaffDm: env.LINE_ALLOW_STAFF_DM === 'true',
    redactedTest: env.LLM_REDACTED_TEST_INPUT === 'true',
    llmKey: env.LLM_API_KEY || '',
    llmBase: env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/',
    llmModel: env.LLM_MODEL || 'gemma-4-31b-it'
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
  };
  const handle = handler ?? createHandler(config,{reply,log});
  const seen = new Map();
  return http.createServer(async (req,res)=>{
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
      for (const [id,time] of seen) if (Date.now()-time>300000) seen.delete(id);
      for (const event of payload.events) {
        if (!event || typeof event!=='object') continue;
        const id=event.webhookEventId;
        if (id && seen.has(id)) continue;
        if (id) {
          if(seen.size>=2000) seen.delete(seen.keys().next().value);
          seen.set(id,Date.now());
        }
        try { await handle(event); } catch { log('Webhook event could not be completed'); }
      }
    } catch {
      if (!res.headersSent) {res.writeHead(400);res.end();}
      else log('Webhook processing failed');
    }
  });
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const config=readConfig();
  if (!Number.isInteger(config.port) || config.port<1 || config.port>65535) throw new Error('Invalid PORT');
  const server=createServer(config);
  server.listen(config.port,'127.0.0.1',()=>console.log('Koichao bot listening on 127.0.0.1:'+config.port+' (preview only)'));
  process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
}
