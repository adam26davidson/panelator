import {buildSelectContext} from "../shortlist/fetch.ts";
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {judgeScope} from '../contacts/scope-decision.ts';
import {expectedRepos} from '../contacts/scope.ts';
import {buildCredentialCheckInput} from './credential-check-input.ts';
import {readJsonFile,writeJsonAtomic} from '../credentials/check.ts';
import {validate} from '../schema/validate.ts';
import {entriesFor,type DriverDeps} from '../chain/driver.ts';
import type {StandingDefinition,StageDefinition} from '../types.ts';
import type {ParameterStore} from '../parameters/store.ts';
import {runStage as runStageImpl,type StageOutcome} from '../runner/run.ts';
import {readRunningToday,buildDisclosureInput,applyDisclosureResult,applyFailedDisclosure,idleDisclosure,nothingToJudge,summaryOf,type DisclosureInput} from '../filer/disclosure-check.ts';
import {retryDecision,afterFallback,promptTooLong,costBoundReached,harnessForModel,rateLimited} from '../runner/retry.ts';
import {PriorityHold} from '../runner/run.ts';
import type {PriorityAdmission} from '../service/pipeline-priority.ts';
import type {PipelinePriority} from '../service/pipeline-priority.ts';
import {modelLimitFallback,peekDecision,planLaunch,type Book,type LaunchRequest,type QuotaParams,refreshOpenAIForLaunch,quotaParams,readBook,releaseInFlight,waitAfterLimit} from '../quota/book.ts';
import {removeWorktree} from '../runner/worktree.ts';
import {resolveProfile} from '../profiles/resolve.ts';
import type {StageInput} from '../stages/prompt.ts';
import {ActionLog} from '../actions/log.ts';
import {applyAction,loadActionLevels} from '../actions/index.ts';
import {appendFindings} from '../state/findings.ts';
import {buildFilerInput,type FilerDeps} from '../filer/input.ts';
import {applyFilerResult,type FilerResult} from '../filer/apply.ts';
import {transientCause,transientRun,HARNESS_AUTH,outageBackoffS,OUTAGE_ALARM_MS,OUTAGE_CEILING_MS,outageAgeMs,CEILING_MIN_FAILURES,CEILING_MIN_SPAN_MS,PAST_CEILING,failureCause} from '../chain/transient.ts';
import {checkHostSpace} from '../runner/host-space.ts';
import {HISTORY_ENTRY_MAX} from '../chain/machine.ts';
import {buildAuditInput} from './audit-input.ts';
import {buildInfraHealthInput} from './infra-health-input.ts';
import {updateAgentState,type AgentState} from './state.ts';
import {parseDuration} from './registry.ts';
import {record} from '../events/store.ts';
import {openIndex} from '../events/index.ts';
import {buildReflectionInput,periodStart,type CheckResult} from '../reflection/input.ts';
import {applyReflectionResult,rankingOf,type ReflectionResult} from '../reflection/apply.ts';
import type {MetricDefinition} from '../metrics/definitions.ts';
import type {AwsContext} from '../aws/context.ts';
import {REPAIR_MAX_TURNS,repairPrompt} from '../runner/repair-prompt.ts';
const exec=promisify(execFile);
/** Spec 552 AC-3: thrown inside a run whose input has nothing to judge after the drafts were listed; the run ends ok, as the early idle case does. */
class IdleDisclosure extends Error {}
export interface StandingDeps extends DriverDeps {/** Spec 370 AC-3: the pipeline-priority coordinator; without it nothing is held. */pipelinePriority?:PipelinePriority;aws?:AwsContext;parameters:ParameterStore;botLogin:string;metrics?:Record<string,MetricDefinition>;registry?:Record<string,StandingDefinition>;/** Whether startTelegram found credentials, including before the channel attaches. */scopeTelegramConfigured?:boolean;/** Spec 324 AC-3: `console check` against the configured console; absent means no check. */consoleCheck?:()=>Promise<CheckResult>}
/** The end of the agent's latest successful run: its state record, else its latest `ok` agent.run event (a failed pair of attempts leaves `last_run` failed). */
function lastSuccess(d:StandingDeps,def:StandingDefinition,state:AgentState):string|null {
 if(state.last_run?.outcome==='ok')return state.last_run.at;
 const db=openIndex(d.paths,{readOnly:true});
 try{return (db.prepare("SELECT max(at) AS at FROM events WHERE kind = 'agent.run' AND agent = ? AND json_extract(payload, '$.outcome') = 'ok'").get(def.name) as {at:string|null}).at;}finally{db.close();}
}
/** Spec 260 AC-1: every exit after a `run` decision, a return or a throw, releases the decision's in-flight entry (a started run's stays until it ends). */
export async function runStandingAgent(d:StandingDeps,def:StandingDefinition,state:AgentState):Promise<void> {
 const decided:{what:string|null}={what:null};
 try{await runStandingAgentBody(d,def,state,decided);}
 finally{if(decided.what!==null)await releaseInFlight(d.paths,{what:decided.what,stage:def.name}).catch((e:Error)=>d.log({kind:'quota-release-failed',agent:def.name,error:e.message}));}
}
/** Spec 534 AC-2: the launch request of a standing agent's next run, shared by the launch step and the outlook. */
export function standingLaunchRequest(def:StandingDefinition):LaunchRequest {
 return {what:`agent:${def.name}`,stage:def.name,tier:def.tier,harness:def.harness,model:def.model,fallback:def.fallback,independent:def.independent};
}
/** Spec 534 AC-2: what the agent's launch decision would decide now, on the book given, without any effect. */
export function standingOutlook(def:StandingDefinition,book:Book,params:QuotaParams,now:Date):{kind:'run'}|{kind:'wait';until:string;plan:boolean}|null {
 const dec=peekDecision(book,standingLaunchRequest(def),params,now);
 if(dec.kind==='wait')return {kind:'wait',until:dec.until,plan:Boolean(dec.defer||dec.openai)};
 return dec.kind==='run'?{kind:'run'}:null;
}
/** Spec 552 AC-3: a disclosure check with nothing to judge starts no harness, makes no GitHub call and takes no quota launch; the run is recorded `ok`. */
async function finishIdleDisclosure(d:StandingDeps,def:StandingDefinition,state:AgentState):Promise<void> {
 const now=d.now(),attempt=state.failures+1,runId=`standing-${def.name}-${attempt}-${now.getTime()}`,summary=nothingToJudge();
 await record(d.paths,'agent.run',now,{outcome:'ok',summary,events_received:state.pending_events.length,actions:0,findings:0,attempt},{agent:def.name,run_id:runId});
 const next=def.trigger.schedule?new Date(now.getTime()+parseDuration(String((await d.parameters.read(`schedule.${def.name}`)).value))).toISOString():null;
 await updateAgentState(d.paths,def.name,cur=>{const n={...cur,last_run:{at:now.toISOString(),run_id:runId,outcome:'ok'},summary,next_run:next,failures:0,failed_runs:0,pending_events:[]};delete n.postponed_until;delete n.limit_wait;delete n.outage;delete n.running;return n;});
}
async function runStandingAgentBody(d:StandingDeps,def:StandingDefinition,state:AgentState,decided:{what:string|null}):Promise<void> {
 const disclosure=def.input==='disclosure-check-input';
 if(disclosure&&await idleDisclosure(d.paths,d.now(),d.log).catch(()=>false)){await finishIdleDisclosure(d,def,state);return;}
 const received=state.pending_events;
 const now=d.now(),attempt=state.failures+1,runId=`standing-${def.name}-${attempt}-${now.getTime()}`;
 // Spec 013 AC-7 to AC-9: the quota book decides whether the agent starts now and on which model; a wait starts no run.
 // Spec 370 AC-3: an event-subscribing agent is held, and any agent waits behind an unserved stopper, before anything is consumed or written.
 const pp=d.pipelinePriority,infra=def.input==='infra-health-input';
 if(pp&&(pp.standingHeld(def)||(!infra&&pp.mustHold(null)!==null)||(infra&&pp.known()&&pp.mustHold(null)!==null))){d.log({kind:'priority-hold',agent:def.name});return;}
 const quota=await quotaParams(d.parameters),what=`agent:${def.name}`;
 const openai={reader:d.openaiReader,now:d.now,log:d.log};
 const launchReq=standingLaunchRequest(def);
 const launch=await planLaunch(d.paths,launchReq,quota,now,d.log,openai);
 if(launch.kind==='run')decided.what=what;
 if(launch.kind==='wait') {
  d.log({kind:launch.defer||launch.openai?'quota-defer':'quota-wait',agent:def.name,model:def.model,key:launch.key,until:launch.until,reason:launch.reason,...launch.defer,...launch.openai});
  await updateAgentState(d.paths,def.name,s=>{const next={...s,postponed_until:launch.until,summary:`waiting on quota: ${launch.reason}`};if(launch.defer||launch.openai)delete next.limit_wait;else next.limit_wait=true;return next;});
  return;
 }
 const moved=launch.model!==def.model?{model:launch.model,harness:launch.harness}:null;
 if(moved)d.log({kind:'quota-fallback',agent:def.name,from:def.model,to:moved.model,key:launch.note?.key,...(launch.note?.cause==='window'?{cause:'window',...launch.note.defer,...launch.note.openai}:{})});
 let postponedUntil:string|null=null,limitWait=false;
 // Spec 534 AC-3: `limitWait` marks a postponement a limit caused; a plan wait and the cost-cap relaunch carry none.
 const postpone=async(reason:string,at?:string,limit=at===undefined)=>{limitWait=limit;postponedUntil=at??await waitAfterLimit(d.paths,def.harness,def.model,d.now());throw new Error(`${reason}; postponed until ${postponedUntil}`);};
 const filer:FilerDeps={paths:d.paths,gh:d.gh,botLogin:d.botLogin,now:d.now,classes:[...d.cfg.labels.feature_classes,...d.cfg.labels.debt_classes],stopsPipelineLabel:d.cfg.labels.stops_pipeline,readMain:(path)=>buildSelectContext(d.repoDir,d.cfg,new Set(),d.botLogin).readSpec(path),notify:(text,key)=>d.notifier.notify({issue:0,gate:'standing',label:`${def.name}:${key??text}`,text}).then(()=>{}),log:d.log};
 // Spec 028 AC-6: a reflection's period start and plan key are fixed before its first attempt and reused by every later one.
 const reflective=def.output==='reflection-result';
 let reflection=state.reflection;
 if(reflective&&!reflection) {
  const from=periodStart(lastSuccess(d,def,state),now);
  reflection={period_from:from.toISOString(),plan_key:`${def.name}-${from.getTime()}`};
  const fixed=reflection;
  await updateAgentState(d.paths,def.name,s=>({...s,reflection:fixed}));
 }
 let worktree=d.repoDir,created=false;
 // Spec 552: the disclosure check's input, the ids it judges, whether a harness ran, and the raw failure reason (kept out of every event).
 let disclosureCtx:DisclosureInput|null=null,judgeIds:string[]=[],started=false,rawError='';
 const runStage:typeof runStageImpl=async(...a)=>{const r=await runStageImpl(...a);started=true;return r;};
 const secure=<T extends object>(f:T):T=>disclosure?{...f,security:true}:f;
 let summary='',outcome='failed',error='standing run failed',actionCount=0,findingCount=0;
 // Spec 045 AC-1: the outage cause label of a transient attempt; `judged` marks an error thrown for the run's own judgement, already classified.
 let transient:string|null=null,judged=false;
 // Spec 181 AC-6: the standing input's size when the harness refused it as too long, which no retry would change.
 let tooLongBytes:number|null=null;
 // Spec 325 AC-4, AC-5: the run that ended on its cost bound; the same work under the same bound is not run again.
 let costStop:{runId:string;costUsd:number|null}|null=null;
 try {
  await updateAgentState(d.paths,def.name,s=>{const next={...s,running:{run_id:moved?runId+'-fallback':runId,started_at:now.toISOString()}};delete next.postponed_until;delete next.limit_wait;return next;});
  // Spec 059 AC-3: no run is launched into a full volume; the error is classified below like any thrown around the run.
  if(def.worktree!=='fresh')await checkHostSpace(d.paths,null,{freeSpace:d.freeSpace,log:d.log});
  if(def.worktree==='fresh') {
   worktree=join(d.paths.worktrees,`standing-${def.name}`);
   // A run never inherits the previous run's changes, including after an interrupted run.
   await removeWorktree(d.repoDir,worktree).catch(()=>{});
   await mkdir(d.paths.worktrees,{recursive:true});
   // The agent's own worktree does not exist yet: its parent is on the same volume.
   await checkHostSpace(d.paths,d.paths.worktrees,{freeSpace:d.freeSpace,log:d.log});
   await exec('git',['worktree','add','--detach',worktree,'origin/main'],{cwd:d.repoDir});created=true;
  }
  const reflectionInput=reflective?await buildReflectionInput({paths:d.paths,gh:d.gh,botLogin:d.botLogin,parameters:d.parameters,metrics:d.metrics??{},agentsDir:d.agentsDir,reflectionAgents:Object.values(d.registry??{[def.name]:def}).filter(x=>x.output==='reflection-result').map(x=>x.name),now:d.now,log:d.log,console:d.cfg.console?{url:d.cfg.console.url,clientId:d.cfg.console.github_client_id,check:d.consoleCheck}:undefined},def,runId,new Date(reflection!.period_from),worktree):null;
  const input=reflectionInput??(def.output==='filer-result'?await buildFilerInput(filer):def.input==='audit-input'?await buildAuditInput(d.paths,state.last_run?.at??null,now,d.log):def.input==='credential-check-input'&&d.checkContext&&d.catalogue?await buildCredentialCheckInput({paths:d.paths,catalogue:d.catalogue,probe:d.checkContext,warnDays:d.cfg.credentials.warn_days,scope:d.scope??(async()=>({status:'failed' as const,reason:'no scope check wired'})),judge:r=>judgeScope(r,{paths:d.paths,repo:d.cfg.repo,expected:expectedRepos(d.cfg),telegram:d.telegram??null,telegramConfigured:d.scopeTelegramConfigured??Boolean(d.cfg.telegram),notifier:d.notifier,gh:d.gh,now:d.now,log:d.log}),now},received,state.last_run?.at??null):def.input==='infra-health-input'?await buildInfraHealthInput({paths:d.paths,pollIntervalS:d.cfg.poll_interval_s,freeSpace:d.freeSpace,log:d.log,aws:d.aws},received,state.last_run?.at??null,now):disclosure?await (async()=>{
   const runningToday=await readRunningToday(join(worktree,'agents','running-today.yaml'));
   const built=await buildDisclosureInput({paths:d.paths,gh:d.gh,now:d.now,log:d.log,runningToday});
   if(built===null||built.judge.length===0)throw new IdleDisclosure();
   disclosureCtx=built;judgeIds=built.judge.map(j=>j.id);return built;
  })():null);
  const parameters=await d.parameters.all();
  const inputCheck=validate(def.input,input??{events:received,since:state.last_run?.at??null,parameters});
  if(!inputCheck.ok)throw new Error(`standing input: ${inputCheck.errors.join('; ')}`);
  const profile=def.profile==='none'?null:resolveProfile(d.agentsDir,def.profile);
  // Standing agents have no write or GitHub tool, even when a profile normally supplies one.
  const safeProfile=profile?{...profile,tools:['Read','Glob','Grep'],credentials:[]}:null;
  const req={def,input:{} as StageInput,standingInput:{agent:def.name,events:input?{events:received,input}:received,since:state.last_run?.at??null,parameters},issue:0,attempt,worktree,profile:safeProfile,runId,credentials:entriesFor(d.catalogue,def.credentials)};
  const context={paths:d.paths,adapter:d.adapterFor(def.harness),systemdScope:d.systemdScope,systemdRunBin:d.systemdRunBin,now:d.now,binDir:d.binDir,configPath:d.configPath,cataloguePath:d.cataloguePath,sessionWindowMs:quota.sessionWindowMs,openaiReader:d.openaiReader,log:d.log};
  const logLimit=(r:StageOutcome)=>{if(r.limit)d.log({kind:'quota-limit',agent:def.name,run_id:r.runId,key:r.limit.key,scope:r.limit.scope,resets_at:r.limit.resets_at,source:r.limit.source,...r.limit.openai_report});};
  let ran={harness:moved?.harness??def.harness,model:moved?.model??def.model};
  // Spec 370 AC-2: only the first invocation passes the coordinator; a retry, fallback or repair of a started run finishes under today's rules.
  // The check repeats the early one: an event subscriber is held for the whole episode, infra health only waits for a known unserved stopper (unknown labels do not hold it).
  const gate:PriorityAdmission|undefined=pp&&{
   mustHold:(i)=>pp.standingHeld(def)?'event-agent':infra?(pp.known()?pp.mustHold(i):null):pp.mustHold(i),
   beginLaunch:(i)=>pp.beginLaunch(i),childExited:(i)=>pp.childExited(i),stoppersFor:(i)=>pp.stoppersFor(i),
   markReady:(i)=>pp.markReady(i),markNotReady:(i)=>pp.markNotReady(i),settleNotStarted:(i)=>pp.settleNotStarted(i),
  };
  const gated=gate?{priority:gate}:{};
  let result=moved?await runStage({...context,...gated,adapter:d.adapterFor(moved.harness)},{...req,model:moved.model,harness:moved.harness,runId:runId+'-fallback'}):await runStage({...context,...gated},req);
  logLimit(result);
  // Spec 118 AC-3: a run whose login failed is classified before the retry rules: no fallback run and no repair turn follows it.
  const authFailed=transientRun(result.judgement)===HARNESS_AUTH;
  if(!authFailed&&moved) {
   if(afterFallback(def as unknown as StageDefinition,result.judgement).kind==='postpone')await postpone('rate limited (429)');
  } else if(!authFailed) {
   const retryProbe=(def.independent||def.tier!=='strong')&&def.fallback?{what,stage:def.name,tier:def.tier,harness:harnessForModel(def.fallback),model:def.fallback}:launchReq;
   const prepared=rateLimited(result.judgement)&&await refreshOpenAIForLaunch(d.paths,retryProbe,quota,d.now(),openai);
   const toModel=modelLimitFallback(await readBook(d.paths),{tier:def.tier,harness:def.harness,model:def.model},quota,d.now());
   const retry=retryDecision(def as unknown as StageDefinition,result.judgement,result.usage.cost_usd??0,d.cfg.retry_cost_limit_usd,toModel);
   if(retry.kind==='fallback') {
    const candidateReq=def.tier==='strong'&&!def.independent&&def.harness==='claude'?launchReq:{what,stage:def.name,tier:def.tier,harness:retry.harness,model:retry.model};
    // Only a pi openai/ candidate is gated; a Claude fallback runs at once as before.
    const gate=retry.harness==='pi'&&retry.model.startsWith('openai/')?await planLaunch(d.paths,candidateReq,quota,d.now(),d.log,{...openai,prepared}):null;
    if(gate?.kind==='wait'){
     d.log({kind:gate.defer||gate.openai?'quota-defer':'quota-wait',agent:def.name,model:retry.model,key:gate.key,until:gate.until,reason:gate.reason,...gate.defer,...gate.openai});
     await postpone(gate.reason,gate.until,!(gate.defer||gate.openai));
     return;
    }
    if(gate){retry.model=gate.model;retry.harness=gate.harness;}
    if(retry.model===toModel||gate?.note?.openai)d.log({kind:'quota-fallback',agent:def.name,from:def.model,to:retry.model,key:gate?.note?.key??result.limit?.key,...(gate?.note?.cause==='window'?{cause:'window',...gate.note.defer,...gate.note.openai}:{})});
    await updateAgentState(d.paths,def.name,s=>({...s,running:{run_id:runId+'-fallback',started_at:d.now().toISOString()}}));
    ran={harness:retry.harness,model:retry.model};
    result=await runStage({...context,adapter:d.adapterFor(retry.harness)},{...req,model:retry.model,harness:retry.harness,runId:runId+'-fallback'});
    logLimit(result);
    if(afterFallback(def as unknown as StageDefinition,result.judgement).kind==='postpone')await postpone('rate limited (429)');
   } else if(retry.kind==='postpone')await postpone('rate limited (429)');
   // Spec 190 AC-3: over the cost cap, no in-run retry; the next due tick's launch decision moves the agent.
   else if(retry.kind==='relaunch')await postpone(`rate limited (429); over retry cost cap, relaunching on ${retry.model}`,d.now().toISOString(),false);
  }
  // Spec 025 AC-3 to AC-5: one repair turn in the session that did the work, on the first attempt only, so a wake
  // costs at most three runs: the attempt, its repair, and the one fresh retry of spec 008 AC-3.
  if(!authFailed&&attempt===1&&result.judgement.reason==='result: invalid') {
   const repairId=runId+'-repair';
   d.log({kind:'standing-repair',agent:def.name,run_id:result.runId,errors:result.resultErrors.length});
   await updateAgentState(d.paths,def.name,s=>({...s,running:{run_id:repairId,started_at:d.now().toISOString()}}));
   result=await runStage({...context,adapter:d.adapterFor(ran.harness)},{...req,...ran,def:{...def,bounds:{...def.bounds,max_turns:Math.min(def.bounds.max_turns,REPAIR_MAX_TURNS)}},resume:{sessionId:result.sessionId,...ran},replyPrompt:repairPrompt(result.resultErrors),runId:repairId});
   logLimit(result);
  }
  // Spec 013 AC-7: a run still rate limited is postponed whatever the tier, never counted as a failure.
  if(!authFailed&&result.judgement.outcome==='failed'&&result.judgement.apiErrorStatus===429)await postpone('rate limited (429)');
  if(costBoundReached(result.judgement)) {
   costStop={runId:result.runId,costUsd:result.usage.cost_usd??null};
   d.log({kind:'standing-no-retry',agent:def.name,reason:'max budget reached',run_id:costStop.runId,max_cost_usd:def.bounds.max_cost_usd,cost_usd:costStop.costUsd});
  } else if(promptTooLong(result.judgement)) {
   tooLongBytes=Buffer.byteLength(JSON.stringify(req.standingInput));
   d.log({kind:'standing-no-retry',agent:def.name,reason:'prompt too long',input_bytes:tooLongBytes});
  } else if(result.judgement.outcome==='failed')transient=transientRun(result.judgement);
  if(result.outcome!=='ok'||!result.result){judged=true;throw new Error(result.reason??result.resultErrors.join('; '));}
  const body=result.result as {summary:string;actions?:{kind:string;args:Record<string,unknown>;why:string}[];findings?:unknown[]};
  if(def.output==='filer-result')await applyFilerResult(filer,runId,input as Awaited<ReturnType<typeof buildFilerInput>>,body as FilerResult);
  if(disclosure)body.summary=summaryOf(await applyDisclosureResult({paths:d.paths,gh:d.gh,botLogin:d.botLogin,classes:filer.classes,priorityLabel:d.cfg.labels.priority,now:d.now,log:d.log},disclosureCtx!,body as unknown as {verdicts:unknown[]}));
  const renewFailures:{name:string;reason:string}[]=[];
  const applyDirect=async()=>{
   await appendFindings(d.paths,{issue:0,stage:def.name,run_id:runId,timestamp:d.now().toISOString()},(body.findings??[]).map(f=>secure(f as object)));
   const lines:string[]=[];
   for(const action of body.actions??[]){
    const row=await applyAction(ctx,{...action,agent:def.name,run_id:runId},def.actions);
    // Level-2 requests are already queued by applyAction; other reflection policy refusals also need a reviewed follow-up (028 AC-8).
    if(reflective&&row.status==='refused'&&row.reason==='action not allowed')await appendFindings(d.paths,{issue:0,stage:def.name,run_id:runId,timestamp:d.now().toISOString()},[{what:`reflection action refused: ${action.kind}`,where:`agents/standing/${def.name}.md`,evidence:`${row.reason}: ${action.why}`,noticed_how:'reflection action policy enforcement'}]);
    lines.push(`${action.kind} ${JSON.stringify(action.args)}: ${row.status}${row.reason?` (${row.reason})`:''}`);
   }
   for(const f of renewFailures)await notifyCredential(f.name,null,d.catalogue?.[f.name]?.setup??[],`renewal failed: ${f.reason}`);
   const setNow=(await d.checkContext?.store.readIndex().catch(()=>({} as Record<string,never>)))??{};
   // Spec 068 AC-2: a credential that is already set up is renewed by the entry's renew_steps; one that is not, by its setup.
   for(const w of (body as {warnings?:{name:string;expires_at:string|null;steps:string[]}[]}).warnings??[]){
    const e=d.catalogue?.[w.name];const idx=(setNow as Record<string,{expires_at:string|null;last_check:string|null;renewable?:boolean;heads_up_for?:string}|undefined>)[w.name];
    const steps=(e?.renew_steps&&idx?e.renew_steps:e?.setup)??w.steps;
    const passed=!(typeof idx?.last_check==='string'&&idx.last_check.startsWith('failed'));
    if(idx?.renewable===true&&passed&&idx.expires_at){
     // a renewable session is one heads-up per distinct expires_at; the skip is the scheduler's, whatever the agent listed
     if(idx.heads_up_for===idx.expires_at)continue;
     if(Date.parse(idx.expires_at)-d.now().getTime()>d.cfg.credentials.warn_days*86400000)continue;
     await notifyCredential(w.name,idx.expires_at,steps,`the CLI's login registration ends ${idx.expires_at}; no action is needed before then, the CLI renews the access token by itself; log in again on or after that date, or when a check fails`,idx.expires_at);
     continue;
    }
    await notifyCredential(w.name,w.expires_at,steps,'needs renewal by hand');
   }
   return lines;
  };
  // Spec 099 AC-12, AC-13: one `credential-expiry` notification per credential per day (tracked in expiry-state.json under `notified`).
  const notifyCredential=async(name:string,expires_at:string|null,steps:string[],why:string,headsUpFor?:string)=>{
   const raw=await readJsonFile<Record<string,unknown>>(d.paths.credentialsExpiryState,{});
   const notified=(raw.notified&&typeof raw.notified==='object'?raw.notified:{}) as Record<string,string>;
   const last=notified[name]?Date.parse(notified[name]!):NaN;
   if(!Number.isNaN(last)&&d.now().getTime()-last<86400000)return;
   if(headsUpFor)await d.checkContext?.store.writeHeadsUp(name,headsUpFor);
   await d.notifier.notify({issue:0,gate:'credential-expiry',label:name,text:`${name}: ${why}${expires_at&&!headsUpFor?` (expires ${expires_at})`:''}\n${steps.map((x,i)=>`${i+1}. ${x}`).join('\n')}`});
   await writeJsonAtomic(d.paths.credentialsExpiryState,{...raw,notified:{...notified,[name]:d.now().toISOString()}});
  };
  const ctx={paths:d.paths,parameters:d.parameters,aws:d.aws,log:new ActionLog(d.paths.actionsLog,d.paths),levels:loadActionLevels(join(d.agentsDir,'actions.yaml')),gh:d.gh,now:d.now,repoDir:d.repoDir,serviceLog:d.log,
   ...(d.catalogue&&d.checkContext?{credentials:{store:d.checkContext.store,catalogue:d.catalogue,probe:d.checkContext,configPaths:{'github-app-key':d.cfg.app.private_key_path,'telegram-bot':d.cfg.telegram?.credentials_path??''},
    shim:{configPath:d.configPath??'',binDir:d.binDir,cataloguePath:d.cataloguePath,runDir:join(d.paths.runs,result.runId,'renew')},
    onRenewFailure:(name:string,reason:string)=>{renewFailures.push({name,reason});}}}:{})};
  if(reflective)await applyReflectionResult({paths:d.paths,gh:d.gh,botLogin:d.botLogin,classes:filer.classes,maxIssues:d.cfg.reflection_max_issues,ranking:rankingOf(d.cfg,def.name),now:d.now,log:d.log,applyDirect},{def,result:body as unknown as ReflectionResult,planKey:reflection!.plan_key,runId,input:reflectionInput as never});
  else await applyDirect();
  actionCount=body.actions?.length??0;findingCount=body.findings?.length??0;
  summary=body.summary;outcome='ok';
  await writeFile(join(d.paths.runs,result.runId,'summary.json'),JSON.stringify({summary}));
 }catch(e){
  if(e instanceof IdleDisclosure){summary=nothingToJudge();outcome='ok';}
  else{
  if(e instanceof PriorityHold){
   // Spec 370 AC-6: held before its child started: nothing was consumed, so the agent's record is as it was.
   d.log({kind:'priority-hold',agent:def.name,reason:e.reason});
   await updateAgentState(d.paths,def.name,s=>{const next={...s};if(state.postponed_until!==undefined)next.postponed_until=state.postponed_until;if(state.limit_wait!==undefined)next.limit_wait=state.limit_wait;if(state.reflection===undefined)delete next.reflection;return next;});
   return;
  }
  error=(e as Error).message;rawError=error;
  // Spec 045 AC-1: an error thrown around the run is transient when it names the network; a judged failure never reaches the classifier again.
  if(postponedUntil===null&&transient===null&&!judged)transient=transientCause(e);
  // Spec 552 AC-10: a failed check's own reason may echo what it read; events, notices and findings carry only this.
  if(disclosure&&postponedUntil===null&&transient===null)error='the disclosure check run failed';
  if(postponedUntil!==null)d.log({kind:'standing-postponed',agent:def.name,error});
  else if(transient===null)d.log({kind:'standing-error',agent:def.name,error});
  }
 }
 finally{
  if(created)await removeWorktree(d.repoDir,worktree).catch(e=>d.log({kind:'error',error:String(e)}));
  await updateAgentState(d.paths,def.name,s=>{const next={...s};delete next.running;return next;});
 }
 // Spec 552 AC-9: a harness started and the run failed for good (not postponed, not transient): what it was to judge is in doubt, so private.
 if(disclosure&&started&&outcome!=='ok'&&postponedUntil===null&&transient===null&&judgeIds.length>0)await applyFailedDisclosure({paths:d.paths,now:d.now,log:d.log},judgeIds,rawError||error).catch(()=>d.log({kind:'advisory-ledger-unwritten',id:null,state:'waiting',after_issue:false}));
 // Spec 026 AC-2: every attempt that ran is recorded, the first failed one before the scheduler waits for the retry.
 await record(d.paths,'agent.run',d.now(),{outcome,summary:summary||error,events_received:received.length,actions:actionCount,findings:findingCount,attempt,...(outcome==='failed'?{error}:{})},{agent:def.name,run_id:runId});
 // Spec 013 AC-7: a quota postponement is not a failure: the count, pending events and schedule stay as they are.
 if(postponedUntil!==null){const until=postponedUntil,mark=limitWait;await updateAgentState(d.paths,def.name,s=>{const next={...s,postponed_until:until,summary:error};if(mark)next.limit_wait=true;else delete next.limit_wait;return next;});return;}
 // Spec 045 AC-2 to AC-6: a transient failure postpones the agent with backoff and counts nothing until the outage passes its ceiling.
 let keepOutage=false;
 if(transient!==null) {
  const cause=transient,prev=state.outage;
  // Spec 100 AC-2: when the host cannot work the scheduler pauses; the agent keeps its failures, events and schedule and nothing is recorded on it.
  if(d.host&&await d.host.onTransient(cause,error)){d.log({kind:'standing-host-paused',agent:def.name,cause,error});return;}
  // Spec 505 AC-8: the judgement check's reading, so a suspend before it is in the downtime log first.
  const at=new Date((await d.host?.wakeCheck())??d.now().getTime()),nowMs=at.getTime();
  const count=(prev?.count??0)+1,since=prev?.since??at.toISOString(),last=error.slice(0,HISTORY_ENTRY_MAX);
  const until=new Date(nowMs+outageBackoffS(count)*1000).toISOString(),age=outageAgeMs(since,nowMs,d.host?.downtimeMs(since,nowMs)??0);
  if(!prev)d.log({kind:'standing-outage',agent:def.name,cause,error});
  d.log({kind:'standing-postponed',agent:def.name,error:`${error}; postponed until ${until}`});
  // AC-5: one alarm per agent per outage, once it is two hours old.
  const alarm=!prev?.alarmed&&age>=OUTAGE_ALARM_MS;
  const outage:NonNullable<AgentState['outage']>={since,count,last,alarmed:Boolean(prev?.alarmed)||alarm};
  if(alarm) {
   d.log({kind:'standing-outage-alarm',agent:def.name,since,failures:count,cause});
   // Spec 311 AC-2: a harness that could not authenticate is a login to check, not a network to wait out.
   const auth=cause===HARNESS_AUTH;
   await appendFindings(d.paths,{issue:0,stage:def.name,run_id:runId,timestamp:at.toISOString()},[{what:`${auth?'harness login failure':'network outage'} blocks standing agent ${def.name}`,where:`agents/standing/${def.name}.md`,evidence:`${count} transient failures since ${since} (${cause}); last: ${last}`,noticed_how:'standing run transient error'}].map(secure),{exclude:def.name});
   await d.notifier.notify({issue:0,gate:'infra',label:`${def.name}:outage`,text:auth
    ?`Standing agent ${def.name} has failed ${count} times since ${since}; its last run could not authenticate the Claude harness (${cause}). The scheduler's own check did not find that the login has ended, so it is not paused and keeps retrying. To check the login, run \`claude auth status\` on the laptop as the user the scheduler runs as. Last error: ${last}`
    :`Standing agent ${def.name} has failed on a transient network error ${count} times since ${since} (${cause}); it keeps retrying. Last error: ${last}`});
   await d.emitEvent?.('infra_alarm',{kind:auth?'harness_auth_outage':'network_outage',agent:def.name,since,failures:count,cause});
  }
  // AC-6: past the ceiling a failure counts as genuine only once enough of them span enough time.
  if(age>=OUTAGE_CEILING_MS) {
   const past={since:prev?.past_ceiling?.since??at.toISOString(),failures:(prev?.past_ceiling?.failures??0)+1};
   outage.past_ceiling=past;
   const counts=Boolean(prev?.ceiling)||(past.failures>=CEILING_MIN_FAILURES&&nowMs-Date.parse(past.since)>=CEILING_MIN_SPAN_MS);
   if(counts) {
    outage.ceiling=true;
    if(!prev?.ceiling)d.log({kind:'standing-outage-ceiling',agent:def.name,since,failures:count,cause});
    error=PAST_CEILING+error;keepOutage=true;
   }
  }
  await updateAgentState(d.paths,def.name,s=>{const next={...s,postponed_until:until,summary:error,outage};delete next.limit_wait;return next;});
  if(!keepOutage)return;
 }
 // Spec 045 AC-4: the next real outcome ends the outage.
 const over=keepOutage?undefined:state.outage;
 if(over)d.log({kind:'standing-outage-over',agent:def.name,since:over.since,failures:over.count});
 if(outcome!=='ok'&&state.failures===0&&tooLongBytes===null&&costStop===null){await updateAgentState(d.paths,def.name,current=>{const n={...current,failures:1};if(over)delete n.outage;return n;});return;}
 const at=d.now().toISOString();
 const next=def.trigger.schedule?new Date(d.now().getTime()+parseDuration(String((await d.parameters.read(`schedule.${def.name}`)).value))).toISOString():null;
 await updateAgentState(d.paths,def.name,current=>{const n={...current,last_run:{at,run_id:runId,outcome},summary:summary||error,next_run:next,failures:0,failed_runs:outcome==='ok'?0:(current.failed_runs??0)+1,pending_events:current.pending_events.filter(e=>!received.some(r=>JSON.stringify(r)===JSON.stringify(e)))};if(over)delete n.outage;if(outcome==='ok')delete n.reflection;return n;});
 if(outcome!=='ok') {
  const spent=costStop&&`run_id ${costStop.runId}; configured max_cost_usd ${def.bounds.max_cost_usd}; reported cost_usd ${costStop.costUsd??'unknown'}`;
  const report=costStop!==null
   ?{what:`standing agent ${def.name} failed without retry: max budget reached`,evidence:`${error}; ${spent}`,noticed_how:'standing run cost bound',text:`Standing agent ${def.name} failed without retry: max budget reached (${spent})`,key:'failed:max budget reached'}
   :tooLongBytes===null
   ?{what:`standing agent ${def.name} failed twice: ${failureCause(error,transient)}`,evidence:error,noticed_how:'standing run retry exhausted',text:`Standing agent ${def.name} failed twice: ${error}`,key:`failed:${failureCause(error,transient)}`}
   :{what:`standing agent ${def.name} failed without retry: prompt too long`,evidence:`${error}; input_bytes ${tooLongBytes}`,noticed_how:'standing run prompt too long',text:`Standing agent ${def.name} failed without retry: prompt too long (input ${tooLongBytes} bytes): ${error}`,key:'failed:prompt too long'};
  await appendFindings(d.paths,{issue:0,stage:def.name,run_id:runId,timestamp:at},[{what:report.what,where:`agents/standing/${def.name}.md`,evidence:report.evidence,noticed_how:report.noticed_how}].map(secure),{exclude:def.name});
  await filer.notify(report.text,report.key);
 }
 // Spec 102 AC-6: a run that ends ok clears the failure and outage conditions, so the next failure notifies at once; the filer's own `<name>:<ref>` notices are not touched.
 if(outcome==='ok'){
  for(const sel of [{issue:0,gate:'standing',labelPrefix:`${def.name}:failed:`},{issue:0,gate:'infra',label:`${def.name}:outage`}]){
   try{await d.notifier.clear?.(sel);}catch(e){d.log({kind:'error',agent:def.name,error:`notify clear: ${(e as Error).message}`});}
  }
 }
}
