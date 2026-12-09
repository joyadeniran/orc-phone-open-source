import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {WebSocketServer} from 'ws';
import {github} from './github.js';
import {createAgent} from './agent.js';
import {createPhone,escapeXml} from './phone.js';
const env=process.env;
for(const k of ['PUBLIC_BASE_URL','TWILIO_AUTH_TOKEN','TWILIO_PHONE_NUMBER','DEMO_ADMIN_TOKEN','GITHUB_TOKEN','GITHUB_REPOSITORY'])if(!env[k])throw Error('Missing '+k);
if(env.DEMO_ADMIN_TOKEN.length<32||!/^\+[1-9]\d{7,14}$/.test(env.TWILIO_PHONE_NUMBER))throw Error('Use a random admin token and E.164 telephone number.');
const git=github({repository:env.GITHUB_REPOSITORY,token:env.GITHUB_TOKEN}),agent=createAgent({git,geminiKey:env.GEMINI_API_KEY,model:env.GEMINI_MODEL||'gemini-2.5-flash-lite'}),phone=createPhone({agent,base:env.PUBLIC_BASE_URL,auth:env.TWILIO_AUTH_TOKEN,number:env.TWILIO_PHONE_NUMBER,voiceId:env.ELEVENLABS_VOICE_ID||undefined});
const wss=new WebSocketServer({noServer:true,maxPayload:32768});
wss.on('connection',ws=>phone.bind(ws));
let attempts=0,windowStart=Date.now(),lastIssue=0;
const authorized=req=>{const a=Buffer.from(req.headers.authorization||''),b=Buffer.from('Bearer '+env.DEMO_ADMIN_TOKEN);return a.length===b.length&&timingSafeEqual(a,b)};
function reply(res,status,body,type='application/json'){
 res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"});
 res.end(typeof body==='string'?body:JSON.stringify(body));
}
async function readForm(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>16384)throw Error('Oversize request');}const p=new URLSearchParams(raw),body={};for(const [k,v] of p){if(Object.hasOwn(body,k))throw Error('Duplicate field');body[k]=v;}return body}
const page='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Orc phone demo</title><style>body{font:16px system-ui;max-width:38rem;margin:4rem auto;padding:0 1.2rem;background:#f7f8fa;color:#181b25}input,button{font:inherit;padding:.7rem;border:1px solid #a5a9b3;border-radius:.4rem}button{cursor:pointer;background:#18223a;color:white}pre{font-size:1.1rem;white-space:pre-wrap}</style><h1>Call Orc</h1><p>Standalone telephone demo. Enter your separate demo access token to generate a one-use keypad pairing code. Call <a href="tel:'+escapeXml(env.TWILIO_PHONE_NUMBER)+'">'+escapeXml(env.TWILIO_PHONE_NUMBER)+'</a>. Never enter credentials for your actual Crost workspace here.</p><label for="token">Demo access token</label><br><input type="password" id="token" autocomplete="off"><button id="issue">Generate code</button><button id="revoke">Revoke</button><button id="status">Action status</button><pre id="out" aria-live="polite"></pre><script>for(const id of ["issue","revoke","status"]){document.getElementById(id).onclick=async()=>{const out=document.getElementById("out");out.textContent="Checking...";try{const r=await fetch("/admin/"+id,{method:"POST",headers:{Authorization:"Bearer "+document.getElementById("token").value}}),d=await r.json();if(!r.ok)throw Error(d.error||"Request failed");out.textContent=id==="issue"?d.code.match(/.{4}/g).join(" ")+"\\nExpires in 3 minutes":JSON.stringify(d,null,2)}catch(e){out.textContent=e.message}}}</script></html>';
const server=http.createServer(async(req,res)=>{
 try{
  const path=req.url;
  if(req.method==='GET'&&path==='/health')return reply(res,200,{ok:true});
  if(req.method==='GET'&&path==='/')return reply(res,200,page,'text/html; charset=utf-8');
  if(req.method==='POST'&&['/voice','/verify'].includes(path)){const r=phone.handle(path,await readForm(req),req.headers['x-twilio-signature']);return reply(res,r.status,r.xml,'text/xml; charset=utf-8');}
  if(req.method==='POST'&&['/admin/issue','/admin/revoke','/admin/status'].includes(path)){
   if(req.headers['sec-fetch-site']==='cross-site')return reply(res,403,{error:'Cross-site request rejected'});
   if(Date.now()-windowStart>60000){attempts=0;windowStart=Date.now();}
   if(!authorized(req)){if(++attempts>10)return reply(res,429,{error:'Try again later'});return reply(res,401,{error:'Unauthorized'});}
   if(path==='/admin/issue'){if(Date.now()-lastIssue<5000)return reply(res,429,{error:'Try again shortly'});lastIssue=Date.now();return reply(res,200,agent.issue());}
   if(path==='/admin/revoke'){agent.revoke();return reply(res,200,{revoked:true});}
   return reply(res,200,{action:agent.status()});
  }
  return reply(res,404,{error:'Not found'});
 }catch{return reply(res,400,{error:'Invalid request'});}
});
server.on('upgrade',(req,socket,head)=>{
 if(req.url!=='/relay'||!phone.validUpgrade(req.headers['x-twilio-signature'])){socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');socket.destroy();return;}
 wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req));
});
server.listen(Number(env.PORT||3000),'0.0.0.0',()=>console.log('Orc standalone telephone demo ready'));
