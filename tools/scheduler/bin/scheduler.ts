#!/usr/bin/env node
import {readBoard} from '../src/firmware/board.ts';
import {readReleases} from '../src/firmware/releases.ts';
import {startTelegram,telegramCheck} from '../src/service/telegram-start.ts';
import {startFailureExit,unhandledRejectionHandler,waitForGithub,waitForStateSpace,withSendDeadline} from '../src/service/start-gate.ts';
import {telegramCredentials} from '../src/telegram/credentials.ts';
import {TelegramClient} from '../src/telegram/client.ts';
import {appendFindings,onFindingsQueued} from '../src/state/findings.ts';
import {TelegramPoller} from '../src/telegram/poller.ts';
import { execFileSync, spawn } from "node:child_process";
import type { ChildOutcome, ChildStarter } from "../src/hardware/reminders.ts";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { adapterFor } from "../src/adapters/index.ts";
import { agentsDir, defaultConfigPath, expandHome, loadConfig, repoRoot } from "../src/config.ts";
import { createAppClient, TOKEN_REFRESH_MS } from "../src/github/auth.ts";
import { refreshLaneIfReady } from "../src/lanes/private.ts";
import { privateNumberSource } from "../src/lanes/chain-deps.ts";
import { execFile as execFileCb } from "node:child_process";
import { promisify as promisifyLane } from "node:util";
import { GitHubClient } from "../src/github/client.ts";
import { notifierChain } from "../src/notify/chain.ts";
import { fastForwardMain, fetchOrigin } from "../src/service/git.ts";
import { SleepInhibitor } from "../src/service/inhibit.ts";
import { ServiceLog } from "../src/service/log.ts";
import { Scheduler } from "../src/service/loop.ts";
import { HostMonitor, logStart, probeHost } from "../src/service/host.ts";
import { probeHarness } from "../src/service/harness-probe.ts";
import { startQuotaProbe } from "../src/quota/probe.ts";
import { claudeLoginExpiry } from "../src/credentials/check.ts";
import { statfsFreeSpace } from "../src/runner/host-space.ts";
import { createOutsideReader } from "../src/service/outside.ts";
import { tempDir } from "../src/service/sweep.ts";
import { createBuildSpace } from "../src/runner/build-space.ts";
import { systemdStopUnit, systemdUnitActive } from "../src/service/units.ts";
import { loadStageDefinitions } from "../src/stages/definition.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

import {loadRegistry} from '../src/standing/registry.ts';
import {EVENT_NAMES} from '../src/standing/events.ts';
import {initializeAgents,listAgentStates} from '../src/standing/state.ts';
import {loadParameterDefinitions} from '../src/parameters/definitions.ts';
import type {TelegramChannel} from '../src/telegram/channel.ts';
import {contactsCommand,scopeCommand} from '../src/contacts/commands.ts';
import {formatScopeAuthLine,judgeScope,readScopeRecord} from '../src/contacts/scope-decision.ts';
import { buildLaneCtx } from '../src/lanes/wire.ts';
import {checkInstallationScope,expectedRepos,type ScopeResult} from '../src/contacts/scope.ts';
import {readContactLog} from '../src/contacts/log.ts';
import {ParameterStore} from '../src/parameters/store.ts';
import {setParameterModeCommand} from '../src/parameters/command.ts';
import {registryActionsCheck,loadActionLevels,applyAction} from '../src/actions/index.ts';
import {ActionLog} from '../src/actions/log.ts';
import {undoAction} from '../src/actions/undo.ts';
import {resolveProfile} from '../src/profiles/resolve.ts';
import {loadCatalogue,profileNames,checkCredentialNames} from '../src/credentials/catalogue.ts';
import {storeFromConfig,appPrivateKey,appPrivateKeySource} from '../src/credentials/store.ts';
import {credCommand} from '../src/credentials/commands.ts';
import {awsCli} from '../src/aws/cli.ts';
import {commandContext,newAwsState,type AwsContext} from '../src/aws/context.ts';
import {awsCheck,awsPull,awsStatus} from '../src/aws/check.ts';
import {ssoExpiry,ssoExpiryText} from '../src/aws/sso.ts';
import {emit} from '../src/standing/events.ts';
import {loadMetricDefinitions,assertReadOnlySelect} from '../src/metrics/definitions.ts';
import {computeMetrics,historyRange,recordSnapshot,weekStart} from '../src/metrics/compute.ts';
import {formatReport} from '../src/metrics/format.ts';
import {holdExit} from '../src/recovery/hold.ts';
import {openIndex} from '../src/events/index.ts';
import {exitAfterOutput} from '../src/service/exit-after-output.ts';
import {ADVISORY_NOTICE_HOUR_UTC} from '../src/filer/advisory-notice.ts';
import {readDeployRecord} from '../src/console/source.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const has = (name: string) => args.includes(name);

// Spec 088: --agents-dir exists for tests; the default is the checkout's agents/.
const agentsRoot = flag("--agents-dir") ?? agentsDir;
const cfg = loadConfig(flag("--config") ?? defaultConfigPath);
const paths = statePaths(cfg.state_dir);
// Spec 457 AC-9: a recovery hold refuses every command, before anything is created or reaches the network.
const hold = holdExit(paths);
if (hold) { console.error(hold.line); process.exit(hold.code); }
await ensureStateDirs(paths);
const serviceLog = new ServiceLog(paths.serviceLog);
const binDir = dirname(fileURLToPath(import.meta.url));
const credStore=storeFromConfig(cfg);
if(args[0]==='telegram-check'){
 try{console.log(await telegramCheck(cfg,credStore));process.exit(0);}catch(e){console.error((e as Error).message);process.exit(1);}
}

/** I7: a configuration error the service cannot recover from by restarting; the unit's RestartPreventExitStatus=78 stops the loop. */
function fail(reason: string): never {
  serviceLog.write({ kind: "config-error", reason });
  console.error(`panelator-scheduler: ${reason}`);
  process.exit(78);
}

const {registry,parameters,levels,catalogue,metrics}=(()=>{try {
  const kinds=registryActionsCheck(join(agentsRoot,'actions.yaml'));
  const registry=loadRegistry(join(agentsRoot,'standing'),EVENT_NAMES,kinds);
  const parameters=new ParameterStore(paths,loadParameterDefinitions(join(agentsRoot,'parameters.yaml'),cfg,registry));
  const catalogue=loadCatalogue(join(agentsRoot,'credentials.yaml'),{profiles:profileNames(agentsRoot),agents:Object.keys(registry)});
  checkCredentialNames(catalogue,{profiles:Object.fromEntries(profileNames(agentsRoot).map(n=>[n,resolveProfile(agentsRoot,n).credentials??[]])),agents:Object.fromEntries(Object.values(registry).map(d=>[d.name,d.credentials??[]]))});
  return {registry,parameters,levels:loadActionLevels(join(agentsRoot,'actions.yaml')),catalogue,metrics:loadMetricDefinitions(join(agentsRoot,'metrics'))};
}catch(e){fail((e as Error).message);}})();
// Spec 114 AC-6: on a full state volume the service waits here, before the first state write (`initializeAgents` takes
// `parameters.json.lock`). Only the read of the Telegram credentials and the building of the sender come before it.
let starting=false;
const servicePath=(args[0]===undefined||args[0].startsWith('--'))&&!has('--check-auth');
if(servicePath) {
  let send:((text:string)=>Promise<void>)|undefined;
  try {
    const creds=cfg.telegram?await telegramCredentials(cfg.telegram.credentials_path,credStore):null;
    if(creds&&!('off' in creds)) {const client=new TelegramClient(creds.bot_token,creds.chat_id);send=async text=>{try{await client.sendMessage({text});}catch{throw new Error('Telegram sendMessage failed');}};}
  }catch{/* Telegram is off or unreadable: the gate only writes to stderr */}
  const stopOnTerm=()=>process.exit(0);
  process.on('SIGTERM',stopOnTerm);
  const waited=await waitForStateSpace({root:paths.root,send});
  process.off('SIGTERM',stopOnTerm);
  starting=true;
  // A space failure from here to the first tick exits 75, so systemd starts the process again and it waits at the gate.
  process.on('uncaughtException',(e)=>{
    const exit=starting?startFailureExit(e):null;
    if(exit){console.error(exit.line);process.exit(exit.code);}
    console.error(e instanceof Error?(e.stack??e.message):e);
    process.exit(1);
  });
  if(waited) {
    serviceLog.write({kind:'start-waited',cause:'ENOSPC',...waited});
    await appendFindings(paths,{issue:0,stage:'scheduler',run_id:'start-gate',timestamp:new Date().toISOString()},[{
      what:'state volume full: the scheduler waited to start',where:paths.root,
      evidence:`waited since ${waited.since} for ${Math.round(waited.waited_ms/1000)} s; the state volume had ${Math.floor(waited.free_bytes/2**20)} MiB and ${waited.free_inodes??'unknown'} free inodes when the wait began`,
      noticed_how:'scheduler start gate',stops_pipeline:true}]);
  }
}
await initializeAgents(paths,registry,parameters,new Date());
const actionLog=new ActionLog(paths.actionsLog,paths);
// Spec 099 AC-6: one chain for every notification; the poller attaches the Telegram channel once it is up.
let attachedTelegram:TelegramChannel|null=null;
const notifier=notifierChain({paths,telegram:()=>attachedTelegram,log:rec=>serviceLog.write(rec),hours:cfg.notify_rate_limit_hours,repeatHours:cfg.notify_repeat_hours});
const awsForCheck={config:cfg.aws,cli:(profile:string)=>awsCli({profile,region:cfg.aws?.region??''}),env:process.env};
const awsContext:AwsContext={config:cfg.aws,paths,cli:cfg.aws?awsCli(cfg.aws):undefined,parameters,
 notifier,notifyHours:cfg.notify_rate_limit_hours,
 now:()=>new Date(),log:rec=>serviceLog.write(rec),emitEvent:(event,payload)=>emit(paths,registry,event,payload,new Date()),state:newAwsState()};
// Specs 173 and 339: a command reports the identity on the terminal only; `awsContext` itself is the service's.
const quietAwsContext=commandContext(awsContext);

// Local administration works without service auth or the main-only checkout requirement.
if(args[0]==='events'&&args[1]==='backfill') {
  // Spec 026 AC-4: the records that exist before the event store, once; a second run records nothing.
  const {backfillEvents}=await import('../src/events/backfill.ts');
  const counts=await backfillEvents(paths,rec=>serviceLog.write(rec));
  console.log(JSON.stringify(counts,null,2));
  await exitAfterOutput(0);
}
if(args[0]==='metrics'||(args[0]==='events'&&args[1]==='query')) {
  // Spec 027 AC-6: the maintainer's view; the index opens read-only and only --snapshot records an event.
  try {
    if(args[0]==='events') {
      if(!args[2])throw new Error('usage: events query "<sql>"');
      assertReadOnlySelect(args[2]);
      const db=openIndex(paths,{readOnly:true});
      for(const row of db.prepare(args[2]).all())console.log(JSON.stringify(row));
    } else if(args[1]==='show') {
      const def=metrics[args[2]];if(!def)throw new Error(`unknown metric ${args[2]}`);
      const db=openIndex(paths,{readOnly:true});
      const report=computeMetrics(db,metrics,{...historyRange(db,def,new Date()),names:[def.name]});
      console.log(JSON.stringify({definition:def,history:report.metrics[0]?.buckets},null,2));
    } else if(!args[1]||args[1].startsWith('--')) {
      const weeks=Number(flag('--weeks')??12);if(!Number.isInteger(weeks)||weeks<1)throw new Error('--weeks must be a positive integer');
      const to=new Date(),from=new Date(Date.parse(weekStart(to.getTime()))-(weeks-1)*7*86400000),db=openIndex(paths,{readOnly:true});
      const report=computeMetrics(db,metrics,{from,to,includeRetired:has('--all')});
      if(has('--snapshot'))await recordSnapshot(paths,report);
      console.log(has('--json')?JSON.stringify(report,null,2):formatReport(report));
    } else throw new Error('usage: metrics [--weeks n] [--json] [--snapshot] [--all]|show <name>; events backfill|query "<sql>"');
    await exitAfterOutput(0);
  }catch(e){console.error((e as Error).message);await exitAfterOutput(1);}
}
if(args[0]==='quota') {
  // Spec 013 AC-10: the quota book, with the claims and agents waiting on it.
  const {readBook,quotaSummary}=await import('../src/quota/book.ts');
  const book=await readBook(paths);
  console.log(JSON.stringify({...book,summary:await quotaSummary(paths,new Date())},null,2));
  await exitAfterOutput(0);
}
if(args[0]==='aws'&&args[1]==='sso-expiry') {
  // Spec 068 AC-2: the SSO session's expiry from the CLI's cache; only expiresAt is read, and no aws is spawned.
  const profile=flag('--profile')??process.env.AWS_PROFILE??cfg.aws?.profile;
  if(!profile){console.error('no profile: pass --profile, set AWS_PROFILE, or add an aws block to agents/scheduler.yaml');process.exit(1);}
  const r=ssoExpiry(profile);
  if('error' in r){console.error(r.error);process.exit(1);}
  console.log(ssoExpiryText(r));
  process.exit(0);
}
if(args[0]==='claude') {
  // Spec 118 AC-6: when the harness's login ends, from `claude auth status`; nothing is written.
  if(args[1]!=='login-expiry'){console.error('usage: claude login-expiry');process.exit(1);}
  const r=await claudeLoginExpiry({now:()=>new Date()});
  if('error' in r){console.error(r.error);process.exit(1);}
  console.log(r.expires_at);
  process.exit(0);
}
if(args[0]==='console'&&args[1]==='state') {
  // Spec 051 AC-3: the laptop fallback; the snapshot as the console would receive it.
  const {buildConsoleState}=await import('../src/console/state.ts');
  console.log(JSON.stringify(await buildConsoleState({cfg,paths,parameters,log:actionLog,registry,metrics,now:()=>new Date()}),null,2));
  await exitAfterOutput(0);
}
if(args[0]==='console'&&args[1]==='check') {
  // Spec 129 AC-4: the deployed console, checked from the laptop; the API key is read here and printed nowhere.
  try {
    const url=flag('--url')??cfg.console?.url;
    if(!url)throw new Error('no console URL: pass --url or add a console block to agents/scheduler.yaml');
    const {checkConsole}=await import('../src/console/check.ts');
    const {readApiKey}=await import('../src/console/push.ts');
    const {buildConsoleState}=await import('../src/console/state.ts');
    const {cursor}=await import('../src/console/apply.ts');
    const credentialsPath=cfg.console?.credentials_path??expandHome('~/.config/panelator/console.json');
    const out=await checkConsole({url,clientId:flag('--client-id')??cfg.console?.github_client_id??'',fetch:globalThis.fetch,readKey:()=>readApiKey(credentialsPath),
      build:()=>buildConsoleState({cfg,paths,parameters,log:actionLog,registry,metrics,now:()=>new Date()}),
      cursor:()=>cursor({paths} as import('../src/actions/index.ts').ActionContext)});
    for(const line of out.lines)console.log(line);
    process.exit(out.ok?0:1);
  } catch(e) {console.error(`panelator-scheduler: ${(e as Error).message}`);process.exit(1);}
}
if(args[0]==='console'&&(args[1]==='deploy'||args[1]==='destroy')) {
  // Spec 051 AC-7: the hosting goes through spec 022's reservation and `aws` wrapper.
  const {deployConsole,destroyConsole}=await import('../src/console/deploy.ts');
  try {
    // Spec 129 AC-2: refused before any `aws` call and before reserving, rather than deploying without the domain.
    if(args[1]==='deploy'&&args.some(a=>/^--(domain|hosted-zone)(=|$)/.test(a)))throw new Error('a custom domain is not supported (spec 129, specs/129-console-deploy/spec.md); deploy without --domain and --hosted-zone');
    if(args[1]==='destroy')await destroyConsole(quietAwsContext);
    else {
      const {execSync}=await import('node:child_process');
      const consoleDir=join(repoRoot,'console');
      const {consoleSource}=await import('../src/console/source.ts');
      const credentialsPath=cfg.console?.credentials_path??expandHome('~/.config/panelator/console.json');
      await deployConsole({ctx:quietAwsContext,maintainer:cfg.maintainer,clientId:flag('--client-id')??cfg.console?.github_client_id??'',credentialsPath,
        templatePath:join(consoleDir,'infra','stack.yaml'),print:l=>console.log(l),
        build:async()=>{
          execSync('pnpm -F @panelator/console build',{cwd:repoRoot,stdio:'inherit'});
          execSync('pnpm -F @panelator/console build:api',{cwd:repoRoot,stdio:'inherit'});
          return {appDir:join(consoleDir,'dist'),lambdaZip:join(consoleDir,'dist-api','lambda.zip')};
        },
        source:()=>consoleSource(repoRoot)});
    }
    process.exit(0);
  } catch(e) {console.error(`panelator-scheduler: ${(e as Error).message}`);process.exit(1);}
}
if(args[0]==='aws-check'||args[0]==='aws') {
  // Spec 022 AC-3, AC-10: the setup check, the book, and a forced pull; no GitHub and no service auth.
  try {
    const out=args[0]==='aws-check'?await awsCheck(quietAwsContext):args[1]==='pull'?await awsPull(quietAwsContext):await awsStatus(quietAwsContext,has('--json'));
    for(const line of out.lines)console.log(line);
    process.exit(out.exitCode);
  }catch(e){console.error((e as Error).message);process.exit(1);}
}
if(['param','agent','action','cred','contacts','board','firmware'].includes(args[0])) {
  let client:GitHubClient|undefined;
  const remote=async()=>client??=new GitHubClient(createAppClient(cfg.app,await appPrivateKey(cfg,credStore)).octokit,cfg.repo);
  const ctx={paths,parameters,log:actionLog,levels,now:()=>new Date(),aws:quietAwsContext,gh:{rerunWorkflowRun:async(id:number)=>(await remote()).rerunWorkflowRun(id),cancelWorkflowRun:async(id:number)=>(await remote()).cancelWorkflowRun(id)},
   credentials:{store:credStore,catalogue,probe:{store:credStore,app:cfg.app,now:()=>new Date(),aws:awsForCheck,console:cfg.console,shim:{configPath:flag("--config")??defaultConfigPath,binDir,cataloguePath:join(agentsRoot,"credentials.yaml")}},configPaths:{'github-app-key':cfg.app.private_key_path,'telegram-bot':cfg.telegram!.credentials_path}}};
  try {
    const [command,verb,name,value]=args;
    // Spec 070 AC-12: the two views write nothing; the commands are action kinds.
    // The positional words, so a trailing --config or --agents-dir is not read as part of the command.
    const flags=['--config','--agents-dir'];
    const words=args.filter((a,i)=>!flags.includes(a)&&!flags.includes(args[i-1]));
    const [,sub,target]=words;
    if(command==='board'&&!sub)console.log(JSON.stringify(await readBoard(paths),null,2));
    else if(command==='firmware'&&!sub)console.log(JSON.stringify(await readReleases(paths),null,2));
    else if(command==='board'||command==='firmware') {
      const kind=command==='board'&&(sub==='back'||sub==='bricked')?`board_${sub}`:command==='firmware'&&(sub==='promote'||sub==='demote')?`firmware_${sub}`:null;
      if(!kind)throw new Error('usage: board [back|bricked <reason>]; firmware [promote <tag>|demote <tag> <reason>]');
      const kindArgs:Record<string,unknown>=kind==='board_back'?{}:kind==='board_bricked'?{reason:words.slice(2).join(' ')}:kind==='firmware_promote'?{tag:target}:{tag:target,reason:words.slice(3).join(' ')};
      const log=(rec:Record<string,unknown>)=>new ServiceLog(paths.serviceLog).write(rec);
      const firmware=cfg.firmware&&command==='firmware'?{gh:{setReleasePrerelease:async(tag:string,prerelease:boolean)=>(await remote()).setReleasePrerelease(tag,prerelease)}}:undefined;
      const row=await applyAction({...ctx,firmware,repoDir:repoRoot,serviceLog:log},{agent:'maintainer',run_id:'command',kind,args:kindArgs,why:`Maintainer command line ${command} ${sub} request`},'maintainer');
      if(row.status!=='applied')throw new Error(row.reason);console.log(JSON.stringify(row));
    }
    else if(command==='param'&&verb==='list')console.log(JSON.stringify(await parameters.all(),null,2));
    else if(command==='agent'&&verb==='list')console.log(JSON.stringify(Object.fromEntries(Object.entries(await listAgentStates(paths)).map(([name,state])=>[name,{...state,pending_event_count:state.pending_events.length}])),null,2));
    else if(command==='cred') {
      const readStdin=async()=>{let text='';for await(const chunk of process.stdin)text+=chunk;return text;};
      const out=await credCommand(verb,name,{ctx,readStdin});
      for(const line of out.lines)console.log(line);
      process.exit(out.exitCode);
    }
    else if(command==='contacts'&&(verb==='list'||verb==='remove')){const out=await contactsCommand(verb,name,{paths,now:()=>new Date()});for(const l of out.lines)console.log(l);process.exit(out.exitCode);}
    else if(command==='contacts'&&verb==='scope'){const out=await scopeCommand(words.slice(2),{paths,now:()=>new Date(),log:rec=>new ServiceLog(paths.serviceLog).write(rec)});for(const l of out.lines)console.log(l);process.exit(out.exitCode);}
    else if(command==='contacts'&&verb==='log'){
      const log=(rec:Record<string,unknown>)=>{serviceLog.write(rec);console.error(`contacts log: skipped ${rec.skipped}, recovered ${rec.recovered} line(s) at byte offsets ${(rec.offsets as number[]).join(', ')}`);};
      console.log(JSON.stringify(await readContactLog(paths,flag('--since'),log),null,2));
    }
    else if(command==='action'&&verb==='list')console.log(JSON.stringify(await actionLog.list(flag('--since')),null,2));
    else if(command==='param'&&verb==='set') {
      const def=parameters.definitions[name];if(!def)throw new Error(`undefined parameter ${name}`);
      const parsed=['number','boolean'].includes(def.type)?JSON.parse(value):value;
      const row=await applyAction(ctx,{agent:'maintainer',run_id:'command',kind:'set_parameter',args:{name,value:parsed},why:'Maintainer command line parameter change'},'maintainer');
      if(row.status!=='applied')throw new Error(row.reason);console.log(JSON.stringify(row));
    } else if(command==='param'&&verb==='mode') {
      console.log(JSON.stringify(await setParameterModeCommand(parameters,name,value)));
    } else if(command==='agent'&&['pause','resume','run'].includes(verb)) {
      if(!registry[name])throw new Error(`unknown agent ${name}`);
      const row=await applyAction(ctx,{agent:'maintainer',run_id:'command',kind:`${verb}_agent`,args:{name},why:`Maintainer command line ${verb} agent request`},'maintainer');
      if(row.status!=='applied')throw new Error(row.reason);console.log(JSON.stringify(row));
    } else if(command==='action'&&verb==='undo') {
      const row=await undoAction(ctx,name,'maintainer');if(row.status!=='applied')throw new Error(row.reason);console.log(JSON.stringify(row));
    } else throw new Error('usage: param list|set <name> <value>|mode <name> auto|locked; agent list|pause|resume|run <name>; action list [--since time]|undo <id>; contacts list|remove <party>|log [--since time]|scope [keep --until <YYYY-MM-DD>|keep --until-issue <n>|clear]; cred set|list|check|import|remove; claude login-expiry; quota; board [back|bricked <reason>]; firmware [promote <tag>|demote <tag> <reason>]');
    process.exit(0);
  }catch(e){console.error((e as Error).message);process.exit(1);}
}
await actionLog.markStalePending();

if (cfg.app.id === 0 || cfg.app.installation_id === 0) fail("GitHub App ids not set in agents/scheduler.yaml");
let privateKey: string;
let appKeySource: "store" | "file";
try {
  ({ key: privateKey, source: appKeySource } = await appPrivateKeySource(cfg, credStore));
} catch (e) {
  fail((e as Error).message);
}
let branch = "";
try {
  branch = execFileSync("git", ["-C", repoRoot, "symbolic-ref", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
} catch {
  /* detached HEAD */
}
if (branch !== "main") fail("service checkout must be on main");
// Stages push with the App token through the credential helper, which only applies to https remotes.
const origin = execFileSync("git", ["-C", repoRoot, "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
if (!origin.startsWith("https://")) fail(`origin must be an https URL (stages cannot push over SSH); got ${origin}`);

// Spec 351 AC-2: set while the service waits for GitHub, so that a stop cancels the requests then outstanding.
let startupSignal: AbortSignal | undefined;
const app = createAppClient(cfg.app, privateKey, (input, init) =>
  fetch(input, startupSignal ? { ...init, signal: init?.signal ? AbortSignal.any([init.signal, startupSignal]) : startupSignal } : init));
// Spec 100, 118: the real probes (GitHub's hosts over the global fetch, statfs; one small harness run for a login that failed).
const hostProbe = async () => {
  const result = await probeHost({ paths, fetch: globalThis.fetch, freeSpace: statfsFreeSpace, log: (rec) => serviceLog.write(rec), signal: startupSignal });
  startupSignal?.throwIfAborted();
  return result;
};
const harnessProbe = async () => {
  const signal = startupSignal;
  const result = await probeHarness({ adapter: adapterFor("claude"), log: (rec) => serviceLog.write(rec),
    spawn: signal ? (((command: string, args: string[], options: object) => spawn(command, args, { ...options, signal, killSignal: "SIGKILL" })) as typeof spawn) : undefined });
  signal?.throwIfAborted();
  return result;
};
// Spec 351: the service waits for GitHub in the pause the running service uses, and goes on with the same monitor.
let host: HostMonitor | undefined;
let token: Awaited<ReturnType<typeof app.refreshTokenFile>>;
let botLogin: string;
if (servicePath) {
  // AC-5: a finding raised while waiting reaches its subscribers before the scheduler exists.
  onFindingsQueued(paths, (count, offset, exclude) => emit(paths, registry, "finding_queued", { count, offset }, new Date(), exclude));
  host = new HostMonitor({ paths, now: () => new Date(), write: (rec) => serviceLog.write(rec), notifier,
    emitEvent: (event, payload, exclude) => emit(paths, registry, event, payload, new Date(), exclude),
    probe: hostProbe, probeHarness: harnessProbe, renewSteps: () => catalogue["claude-login"]?.renew_steps });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  startupSignal = abort.signal;
  try {
    // AC-3: the notice's channel does not wait for the poller; startTelegram below says when Telegram is off.
    const channel = await startTelegram(cfg, credStore, () => {}).catch(() => null);
    attachedTelegram = channel && withSendDeadline(channel);
    ({ token, botLogin } = await waitForGithub({ monitor: host, token: () => app.refreshTokenFile(paths, cfg.repo), botLogin: () => app.botLogin(), notifier, write: (rec) => serviceLog.write(rec), signal: abort.signal }));
  } catch (e) {
    if (abort.signal.aborted) process.exit(0);
    throw e;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    startupSignal = undefined;
    // The running service attaches the channel once its poller is up (spec 099 AC-6).
    attachedTelegram = null;
  }
} else {
  token = await app.refreshTokenFile(paths, cfg.repo);
  botLogin = await app.botLogin();
}
const scope = await checkInstallationScope({ app, installationId: cfg.app.installation_id, repo: cfg.repo, expected: expectedRepos(cfg) }).catch((e): ScopeResult => ({ status: "failed", reason: `scope check failed: ${(e as Error).message}` }));
if (scope.status === "failed") serviceLog.write({ kind: "contact-scope", reason: scope.reason });
if (has("--check-auth")) {
  console.log(`bot ${botLogin}, token expires ${token.expires_at}`);
  console.log(formatScopeAuthLine(scope, cfg.repo, await readScopeRecord(paths), expectedRepos(cfg)));
  process.exit(0);
}
const stopTokenRefresh = app.startTokenRefresh(paths, cfg.repo);
let stopLaneRefresh = (): void => {};
const stopRefresh = (): void => { stopTokenRefresh(); stopLaneRefresh(); };
const gh = new GitHubClient(app.octokit, cfg.repo);
// Spec 555 AC-6: the commit this process started from, read once, before any fast-forward.
let startCommit: string | null = null;
try { startCommit = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { startCommit = null; }
const gitIsAncestor = async (commit: string, of: string): Promise<boolean> => {
  try { execFileSync("git", ["-C", repoRoot, "merge-base", "--is-ancestor", commit, of], { stdio: "ignore" }); return true; } catch { return false; }
};

const inhibitor = new SleepInhibitor({ enabled: cfg.systemd.inhibit, log: (rec) => serviceLog.write(rec) });
// The lock never outlives the process, whatever path ends it.
process.on("exit", () => inhibitor.release());
const telegram=await startTelegram(cfg,credStore,rec=>serviceLog.write(rec));
// Spec 281 AC-3: judge at once without Telegram, otherwise once the channel attaches.
const judgeAtStartup=async()=>{await judgeScope(scope,{paths,repo:cfg.repo,expected:expectedRepos(cfg),telegram:attachedTelegram,telegramConfigured:Boolean(telegram),notifier,gh,now:()=>new Date(),log:rec=>serviceLog.write(rec)}).catch(e=>serviceLog.write({kind:'error',error:`contact-scope judgement: ${(e as Error).message}`}));};
if(!telegram)await judgeAtStartup();
// Spec 072 AC-2: the credentials this process reads from the store, fixed for its life.
const fromStore=new Set<string>();
if(appKeySource==='store')fromStore.add('github-app-key');
if(telegram?.source==='store')fromStore.add('telegram-bot');
let exitCode = 0;
let restartRequested = false;
// Spec 051 AC-1, AC-3, AC-4: the console is off without a `console` block.
const consoleView={issues:new Map<number,{title:string;class:string}>(),next:[] as number[]};
let consolePoller:import('../src/console/poll.ts').ConsolePoller|null=null;
let consoleWatch:{close():void}|null=null;
let consoleDep:{pusher:import('../src/console/push.ts').ConsolePusher;view:typeof consoleView}|undefined;
let consoleCheck:(()=>Promise<{ok:boolean;lines:string[]}>)|undefined;
let telegramPollerRef:TelegramPoller|null=null;
if(cfg.console){
  const {ConsolePusher}=await import('../src/console/push.ts');
  const {buildConsoleState}=await import('../src/console/state.ts');
  const consoleCfg=cfg.console;
  const snapshot=()=>buildConsoleState({cfg,paths,parameters,log:actionLog,registry,metrics,now:()=>new Date(),issues:()=>consoleView.issues,upNext:()=>consoleView.next,telegramUsername:()=>telegramPollerRef?.username??null});
  const pusher=new ConsolePusher({cfg:consoleCfg,fetch:globalThis.fetch,now:()=>new Date(),log:rec=>serviceLog.write(rec),build:snapshot});
  // Spec 324 AC-3: the check of `console check`, run while the charter reflection's input is built.
  const {checkConsole}=await import('../src/console/check.ts');
  const {readApiKey}=await import('../src/console/push.ts');
  const {cursor}=await import('../src/console/apply.ts');
  // A parse error quotes the file, which holds the key: the service's log gets none of it.
  const readKey=()=>readApiKey(consoleCfg.credentials_path).catch((e:Error)=>{throw e instanceof SyntaxError?new Error('the console credentials file is not JSON'):e;});
  consoleCheck=()=>checkConsole({url:consoleCfg.url,clientId:consoleCfg.github_client_id,fetch:globalThis.fetch,readKey,build:snapshot,
    cursor:()=>cursor({paths} as import('../src/actions/index.ts').ActionContext)});
  // AC-3: a question, claim, action or parameter write is seen on its state file and pushed, debounced by the pusher.
  const {watchConsoleSources}=await import('../src/console/watch.ts');
  consoleWatch=watchConsoleSources(paths,()=>pusher.notify(),rec=>serviceLog.write(rec));
  consoleDep={pusher,view:consoleView};
}else serviceLog.write({kind:'console',status:'off'});
// Spec 162 AC-1: after the state-space gate and every configuration check, so only a process that runs as the service counts.
if(servicePath)await logStart(paths,new Date(),rec=>serviceLog.write(rec),host);
const buildSpace = createBuildSpace({ paths, freeSpace: statfsFreeSpace, now: () => new Date(), log: (rec) => serviceLog.write(rec) });
// Spec 367: the automatic console deploy, only with both a `console` and an `aws` block; the check is the one built above.
let consoleAutoDeploy:import('../src/console/auto-deploy.ts').ConsoleAutoDeploy|undefined;
if(cfg.console&&cfg.aws&&consoleCheck){
  const {ConsoleAutoDeploy,makeBuild}=await import('../src/console/auto-deploy.ts');
  const {deployConsole}=await import('../src/console/deploy.ts');
  consoleAutoDeploy=new ConsoleAutoDeploy({repoDir:repoRoot,paths,ctx:awsContext,maintainer:cfg.maintainer,clientId:cfg.console.github_client_id??'',
    credentialsPath:cfg.console.credentials_path??expandHome('~/.config/panelator/console.json'),parameters,deployConsole,build:makeBuild(),check:consoleCheck,
    now:()=>new Date(),wait:ms=>new Promise(r=>setTimeout(r,ms)),log:rec=>serviceLog.write(rec),appendFindings,freeSpace:statfsFreeSpace});
}
// Spec 428 AC-10: the reminders' reader runs as a child with no shell, the environment it is handed, a time limit and a read limit.
const startReminderChild: ChildStarter = (req) =>
  new Promise((resolve) => {
    let done = false;
    const finish = (r: ChildOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(req.command, req.args, { cwd: req.cwd, env: req.env, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      resolve({ outcome: "spawn-failed" });
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ outcome: "timeout" });
    }, req.timeoutMs);
    child.stdout!.on("data", (c: Buffer) => {
      bytes += c.length;
      if (bytes > req.maxBytes) {
        child.kill("SIGKILL");
        finish({ outcome: "output-refused" });
      } else chunks.push(c);
    });
    child.on("error", () => finish({ outcome: "spawn-failed" }));
    child.on("close", (code) => finish(code === 0 ? { outcome: "ok", stdout: Buffer.concat(chunks).toString("utf8") } : { outcome: "exit-nonzero" }));
  });

const privateLane = await buildLaneCtx({ cfg, paths, app, notifier, repoDir: repoRoot, binDir, now: () => new Date(), log: (rec) => serviceLog.write(rec) });
// Spec 550 AC-4: the lane token on the same 50-minute timer as token.json, while the lane is ready.
if (privateLane) {
  const laneTimer = setInterval(() => { void refreshLaneIfReady(privateLane, { force: true }).catch((e) => serviceLog.write({ kind: "error", error: `lane token refresh: ${(e as Error).message}` })); }, TOKEN_REFRESH_MS);
  laneTimer.unref();
  stopLaneRefresh = () => clearInterval(laneTimer);
}
// Spec 558 AC-10: a public chain's reservation also skips the numbers the private lane holds.
const laneGit = async (cwd: string, args: string[]): Promise<string> => (await promisifyLane(execFileCb)("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;
const privateNumbers = privateLane && cfg.private_lane ? privateNumberSource(paths, new GitHubClient(app.octokit, cfg.private_lane.repo), laneGit) : undefined;
const scheduler: Scheduler = new Scheduler({
  privateLane, ...(privateNumbers ? { privateNumbers } : {}),
  buildSpace, outside: createOutsideReader({ repoDir: repoRoot, tempDir: tempDir(paths) }), cfg, paths, gh, telegram: null,scopeTelegramConfigured:Boolean(telegram),registry,metrics,credentials:{store:credStore,catalogue,warnDays:cfg.credentials.warn_days},plainFiles:{store:credStore,paths:{'github-app-key':cfg.app.private_key_path,...(cfg.telegram?{'telegram-bot':cfg.telegram.credentials_path}:{})},fromStore}, parameters, notifier,
  stages: loadStageDefinitions(join(agentsRoot, "stages")), agentsDir: agentsRoot, repoDir: repoRoot, binDir, configPath: flag("--config") ?? defaultConfigPath, cataloguePath: join(agentsRoot, "credentials.yaml"), catalogue, scope: () => checkInstallationScope({ app, installationId: cfg.app.installation_id, repo: cfg.repo, expected: expectedRepos(cfg) }), checkContext: { store: credStore, app: cfg.app, now: () => new Date(), aws: awsForCheck, console: cfg.console, shim:{configPath:flag("--config")??defaultConfigPath,binDir,cataloguePath:join(agentsRoot,"credentials.yaml")} },
  adapterFor: (h) => adapterFor(h), systemdScope: cfg.systemd.scope, now: () => new Date(),
  unitActive: (unit) => systemdUnitActive(unit, { enabled: cfg.systemd.scope }),
  stopUnit: (unit) => systemdStopUnit(unit, { enabled: cfg.systemd.scope }),
  refreshToken: () => app.refreshTokenFile(paths, cfg.repo).then(() => {}),
  log: (rec) => serviceLog.write(rec), fetchOrigin: () => fetchOrigin(repoRoot),
  aws: awsContext, advisoryNotice: { hourUtc: ADVISORY_NOTICE_HOUR_UTC }, advisoryFollow: { startCommit, isAncestor: gitIsAncestor, consoleCommit: async () => (await readDeployRecord(paths.consoleDeploy))?.commit ?? null }, hardwareReminders: { start: startReminderChild, node: process.execPath, env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" } }, hardwareConsoleEvidence: { start: startReminderChild, node: process.execPath, env: Object.fromEntries((['PATH', 'HOME', 'PANELATOR_HIL_PORT', 'GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT'] as const).flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]!]]))) }, botLogin, serviceLog, inhibitor, console: consoleDep, consoleCheck, consoleAutoDeploy,
  // Spec 100: the scheduler goes on with the service's host monitor; without one it builds its own around the probes.
  host, probeHost: hostProbe, probeHarness: harnessProbe,
  quotaProbe: () => startQuotaProbe({ paths, adapter: adapterFor("claude"), parameters, log: (rec) => serviceLog.write(rec), now: () => new Date() }),
  fastForward: () => fastForwardMain(repoRoot), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  monotonic: () => Number(process.hrtime.bigint() / 1_000_000n),
  // Called on every idle tick while a restart is pending; only the first call acts.
  // The process exits 75 (EX_TEMPFAIL) once run() returns, so Restart=on-failure restarts it.
  requestRestart: () => {
    if (restartRequested) return;
    restartRequested = true;
    serviceLog.write({ kind: "restart", reason: "tools/scheduler or agents changed on main" });
    exitCode = 75;
    stopRefresh();
    scheduler.stop("restart");
    void telegramPoller?.stop();void consolePoller?.stop();consoleWatch?.close();
  },
});

const telegramPoller=telegram?new TelegramPoller(telegram.client,paths.telegramOffset,cfg.telegram!.long_poll_timeout_s,u=>scheduler.handleTelegramUpdate(u),rec=>serviceLog.write(rec),undefined,u=>scheduler.confirmTelegramUpdate(u),async()=>{attachedTelegram=telegram;scheduler.setTelegram(telegram);await judgeAtStartup();}):null;
telegramPoller?.start();
telegramPollerRef=telegramPoller;
if(cfg.console&&consoleDep){
  const {ConsolePoller}=await import('../src/console/poll.ts');
  const action=():import('../src/actions/index.ts').ActionContext=>({paths,parameters,log:actionLog,levels,now:()=>new Date(),gh:{rerunWorkflowRun:async()=>{throw new Error('not offered by the console');},cancelWorkflowRun:async()=>{throw new Error('not offered by the console');}}});
  consolePoller=new ConsolePoller({cfg:cfg.console,fetch:globalThis.fetch,action,pusher:consoleDep.pusher,log:rec=>serviceLog.write(rec)});
  consolePoller.start();
}
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => {scheduler.stop(sig);void telegramPoller?.stop();void consolePoller?.stop();consoleWatch?.close();});

starting=false;process.removeAllListeners('uncaughtException');
process.on('unhandledRejection',unhandledRejectionHandler(rec=>serviceLog.write(rec)));
if (has("--once")) {
  const info = await scheduler.tick();
  console.log(JSON.stringify(info));
  while (scheduler.active > 0) await new Promise((r) => setTimeout(r, 1000));
  scheduler.stop("once");
}
await scheduler.run();
await telegramPoller?.stop();
await consolePoller?.stop();consoleWatch?.close();
stopRefresh();
process.exit(exitCode);
