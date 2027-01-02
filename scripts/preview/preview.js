// Generic Flex-subset renderer. Every clickable component uses the original action.
// No duplicated Koichao card templates or mock buttons.
const $=id=>document.getElementById(id);
const units={none:0,xs:4,sm:8,md:12,lg:16,xl:20,xxl:24};
const sizes={xxs:11,xs:12,sm:13,md:14,lg:17,xl:20,xxl:24,'3xl':28,'4xl':32,'5xl':36};
const px=(v,f=0)=>typeof v==='number'?v:(units[v]??parseFloat(v))||f; // overwritten below on old engines
const cssSize=(v,f)=>typeof v==='string'&&v.endsWith('%')?v:px(v,f)+'px';
const iconUrl=url=>{
 const clean=String(url??'').split('?')[0];
 const file=clean.split('/').at(-1);
 if(clean.includes('/assets/brand/'))return '/brand/'+file;
 if(clean.includes('/assets/cameras/'))return '/cameras/'+file;
 return '/icons/'+file;
};
const element=(tag,className)=>Object.assign(document.createElement(tag),{className});
let busy=false;
function actionOn(el,action){
 if(!action)return;
 el.classList.add('actionable');el.setAttribute('role','button');el.tabIndex=0;el.setAttribute('aria-label',action.label??'Action');
 el.addEventListener('click',e=>{e.stopPropagation();tap(action)});
 el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();tap(action)}});
}
function render(n,parentLayout='vertical'){
 if(!n)return document.createDocumentFragment();
 const el=element('div','node '+n.type);
 const s=el.style;const layout=n.layout??'vertical';
 if(n.flex!==undefined)s.flex=n.flex===0?'0 0 auto':n.flex+' 1 0';
 else if(parentLayout==='horizontal'&&(n.type==='text'||n.type==='box'||n.type==='button'))s.flex='1 1 0';
 for(const [key,style] of [['backgroundColor','backgroundColor'],['color','color'],['borderColor','borderColor'],['cornerRadius','borderRadius'],['borderWidth','borderWidth'],['width','width'],['maxWidth','maxWidth'],['height','height'],['minWidth','minWidth']]){
  if(n[key]&&!(n.type==='button'&&key==='height'))s[style]=n[key];
 }
 if(n.borderColor)s.borderStyle='solid';
 if(n.margin)s.marginBlockStart=px(n.margin)+'px';
 if(n.type==='box'){
  s.display='flex';s.flexDirection=layout==='horizontal'?'row':'column';s.gap=px(n.spacing)+'px';
  if(n.justifyContent)s.justifyContent=n.justifyContent;if(n.alignItems)s.alignItems=n.alignItems;
  for(const [dir,flexKey] of [['Top','paddingTop'],['Right','paddingEnd'],['Bottom','paddingBottom'],['Left','paddingStart']]){
   const v=n[flexKey]??n.paddingAll;if(v!==undefined)s['padding'+dir]=px(v)+'px';
  }
  for(const c of n.contents??[])el.append(render(c,layout));
 }else if(n.type==='text'){
  el.classList.add('textnode');if(!n.wrap)el.classList.add('nowrap');s.fontSize=(sizes[n.size]??px(n.size,14))+'px';s.fontWeight=n.weight==='bold'?'700':'400';s.textAlign=n.align==='end'?'right':n.align==='center'?'center':'left';
  if(n.contents?.length)for(const c of n.contents){const span=element('span','');span.textContent=c.text;span.style.color=c.color??'';if(c.weight==='bold')span.style.fontWeight='700';el.append(span)}else el.textContent=n.text??'';
 }else if(n.type==='separator'){
  s.backgroundColor=n.color??'#e2e4e3';s.flex='none';
  if(parentLayout==='horizontal'){s.width='1px';s.alignSelf='stretch';}else{s.height='1px';}
 }
 else if(n.type==='button'){el.classList.add('flexbutton');s.minHeight=n.height==='sm'?'40px':'48px';s.backgroundColor=n.style==='primary'?n.color??'#22a65a':n.style==='link'?'transparent':n.color??'#f5f4f0';if(n.style!=='primary'&&n.style!=='link')s.border='1px solid #e4e0d9';s.color=n.style==='primary'?'white':n.style==='link'?n.color??'#2d4034':'#262520';el.textContent=n.action?.label??''}
 else if(n.type==='image'||n.type==='icon'){const img=element('img','iconnode');img.src=iconUrl(n.url);img.alt='';img.style.objectFit=n.aspectMode==='cover'?'cover':'contain';if(n.size==='full'){img.style.width='100%';img.style.height='auto';s.width='100%';}else{img.style.width=cssSize(n.size??n.width,n.type==='icon'?20:36);if(!n.aspectRatio)img.style.height=img.style.width;}if(n.aspectRatio){const [rw,rh]=String(n.aspectRatio).split(':').map(Number);if(rw&&rh)img.style.aspectRatio=`${rw} / ${rh}`;}if(n.cornerRadius)img.style.borderRadius=n.cornerRadius;el.append(img);if(n.flex===0)s.flex='0 0 auto'}
 else if(n.type==='filler'||n.type==='spacer'){s.flex='1'}
 else if(n.type==='bubble'){
  el.classList.add('bubble');s.width=({nano:120,micro:160,kilo:240,mega:300,giga:350,deca:400,hecto:500}[n.size]??300)+'px';
  for(const key of ['header','hero','body','footer'])if(n[key]){const part=render(n[key],'vertical');if(n.styles?.[key]?.backgroundColor)part.style.backgroundColor=n.styles[key].backgroundColor;if(n.styles?.[key]?.separator)part.style.borderTop='1px solid #e0e0e0';el.append(part)}
 }else if(n.type==='carousel'){el.classList.add('carousel');for(const item of n.contents??[])el.append(render(item,'vertical'))}
 actionOn(el,n.action);return el;
}
function renderMessages(result,targetMessages,targetQuick,metaLabel='KOICHAO BOT'){
 targetQuick.replaceChildren();
 for(const msg of result.replies??[]){
  const box=element('div','incoming'),meta=element('div','meta');meta.textContent=metaLabel;box.append(meta);
  if(msg.type==='flex')box.append(render(msg.contents));
  else{const txt=element('div','msgtext');txt.textContent=msg.text??msg.altText??msg.type;box.append(txt)}
  targetMessages.append(box);
  for(const q of msg.quickReply?.items??[]){const b=element('button','quick');if(q.imageUrl){const img=new Image();img.src=iconUrl(q.imageUrl);img.alt='';b.append(img)}b.append(q.action.label);b.addEventListener('click',()=>tap(q.action));targetQuick.append(b)}
 }
}
function show(result){
 renderMessages(result,$('messages'),$('quick'));
 $('status').textContent='Synthetic calls: '+JSON.stringify(result.counts??{})+' · reply count '+(result.replies??[]).length;
 requestAnimationFrame(()=>{$('diagnostics').textContent=[...document.querySelectorAll('.textnode.nowrap,.flexbutton')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>'Possible label clipping: '+e.textContent).join('\n')||'No nowrap text clipping detected in this preview.';});
}
async function api(path,body){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error);return data}
async function event(input,date){if(busy)return;busy=true;const scrollBehavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';try{const bubbleText=typeof input==='string'?input:input.type==='message'?input.text:input.type==='postback'?(input.displayText??null):null;if(bubbleText){const outgoing=element('div','outgoing');outgoing.textContent=bubbleText;$('messages').append(outgoing);outgoing.scrollIntoView({behavior:scrollBehavior,block:'nearest'});}const res=await api('/event',{input,date,staff:$('staff').value,chat:$('chat').value});show(res);$('messages').lastElementChild?.scrollIntoView({behavior:scrollBehavior,block:'end'});}catch(e){$('status').textContent=e.message}finally{busy=false}}
async function tap(action){if(action.type==='uri'){$('status').textContent='External link disabled in synthetic QA: '+action.label;return}if(action.type==='datetimepicker'){
 const dlg=$('picker');$('date').value=action.initial??'2027-01-08';$('date').min=action.min??'';$('date').max=action.max??'';dlg.showModal();dlg.addEventListener('close',()=>{if(dlg.returnValue==='ok')event(action,$('date').value)},{once:true});return}
 return event(action)}
let scenarioSeq=0;
async function scenario(){
 const seq=++scenarioSeq;
 try{
  const res=await api('/scenario',{name:$('scenario').value});
  if(seq!==scenarioSeq)return;
  $('messages').replaceChildren();
  show(res);
 }catch(e){if(seq===scenarioSeq)$('status').textContent=e.message}
}
for(const name of await(await fetch('/scenarios')).json())$('scenario').append(new Option(name,name));
$('scenario').onchange=scenario;$('reset').onclick=scenario;
$('width').onchange=()=>{$('phone').style.width=$('width').value+'px';};
$('theme').onchange=()=>{$('phone').className='phone '+$('theme').value;};
$('composer').onsubmit=e=>{e.preventDefault();const text=$('input').value.trim();if(text){$('input').value='';event(text)}};
await scenario();
