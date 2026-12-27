import {writeFile,rename,readdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import type {StatePaths} from '../state/paths.ts';
import {readJsonFile,StateFileError} from '../state/json-file.ts';
import type {StandingDefinition} from '../types.ts';
import {withStateLock,type ParameterStore} from '../parameters/store.ts';
import {validate} from '../schema/validate.ts';
import {parseDuration} from './registry.ts';
export interface StandingEvent {event:string; payload:unknown; at:string}
export interface AgentState {
 last_run:{at:string;run_id:string;outcome:string}|null; next_run:string|null;
 pending_events:StandingEvent[]; paused:boolean; paused_by:string|null; failures:number;
 summary?:string; removed_at?:string;
 /** Spec 181 AC-7: the runs in a row that ended failed (absent reads 0). `failures` is only the retry owed. */
 failed_runs?:number;
 running?:{run_id:string;started_at:string};
 /** Spec 013 AC-7: not started again before this instant (a quota limit or a deferral). */
 postponed_until?:string;
 /** Spec 534 AC-3: `postponed_until` was set by a quota limit (not a plan deferral or an outage backoff); the tick follows the book for it. */
 limit_wait?:boolean;
 /** Spec 028 AC-6: a reflection's period start and plan key, fixed before its first attempt so every retry reuses them. */
 reflection?:{period_from:string;plan_key:string};
 /**
  * Spec 045 AC-2, AC-5, AC-6: the consecutive transient failures (a network outage) of this agent. The wait lives in
  * `postponed_until`; none of these attempts counts in `failures` until the outage passes its ceiling.
  */
 outage?:{since:string;count:number;last:string;alarmed:boolean;past_ceiling?:{since:string;failures:number};ceiling?:boolean};
}
/** The routine events: only these wait for the debounce; anything else may need an answer now (spec 025 AC-12, AC-13). */
export const DEBOUNCED_EVENTS:readonly string[]=['finding_queued'];
/**
 * Whether the pending events make an agent due. A debounced event waits until `debounceMs` after the last run ended,
 * and stays pending meanwhile. An agent that has not run yet, or owes the retry after a first failure, does not wait.
 */
export function eventsWake(state:AgentState,nowMs:number,debounceMs:number,minEvents=1,minIntervalMs?:number):boolean {
 if(!state.pending_events.length)return false;
 // Spec 239 AC-2: an agent's own minimum interval holds every event wake (urgent ones too), except the first-failure retry.
 if(minIntervalMs!==undefined&&state.last_run&&state.failures!==1&&nowMs-Date.parse(state.last_run.at)<minIntervalMs)return false;
 // Spec 028 AC-4: a batch trigger waits for `minEvents`; the retry owed after a first failure runs with whatever is pending.
 if(state.failures===0&&state.pending_events.length<minEvents)return false;
 if(state.failures>0||!state.last_run||state.pending_events.some(e=>!DEBOUNCED_EVENTS.includes(e.event)))return true;
 return nowMs-Date.parse(state.last_run.at)>=debounceMs;
}
/**
 * Spec 385 AC-2 to AC-4: whether the agent's own state allows a backlog wake, before any file is read. The owed retry
 * (`failures` 1) is due whatever `last_run` holds; a retry that failed too (`failures` 0, outcome not ok) is not repeated.
 */
export function backlogWakePossible(state:AgentState,nowMs:number,minIntervalMs?:number):boolean {
 if(state.failures>1||state.failures<0)return false;
 if(state.failures===1)return true;
 if(minIntervalMs!==undefined&&state.last_run&&nowMs-Date.parse(state.last_run.at)<minIntervalMs)return false;
 return !state.last_run||state.last_run.outcome==='ok';
}
/** Spec 385 AC-2, AC-4, AC-5: the backlog (`filerBacklog`) is at the threshold and the last run did not settle nothing. */
export function backlogWake(state:AgentState,backlog:{count:number;newest_at:string|null},threshold:number,triage:readonly {ref:string;run_id:string}[],nowMs:number,minIntervalMs?:number):boolean {
 if(!Number.isFinite(threshold)||threshold<=0||backlog.count<threshold)return false;
 if(!backlogWakePossible(state,nowMs,minIntervalMs))return false;
 if(state.failures===1||!state.last_run)return true;
 const run=state.last_run;
 if(triage.some(t=>t.run_id===run.run_id&&/^\d+$/.test(t.ref)))return true;
 return backlog.newest_at!==null&&Date.parse(backlog.newest_at)>Date.parse(run.at);
}
/**
 * The stage units a recorded run may be running as. A repair turn whose session cannot be resumed continues as
 * `<id>-fresh` in the runner, with no state write between them (spec 025 AC-6).
 */
export const runningUnits=(runId:string):string[]=>runId.endsWith('-repair')?[`panelator-stage-${runId}`,`panelator-stage-${runId}-fresh`]:[`panelator-stage-${runId}`];
export async function updateAgentState(paths:StatePaths,name:string,fn:(state:AgentState)=>AgentState):Promise<void> {
 if(!/^[a-z][a-z0-9-]*$/.test(name))throw new Error('invalid agent name');
 await withStateLock(join(paths.agents,`${name}.json`),async()=>{
  const s=await readAgentState(paths,name);if(!s)throw new Error(`unknown agent ${name}`);
  await writeUnlocked(paths,name,fn(s));
 });
}
export async function readAgentState(paths:StatePaths,name:string):Promise<AgentState|null> {
 if(!/^[a-z][a-z0-9-]*$/.test(name))throw new Error('invalid agent name');
 return readJsonFile<AgentState>(join(paths.agents,`${name}.json`));
}
export async function writeAgentState(paths:StatePaths,name:string,state:AgentState):Promise<void> {
 if(!/^[a-z][a-z0-9-]*$/.test(name))throw new Error('invalid agent name');
 await withStateLock(join(paths.agents,`${name}.json`),()=>writeUnlocked(paths,name,state));
}
/**
 * Spec 337: a change of an agent's schedule from `oldDuration` to `newDuration` moves `next_run` to the earlier of
 * itself and the new candidate. A missing or unreadable state is left alone (AC-6).
 */
export async function applyScheduleChange(paths:StatePaths,name:string,oldDuration:string,newDuration:string,now:Date,skipNull=false):Promise<void> {
 if(!/^[a-z][a-z0-9-]*$/.test(name))throw new Error('invalid agent name');
 await withStateLock(join(paths.agents,`${name}.json`),async()=>{
  const state=await scanState(paths,name,()=>{});
  if(!state||(skipNull&&state.next_run===null))return;
  const length=parseDuration(newDuration);
  let candidate:number;
  if(state.last_run)candidate=Date.parse(state.last_run.at)+length;
  else if(length<=parseDuration(oldDuration))candidate=now.getTime();
  else return;
  if(state.next_run!==null&&Date.parse(state.next_run)<=candidate)return;
  await writeUnlocked(paths,name,{...state,next_run:new Date(candidate).toISOString()});
 });
}
async function writeUnlocked(paths:StatePaths,name:string,state:AgentState):Promise<void> {
 const v=validate('agent-state',state);if(!v.ok)throw new Error(`invalid agent state ${name}: ${v.errors.join('; ')}`);
 const p=join(paths.agents,`${name}.json`);await writeFile(p+'.tmp',JSON.stringify(state,null,2));await rename(p+'.tmp',p);
}
/** Spec 178: given to a scan, an unreadable agent state skips its agent and is handed here; without it the scan throws. */
export type OnUnreadable=(agent:string,error:StateFileError)=>void;
/** One agent's state for a scan; `undefined` is an unreadable file the handler took. */
async function scanState(paths:StatePaths,name:string,onUnreadable?:OnUnreadable):Promise<AgentState|null|undefined> {
 try{return await readAgentState(paths,name);}catch(e){
  if(!onUnreadable||!(e instanceof StateFileError))throw e;
  onUnreadable(name,e);return undefined;
 }
}
export async function listAgentStates(paths:StatePaths,onUnreadable?:OnUnreadable):Promise<Record<string,AgentState>> {
 const out:Record<string,AgentState>={};
 for(const f of await readdir(paths.agents)) if(f.endsWith('.json')) {
  const state=await scanState(paths,f.slice(0,-5),onUnreadable);
  if(state!==undefined)out[f.slice(0,-5)]=state!;
 }
 return out;
}
export async function initializeAgents(paths:StatePaths,registry:Record<string,StandingDefinition>,parameters:ParameterStore,now:Date,onUnreadable?:OnUnreadable):Promise<void> {
 const followed=await parameters.initialize();
 for(const f of followed) {
  const m=/^schedule\.(.+)$/.exec(f.name);
  if(m&&Object.hasOwn(registry,m[1]!)&&typeof f.old==='string'&&typeof f.new==='string')await applyScheduleChange(paths,m[1]!,f.old,f.new,now,true);
 }
 for(const def of Object.values(registry)) {
  const prev=await scanState(paths,def.name,onUnreadable);
  if(prev===undefined)continue;
  if(prev) {
   const gain=def.trigger.schedule&&prev.next_run===null?new Date(now.getTime()+parseDuration(String((await parameters.read(`schedule.${def.name}`)).value))).toISOString():null;
   if(prev.removed_at||gain)await updateAgentState(paths,def.name,s=>{
    const n={...s};delete n.removed_at;
    if(gain&&n.next_run===null)n.next_run=gain;
    return n;
   });
   continue;
  }
  const next=def.trigger.schedule?new Date(now.getTime()+parseDuration(String((await parameters.read(`schedule.${def.name}`)).value))).toISOString():null;
  await writeAgentState(paths,def.name,{last_run:null,next_run:next,pending_events:[],paused:false,paused_by:null,failures:0});
 }
 await pruneRemovedAgents(paths,registry,parameters,now,onUnreadable);
}
export async function pruneRemovedAgents(paths:StatePaths,registry:Record<string,StandingDefinition>,parameters:ParameterStore,now:Date,onUnreadable?:OnUnreadable):Promise<void> {
 for(const [name,state] of Object.entries(await listAgentStates(paths,onUnreadable)))if(!registry[name]) {
  if(!state.removed_at)await writeAgentState(paths,name,{...state,removed_at:now.toISOString()});
  else if(now.getTime()-Date.parse(state.removed_at)>30*86400000){await unlink(join(paths.agents,`${name}.json`)); await parameters.prune(`schedule.${name}`);}
 }
}
