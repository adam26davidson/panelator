import {appendFile,mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {readJsonLines} from '../state/jsonl.ts';
import {withStateLock} from '../parameters/store.ts';
import type {StatePaths} from '../state/paths.ts';
import type {GitHubClient} from '../github/client.ts';
import type {Finding} from '../types.ts';
import type {TriageEntry} from './input.ts';

/** Spec 549 AC-1: the eight states of the design's section 3 table, in its order. */
export const ADVISORY_STATES=['new','duplicate','public','waiting','private','landing','merged','ended'] as const;
export type AdvisoryState=typeof ADVISORY_STATES[number];
export const ADVISORY_SEVERITIES=['low','medium','high','critical'] as const;
export type AdvisorySeverity=typeof ADVISORY_SEVERITIES[number];
export interface AdvisoryRow {id:string;ref:string|null;title:string;severity:AdvisorySeverity;paths:string[];created_at:string;state:AdvisoryState;at:string;by:'filer'|'backfill'|'disclosure-check'|'fix-follow'|'private-chain';private_issue?:number;pr?:number;merged_at?:string;end?:'closed'|'published'|'outside';duplicate_of?:string;issue?:number;proposed_fix?:string;reason?:string}
type Log=((rec:Record<string,unknown>)=>void)|undefined;

const isTime=(v:unknown)=>typeof v==='string'&&!Number.isNaN(Date.parse(v));
/** The row's shape (AC-1); anything else is a skipped line. */
export function isAdvisoryRow(v:unknown):v is AdvisoryRow {
 if(v===null||typeof v!=='object'||Array.isArray(v))return false;
 const r=v as Record<string,unknown>;
 return typeof r.id==='string'&&r.id!==''&&(r.ref===null||typeof r.ref==='string')&&typeof r.title==='string'
  &&(ADVISORY_SEVERITIES as readonly unknown[]).includes(r.severity)&&Array.isArray(r.paths)&&r.paths.every(p=>typeof p==='string')
  &&isTime(r.created_at)&&isTime(r.at)&&(ADVISORY_STATES as readonly unknown[]).includes(r.state)&&(r.by==='filer'||r.by==='backfill'||r.by==='disclosure-check'||r.by==='fix-follow'||r.by==='private-chain')
  &&(r.private_issue===undefined||(Number.isInteger(r.private_issue)&&(r.private_issue as number)>0))
  &&(r.pr===undefined||(Number.isInteger(r.pr)&&(r.pr as number)>0))&&(r.merged_at===undefined||isTime(r.merged_at))&&(r.end===undefined||r.end==='closed'||r.end==='published'||r.end==='outside')
  &&(r.duplicate_of===undefined||(typeof r.duplicate_of==='string'&&r.duplicate_of!==''))&&(r.issue===undefined||(Number.isInteger(r.issue)&&(r.issue as number)>0))
  &&(r.proposed_fix===undefined||typeof r.proposed_fix==='string')&&(r.reason===undefined||typeof r.reason==='string');
}

/** AC-1: the paths of a finding's `where`: split at commas and semicolons, a trailing `:<line>` or `:<line>-<line>` dropped, repeats removed. */
export function pathsOfWhere(where:unknown):string[] {
 if(typeof where!=='string')return [];
 const out:string[]=[];
 for(const part of where.split(/[,;]/)) {
  const p=part.trim().replace(/:\d+(?:-\d+)?$/,'').trim();
  if(p&&!out.includes(p))out.push(p);
 }
 return out;
}
export const pathsOfFinding=(f:Finding|undefined|null):string[]=>pathsOfWhere((f as {where?:unknown}|undefined|null)?.where);

/**
 * AC-1: the current row of each id (its last valid line), in the order the ids first appear. A line that does not parse or has
 * not the shape is skipped and logged with its number alone. A missing file is an empty ledger; any other read failure throws.
 */
export async function readAdvisoryLedger(paths:StatePaths,log?:Log):Promise<AdvisoryRow[]> {
 const lines=await readJsonLines<unknown>(paths.advisoryLedger,{positional:true});
 const current=new Map<string,AdvisoryRow>();
 lines.forEach((v,i)=>{
  if(!isAdvisoryRow(v)){log?.({kind:'advisory-ledger-line-skipped',line:i+1});return;}
  current.set(v.id,v);
 });
 return [...current.values()];
}

/** Spec 552 AC-3: every valid line, in file order (the history the day's count reads; `readAdvisoryLedger` keeps the last of each id). */
export async function readAdvisoryHistory(paths:StatePaths,log?:Log):Promise<AdvisoryRow[]> {
 const lines=await readJsonLines<unknown>(paths.advisoryLedger,{positional:true});
 const out:AdvisoryRow[]=[];
 lines.forEach((v,i)=>{if(isAdvisoryRow(v))out.push(v);else log?.({kind:'advisory-ledger-line-skipped',line:i+1});});
 return out;
}

/**
 * Spec 552 AC-8, spec 555 AC-1: appends `row` only while the id's current row is in a state of `from` (`new` when not given), under the ledger's lock. Returns whether
 * it was written. Never rewrites a line.
 */
export async function appendAdvisoryTransition(paths:StatePaths,row:AdvisoryRow,log?:Log,from:readonly AdvisoryState[]=['new']):Promise<boolean> {
 return withStateLock(paths.advisoryLedger,async()=>{
  const cur=(await readAdvisoryLedger(paths,log)).find(r=>r.id===row.id);
  if(!cur||!from.includes(cur.state))return false;
  await mkdir(dirname(paths.advisoryLedger),{recursive:true});
  await appendFile(paths.advisoryLedger,JSON.stringify(row)+'\n');
  return true;
 });
}

/**
 * Appends each row whose id the ledger does not hold yet, under one lock, so overlapping writers cannot add a second first
 * row or hide a later state. Returns the rows written. Never rewrites a line (AC-1).
 */
export async function appendAdvisoryRows(paths:StatePaths,rows:AdvisoryRow[],log?:Log):Promise<AdvisoryRow[]> {
 if(rows.length===0)return [];
 return withStateLock(paths.advisoryLedger,async()=>{
  const have=new Set((await readAdvisoryLedger(paths,log)).map(r=>r.id)),fresh:AdvisoryRow[]=[];
  for(const r of rows){if(!have.has(r.id)){have.add(r.id);fresh.push(r);}}
  if(fresh.length){await mkdir(dirname(paths.advisoryLedger),{recursive:true});await appendFile(paths.advisoryLedger,fresh.map(r=>JSON.stringify(r)+'\n').join(''));}
  return fresh;
 });
}
export const appendAdvisoryRow=async(paths:StatePaths,row:AdvisoryRow,log?:Log):Promise<boolean>=>(await appendAdvisoryRows(paths,[row],log)).length>0;

const MARKER=/<!-- panelator-security-finding:(.+?) -->/;
const severityOf=(s:unknown):AdvisorySeverity=>(ADVISORY_SEVERITIES as readonly unknown[]).includes(s)?s as AdvisorySeverity:'high';

export interface BackfillDeps {paths:StatePaths;gh:Pick<GitHubClient,'listDraftSecurityAdvisories'>;now:()=>Date;log?:Log}
/**
 * AC-4: a row, state `new` and `by: "backfill"`, for every draft advisory with none. Returns the ids GitHub lists as drafts, or
 * null when the listing failed (nothing is then known about which are drafts). A failed listing logs its status alone.
 */
export async function backfillAdvisories(d:BackfillDeps):Promise<{drafts:Set<string>|null;added:number}> {
 let listed;
 try{listed=await d.gh.listDraftSecurityAdvisories();}
 catch(e){
  const status=(e as {status?:unknown})?.status;
  d.log?.({kind:'advisory-backfill-failed',status:typeof status==='number'?status:null});
  return {drafts:null,added:0};
 }
 const drafts=new Set(listed.map(a=>a.ghsa_id));
 const have=new Set((await readAdvisoryLedger(d.paths,d.log)).map(r=>r.id));
 const missing=listed.filter((a,i)=>!have.has(a.ghsa_id)&&listed.findIndex(b=>b.ghsa_id===a.ghsa_id)===i);
 if(missing.length===0)return {drafts,added:0};
 const triage=new Map<string,TriageEntry>();
 for(const t of await readJsonLines<TriageEntry>(d.paths.findingsTriage,{log:d.log}))if(t.advisory)triage.set(t.advisory,t);
 const queue=await withStateLock(d.paths.findingsQueue,()=>readJsonLines<{finding?:Finding}>(d.paths.findingsQueue,{positional:true,log:d.log})) as ({finding?:Finding}|undefined)[];
 const at=d.now().toISOString(),rows:AdvisoryRow[]=[];
 for(const a of missing) {
  const t=triage.get(a.ghsa_id),ref=t?.ref??a.description?.match(MARKER)?.[1]??null;
  const finding=t?.finding??(ref!==null?queue[Number(ref)-1]?.finding:undefined);
  rows.push({id:a.ghsa_id,ref,title:a.summary,severity:severityOf(a.severity),paths:pathsOfFinding(finding),created_at:isTime(a.created_at)?a.created_at!:at,state:'new',at,by:'backfill'});
 }
 const written=await appendAdvisoryRows(d.paths,rows,d.log);
 return {drafts,added:written.length};
}

/** Spec 558 AC-2: the row the private chain writes for an advisory's current row `cur`: identity, proposed fix and creation time kept. */
export type PrivateChainEvent={kind:'private'}|{kind:'abandoned';reason:string}|{kind:'no-change';ground:string};
export function privateChainRow(cur:AdvisoryRow,privateIssue:number,ev:PrivateChainEvent,at:Date):AdvisoryRow {
 const base:AdvisoryRow={id:cur.id,ref:cur.ref,title:cur.title,severity:cur.severity,paths:cur.paths,created_at:cur.created_at,state:'private',at:at.toISOString(),by:'private-chain',private_issue:privateIssue};
 if(cur.proposed_fix!==undefined)base.proposed_fix=cur.proposed_fix;
 if(ev.kind==='abandoned')return {...base,state:'waiting',reason:'abandoned: '+Array.from(ev.reason).slice(0,200).join('')};
 if(ev.kind==='no-change')return {...base,state:'merged',reason:'no change: '+ev.ground};
 return base;
}
const FROM:Record<PrivateChainEvent['kind'],readonly AdvisoryState[]>={private:['waiting'],abandoned:['private','landing'],'no-change':['private']};
/** Spec 558 AC-2: appends the private chain's row for `id` while its current row is in a state the event may follow. Returns whether it was written. */
export async function appendPrivateChainRow(paths:StatePaths,id:string,privateIssue:number,ev:PrivateChainEvent,now:Date,log?:Log):Promise<boolean> {
 return withStateLock(paths.advisoryLedger,async()=>{
  const cur=(await readAdvisoryLedger(paths,log)).find(r=>r.id===id);
  if(!cur||!FROM[ev.kind].includes(cur.state))return false;
  await mkdir(dirname(paths.advisoryLedger),{recursive:true});
  await appendFile(paths.advisoryLedger,JSON.stringify(privateChainRow(cur,privateIssue,ev,now))+'\n');
  return true;
 });
}
