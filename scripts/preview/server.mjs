import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {createPreview,commands,snapshot,sceneFor} from './fixtures.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const output=resolve(process.argv[process.argv.indexOf('--json')+1]??'.preview/snapshots.json');
if(process.argv.includes('--json')){
 const data={};
 for(const name of Object.keys(commands))data[name]=await snapshot(name);
 const h=createPreview();let r=await h.event(commands.review);
 const act=(await import('./fixtures.mjs')).findAction(r.replies,'confirm');
 r=await h.event(act);data.success={messages:r.replies,counts:r.counts};
 r=await h.event(act);data.replay={messages:r.replies,counts:r.counts};
 await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(data,null,2));console.log(output);process.exit();
}
let h=createPreview();
const files={'/':'index.html','/preview.js':'preview.js','/preview.css':'preview.css'};
const reply=(res,code,data,type='application/json')=>{res.writeHead(code,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(type==='application/json'?JSON.stringify(data):data)};
const server=createServer(async(req,res)=>{
 try{
 const path=new URL(req.url,'http://localhost').pathname;
 if(req.method==='GET'&&path==='/healthz')return reply(res,200,{ok:true});
 if(req.method==='GET'&&path in files){const name=files[path];return reply(res,200,await readFile(resolve(root,name)),name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8')}
 if(req.method==='GET'&&/^\/icons\/[a-z0-9-]+\.png$/.test(path))return reply(res,200,await readFile(resolve(root,'../../assets',path.slice(1))),'image/png');
 if(req.method==='GET'&&/^\/brand\/[a-z0-9-]+\.(png|jpe?g)$/.test(path))return reply(res,200,await readFile(resolve(root,'../../assets',path.slice(1))),path.endsWith('.png')?'image/png':'image/jpeg');
 if(req.method==='GET'&&/^\/cameras\/[a-z0-9-]+\.(png|jpe?g)$/.test(path))return reply(res,200,await readFile(resolve(root,'../../assets',path.slice(1))),path.endsWith('.png')?'image/png':'image/jpeg');
 if(req.method==='GET'&&path==='/scenarios')return reply(res,200,Object.keys(commands));
 if(req.method==='POST'){
  const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>65536)throw Error('input too large');chunks.push(chunk)}
  const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
  if(path==='/reset'){h=createPreview({scene:body.scene==='empty'?'empty':body.scene==='error'?'error':'normal'});return reply(res,200,{ok:true});}
  if(path==='/scenario'){
   if(!Object.hasOwn(commands,body.name))return reply(res,400,{error:'unknown fixture'});
   h=createPreview({scene:sceneFor(body.name)});return reply(res,200,await h.event(commands[body.name]));
  }
  if(path==='/event'){return reply(res,200,await h.event(body.input,{staff:body.staff,chat:body.chat,date:body.date}));}
 }
 return reply(res,404,{error:'not found'});
 }catch(error){return reply(res,400,{error:String(error.message).slice(0,300)});}
});
const port=Number(process.env.PREVIEW_PORT??process.env.PORT??3000);
const host=process.env.PREVIEW_HOST??'0.0.0.0';
server.listen(port,host,()=>console.log('Development-only LINE approximation: http://'+host+':'+server.address().port));
