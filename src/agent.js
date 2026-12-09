import {randomInt,randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import {branchValid} from './github.js';
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
// Say why an approved action failed, from GitHub's status, without exposing tokens or provider detail.
export function failure(e){
 const m=String(e?.message||'');
 if(/HTTP (?:401|403|404)\b/.test(m))return {status:'failed',message:'GitHub refused the write, so nothing was created. The access token needs Contents read and write permission on this repository.'};
 if(/HTTP 422\b/.test(m))return {status:'failed',message:'GitHub rejected it, usually because that branch already exists. Nothing new was created.'};
 if(/^(?:Main|Head) changed/.test(m))return {status:'failed',message:m+' Nothing was created.'};
 return {status:'uncertain',message:'I could not confirm completion. Check GitHub before retrying.'};
}
const digits=n=>String(randomInt(10**n)).padStart(n,'0');
export function createAgent({git,geminiKey,model='gemini-2.5-flash-lite',fetcher=fetch,now=Date.now}){
 const key=randomBytes(32),hash=(kind,v)=>createHmac('sha256',key).update(kind+':'+v).digest('hex');
 let pairing=null,active=null;
 const end=s=>{if(active===s){s.pending=null;s.closed=true;active=null}};
 function issue(){
  if(active)end(active);
  const code=digits(8)+digits(8);
  pairing={digest:hash('pair',code),expiry:now()+180000,attempts:0};
  return {code,expiresAt:pairing.expiry};
 }
 function redeem(code,callSid){
  if(!pairing||pairing.expiry<=now()||pairing.attempts>=8||!/^\d{16}$/.test(code)||!/^CA[0-9a-f]{32}$/i.test(callSid))return null;
  if(!equal(pairing.digest,hash('pair',code))){pairing.attempts++;return null;}
  pairing=null;
  const s={callSid,expiresAt:now()+900000,turns:0,history:[],pending:null,last:null,closed:false,busy:false,followUp:false};
  active=s;return s;
 }
 function valid(s){return s&&active===s&&!s.closed&&s.expiresAt>now()&&s.turns<20;}
 function prepare(s,p){
  const code=digits(4);
  s.pending={proposal:p,digest:hash('confirm',s.callSid+':'+code),expiry:now()+300000,attempts:0};
  s.last={status:'pending',message:'Waiting for keypad confirmation.'};
  const action=p.kind==='branch'?'create branch '+p.branch+' from main':'open a draft pull request from '+p.branch+' into main';
  return 'I will '+action+' in '+p.repository+'. No changes have been made. To confirm, type '+code.split('').join(' ')+' on your keypad.';
 }
 async function conversation(s,text){
  if(!geminiKey)return 'I can list the approved repository, create a branch, or open a draft pull request after keypad confirmation. What would you like to do?';
  // Model output is speech only; it cannot invoke tools or change approval state.
  const r=await fetcher('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{method:'POST',headers:{'x-goog-api-key':geminiKey,'Content-Type':'application/json'},body:JSON.stringify({system_instruction:{parts:[{text:'You are Orc, a voice-first AI chief of staff in a standalone hackathon demo. Be brief, natural and helpful. The only repository is '+git.repository+'. Do not claim any action has occurred. You have no tool access in this conversational path. For engineering actions ask the caller to say create a branch called NAME, list repositories, list branches, or open a draft pull request from orc/NAME. Never ask for credentials or pairing codes.'}]},contents:[...s.history.slice(-8),{role:'user',parts:[{text}]}],generationConfig:{maxOutputTokens:160,temperature:0.3}}),signal:AbortSignal.timeout(12000),redirect:'error'});
  if(!r.ok)throw Error('Conversation provider unavailable');
  const d=await r.json(),reply=d.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('').trim();
  if(!reply)throw Error('No speech response');
  return reply.slice(0,900);
 }
 async function turn(s,text){
  if(!valid(s)||s.busy)return 'This call has expired or is busy. Pair again if needed.';
  s.busy=true;s.turns++;
  try{
   const t=text.trim().slice(0,1200).replace(/[.!?]+$/,'').replace(/^(?:orc[, ]+|please )/i,'');
   let reply;
   if(/^(?:(?:what|which)(?: github)? repositories can you (?:access|see|read)|(?:list|show)(?: my| the)?(?: github)? repositories)$/i.test(t))reply='I have verified access to '+await git.list()+'.';
   else if(/^(?:list|show)(?: the)? branches$/i.test(t))reply='The first branches are '+(await git.branches()).join(', ')+'.';
   else if(/^(?:are (?:you|we) done|is (?:it|that) done|did it work|status|what happened)$/i.test(t))reply=s.last?.message||'No engineering action has been requested on this call.';
   else if(/^(?:cancel|cancel that|never mind)$/i.test(t)){s.pending=null;s.followUp=false;s.last={status:'cancelled',message:'The pending request was cancelled.'};reply=s.last.message;}
   else{
    const b=t.match(/^(?:create|make|start) (?:a )?(?:new )?branch (?:called|named) (?:orc\/)?([a-z0-9][a-z0-9 -]{0,62}?)(?: in (?:the )?(?:orc judge lab|orc-judge-lab))?$/i);
    const follow=s.followUp?t.match(/^(?:call it |name it )?([a-z0-9][a-z0-9 -]{0,62})$/i):null;
    const pr=t.match(/^(?:open|create) (?:a )?draft (?:pull request|pr) from (orc\/[a-z0-9-]+)(?: into main)?$/i);
    if(b||follow){
     const name='orc/'+(b||follow)[1].toLowerCase().trim().replace(/ +/g,'-');s.followUp=false;
     if(!branchValid(name))reply='Please use a short branch name containing letters, numbers and hyphens.';
     else reply=prepare(s,await git.prepareBranch(name));
    }else if(/^(?:create|make|start) (?:a )?(?:new )?branch$/i.test(t)){s.followUp=true;reply='What should I call the new branch?';}
    else if(pr){s.followUp=false;reply=prepare(s,await git.preparePR(pr[1].toLowerCase()));}
    else{s.followUp=false;reply=await conversation(s,t);}
   }
   s.history.push({role:'user',parts:[{text:t}]},{role:'model',parts:[{text:reply.replace(/type (?:\d ){3}\d on your keypad/gi,'type the confirmation code on your keypad')}]});
   s.history=s.history.slice(-10);return reply;
  }catch(e){console.error('Orc turn failed: '+String(e?.message||e).slice(0,200));return /HTTP (?:401|403|404)\b/.test(String(e?.message))?'GitHub refused access to the repository. Check the access token.':'I could not verify that request. Check the repository or try again. No success is confirmed.'}
  finally{s.busy=false}
 }
 async function confirm(s,code){
  if(!valid(s)||s.busy)return 'This call has expired or is busy.';
  s.busy=true;s.turns++;
  try{
   const p=s.pending;
   if(!p||p.expiry<=now()){s.pending=null;return 'There is no active confirmation. Request the action again.';}
   if(!/^\d{4}$/.test(code)||!equal(p.digest,hash('confirm',s.callSid+':'+code))){
    p.attempts++;if(p.attempts>=3){s.pending=null;s.last={status:'cancelled',message:'The confirmation was cancelled after three incorrect attempts.'};return s.last.message;}
    return 'That code did not match. Try again.';
   }
   s.pending=null; // consume before external request; no automatic retries
   s.last={status:'uncertain',message:'The operation was attempted; check GitHub before retrying.'};
   try{const evidence=await git.execute(p.proposal);s.last={status:'executed',message:evidence.message,evidence};return 'Done. '+evidence.message;}
   catch(e){const r=failure(e);console.error('Orc action failed: '+String(e?.message||e).slice(0,200));s.last={status:r.status,message:r.message};return r.message;}
  }finally{s.busy=false}
 }
 return {issue,redeem,valid,end,turn,confirm,revoke(){pairing=null;if(active)end(active)},status(){return active?.last||null}};
}
