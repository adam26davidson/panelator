import {readFile} from 'node:fs/promises';
import type {StatePaths} from '../state/paths.ts';
import {openIndex} from '../events/index.ts';
import {readTickGaps,type TickGaps} from '../events/tick-gaps.ts';
import {StateFileError} from '../state/json-file.ts';
import {readJsonLines,readRecentJsonLines,type SkippedLines} from '../state/jsonl.ts';
import type {LogEntry} from '../actions/log.ts';
import {checkedPaths,statfsFreeSpace,type FreeSpace} from '../runner/host-space.ts';
import {readDiskSweep} from '../service/sweep.ts';
import {listAgentStates,type StandingEvent} from './state.ts';
import type {AwsContext} from '../aws/context.ts';
import {readCap} from '../aws/context.ts';
import {ensureOn} from '../aws/identity.ts';
import {readCost,readLedger,type AwsCost} from '../aws/book.ts';
export interface InfraAwsInput {on:boolean;off_reason?:string;cap_usd:number;cost:AwsCost|null;reservations:{id:string;what:string;expected_monthly_usd:number;by:string;at:string;scale?:unknown}[]}
export interface UnreadableFile {file:string;error:string}
type Tolerant=<T>(read:()=>Promise<T>,missing:T)=>Promise<T>;
const reporter=(found:UnreadableFile[],log?:(rec:Record<string,unknown>)=>void)=>(e:StateFileError):void=>{
 const entry={file:e.file,error:e.message};
 found.push(entry);log?.({kind:'state-file-unreadable',...entry});
};
/** Spec 132 AC-3: an unreadable state file reads as a missing one and is reported; any other error is thrown. */
const tolerant=(report:(e:StateFileError)=>void):Tolerant=>async(read,missing)=>{
 try{return await read();}catch(e){
  if(!(e instanceof StateFileError))throw e;
  report(e);
  return missing;
 }
};
/** Spec 068 AC-8: what infra health sees of the AWS account. With no block nothing is called. */
async function awsInput(aws:AwsContext|undefined,tryRead:Tolerant):Promise<InfraAwsInput> {
 if(!aws?.config)return {on:false,off_reason:'no aws block',cap_usd:aws?await readCap(aws):0,cost:null,reservations:[]};
 if(aws.state.identityAt===null)await ensureOn(aws);
 const on=aws.state.on===true;
 const open=(await tryRead(()=>readLedger(aws.paths),{reservations:[]})).reservations.filter(r=>r.released_at===null);
 return {on,...(on||!aws.state.reason?{}:{off_reason:aws.state.reason}),cap_usd:await readCap(aws),cost:await tryRead(()=>readCost(aws.paths),null),
  reservations:open.map(r=>({id:r.id,what:r.what,expected_monthly_usd:r.expected_monthly_usd,by:r.by,at:r.at,...(r.scale?{scale:r.scale}:{})}))};
}
const DAY_MS=86400000;
/** Spec 064 AC-5, spec 162 AC-3, spec 164 AC-6: the service log lines the agent reads. */
const LOG_KINDS=(kind:unknown)=>typeof kind==='string'&&(['tick','started','stopped','resumed','tick-overran'].includes(kind)||kind.startsWith('disk-sweep')||kind==='jsonl-skipped-lines'||kind==='state-file-unreadable');
/** Spec 181 AC-1 to AC-3: the caps that bound the service log's part of the input, whatever the tick rate. */
const GROUP_MAX=20,GROUP_HEAD=5,LINE_MAX_BYTES=2048,GAP_FACTOR=2,ERRORS_MAX=20,ERROR_TEXT_MAX=300;
/** Spec 323 AC-7: the two lines that carry a disk measurement are longer than other lines when their lists are full. */
const SWEEP_LINE_MAX_BYTES=8192;
type LogLine={at:string;kind?:unknown;previous?:unknown;errors?:unknown};
export interface ServiceLogLine {at:string;kind?:unknown;previous?:unknown;errors?:unknown;kept?:string[];gap_ms?:number;cut?:{bytes:number;head:string}}
export interface TickSummary {
 count:number;with_errors:number;first_at:string|null;last_at:string|null;gap_threshold_ms:number;
 hours:{hour:string;ticks:number;with_errors:number;max_gap_ms:number}[];
 errors:{error:string;ticks:number;first_at:string;last_at:string}[];errors_other:number;
}
/** Spec 181 AC-2 as amended by spec 323 AC-7: a line over its kind's size limit keeps its envelope and the head of its JSON. */
function bounded(line:LogLine,added:{kept?:string[];gap_ms?:number}):ServiceLogLine {
 const json=JSON.stringify(line),bytes=Buffer.byteLength(json);
 const max=line.kind==='disk-sweep-holders'||line.kind==='disk-sweep-alarm'?SWEEP_LINE_MAX_BYTES:LINE_MAX_BYTES;
 return bytes<=max?{...line,...added}:{at:line.at,kind:line.kind,...added,cut:{bytes,head:json.slice(0,max)}};
}
/**
 * Spec 181 AC-1 to AC-3: every line that is not a tick and the ticks that say something, each group capped, with the
 * whole window's ticks counted per hour and per distinct error. `window` is in the log's (time) order.
 */
function summariseLog(window:LogLine[],pollIntervalS:number) {
 const threshold=GAP_FACTOR*pollIntervalS*1000;
 const beforeStart=new Set<LogLine>(),ticks:LogLine[]=[];
 for(const r of window) {
  if(r.kind==='tick')ticks.push(r);
  else if(r.kind==='started'&&ticks.length)beforeStart.add(ticks[ticks.length-1]!);
 }
 const hours=new Map<string,TickSummary['hours'][number]>(),errors=new Map<string,TickSummary['errors'][number]>();
 const groups=new Map<string,{index:number;gap:number}[]>(),selected=new Map<number,{kept?:string[];gap_ms?:number}>();
 let previous:number|null=null,tick=0,with_errors=0;
 window.forEach((r,index)=>{
  const added:{kept?:string[];gap_ms?:number}={};
  let group=String(r.kind),gap=0;
  if(r.kind==='tick') {
   const at=Date.parse(r.at),texts=Array.isArray(r.errors)?r.errors:[],failed=texts.length>0;
   gap=previous===null?0:at-previous;previous=at;
   const hour=new Date(at).toISOString().slice(0,13);
   const h=hours.get(hour)??{hour,ticks:0,with_errors:0,max_gap_ms:0};
   h.ticks++;h.max_gap_ms=Math.max(h.max_gap_ms,gap);hours.set(hour,h);
   if(failed){with_errors++;h.with_errors++;}
   for(const error of new Set(texts.map(t=>(typeof t==='string'?t:JSON.stringify(t)).slice(0,ERROR_TEXT_MAX)))) {
    const e=errors.get(error)??{error,ticks:0,first_at:r.at,last_at:r.at};
    e.ticks++;e.last_at=r.at;errors.set(error,e);
   }
   const first=tick===0,last=tick===ticks.length-1;tick++;
   const reasons=[beforeStart.has(r)&&'before-start',gap>threshold&&'gap',failed&&'errors'].filter((x):x is string=>!!x);
   added.kept=[...(first?['first']:[]),...(last?['last']:[]),...reasons];
   if(!added.kept.length)return;
   if(gap>threshold)added.gap_ms=gap;
   // The first and last ticks are in no group: they always stay.
   if(first||last){selected.set(index,added);return;}
   group=`tick:${reasons[0]}`;
  }
  selected.set(index,added);
  const members=groups.get(group)??[];members.push({index,gap});groups.set(group,members);
 });
 const omitted:Record<string,number>={};
 for(const [group,members] of groups) {
  if(members.length<=GROUP_MAX)continue;
  // The longest silences are the ones a reader needs; every other group keeps how it began and how it ends.
  const out=group==='tick:gap'?[...members].sort((a,b)=>b.gap-a.gap).slice(GROUP_MAX):members.slice(GROUP_HEAD,members.length-(GROUP_MAX-GROUP_HEAD));
  for(const m of out)selected.delete(m.index);
  omitted[group]=out.length;
 }
 const service_log=window.flatMap((r,index)=>{const added=selected.get(index);return added?[bounded(r,added)]:[];});
 const byCount=[...errors.values()].sort((a,b)=>b.ticks-a.ticks);
 const summary:TickSummary={count:ticks.length,with_errors,first_at:ticks[0]?.at??null,last_at:ticks[ticks.length-1]?.at??null,gap_threshold_ms:threshold,
  hours:[...hours.values()].sort((a,b)=>a.hour.localeCompare(b.hour)),errors:byCount.slice(0,ERRORS_MAX),errors_other:Math.max(0,byCount.length-ERRORS_MAX)};
 return {service_log,service_log_summary:{ticks:summary,omitted}};
}
/** Spec 162 AC-3: the `started` lines by how the previous process ended; only `unclean` ones are a finding. */
function countRestarts(log:{kind?:unknown;previous?:unknown}[]) {
 const restarts={unclean:0,self_update:0,other:0};
 for(const r of log)if(r.kind==='started')restarts[r.previous==='unclean'?'unclean':r.previous==='restart'?'self_update':'other']++;
 return restarts;
}
/** Spec 342 AC-8: the last 24 hours' tick gaps and idle windows; both null when the event index cannot be read. */
async function gapsInput(paths:StatePaths,now:Date,log?:(rec:Record<string,unknown>)=>void):Promise<{[K in keyof TickGaps]:TickGaps[K]|null}> {
 try{
  const db=openIndex(paths,{readOnly:true,...(log?{log}:{})});
  try{return await readTickGaps(paths,db,{from:new Date(now.getTime()-DAY_MS).toISOString(),to:now.toISOString()});}
  finally{db.close();}
 }catch(e){
  log?.({kind:'error',error:`tick gaps: ${(e as Error).message}`});
  return {tick_gaps:null,idle_windows:null};
 }
}
export interface MainChecks {sha:string;checks:Record<string,string>}
/** Spec 366 AC-4: the watcher's last reading of main's checks; null when the file is absent, unreadable or has no `$sha`. */
async function mainChecksInput(paths:StatePaths):Promise<MainChecks|null> {
 try{
  const raw:unknown=JSON.parse(await readFile(paths.mainChecks,'utf8'));
  if(raw===null||typeof raw!=='object'||Array.isArray(raw))return null;
  const {$sha:sha,...rest}=raw as Record<string,unknown>;
  if(typeof sha!=='string')return null;
  const checks:Record<string,string>={};
  for(const [k,v] of Object.entries(rest))if(v==='failed'||v==='passing'||v==='pending')checks[k]=v;
  return {sha,checks};
 }catch{return null;}
}
export async function buildInfraHealthInput(d:{paths:StatePaths;pollIntervalS:number;freeSpace?:(path:string)=>Promise<FreeSpace>;log?:(rec:Record<string,unknown>)=>void;aws?:AwsContext},events:StandingEvent[],since:string|null,now:Date) {
 const read=d.freeSpace??statfsFreeSpace;
 const free_space:{path:string;free_bytes:number|null;free_inodes:number|null;error?:string}[]=[];
 for(const path of checkedPaths(d.paths,null)) {
  try{const f=await read(path);free_space.push({path,free_bytes:f.bytes,free_inodes:f.inodes});}
  catch(e){free_space.push({path,free_bytes:null,free_inodes:null,error:(e as Error).message});}
 }
 const day=now.getTime()-DAY_MS,week=now.getTime()-7*DAY_MS;
 const skipped_lines:SkippedLines[]=[],onSkipped=(r:SkippedLines)=>{skipped_lines.push(r);};
 // Read from the tail: the service log is large and in time order (spec 103 AC-6).
 const window=(await readRecentJsonLines<LogLine>(d.paths.serviceLog,new Date(day).toISOString(),{log:d.log,onSkipped})).filter(r=>LOG_KINDS(r.kind));
 const actions=(await readJsonLines<LogEntry>(d.paths.actionsLog,{log:d.log,onSkipped})).filter(r=>Date.parse(r.at)>=week);
 const unreadable_files:UnreadableFile[]=[],report=reporter(unreadable_files,d.log),tryRead=tolerant(report);
 return {since,events,disk_sweep:await tryRead(()=>readDiskSweep(d.paths),null),free_space,agents:await listAgentStates(d.paths,(_agent,e)=>report(e)),...summariseLog(window,d.pollIntervalS),restarts:countRestarts(window),actions,aws:await awsInput(d.aws,tryRead),skipped_lines,unreadable_files,main_checks:await mainChecksInput(d.paths),...await gapsInput(d.paths,now,d.log)};
}
