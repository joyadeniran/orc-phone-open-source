// Twilio signed form ingress and call-bound one-time relay setup.
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
export const escapeXml=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export function signatureValid(url,body,signature,token){
 if(!token||typeof signature!=='string')return false;
 const expected=createHmac('sha1',token).update(url+Object.keys(body).sort().map(k=>k+body[k]).join('')).digest('base64'),a=Buffer.from(expected),b=Buffer.from(signature);
 return a.length===b.length&&timingSafeEqual(a,b);
}
// One line per event so a call can be reviewed afterwards in the host's logs. Digit runs are masked,
// so pairing and confirmation codes never reach the log.
export const redact=t=>String(t).replace(/\d(?:[\s-]?\d){3,}/g,'[digits]').slice(0,600);
export function logCall(sid,event,text=''){console.log(JSON.stringify({call:String(sid||'').slice(-6),event,...(text?{text:redact(text)}:{})}))}
const xml=inner=>'<?xml version="1.0" encoding="UTF-8"?><Response>'+inner+'</Response>';
const reject=message=>xml('<Say>'+escapeXml(message)+'</Say><Hangup/>');
export function createPhone({agent,base,auth,number,now=Date.now,voiceId='EXAVITQu4vr4xnSDxMaL'}){
 const root=new URL(base);
 if(root.protocol!=='https:'||root.pathname!=='/'||root.search||root.hash||root.username||root.password)throw Error('PUBLIC_BASE_URL must be an HTTPS origin.');
 const origin=root.origin,wsOrigin=origin.replace(/^https:/,'wss:'),pending=new Map();
 const clean=()=>{for(const [k,v] of pending)if(v.until<=now()||!agent.valid(v.session))pending.delete(k)};
 function handle(path,body,sig){
  if(!signatureValid(origin+path,body,sig,auth)||!/^CA[0-9a-f]{32}$/i.test(body.CallSid||'')||body.To!==number)return {status:403,xml:reject('Invalid call.')};
  if(path==='/voice')return {status:200,xml:xml('<Gather input="dtmf" numDigits="16" timeout="20" finishOnKey="" actionOnEmptyResult="true" action="'+escapeXml(origin+'/verify')+'" method="POST"><Say>Welcome to Orc. Generate a pairing code on the demo page and enter the sixteen digits on your keypad. Do not speak the code aloud.</Say></Gather><Hangup/>')};
  if(path!=='/verify')return {status:404,xml:reject('Invalid route.')};
  clean();
  const session=agent.redeem(body.Digits||'',body.CallSid);
  if(!session){logCall(body.CallSid,'pairing failed',(String(body.Digits||'').length)+' of 16 keypad digits received');return {status:200,xml:reject('Pairing failed. Generate a new code and call again.')};}
  logCall(body.CallSid,'paired');
  const nonce=randomBytes(32).toString('hex');pending.set(nonce,{session,until:now()+45000});
  return {status:200,xml:xml('<Connect><ConversationRelay url="'+escapeXml(wsOrigin+'/relay')+'" language="en-US" ttsProvider="ElevenLabs" voice="'+escapeXml(voiceId)+'" interruptible="speech" interruptSensitivity="medium" reportInputDuringAgentSpeech="speech" dtmfDetection="true"><Parameter name="relayNonce" value="'+nonce+'"/></ConversationRelay></Connect><Hangup/>')};
 }
 const validUpgrade=sig=>signatureValid(wsOrigin+'/relay',{},sig,auth);
 function consume(sid,nonce){
  clean();const p=pending.get(nonce);
  if(!p||p.session.callSid!==sid||!agent.valid(p.session))return null;
  pending.delete(nonce);return p.session;
 }
 function bind(ws){
  let s=null,closed=false,epoch=0,digits='',digitTimer,expiryTimer,working=false;
  const send=text=>{if(!closed&&ws.readyState===1){logCall(s?.callSid,'orc',text);ws.send(JSON.stringify({type:'text',token:text,last:true}))}};
  const setup=setTimeout(()=>ws.close(1008,'Pairing required'),10000);setup.unref?.();
  const cleanup=()=>{if(!closed&&s)logCall(s.callSid,'call ended');closed=true;epoch++;clearTimeout(setup);clearTimeout(digitTimer);clearTimeout(expiryTimer);if(s)agent.end(s)};
  ws.on('close',cleanup);ws.on('error',cleanup);
  ws.on('message',async raw=>{
   try{
    const m=JSON.parse(raw.toString());
    if(m.type==='setup'){
     if(s){ws.close(1008,'Invalid setup');return;}
     s=consume(m.callSid,m.customParameters?.relayNonce);
     if(!s){ws.close(1008,'Pairing required');return;}
     clearTimeout(setup);expiryTimer=setTimeout(()=>ws.close(1000,'Session expired'),Math.max(1,s.expiresAt-now()));expiryTimer.unref?.();
     send('You are connected to Orc. How can I help?');return;
    }
    if(!agent.valid(s)){ws.close(1008,'Session ended');return;}
    if(m.type==='interrupt'){logCall(s.callSid,'caller interrupted');epoch++;return;}
    if(m.type==='dtmf'){
     const d=String(m.digit||'');clearTimeout(digitTimer);
     if(d==='*'||d==='#'){digits='';return;}
     if(!/^\d$/.test(d))return;
     digits+=d;digitTimer=setTimeout(()=>{digits=''},10000);digitTimer.unref?.();
     if(digits.length===4){logCall(s.callSid,'keypad','four digits entered');const code=digits;digits='';clearTimeout(digitTimer);await run(()=>agent.confirm(s,code));}return;
    }
    if(m.type==='prompt'&&m.last===true&&typeof m.voicePrompt==='string'&&m.voicePrompt.trim()){logCall(s.callSid,'caller',m.voicePrompt);await run(()=>agent.turn(s,m.voicePrompt));}
   }catch{if(!s)ws.close(1008,'Invalid setup');else send('I could not confirm that request.');}
  });
  async function run(fn){
   if(working){send('One moment. I am still working on your last request.');return;}
   working=true;const turn=++epoch;
   const filler=setTimeout(()=>{if(turn===epoch)send('I am checking that now.')},2000);filler.unref?.();
   try{const reply=await fn();if(turn===epoch)send(reply);}
   catch{if(turn===epoch)send('I could not verify the result. Check GitHub before retrying.')}
   finally{clearTimeout(filler);working=false;}
  }
 }
 return {handle,validUpgrade,consume,bind};
}
