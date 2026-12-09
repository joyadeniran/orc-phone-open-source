// Only a single explicitly configured repository; no arbitrary API calls or merges.
const REPO=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const branchValid=b=>typeof b==='string'&&/^orc\/[a-z0-9][a-z0-9-]{0,62}$/.test(b)&&!b.endsWith('-');
const shaValid=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
export function github({repository,token,fetcher=fetch}){
 if(!REPO.test(repository||'')||!token)throw Error('Configure one dedicated GitHub repository and a restricted token.');
 const root='https://api.github.com/repos/'+repository;
 async function call(path,method='GET',body){
  const r=await fetcher(root+path,{method,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000),redirect:'error'});
  if(!r.ok)throw Error('GitHub returned HTTP '+r.status+'.');
  return r.json();
 }
 async function head(branch){
  if(branch!=='main'&&!branchValid(branch))throw Error('Invalid branch scope.');
  const d=await call('/git/ref/heads/'+encodeURIComponent(branch));
  if(d.ref!=='refs/heads/'+branch||!shaValid(d.object?.sha))throw Error('GitHub branch evidence unavailable.');
  return d.object.sha;
 }
 return {repository,async list(){
  const d=await call('');
  if(d.full_name?.toLowerCase()!==repository.toLowerCase())throw Error('Repository identity mismatch.');
  return d.full_name;
 },async branches(){
  const d=await call('/branches?per_page=20');
  if(!Array.isArray(d))throw Error('Branch evidence unavailable.');
  return d.map(x=>x.name).filter(x=>typeof x==='string').slice(0,20);
 },async prepareBranch(branch){
  if(!branchValid(branch))throw Error('Use an orc/ branch with a simple name.');
  return {kind:'branch',repository,branch,base:'main',baseSha:await head('main')};
 },async preparePR(branch){
  if(!branchValid(branch))throw Error('Use an orc/ branch.');
  const [headSha,baseSha]=await Promise.all([head(branch),head('main')]);
  if(headSha===baseSha)throw Error('The branch has no changes compared with main.');
  return {kind:'pr',repository,branch,base:'main',baseSha,headSha};
 },async execute(p){
  if(p.repository!==repository||p.base!=='main'||!branchValid(p.branch)||!shaValid(p.baseSha))throw Error('Invalid approved action.');
  if(await head('main')!==p.baseSha)throw Error('Main changed; request a fresh approval.');
  if(p.kind==='branch'){
   const d=await call('/git/refs','POST',{ref:'refs/heads/'+p.branch,sha:p.baseSha});
   if(d.ref!=='refs/heads/'+p.branch||d.object?.sha!==p.baseSha)throw Error('Branch creation not confirmed.');
   return {message:'Created branch '+p.branch+' in '+repository+'.',url:'https://github.com/'+repository+'/tree/'+encodeURIComponent(p.branch),sha:p.baseSha};
  }
  if(p.kind==='pr'){
   if(!shaValid(p.headSha)||await head(p.branch)!==p.headSha)throw Error('Head changed; request a fresh approval.');
   const d=await call('/pulls','POST',{title:'Orc: '+p.branch,head:p.branch,base:'main',body:'Prepared by Orc telephone demo. Review code and CI before merging.',draft:true});
   if(!Number.isInteger(d.number)||d.draft!==true||d.head?.sha!==p.headSha||d.base?.sha!==p.baseSha)throw Error('Draft pull request not confirmed.');
   return {message:'Created draft pull request number '+d.number+' in '+repository+'.',url:'https://github.com/'+repository+'/pull/'+d.number,sha:p.headSha};
  }
  throw Error('Unsupported action.');
 }};
}
