import {readFile} from 'node:fs/promises';
import {writeJsonAtomic} from '../credentials/check.ts';
import {record as recordEvent} from '../events/store.ts';
import {createIssueRecorded} from '../events/filed.ts';
import type {Notifier} from '../notify/types.ts';
import type {StatePaths} from '../state/paths.ts';
import type {GitHubClient} from '../github/client.ts';
import type {IssueState,PullRequestInfo} from '../github/types.ts';
import type {IssueData} from '../types.ts';
import {schedulerChanged} from '../service/git.ts';
import {appendAdvisoryTransition,readAdvisoryHistory,type AdvisoryRow} from './advisory-ledger.ts';
import {advisoryClocks,measurementOf,renderMissed,TARGET_IDENTITY,reportCount,type AdvisoryClock} from './fix-targets.ts';
import {classify} from './apply.ts';
import {PROBE_MS,PUBLISH_CAPABILITY_MARKER,PUBLISH_CAPABILITY_TITLE,CAPABILITY_CLOSED_MARKER,isPublishCapabilityIssue,hasCapabilityClosedComment} from './input.ts';

/** Spec 555 AC-9: a follow run's GitHub reads happen at most this often. */
export const ADVISORY_FOLLOW_INTERVAL_MIN=15;
export const FOLLOW_AGENT='fix-follow';
export const MAX_RETURNS=2;
type Log=((rec:Record<string,unknown>)=>void)|undefined;
const statusOf=(e:unknown)=>{const s=(e as {status?:unknown})?.status;return typeof s==='number'?s:null;};

/** Spec 555 AC-8: the follow state, advisory ids and times only. */
export interface FollowState {followed_at:string|null;reported:Record<string,string>;measured:Record<string,string>;publish:Record<string,{attempts:number;last_at:string}>}
const STATE_KEYS=['followed_at','reported','measured','publish'];
const emptyState=():FollowState=>({followed_at:null,reported:{},measured:{},publish:{}});
const isObj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const isTime=(v:unknown)=>typeof v==='string'&&!Number.isNaN(Date.parse(v));
const timeMap=(v:unknown)=>isObj(v)&&Object.values(v).every(isTime);
/** The state, `emptyState` for a missing file, null (logged) for one that is unreadable or has not the shape. */
export async function readFollowState(paths:StatePaths,log?:Log):Promise<FollowState|null> {
 let raw:string;
 try{raw=await readFile(paths.advisoryFollow,'utf8');}
 catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return emptyState();log?.({kind:'advisory-follow-state-unreadable'});return null;}
 try {
  const v=JSON.parse(raw) as unknown;
  if(isObj(v)&&Object.keys(v).length===STATE_KEYS.length&&STATE_KEYS.every(k=>k in v)&&(v.followed_at===null||isTime(v.followed_at))&&timeMap(v.reported)&&timeMap(v.measured)&&isObj(v.publish)
   &&Object.values(v.publish).every(p=>isObj(p)&&Number.isInteger(p.attempts)&&(p.attempts as number)>=0&&isTime(p.last_at)))return v as unknown as FollowState;
 }catch{/* unreadable below */}
 log?.({kind:'advisory-follow-state-unreadable'});
 return null;
}
const saveState=(paths:StatePaths,s:FollowState)=>writeJsonAtomic(paths.advisoryFollow,s);

export interface FollowGh extends Pick<GitHubClient,'issue'|'pullRequest'|'pullRequestSummary'|'pullRequestAddedFiles'|'fileAtRef'|'listComments'|'listIssues'|'listOpenIssuesByAuthor'|'createIssue'|'comment'|'closeIssue'|'listDraftSecurityAdvisories'|'closeDraftSecurityAdvisory'|'publishSecurityAdvisory'> {}
export interface FollowDeps {
 paths:StatePaths;gh:FollowGh;notifier:Pick<Notifier,'notify'>;now:()=>Date;log?:Log;botLogin:string;classes:string[];
 /** The commit the running scheduler started from, or null when it could not be read (AC-6). */
 startCommit:string|null;
 /** `git merge-base --is-ancestor <commit> <of>`; false when it cannot be answered. */
 isAncestor:(commit:string,of:string)=>Promise<boolean>;
 /** The commit of the console's deploy record, or null when there is none (AC-6). */
 consoleCommit:()=>Promise<string|null>;
}


const GREEN_KEYWORD=(n:number)=>new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+(?:[\\w.-]+/[\\w.-]+)?#${n}\\b`,'i');
const NO_CHANGE_HEAD='### Closed by the scheduler: this issue needs no change';
const RETURN_REASON=(n:number)=>`the public issue #${n} was closed without a merged fix`;
const isReturnReason=(r:string|undefined)=>r!==undefined&&/^the public issue #\d+ was closed without a merged fix$/.test(r);
const PRODUCT=['firmware','backend','web','sdk','widgets'];
const inProduct=(p:string)=>PRODUCT.some(d=>p===d||p.startsWith(d+'/'));

type Fix={pr:number;merged_at:string};
const latest=(a:Fix[])=>a.reduce<Fix|null>((x,y)=>x===null||Date.parse(y.merged_at)>Date.parse(x.merged_at)?y:x,null);

/** One follow run's reads, each made at most once. */
class Run {
 prs=new Map<number,Promise<PullRequestInfo>>();
 issues=new Map<number,Promise<IssueState|null>>();
 followed=new Set<string>();
 drafts:Promise<Set<string>|null>|undefined;
 capability:Promise<IssueData|null>|undefined;
 allIssues:Promise<IssueData[]>|undefined;
 readonly d:FollowDeps;
 constructor(d:FollowDeps){this.d=d;}
 pr(n:number){let p=this.prs.get(n);if(!p){p=this.d.gh.pullRequest(n);this.prs.set(n,p);}return p;}
 issue(n:number){let p=this.issues.get(n);if(!p){p=this.d.gh.issue(n);this.issues.set(n,p);}return p;}
 draftIds(){return this.drafts??=this.d.gh.listDraftSecurityAdvisories().then(l=>new Set(l.map(a=>a.ghsa_id)),e=>{this.d.log?.({kind:'advisory-follow-failed',what:'draft-listing',status:statusOf(e)});return null;});}
 capabilityIssue(){return this.capability??=this.d.gh.listOpenIssuesByAuthor(this.d.botLogin).then(l=>l.find(i=>isPublishCapabilityIssue(i,this.d.botLogin))??null);}
 all(){return this.allIssues??=this.d.gh.listIssues({state:'all',labelEvents:false});}
}

/** AC-2: the fixing pull request of an issue among its merged linked pull requests, or null. */
async function fixOf(run:Run,n:number,st:IssueState):Promise<Fix|null> {
 const cand:{fix:Fix;branch:boolean}[]=[];
 for(const num of st.pullRequests) {
  const p=await run.pr(num);
  if(!p.merged||p.base_ref!=='main'||!p.merged_at||p.head_ref.startsWith('spec-'))continue;
  const branch=p.head_ref===`issue-${n}`;
  if(branch||GREEN_KEYWORD(n).test(p.body))cand.push({fix:{pr:p.number,merged_at:p.merged_at},branch});
 }
 const pick=cand.some(c=>c.branch)?cand.filter(c=>c.branch):cand;
 return latest(pick.map(c=>c.fix));
}

/** AC-2 (a): the children of a split, as 'wait', a fix, or 'none' (falls to case c). */
async function splitFix(run:Run,n:number,st:IssueState):Promise<Fix|'wait'|null> {
 for(const num of st.pullRequests) {
  const p=await run.pr(num);
  if(!p.merged||p.head_ref!==`spec-${n}`)continue;
  const added=(await run.d.gh.pullRequestAddedFiles(num)).filter(f=>/^docs\/designs\/[^/]+\.md$/.test(f));
  for(const design of added) {
   const text=await run.d.gh.fileAtRef(design,p.merge_commit_sha??'main');
   if(text===null)continue;
   const sec=text.split(/^## Children\s*$/m)[1]?.split(/^## /m)[0]??'';
   const planned=(sec.match(/^\s*[-*]\s*planned:/gm)??[]).length;
   const prefix=`<!-- panelator-child:${design}:`;
   const kids=(await run.all()).filter(i=>i.author===run.d.botLogin&&i.body.includes(prefix));
   if(planned===0&&kids.length===0)continue;
   if(kids.length<planned||kids.some(k=>k.state==='open'))return 'wait';
   const fixes:Fix[]=[];
   for(const k of kids){const ks=await run.issue(k.number);const f=ks?await fixOf(run,k.number,ks):null;if(f)fixes.push(f);}
   return latest(fixes);
  }
 }
 return null;
}

/** AC-2 (b): a no-change close. Returns a fix, 'none' (the comment names no merged pull request) or null (not a no-change close). */
async function noChange(run:Run,n:number):Promise<Fix|'none'|null> {
 const c=(await run.d.gh.listComments(n)).filter(x=>x.author===run.d.botLogin&&x.body.startsWith(NO_CHANGE_HEAD)).pop();
 if(!c)return null;
 const line=c.body.match(/\*\*Merged pull requests:\*\*([^\n]*)/)?.[1]??'';
 const fixes:Fix[]=[];
 for(const m of line.matchAll(/#(\d+)/g)) {
  // Only a 404 means the number is not a pull request of this repository; any other failure propagates and leaves the row as it is.
  try{const p=await run.pr(Number(m[1]));if(p.merged&&p.merged_at)fixes.push({pr:p.number,merged_at:p.merged_at});}catch(e){if(statusOf(e)!==404)throw e;}
 }
 return latest(fixes)??'none';
}

async function put(d:FollowDeps,cur:AdvisoryRow,patch:Partial<AdvisoryRow>,from:AdvisoryRow['state'][],drop:(keyof AdvisoryRow)[]=[]):Promise<boolean> {
 const row={...cur,...patch,at:d.now().toISOString(),by:'fix-follow'} as AdvisoryRow;
 for(const k of drop)delete (row as unknown as Record<string,unknown>)[k];
 try{return await appendAdvisoryTransition(d.paths,row,d.log,from);}
 catch{d.log?.({kind:'advisory-ledger-unwritten',id:cur.id,state:row.state,after_issue:false});return false;}
}

const returnsOf=(history:AdvisoryRow[],id:string)=>history.filter(h=>h.id===id&&h.state==='new'&&isReturnReason(h.reason)).length;

/** AC-2: what the reads say of a `public` row's issue, without writing anything. */
type Outcome={k:'wait'}|{k:'merged';fix:Fix}|{k:'close'}|{k:'return'}|{k:'bounded'};
async function resolvePublic(run:Run,row:AdvisoryRow,history:AdvisoryRow[]):Promise<Outcome> {
 const n=row.issue!;
 const st=await run.issue(n);
 if(st&&st.state==='open')return {k:'wait'};
 let fix:Fix|null=st?await fixOf(run,n,st):null;
 if(!fix&&st){
  const s=await splitFix(run,n,st);
  if(s==='wait')return {k:'wait'};
  fix=s;
 }
 if(!fix&&st){
  const nc=await noChange(run,n);
  if(nc==='none')return {k:'close'};
  fix=nc;
 }
 if(fix)return {k:'merged',fix};
 // (c): returned to `new` at most MAX_RETURNS times.
 return returnsOf(history,row.id)>=MAX_RETURNS?{k:'bounded'}:{k:'return'};
}

/** AC-2: follows one `public` row. */
async function followPublic(run:Run,row:AdvisoryRow,history:AdvisoryRow[]):Promise<void> {
 const d=run.d,n=row.issue;
 if(n===undefined)return;
 run.followed.add(row.id);
 let o:Outcome;
 try{o=await resolvePublic(run,row,history);}
 catch(e){d.log?.({kind:'advisory-follow-failed',id:row.id,status:statusOf(e)});return;}
 if(o.k==='close'){
  try{await d.gh.closeDraftSecurityAdvisory(row.id);}
  catch(e){d.log?.({kind:'advisory-end-failed',id:row.id,action:'close',status:statusOf(e)});return;}
  await put(d,row,{state:'ended',end:'closed'},['public']);
 }else if(o.k==='merged')await put(d,row,{state:'merged',pr:o.fix.pr,merged_at:o.fix.merged_at},['public']);
 else if(o.k==='return')await put(d,row,{state:'new',reason:RETURN_REASON(n)},['public'],['issue','proposed_fix']);
}

export type BoundedGh=Pick<GitHubClient,'issue'|'pullRequest'|'pullRequestAddedFiles'|'fileAtRef'|'listComments'|'listIssues'>;
/**
 * AC-2 (c), AC-12: the ids of the current `public` rows that are bounded: two returns already in the ledger and an issue
 * that is closed (or gone) without a merged fix, a split that waits or a no-change close. Only rows with two returns are
 * read, with GitHub reads alone; a failed read leaves the row out of the set, logged.
 */
export async function boundedRows(history:AdvisoryRow[],gh:BoundedGh,botLogin:string,log?:Log):Promise<Set<string>> {
 const out=new Set<string>();
 const rows=byId(history).filter(r=>r.state==='public'&&r.issue!==undefined&&returnsOf(history,r.id)>=MAX_RETURNS);
 if(rows.length===0)return out;
 const run=new Run({gh:gh as FollowGh,botLogin,log} as FollowDeps);
 for(const r of rows){
  try{if((await resolvePublic(run,r,history)).k==='bounded')out.add(r.id);}
  catch(e){log?.({kind:'advisory-notice-failed',what:'bounded',id:r.id,status:statusOf(e)});}
 }
 return out;
}

const publishBody=(status:number|null,waiting:number)=>`Capability needed (delivery-system design section 3, item 3: credentials and access).

The scheduler could not publish a repository security advisory whose fix is merged: GitHub answered HTTP ${status??403} (the App is not permitted to publish repository security advisories).

${waiting} security advisor${waiting===1?'y whose':'ies whose'} fix is merged and whose publication waits. None of their content is in this issue.

What agents cannot do: grant the panelator GitHub App the repository permission "Repository security advisories: Read and write" and accept the updated permissions on its installation.

For the spec stage: no spec or code change is needed. Return this as a question of kind \`capability\` through the question check, with granting the permission as the only option. When the maintainer answers, the scheduler closes this issue instead of resuming the chain and publishes the advisories that wait at its next follow run; a failure then holds them again under a new issue (spec 555 AC-10).

${PUBLISH_CAPABILITY_MARKER}`;

/** AC-6: whether each deployment the fix reaches has taken its merge commit. */
export async function isDeployed(d:Pick<FollowDeps,'startCommit'|'isAncestor'|'consoleCommit'>,commit:string|null,files:string[]):Promise<boolean> {
 const toScheduler=files.some(f=>schedulerChanged([f])),toConsole=files.some(f=>f.startsWith('console/'));
 if(!toScheduler&&!toConsole)return true;
 if(commit===null)return false;
 if(toScheduler&&(d.startCommit===null||!(await d.isAncestor(commit,d.startCommit))))return false;
 if(toConsole){const c=await d.consoleCommit();if(c!==null&&!(await d.isAncestor(commit,c)))return false;}
 return true;
}

/** AC-7, AC-10: ends the `merged` rows. */
async function endMerged(run:Run,rows:AdvisoryRow[],history:AdvisoryRow[],state:FollowState):Promise<boolean> {
 const d=run.d;let dirty=false;
 const merged=rows.filter(r=>r.state==='merged');
 if(merged.length===0)return false;
 const drafts=await run.draftIds();
 if(drafts===null)return false;
 const clocks=advisoryClocks(history,d.now());
 type Todo={row:AdvisoryRow;publish:boolean};
 const todo:Todo[]=[];
 for(const row of merged) {
  if(row.pr===undefined){d.log?.({kind:'advisory-end-unplaced',id:row.id});continue;}
  if(!drafts.has(row.id)){await put(d,row,{state:'ended',end:'outside'},['merged']);if(state.publish[row.id]){delete state.publish[row.id];dirty=true;}continue;}
  try {
   const p=await run.pr(row.pr),files=(await d.gh.pullRequestSummary(row.pr)).files;
   if(!(await isDeployed(d,p.merge_commit_sha??null,files)))continue;
   const paths=row.paths.length?row.paths:files;
   todo.push({row,publish:clocks.get(row.id)?.beforeMerged==='landing'&&paths.some(inProduct)});
  }catch(e){d.log?.({kind:'advisory-follow-failed',id:row.id,status:statusOf(e)});}
 }
 // Held publications: while the capability issue is open, one is tried a day; once it is closed, every one.
 let allowed:Set<string>|null=null;
 if(todo.some(t=>t.publish&&state.publish[t.row.id])) {
  const open=await run.capabilityIssue().catch(()=>({number:0}) as unknown as IssueData);
  if(open===null)allowed=new Set(Object.keys(state.publish));
  else {
   const due=todo.filter(t=>t.publish&&state.publish[t.row.id]&&d.now().getTime()-Date.parse(state.publish[t.row.id]!.last_at)>=PROBE_MS)
    .sort((a,b)=>Date.parse(state.publish[a.row.id]!.last_at)-Date.parse(state.publish[b.row.id]!.last_at));
   allowed=new Set(due.slice(0,1).map(t=>t.row.id));
  }
 }
 for(const t of todo) {
  const id=t.row.id;
  if(t.publish&&state.publish[id]&&!(allowed?.has(id)))continue;
  try{
   if(t.publish)await d.gh.publishSecurityAdvisory(id);else await d.gh.closeDraftSecurityAdvisory(id);
  }catch(e){
   const status=statusOf(e);
   if(t.publish&&classify(e).kind==='permission') {
    const prev=state.publish[id];
    state.publish[id]={attempts:(prev?.attempts??0)+1,last_at:d.now().toISOString()};dirty=true;
    await saveState(d.paths,state);
    try {
     if(await run.capabilityIssue()===null){
      const labels=[d.classes.includes('class:tooling')?'class:tooling':d.classes[0]!,'validated'];
      await createIssueRecorded(d.gh,d.paths,{title:PUBLISH_CAPABILITY_TITLE,body:publishBody(status,Object.keys(state.publish).length),labels,by:d.botLogin,class:labels[0]!,marker:PUBLISH_CAPABILITY_MARKER});
      run.capability=Promise.resolve({number:-1} as unknown as IssueData);
     }
    }catch(err){d.log?.({kind:'advisory-follow-failed',id,what:'capability-issue',status:statusOf(err)});}
    continue;
   }
   d.log?.({kind:'advisory-end-failed',id,action:t.publish?'publish':'close',status});
   continue;
  }
  await put(d,t.row,{state:'ended',end:t.publish?'published':'closed',pr:t.row.pr},['merged']);
  if(state.publish[id]){delete state.publish[id];dirty=true;}
 }
 if(dirty&&Object.keys(state.publish).length===0) {
  try {
   const cap=await run.capabilityIssue();
   if(cap&&cap.number>0){
    if(!hasCapabilityClosedComment(await d.gh.listComments(cap.number),d.botLogin))await d.gh.comment(cap.number,`Every held publication has succeeded, so the scheduler closes this issue.\n\n${CAPABILITY_CLOSED_MARKER}`);
    await d.gh.closeIssue(cap.number,'');
   }
  }catch(e){d.log?.({kind:'advisory-follow-failed',what:'capability-close',status:statusOf(e)});}
 }
 return dirty;
}

const byId=(rows:AdvisoryRow[])=>{const m=new Map<string,AdvisoryRow>();for(const r of rows)m.set(r.id,r);return [...m.values()];};

/**
 * AC-9: the advisory follow step. Each tick it reports missed targets and measures merges; at most every
 * ADVISORY_FOLLOW_INTERVAL_MIN minutes, and only with a `public` or `merged` row, it also reads GitHub. Never throws.
 */
export async function advisoryFollow(d:FollowDeps):Promise<void> {
 try {
  const state=await readFollowState(d.paths,d.log);
  if(state===null)return;
  let history=await readAdvisoryHistory(d.paths,d.log),rows=byId(history);
  const run=new Run(d),now=d.now();
  const due=state.followed_at===null||now.getTime()-Date.parse(state.followed_at)>=ADVISORY_FOLLOW_INTERVAL_MIN*60_000;
  const refresh=async()=>{history=await readAdvisoryHistory(d.paths,d.log);rows=byId(history);};
  const followPublicRows=async(only?:Set<string>)=>{
   for(const r of rows.filter(r=>r.state==='public'&&(!only||only.has(r.id))&&!run.followed.has(r.id))){
    await followPublic(run,r,history);
    await refresh();
   }
  };
  if(due&&rows.some(r=>r.state==='public'||r.state==='merged')) {
   state.followed_at=now.toISOString();await saveState(d.paths,state);
   await followPublicRows();
   if(await endMerged(run,rows,history,state))await saveState(d.paths,state);
   await refresh();
  }
  // AC-4: a late public row is followed before it is reported, whatever the interval.
  const lateNew=()=>[...advisoryClocks(history,d.now()).values()].filter(c=>c.late&&!state.reported[c.id]);
  const pending=lateNew().filter(c=>c.row.state==='public');
  if(pending.length){await followPublicRows(new Set(pending.map(c=>c.id)));await refresh();}
  // AC-11: the measurement of each merged fix, once.
  for(const c of advisoryClocks(history,d.now()).values()) {
   if(c.merged===null||state.measured[c.id])continue;
   state.measured[c.id]=d.now().toISOString();await saveState(d.paths,state);
   try{await recordEvent(d.paths,'advisory.merged',d.now().toISOString(),measurementOf(c),{});}
   catch(e){d.log?.({kind:'advisory-follow-failed',what:'measure',status:statusOf(e)});}
  }
  const late=lateNew();
  if(late.length===0)return;
  const text=renderMissed(late);
  const shown=late.filter(c=>text.includes(`- ${c.id} [`));
  try {
   const res=await d.notifier.notify({...TARGET_IDENTITY,text,record_text:reportCount(late.length)});
   if(res&&res.channel==='suppressed'){d.log?.({kind:'advisory-target-notice-failed',error:'suppressed by the rate limiter'});return;}
  }catch(e){d.log?.({kind:'advisory-target-notice-failed',error:(e as Error)?.message??String(e)});return;}
  for(const c of shown)state.reported[c.id]=d.now().toISOString();
  await saveState(d.paths,state);
 }catch(e){d.log?.({kind:'advisory-follow-failed',status:statusOf(e)});}
}
