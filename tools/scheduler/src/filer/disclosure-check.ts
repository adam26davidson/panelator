import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import {validate} from '../schema/validate.ts';
import {withStateLock} from '../parameters/store.ts';
import {readJsonLines} from '../state/jsonl.ts';
import {createIssueRecorded} from '../events/filed.ts';
import {neutraliseMarkers} from '../github/markers.ts';
import type {StatePaths} from '../state/paths.ts';
import type {GitHubClient} from '../github/client.ts';
import type {Finding} from '../types.ts';
import type {TriageEntry} from './input.ts';
import {ADVISORY_SEVERITIES,appendAdvisoryTransition,readAdvisoryHistory,readAdvisoryLedger,type AdvisoryRow,type AdvisorySeverity} from './advisory-ledger.ts';

/** Spec 552 AC-3: how many advisories one UTC day's runs judge. */
export const DISCLOSURE_CHECKS_PER_DAY=10;
export const OPEN_DESCRIPTION_MAX=2000;
export const PROPOSED_FIX_MAX=2000;
export const AGENT_NAME='disclosure-check';
type Log=((rec:Record<string,unknown>)=>void)|undefined;

export interface RunningEntry {name:string;what:string;paths:string[];reach?:string;why?:string}
export interface RunningToday {running:RunningEntry[];not_running:RunningEntry[]}

const badPath=(p:string)=>p===''||p.startsWith('/')||p.split('/').some(s=>s==='..'||s==='.');
/** AC-1: reads and checks the file of what runs today; throws when it does not validate. */
export async function readRunningToday(file:string):Promise<RunningToday> {
 const v=parse(await readFile(file,'utf8')) as unknown;
 const c=validate('running-today',v);
 if(!c.ok)throw new Error(`running-today: ${c.errors.join('; ')}`);
 const r=v as RunningToday,names=new Set<string>();
 for(const e of [...r.running,...r.not_running]) {
  if(names.has(e.name))throw new Error(`running-today: duplicate name ${e.name}`);
  names.add(e.name);
  if(e.paths.some(badPath))throw new Error(`running-today: ${e.name} has a path that is not a repository path`);
 }
 return r;
}
const allPaths=(r:RunningToday)=>[...r.running,...r.not_running].flatMap(e=>e.paths);
/** AC-6: the path is, or lies under, a path of an entry (a directory ends in `/`). */
export function pathCovered(p:string,r:RunningToday):boolean {
 return allPaths(r).some(e=>e.endsWith('/')?(p.startsWith(e)||p===e.slice(0,-1)):p===e);
}

const utcDay=(d:Date)=>d.toISOString().slice(0,10);
const sevRank=(s:string)=>ADVISORY_SEVERITIES.indexOf(s as AdvisorySeverity);
const older=(a:{created_at:string;id:string},b:{created_at:string;id:string})=>Date.parse(a.created_at)-Date.parse(b.created_at)||(a.id<b.id?-1:a.id>b.id?1:0);

/** AC-3: the day's remaining number and the candidates, most severe first, then oldest, then id. */
export async function disclosurePlan(paths:StatePaths,now:Date,log?:Log):Promise<{remaining:number;candidates:AdvisoryRow[]}> {
 const day=utcDay(now);
 const judged=new Set((await readAdvisoryHistory(paths,log)).filter(r=>r.by===AGENT_NAME&&utcDay(new Date(r.at))===day).map(r=>r.id));
 const remaining=Math.max(0,DISCLOSURE_CHECKS_PER_DAY-judged.size);
 const candidates=(await readAdvisoryLedger(paths,log)).filter(r=>r.state==='new').sort((a,b)=>sevRank(b.severity)-sevRank(a.severity)||older(a,b));
 return {remaining,candidates};
}
export const nothingToJudge=()=>'Disclosure check: nothing to judge.';
export const idleDisclosure=async(paths:StatePaths,now:Date,log?:Log)=>{const p=await disclosurePlan(paths,now,log);return p.candidates.length===0||p.remaining===0;};

export interface JudgeEntry {id:string;title:string;severity:AdvisorySeverity;created_at:string;description:string|null;ref:string|null;paths:string[];finding:Finding|null;filer_reason:string|null}
export interface OpenEntry {id:string;title:string;severity:AdvisorySeverity;state:string;created_at:string;description:string|null}
export interface DisclosureInput {day_limit:number;judge:JudgeEntry[];open:OpenEntry[];running_today:RunningToday}
export interface InputDeps {paths:StatePaths;gh:Pick<GitHubClient,'listDraftSecurityAdvisories'>;now:()=>Date;log?:Log;runningToday:RunningToday}

/** AC-3: the input, or null when there is nothing to judge (no GitHub call is then made). A failed listing throws. */
export async function buildDisclosureInput(d:InputDeps):Promise<DisclosureInput|null> {
 const {remaining,candidates}=await disclosurePlan(d.paths,d.now(),d.log);
 if(candidates.length===0||remaining===0)return null;
 const listed=await d.gh.listDraftSecurityAdvisories();
 const byId=new Map(listed.map(a=>[a.ghsa_id,a]));
 const chosen=candidates.filter(c=>byId.has(c.id)).slice(0,remaining);
 const triage=new Map<string,TriageEntry>();
 for(const t of await readJsonLines<TriageEntry>(d.paths.findingsTriage,{log:d.log}))if(t.outcome==='security')triage.set(t.ref,t);
 const queue=await withStateLock(d.paths.findingsQueue,()=>readJsonLines<{finding?:Finding}>(d.paths.findingsQueue,{positional:true,log:d.log})) as ({finding?:Finding}|undefined)[];
 const judge=chosen.map(r=>{
  const t=r.ref!==null?triage.get(r.ref):undefined;
  const finding=t?.finding??(r.ref!==null?queue[Number(r.ref)-1]?.finding:undefined)??null;
  return {id:r.id,title:r.title,severity:r.severity,created_at:r.created_at,description:byId.get(r.id)?.description??null,ref:r.ref,paths:r.paths,finding,filer_reason:t?.reason??null};
 });
 const open=(await readAdvisoryLedger(d.paths,d.log)).filter(r=>r.state!=='duplicate'&&r.state!=='ended').map(r=>({id:r.id,title:r.title,severity:r.severity,state:r.state,created_at:r.created_at,description:byId.get(r.id)?.description?.slice(0,OPEN_DESCRIPTION_MAX)??null}));
 return {day_limit:DISCLOSURE_CHECKS_PER_DAY,judge,open,running_today:d.runningToday};
}

export type Verdict=
 |{id:string;verdict:'duplicate';of:string;reason:string}
 |{id:string;verdict:'safe';title:string;body:string;class:string;paths:string[];reason:string}
 |{id:string;verdict:'private';severity:string;proposed_fix:string;reason:string};
export interface Counts {judged:number;duplicate:number;safe:number;private:number}
export const summaryOf=(c:Counts)=>`Disclosure check: ${c.judged} judged (${c.duplicate} duplicate, ${c.safe} safe, ${c.private} private).`;

export interface ApplyDeps {
 paths:StatePaths;
 gh:Pick<GitHubClient,'closeDraftSecurityAdvisory'|'listOpenIssuesByAuthor'|'createIssue'>;
 botLogin:string;classes:string[];priorityLabel:string;now:()=>Date;log?:Log;
}
const statusOf=(e:unknown)=>{const s=(e as {status?:unknown})?.status;return typeof s==='number'?s:null;};
const oneCut=(t:string,n:number)=>Array.from(t.replace(/\s+/g,' ').trim()).slice(0,n).join('');
const dropTrackLines=(t:string)=>t.replace(/^\s*Spec:.*$/gm,'').replace(/^\s*Track:.*$/gm,'');
const PATH_CHARS=/^[A-Za-z0-9._@+\-/]+$/;
export const publicMarker=(id:string)=>`<!-- panelator-security-public:${id} -->`;

/** AC-6: why a safe verdict is not usable, or null. */
export function unusableSafe(v:Extract<Verdict,{verdict:'safe'}>,j:JudgeEntry,classes:string[],running:RunningToday):string|null {
 const title=typeof v.title==='string'?v.title.trim():'',body=typeof v.body==='string'?v.body.trim():'';
 if(title.length<1||title.length>200)return 'safe verdict title length';
 if(body.length<1||body.length>20000)return 'safe verdict body length';
 if(!classes.includes(v.class))return 'safe verdict class';
 if(!Array.isArray(v.paths)||v.paths.length===0)return 'safe verdict paths';
 for(const p of v.paths)if(typeof p!=='string'||!PATH_CHARS.test(p)||badPath(p)||!pathCovered(p,running))return 'safe verdict path';
 const hay=(title+'\n'+body).toLowerCase();
 if(j.title.length>=20&&hay.includes(j.title.toLowerCase()))return 'safe verdict copies the advisory title';
 const evidence=typeof j.finding?.evidence==='string'?j.finding.evidence:'';
 for(const line of evidence.split('\n').map(l=>l.trim()))if(line.length>=40&&hay.includes(line.toLowerCase()))return 'safe verdict copies the finding evidence';
 return null;
}

/**
 * AC-4 to AC-8: applies the verdicts. Duplicates first, oldest judged advisory first; then every other advisory of `judge`.
 * Anything unusable or missing is `private`. Returns the counts, which the scheduler's summary is made of.
 */
export async function applyDisclosureResult(d:ApplyDeps,input:Pick<DisclosureInput,'judge'|'open'|'running_today'>,result:{verdicts:unknown[]}):Promise<Counts> {
 const judged=new Map(input.judge.map(j=>[j.id,j])),taken=new Map<string,Verdict>();
 for(const v of result.verdicts as Verdict[]) {
  const id=(v as {id?:unknown})?.id;
  if(typeof id!=='string'||!judged.has(id)||taken.has(id)){d.log?.({kind:'disclosure-verdict-ignored',id:typeof id==='string'?id:null});continue;}
  taken.set(id,v);
 }
 const order=[...input.judge].sort(older),counts:Counts={judged:order.length,duplicate:0,safe:0,private:0};
 const openById=new Map(input.open.map(o=>[o.id,o])),dupOf=new Map<string,string>(),done=new Set<string>();
 const row=(j:JudgeEntry,patch:Partial<AdvisoryRow>):AdvisoryRow=>({id:j.id,ref:j.ref,title:j.title,severity:j.severity,paths:j.paths,created_at:j.created_at,state:'new',at:d.now().toISOString(),by:AGENT_NAME,...patch});
 const write=async(r:AdvisoryRow,afterIssue=false)=>{
  try{if(await appendAdvisoryTransition(d.paths,r,d.log))return true;}catch{/* logged below */}
  d.log?.({kind:'advisory-ledger-unwritten',id:r.id,state:r.state,after_issue:afterIssue});
  return false;
 };
 const makePrivate=async(j:JudgeEntry,why:string,v?:Verdict)=>{
  const pv=v?.verdict==='private'?v:undefined;
  const severity=pv&&(ADVISORY_SEVERITIES as readonly unknown[]).includes(pv.severity)?pv.severity as AdvisorySeverity:j.severity;
  const fix=pv&&typeof pv.proposed_fix==='string'&&pv.proposed_fix.trim()!==''?pv.proposed_fix.trim().slice(0,PROPOSED_FIX_MAX):`none: the disclosure check did not judge it (${why})`;
  counts.private++;
  await write(row(j,{state:'waiting',severity,proposed_fix:fix,reason:oneCut(typeof pv?.reason==='string'?pv.reason:why,500)}));
 };
 // Duplicates first.
 for(const j of order) {
  const v=taken.get(j.id);
  if(v?.verdict!=='duplicate')continue;
  const b=typeof v.of==='string'?openById.get(v.of):undefined;
  let why:string|null=null;
  if(!b||b.id===j.id||older(b,j)>=0)why='duplicate verdict names no older open advisory';
  const target=b?(dupOf.get(b.id)??b.id):'';
  if(why===null) {
   try{await d.gh.closeDraftSecurityAdvisory(j.id);}
   catch(e){d.log?.({kind:'advisory-close-failed',id:j.id,status:statusOf(e)});why='the duplicate draft could not be closed';}
  }
  if(why!==null){await makePrivate(j,why);done.add(j.id);continue;}
  dupOf.set(j.id,target);done.add(j.id);counts.duplicate++;
  await write(row(j,{state:'duplicate',duplicate_of:target}));
 }
 for(const j of order) {
  if(done.has(j.id))continue;
  const v=taken.get(j.id);
  if(!v){await makePrivate(j,'no verdict');continue;}
  if(v.verdict==='private'){await makePrivate(j,'judged private',v);continue;}
  if(v.verdict!=='safe'){await makePrivate(j,'unusable verdict');continue;}
  const bad=unusableSafe(v,j,d.classes,input.running_today);
  if(bad!==null){await makePrivate(j,bad);continue;}
  const marker=publicMarker(j.id);
  let number:number;
  try {
   const existing=(await d.gh.listOpenIssuesByAuthor(d.botLogin)).find(i=>i.body.includes(marker));
   if(existing)number=existing.number;
   else {
    const title=neutraliseMarkers(v.title.trim());
    const body=neutraliseMarkers(dropTrackLines(v.body.trim()))+`\n\nAffected paths: ${v.paths.join(', ')}\nSecurity advisory: ${j.id}. An independent check judged it safe to disclose; this issue describes the change to make.\n\n${marker}`;
    number=await createIssueRecorded(d.gh,d.paths,{title,body,labels:[v.class,'validated',d.priorityLabel],by:d.botLogin,class:v.class,marker});
   }
  } catch(e) {
   d.log?.({kind:'advisory-issue-failed',id:j.id,status:statusOf(e)});
   await makePrivate(j,'the public issue could not be filed');continue;
  }
  counts.safe++;
  await write(row(j,{state:'public',issue:number,paths:v.paths,reason:oneCut(typeof v.reason==='string'?v.reason:'safe',500)}),true);
 }
 return counts;
}

/** AC-9: every advisory of the failed run's `judge` whose row is still `new` becomes `waiting`. Returns how many. */
export async function applyFailedDisclosure(d:Pick<ApplyDeps,'paths'|'now'|'log'>,judgeIds:string[],reason:string):Promise<number> {
 const rows=new Map((await readAdvisoryLedger(d.paths,d.log)).map(r=>[r.id,r]));
 const why=`the disclosure check failed: ${oneCut(reason,200)}`;
 let n=0;
 for(const id of judgeIds) {
  const r=rows.get(id);
  if(!r||r.state!=='new')continue;
  try{if(await appendAdvisoryTransition(d.paths,{...r,state:'waiting',at:d.now().toISOString(),by:AGENT_NAME,proposed_fix:`none: the disclosure check did not judge it (${why})`,reason:why},d.log))n++;}
  catch{d.log?.({kind:'advisory-ledger-unwritten',id,state:'waiting',after_issue:false});}
 }
 return n;
}
