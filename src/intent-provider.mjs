// Provider boundary for live natural-language requests. It accepts only the
// task-specific opaque token vocabulary. Never send user text, raw dates,
// prices, camera labels, Notion results, IDs or contact fields.
import {nativeGemmaJson} from './extraction.mjs';
import {AMENDMENT_TOKEN_WORDS,AMENDMENT_PLAN_PROMPT} from './amendment-intent.mjs';
import {BUSINESS_QUERY_TOKEN_WORDS,BUSINESS_QUERY_INSTRUCTIONS,BUSINESS_QUERY_SCHEMA} from './business-query.mjs';

function record(value){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function keysOnly(value,allowed){return record(value)&&Object.keys(value).every(k=>allowed.includes(k));}
function arrayOf(value,valid,max){return Array.isArray(value)&&value.length<=max&&value.every(valid);}
const amendmentFields={startDate:'D',endDate:'D',pickupMethod:'M',returnMethod:'M',camera:'C',quotedAmount:'P'};
const queryFields={cameras:'CAMERA',periods:'PERIOD',dates:'DATE'};
const amendmentId=/^[DMCP](?:[1-9]|1[0-6])$/;
const queryId=/^(?:CAMERA|PERIOD|DATE)_(?:[1-9]|1[0-6])$/;

export function validateSafeIntentPayload(task,payload){
  if(task==='amendment'){
    const words=new Set(AMENDMENT_TOKEN_WORDS);
    if(!keysOnly(payload,['tokens','candidates'])||!arrayOf(payload.tokens,v=>typeof v==='string'&&(words.has(v)||amendmentId.test(v)),100)||!keysOnly(payload.candidates,Object.keys(amendmentFields)))return false;
    for(const [key,values] of Object.entries(payload.candidates)){
      if(!arrayOf(values,v=>typeof v==='string'&&amendmentId.test(v)&&v.startsWith(amendmentFields[key])&&payload.tokens.includes(v),key==='camera'?5:1)||!values.length)return false;
    }
    return payload.tokens.length>0&&Object.keys(payload.candidates).length>0;
  }
  if(task==='business-query'||task==='business_query'){
    const words=new Set(BUSINESS_QUERY_TOKEN_WORDS);
    if(!keysOnly(payload,['tokens','bindings'])||!arrayOf(payload.tokens,v=>typeof v==='string'&&(words.has(v)||queryId.test(v)),100)||!keysOnly(payload.bindings,Object.keys(queryFields)))return false;
    return payload.tokens.length>0&&Object.entries(payload.bindings).every(([key,values])=>arrayOf(values,v=>typeof v==='string'&&queryId.test(v)&&v.startsWith(queryFields[key]+'_')&&payload.tokens.includes(v),16));
  }
  return false;
}

export async function planIntent(task,payload,config,fetchImpl=fetch){
  if(!validateSafeIntentPayload(task,payload))throw new Error('Unsafe planner payload');
  const instructions=task==='amendment'?AMENDMENT_PLAN_PROMPT:
    BUSINESS_QUERY_INSTRUCTIONS+' Return only a JSON object matching this schema: '+JSON.stringify(BUSINESS_QUERY_SCHEMA)+'. The tokens are semantic labels, not user messages. Do not invent bindings.';
  // Leave time for live database reads and the LINE reply.
  return nativeGemmaJson(JSON.stringify(payload),instructions,config,fetchImpl,34000);
}
