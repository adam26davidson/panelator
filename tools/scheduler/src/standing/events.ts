import {readFile,writeFile,rename} from 'node:fs/promises';
import type {StatePaths} from '../state/paths.ts';
import type {StandingDefinition} from '../types.ts';
import type {GitHubClient} from '../github/client.ts';
import {recordChecks} from '../events/ci.ts';
import {updateAgentState} from './state.ts';
import {StateFileError} from '../state/json-file.ts';
export const EVENT_NAMES=['merge','finding_queued','issue_abandoned','maintainer_reply','ci_failure_main','infra_alarm','credential_expiry','capability_answered'] as const;
export async function emit(paths:StatePaths,registry:Record<string,StandingDefinition>,event:string,payload:unknown,now=new Date(),exclude?:string):Promise<void> {
 if(!(EVENT_NAMES as readonly string[]).includes(event))throw new Error(`unknown event ${event}`);
 for(const d of Object.values(registry))if(d.name!==exclude&&d.trigger.events?.includes(event)) {
  // Spec 178 AC-4: an unreadable subscriber loses the event, as everything else in its file; the others still get it.
  try{await updateAgentState(paths,d.name,s=>s.pending_events.some(e=>e.event===event&&JSON.stringify(e.payload)===JSON.stringify(payload))?s:{...s,pending_events:[...s.pending_events,{event,payload,at:now.toISOString()}]});}
  catch(e){if(!(e instanceof StateFileError))throw e;}
 }
}
export function hasSubscriber(registry:Record<string,StandingDefinition>,event:string):boolean {
 return Object.values(registry).some(d=>d.trigger.events?.includes(event));
}
/** The workflow run id in a check run's `details_url` (`…/actions/runs/<run>/job/<job>`), or null. */
export function workflowRunId(url:string|null):number|null {
 const m=url?/\/actions\/runs\/(\d+)(?:\/|$)/.exec(url):null;return m?Number(m[1]):null;
}
export async function watchMainChecks(gh:GitHubClient,paths:StatePaths,registry:Record<string,StandingDefinition>,sha:string,required:string[],now=new Date(),log?:(rec:Record<string,unknown>)=>void):Promise<void> {
 let previous:Record<string,string>={};let text:string|null=null;
 try{text=await readFile(paths.mainChecks,'utf8');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 if(text!==null) {
  // Spec 526: contents that are not a JSON object are no previous state; the rewrite below repairs the file.
  let reason:string|null=null;
  try{const v:unknown=JSON.parse(text);if(typeof v==='object'&&v!==null&&!Array.isArray(v))previous=v as Record<string,string>;else reason=`not a JSON object (${v===null?'null':Array.isArray(v)?'array':typeof v})`;}
  catch(e){reason=(e as Error).message||'not JSON';}
  if(reason!==null)log?.({kind:'state-file-unreadable',file:paths.mainChecks,error:reason});
 }
 const checks=await gh.checks(sha,required);
 await recordChecks(paths,now,{sha},checks);const next:Record<string,string>={$sha:sha};
 for(const r of checks.runs.filter(r=>!required.length||required.includes(r.name))) {
  const failed=checks.failed.some(f=>f.id===r.id);next[r.name]=failed?'failed':r.status==='completed'?'passing':'pending';
  // The payload's run id is the workflow run's (spec 008 AC-4), which `rerun_workflow` takes; `r.id` is the check run's, the job's id, which GitHub's re-run endpoint answers 404. A check without a workflow run in its URL has none.
  if(failed&&(previous.$sha!==sha||previous[r.name]!=='failed'))await emit(paths,registry,'ci_failure_main',{check:r.name,run_id:workflowRunId(r.details_url),sha},now);
 }
 await writeFile(paths.mainChecks+'.tmp',JSON.stringify(next));await rename(paths.mainChecks+'.tmp',paths.mainChecks);
}
