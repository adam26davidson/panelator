import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {GitHubClient} from '../github/client.ts';
import {withStateLock,ParameterLockedError,type ParameterStore} from '../parameters/store.ts';
import type {StatePaths} from '../state/paths.ts';
import {appendFindings} from '../state/findings.ts';
import {readAgentState,writeAgentState,updateAgentState,type AgentState} from '../standing/state.ts';
import {ActionLog,type ActionRequest,type LogEntry,type Inverse,type HeldParts} from './log.ts';
import {isSpaceFailure} from '../runner/host-space.ts';
import {setParameterKind} from './set-parameter.ts';
import {pauseAgentKind} from './pause-agent.ts';
import {resumeAgentKind} from './resume-agent.ts';
import {runAgentKind} from './run-agent.ts';
import {rerunWorkflowKind} from './rerun-workflow.ts';
import {undoKind} from './undo.ts';
import {sweepVolumeKind} from './sweep-volume.ts';
import type {SweepResult} from '../service/sweep.ts';
import {credSetKind} from './cred-set.ts';
import {credCheckKind} from './cred-check.ts';
import {credImportKind} from './cred-import.ts';
import {credRemoveKind} from './cred-remove.ts';
import {renewCredentialKind} from './renew-credential.ts';
import {awsScaleKind} from './aws-scale.ts';
import {boardBackKind} from './board-back.ts';
import {boardBrickedKind} from './board-bricked.ts';
import {firmwarePromoteKind} from './firmware-promote.ts';
import {firmwareDemoteKind} from './firmware-demote.ts';
import type {AwsContext} from '../aws/context.ts';
import type {ShimOptions} from '../credentials/shims.ts';
import type {CredentialStore} from '../credentials/store.ts';
import type {CredentialEntry} from '../credentials/catalogue.ts';
import type {CheckContext,CheckResult} from '../credentials/check.ts';
export interface ActionContext {
 paths:StatePaths; parameters:ParameterStore; log:ActionLog; levels:Record<string,1|2>; gh:Pick<GitHubClient,'rerunWorkflowRun'|'cancelWorkflowRun'>;
 now:()=>Date; actor?:string; reversing?:boolean;
 /** Spec 069 AC-11: the `cred_*` kinds' store and probe context; the secret and the check result travel here, never through `args`. */
 credentials?:{store:CredentialStore;catalogue:Record<string,CredentialEntry>;probe:CheckContext;secret?:()=>Promise<string>;onResult?:(name:string,result:CheckResult)=>void;shim?:ShimOptions;onRenewFailure?:(name:string,reason:string)=>void;timeoutsMs?:{renew?:number;probe?:number};configPaths:{'github-app-key':string;'telegram-bot':string}};
 /** Spec 068 AC-7: the one AwsContext the scheduler builds, for `aws_scale`. */
 aws?:AwsContext;
 /** Spec 070 AC-12: the release edit (the promotion's message is the service's, spec 480); absent while firmware handling is off. */
 firmware?:{gh:Pick<GitHubClient,'setReleasePrerelease'>};
 /** Spec 064: `sweep_volume` needs the repository, the service log, the issues running in this process and a way to report what it removed. */
 repoDir?:string; serviceLog?:(rec:Record<string,unknown>)=>void; activeIssues?:()=>number[]; onSweep?:(r:SweepResult)=>void;
}
export interface ActionKind {
 changesMode:false;
 check(args:Record<string,unknown>,ctx:ActionContext):Promise<string|null>;
 apply(args:Record<string,unknown>,ctx:ActionContext):Promise<{undo:Inverse|null; undoes?:string; reason?:string}>;
}
export const KINDS:Record<string,ActionKind>={set_parameter:setParameterKind,pause_agent:pauseAgentKind,resume_agent:resumeAgentKind,run_agent:runAgentKind,rerun_workflow:rerunWorkflowKind,undo:undoKind,sweep_volume:sweepVolumeKind,cred_set:credSetKind,cred_check:credCheckKind,cred_import:credImportKind,cred_remove:credRemoveKind,renew_credential:renewCredentialKind,aws_scale:awsScaleKind,board_back:boardBackKind,board_bricked:boardBrickedKind,firmware_promote:firmwarePromoteKind,firmware_demote:firmwareDemoteKind};
export function loadActionLevels(path:string):Record<string,1|2> {
 const file=parse(readFileSync(path,'utf8')) as Record<string,{level:1|2;description:string}>;
 if(!file||typeof file!=='object'||Array.isArray(file))throw new Error(`${path}: expected action map`);
 for(const [name,d] of Object.entries(file))if(!d||![1,2].includes(d.level)||typeof d.description!=='string'||!d.description||/[\r\n]/.test(d.description)||Object.keys(d).some(k=>!['level','description'].includes(k)))throw new Error(`${path}: ${name}: invalid action definition`);
 return Object.fromEntries(Object.entries(file).map(([k,v])=>[k,v.level]));
}
export function registryActionsCheck(path:string):string[] {
 const names=Object.keys(loadActionLevels(path));
 for(const name of new Set([...names,...Object.keys(KINDS)]))if(!names.includes(name)||!Object.hasOwn(KINDS,name))throw new Error(`${path}: action ${name} has no matching code/entry`);
 return names;
}
export async function agentState(ctx:ActionContext,args:Record<string,unknown>):Promise<AgentState> {
 if(typeof args.name!=='string')throw new Error('name is required');
 const state=await readAgentState(ctx.paths,args.name); if(!state || state.removed_at)throw new Error(`unknown agent ${args.name}`);return state;
}
export {writeAgentState,updateAgentState};
export function exact(args:Record<string,unknown>,keys:string[]):void {if(Object.keys(args).some(k=>!keys.includes(k)) || keys.some(k=>!Object.hasOwn(args,k)))throw new Error(`args must contain ${keys.join(', ')}`);}
let tail:Promise<unknown>=Promise.resolve();
/** All effects and log rewrites have one writer, including concurrent standing results. */
export function applyAction(ctx:ActionContext,request:ActionRequest,allowed:string[]|'maintainer'):Promise<LogEntry> {
 const work=tail.then(async()=>{
  let entered=false;
  try {return await withStateLock(ctx.log.path+'.operation',()=>{entered=true;return applyUnlocked(ctx,request,allowed);});}
  // Spec 501 AC-1: the operation lock is a write; only `sweep_volume` goes ahead without it, and only when it was never entered.
  catch(e) {if(!entered&&request.kind==='sweep_volume'&&isSpaceFailure(e))return applyUnlocked(ctx,request,allowed);throw e;}
 });tail=work.catch(()=>{});return work;
}
/** Spec 501 AC-3: writes what a full volume held, in the same queue as the actions, so it never overlaps one. */
export function flushHeldActions(log:ActionLog):Promise<void> {
 const work=tail.then(()=>log.flushHeld());tail=work.catch(()=>{});return work;
}
async function applyUnlocked(ctx:ActionContext,request:ActionRequest,allowed:string[]|'maintainer'):Promise<LogEntry> {
 await ctx.log.flushHeld();
 const actionTime=ctx.now();
 const c={...ctx,now:()=>actionTime,actor:allowed==='maintainer'?'maintainer':request.agent};
 // Actor is assigned by the caller, never read from a result's args.
 let reason:string|null=null; const handler=Object.hasOwn(KINDS,request.kind)?KINDS[request.kind]:undefined;
 if(allowed!=='maintainer' && request.agent==='maintainer')reason='reserved agent identity';
 else if(!handler || !Object.hasOwn(ctx.levels,request.kind))reason='unknown action kind';
 else if(allowed!=='maintainer'&&!allowed.includes(request.kind))reason='action not allowed';
 else if(ctx.levels[request.kind]===2)reason='level 2';
 else if(typeof request.why!=='string'||request.why.length<20)reason='why must have at least 20 characters';
 else if(!request.args||typeof request.args!=='object'||Array.isArray(request.args))reason='args must be an object';
 else try {reason=await handler.check(request.args,c);}catch(e){reason=(e as Error).message;}
 let inverse:Inverse|null=null;
 if(!reason) {
  if(request.kind==='set_parameter')inverse={kind:'set_parameter',args:{name:request.args.name,value:(await ctx.parameters.read(String(request.args.name))).value}};
  if(request.kind==='pause_agent'||request.kind==='resume_agent')inverse={kind:request.kind==='pause_agent'?'resume_agent':'pause_agent',args:{name:request.args.name}};
  if(request.kind==='rerun_workflow')inverse={kind:'rerun_workflow',args:{run_id:request.args.run_id,cancel:true}};
  if(request.kind==='run_agent') {const s=await agentState(c,request.args);inverse={kind:'run_agent',args:{name:request.args.name,previous:s.next_run,marked:actionTime.toISOString(),last_run:s.last_run?.run_id??null}};}
 }
 const entry={...request,agent:c.actor!,undo:inverse,...(request.kind==='undo'&&typeof request.args?.action_id==='string'?{undoes:request.args.action_id}:{})};
 if(request.kind==='sweep_volume')return applySweep(ctx,c,handler,request,reason,entry,actionTime);
 const pending=await ctx.log.writePending(entry,actionTime.toISOString());
 if(reason) {
  const row=await ctx.log.settle(pending.id,'refused',reason);
  if(reason==='level 2')await appendFindings(ctx.paths,{issue:0,stage:request.agent,run_id:request.run_id,timestamp:ctx.now().toISOString()},[{what:`level 2 action requested: ${request.kind}`,where:request.agent,evidence:request.why,noticed_how:'action policy enforcement'}]);
  return row;
 }
 try {
  const result=await handler!.apply(request.args,c);
  const row=await ctx.log.settle(pending.id,'applied',result.undo===null?result.reason:undefined,result.undo);
  if(result.undoes)await ctx.log.markUndone(result.undoes);
  return row;
 }catch(e){return ctx.log.settle(pending.id,e instanceof ParameterLockedError?'refused':'failed',(e as Error).message);}
}
const message=(e:unknown):string=>e instanceof Error?e.message:String(e);
/**
 * Spec 501: `sweep_volume` is the one kind that makes room, so a write that fails for lack of space does not stop it. The handler
 * runs at most once; each part the volume refused is held in the process and written by `ActionLog.flushHeld` once it can be.
 */
async function applySweep(ctx:ActionContext,c:ActionContext,handler:ActionKind|undefined,request:ActionRequest,reason:string|null,entry:Parameters<ActionLog['prepare']>[0],at:Date):Promise<LogEntry> {
 const log=ctx.log,pending=log.prepare(entry,at.toISOString());
 const h:HeldParts={row:pending,pending,append:false,pendingEvent:false,rewrite:false,settledEvent:false};
 let spaceError:string|null=null;
 const step=async(write:()=>Promise<unknown>,onSpace:()=>void):Promise<boolean>=>{
  try {await write();return true;}
  catch(e) {if(!isSpaceFailure(e))throw e;spaceError??=message(e);onSpace();return false;}
 };
 if(await step(()=>log.appendRow(pending),()=>{h.append=true}))await step(()=>log.recordEvent(pending),()=>{h.pendingEvent=true});
 let status:LogEntry['status']='applied',why:string|undefined,undo:Inverse|null|undefined=pending.undo;
 if(reason) {
  status='refused';why=reason;
  if(reason==='level 2')await step(()=>appendFindings(ctx.paths,{issue:0,stage:request.agent,run_id:request.run_id,timestamp:ctx.now().toISOString()},[{what:`level 2 action requested: ${request.kind}`,where:request.agent,evidence:request.why,noticed_how:'action policy enforcement'}]),()=>{});
 }else try {
  const result=await handler!.apply(request.args,c);
  undo=result.undo;if(result.undo===null)why=result.reason;
 }catch(e) {status=e instanceof ParameterLockedError?'refused':'failed';why=message(e);}
 const row:LogEntry={...pending,status,...(why!==undefined?{reason:why}:{}),undo:undo??null};
 h.row=row;
 if(h.append) {
  if(await step(()=>log.appendRow(row),()=>{}))h.append=false;
  if(h.append||!await step(()=>log.recordEvent(row),()=>{h.settledEvent=true}))h.settledEvent=true;
 }else {
  await step(()=>log.rewriteRow(row),()=>{h.rewrite=true});
  await step(()=>log.recordEvent(row),()=>{h.settledEvent=true});
 }
 if(h.append||h.pendingEvent||h.rewrite||h.settledEvent)log.hold(h,request.kind,spaceError!);
 return row;
}
