import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createAgent} from '../src/agent.js';
import {createPhone,redact} from '../src/phone.js';
import {github} from '../src/github.js';
const sid='CA'+'a'.repeat(32),repository='demo/lab',base='https://example.org',auth='fixture-only',number='+15555550123',sha='a'.repeat(40);
const fixture=()=>{
 let now=1000000;const writes=[];
 const git={repository,list:async()=>repository,branches:async()=>['main'],prepareBranch:async branch=>({kind:'branch',repository,branch,base:'main',baseSha:sha}),preparePR:async branch=>({kind:'pr',repository,branch,base:'main',baseSha:sha,headSha:'b'.repeat(40)}),execute:async p=>{writes.push(p);return {message:'Created branch '+p.branch+'.',sha}}};
 const agent=createAgent({git,now:()=>now});
 return {agent,writes,advance:ms=>{now+=ms},now:()=>now};
};
const sign=(root,path,body)=>createHmac('sha1',auth).update(root+path+Object.keys(body).sort().map(k=>k+body[k]).join('')).digest('base64');
const extract=t=>t.match(/type (\d) (\d) (\d) (\d) on your keypad/).slice(1).join('');
test('pairing code is single use, expires, and a new code revokes existing session',()=>{
 const {agent,advance}=fixture();let code=agent.issue().code;
 assert.match(code,/^\d{16}$/);let s=agent.redeem(code,sid);assert.ok(s);assert.equal(agent.redeem(code,sid),null);
 code=agent.issue().code;assert.equal(agent.valid(s),false);advance(180001);assert.equal(agent.redeem(code,sid),null);
});
test('eight incorrect pairing attempts invalidate the code',()=>{
 const {agent}=fixture(),code=agent.issue().code,wrong=code==='0'.repeat(16)?'1'.repeat(16):'0'.repeat(16);
 for(let i=0;i<8;i++)assert.equal(agent.redeem(wrong,sid),null);assert.equal(agent.redeem(code,sid),null);
});
test('signed gather and one-use relay nonce are bound to the call',()=>{
 const {agent,now}=fixture(),phone=createPhone({agent,base,auth,number,now}),incoming={CallSid:sid,To:number};
 assert.equal(phone.handle('/voice',incoming,'bad').status,403);
 assert.match(phone.handle('/voice',incoming,sign(base,'/voice',incoming)).xml,/numDigits="16"/);
 const code=agent.issue().code,body={...incoming,Digits:code},result=phone.handle('/verify',body,sign(base,'/verify',body));
 assert.match(result.xml,/ConversationRelay/);assert.ok(!result.xml.includes(code));
 const nonce=result.xml.match(/relayNonce" value="([a-f0-9]+)"/)[1];
 assert.equal(phone.consume('CA'+'b'.repeat(32),nonce),null);assert.ok(phone.consume(sid,nonce));assert.equal(phone.consume(sid,nonce),null);
 assert.ok(phone.validUpgrade(sign('wss://example.org','/relay',{})));assert.equal(phone.validUpgrade('bad'),false);
});
test('branch request must be confirmed, result is not fabricated',async()=>{
 const {agent,writes}=fixture(),s=agent.redeem(agent.issue().code,sid);
 assert.match(await agent.turn(s,'What repositories can you access?'),/demo\/lab/);
 assert.match(await agent.turn(s,'Create a branch'),/What should I call/);
 const proposal=await agent.turn(s,'judge demo 123');
 assert.match(proposal,/No changes have been made/);assert.equal(writes.length,0);
 assert.match(await agent.turn(s,'Are you done?'),/Waiting/);
 assert.match(await agent.confirm(s,extract(proposal)),/^Done/);assert.equal(writes.length,1);assert.equal(writes[0].branch,'orc/judge-demo-123');
 assert.match(await agent.confirm(s,extract(proposal)),/no active confirmation/i);assert.equal(writes.length,1);
});
test('three incorrect confirmations cancel, no writes',async()=>{
 const {agent,writes}=fixture(),s=agent.redeem(agent.issue().code,sid),p=await agent.turn(s,'Create a branch called test'),code=extract(p),wrong=code==='0000'?'1111':'0000';
 for(let i=0;i<3;i++)await agent.confirm(s,wrong);assert.match(await agent.confirm(s,code),/no active confirmation/i);assert.equal(writes.length,0);
});
test('expired confirmation and negated command never write',async()=>{
 const {agent,writes,advance}=fixture(),s=agent.redeem(agent.issue().code,sid);
 await agent.turn(s,'Do not create a branch called test');assert.equal(writes.length,0);assert.match(await agent.confirm(s,'1234'),/no active confirmation/i);
 const p=await agent.turn(s,'Create a branch called test');advance(300001);assert.match(await agent.confirm(s,extract(p)),/no active confirmation/i);assert.equal(writes.length,0);
});
test('GitHub client verifies pinned main and exact returned reference, never force pushes',async()=>{
 const requests=[],fetcher=async(url,opts)=>{requests.push({url,method:opts.method,body:opts.body&&JSON.parse(opts.body)});return new Response(JSON.stringify(opts.method==='POST'?{ref:'refs/heads/orc/demo',object:{sha}}:{ref:'refs/heads/main',object:{sha}}));};
 const git=github({repository,token:'fixture-token',fetcher});
 const p=await git.prepareBranch('orc/demo');const result=await git.execute(p);assert.match(result.message,/Created branch/);
 assert.equal(requests.at(-1).url,'https://api.github.com/repos/demo/lab/git/refs');assert.deepEqual(requests.at(-1).body,{ref:'refs/heads/orc/demo',sha});
 await assert.rejects(()=>git.execute({...p,repository:'other/repo'}));await assert.rejects(()=>git.execute({...p,branch:'main'}));await assert.rejects(()=>git.execute({...p,kind:'merge'}));
});
test('a refused write is reported as refused, with the reason, and never as done',async()=>{
 const failing=createAgent({git:{repository,prepareBranch:async branch=>({kind:'branch',repository,branch,base:'main',baseSha:sha}),execute:async()=>{throw Error('GitHub returned HTTP 403.')}}});
 const f=failing.redeem(failing.issue().code,sid),fp=await failing.turn(f,'Create a branch called test');
 const said=await failing.confirm(f,extract(fp));
 assert.match(said,/refused the write/);assert.match(said,/Contents read and write/);assert.doesNotMatch(said,/^Done/);
 assert.equal(failing.status().status,'failed');assert.match(await failing.turn(f,'Are you done?'),/refused the write/);
});
test('an already existing branch is explained',async()=>{
 const a=createAgent({git:{repository,prepareBranch:async branch=>({kind:'branch',repository,branch,base:'main',baseSha:sha}),execute:async()=>{throw Error('GitHub returned HTTP 422.')}}});
 const s=a.redeem(a.issue().code,sid),p=await a.turn(s,'Create a branch called test');
 assert.match(await a.confirm(s,extract(p)),/already exists/);
});
test('call log masks pairing and confirmation codes',()=>{
 assert.equal(redact('To confirm, type 4 8 2 1 on your keypad.'),'To confirm, type [digits] on your keypad.');
 assert.equal(redact('code 1234567812345678'),'code [digits]');
 assert.equal(redact('Create a branch called judge demo 2'),'Create a branch called judge demo 2');
});
