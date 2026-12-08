import type {StatePaths} from '../state/paths.ts';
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
/** Spec 162 AC-3: the `started` lines by how the previous process ended; only `unclean` ones are a finding. */
function countRestarts(log:{kind?:unknown;previous?:unknown}[]) {
 const restarts={unclean:0,self_update:0,other:0};
 for(const r of log)if(r.kind==='started')restarts[r.previous==='unclean'?'unclean':r.previous==='restart'?'self_update':'other']++;
 return restarts;
}
export async function buildInfraHealthInput(d:{paths:StatePaths;freeSpace?:(path:string)=>Promise<FreeSpace>;log?:(rec:Record<string,unknown>)=>void;aws?:AwsContext},events:StandingEvent[],since:string|null,now:Date) {
 const read=d.freeSpace??statfsFreeSpace;
 const free_space:{path:string;free_bytes:number|null;free_inodes:number|null;error?:string}[]=[];
 for(const path of checkedPaths(d.paths,null)) {
  try{const f=await read(path);free_space.push({path,free_bytes:f.bytes,free_inodes:f.inodes});}
  catch(e){free_space.push({path,free_bytes:null,free_inodes:null,error:(e as Error).message});}
 }
 const day=now.getTime()-DAY_MS,week=now.getTime()-7*DAY_MS;
 const skipped_lines:SkippedLines[]=[],onSkipped=(r:SkippedLines)=>{skipped_lines.push(r);};
 // Read from the tail: the service log is large and in time order (spec 103 AC-6).
 const service_log=(await readRecentJsonLines<{at:string;kind?:unknown;previous?:unknown}>(d.paths.serviceLog,new Date(day).toISOString(),{log:d.log,onSkipped})).filter(r=>LOG_KINDS(r.kind));
 const actions=(await readJsonLines<LogEntry>(d.paths.actionsLog,{log:d.log,onSkipped})).filter(r=>Date.parse(r.at)>=week);
 const unreadable_files:UnreadableFile[]=[],report=reporter(unreadable_files,d.log),tryRead=tolerant(report);
 return {since,events,disk_sweep:await tryRead(()=>readDiskSweep(d.paths),null),free_space,agents:await listAgentStates(d.paths,(_agent,e)=>report(e)),service_log,restarts:countRestarts(service_log),actions,aws:await awsInput(d.aws,tryRead),skipped_lines,unreadable_files};
}
