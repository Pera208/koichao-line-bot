import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateSafeIntentPayload,planIntent} from '../src/intent-provider.mjs';
const cfg={llmKey:'fake',llmBase:'https://generativelanguage.googleapis.com/v1beta/openai/',llmModel:'gemma-4-26b-a4b-it'};
const amendment={tokens:['CHANGE','END','D1'],candidates:{endDate:['D1']}};
const business={tokens:['RANK','REVENUE','PERIOD_1'],bindings:{cameras:[],periods:['PERIOD_1'],dates:[]}};
test('planner only allows canonical tokens and correctly typed opaque bindings',()=>{
 assert(validateSafeIntentPayload('amendment',amendment));
 assert(validateSafeIntentPayload('business-query',business));
 for(const payload of [{...amendment,raw:'Fictional name'}, {...amendment,tokens:['END','2027-01-01']},{...amendment,candidates:{endDate:['300']}},{...amendment,candidates:{pickupMethod:['D1']}}])assert(!validateSafeIntentPayload('amendment',payload));
 for(const payload of [{...business,tokens:['DemoCam']},{...business,bindings:{cameras:['Fictional Camera'],periods:[],dates:[]}},{...business,bindings:{periods:['PERIOD_2']}}])assert(!validateSafeIntentPayload('business-query',payload));
});
test('native provider sends no raw input or database data, rejects unsafe payload before fetch',async()=>{
 let calls=0;
 const fetcher=async(url,opts)=>{calls++;assert(url.includes('gemma-4-26b-a4b-it'));const body=JSON.parse(opts.body);assert.deepEqual(JSON.parse(body.contents[0].parts[0].text),business);assert.equal(body.generationConfig.thinkingConfig.thinkingLevel,'HIGH');return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'ignored'},{text:'{"intent":"rank_revenue","period":"PERIOD_1"}'}]}}]})}};
 assert.deepEqual(await planIntent('business-query',business,cfg,fetcher),{intent:'rank_revenue',period:'PERIOD_1'});
 await assert.rejects(planIntent('business-query',{...business,tokens:['secret phone']},cfg,fetcher),/Unsafe/);
 assert.equal(calls,1);
});
