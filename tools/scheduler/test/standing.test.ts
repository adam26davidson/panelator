import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {initializeAgents,readAgentState,writeAgentState,updateAgentState,pruneRemovedAgents} from '../src/standing/state.ts';
import {emit,EVENT_NAMES,watchMainChecks} from '../src/standing/events.ts';
import {mainWatchedChecks} from '../src/config.ts';
import {loadParameterDefinitions} from '../src/parameters/definitions.ts';
import {ParameterStore} from '../src/parameters/store.ts';
import {buildAuditInput} from '../src/standing/audit-input.ts';
import {registryActionsCheck,KINDS} from '../src/actions/index.ts';
import type {GitHubClient} from '../src/github/client.ts';
import { loadRegistry, parseDuration, renderStandingPrompt } from '../src/standing/registry.ts';
import { agentsDir } from '../src/config.ts';
import {runStandingAgent} from '../src/standing/run.ts';
import {readJsonLines} from '../src/state/jsonl.ts';
import {standingWorld,RATE_LIMITED,NETWORK_DOWN,type Scripted} from './helpers/e2e-routes.ts';
import {observeRun} from '../src/quota/book.ts';
import {vi} from 'vitest';
const text = `---
name: test
kind: standing
trigger: {schedule: 1d, events: [merge]}
harness: claude
model: test
tier: strong
bounds: {timeout_min: 10, max_turns: 10, max_cost_usd: 1}
permission: no-prompt
worktree: none
profile: none
input: audit-input
output: standing-result
---
Hello {{agent}}
`;
it('the filer prompt carries the stops_pipeline rule and input name (spec 063 AC-3)',()=>{
 const text=readFileSync(join(agentsDir,'standing','findings-filer.md'),'utf8');
 expect(text).toContain('issue.stops_pipeline');expect(text).toContain('stops every run or every PR');expect(text).toContain('stops_pipeline_label');
});
it('the meta prompt works from the overview and keeps its bounds and questions (spec 325 AC-3)',()=>{
 const def=loadRegistry(join(agentsDir,'standing'),EVENT_NAMES,registryActionsCheck(join(agentsDir,'actions.yaml')))['meta-reflection']!;
 expect(def).toMatchObject({model:'claude-fable-5-2',tier:'strong',trigger:{schedule:'30d'},actions:[],bounds:{timeout_min:45,max_turns:80,max_cost_usd:8}});
 const prompt=def.prompt.replace(/\s+/g,' ');
 for(const part of ['meta-reflection-overview-v1','`manifest`','read the current metrics and your own previous plan','Do not bulk-read every evidence file','never evidence that the omitted work, questions or data do not exist','state the limitation and defer the item','small actionable plan',
  'does each metric still track the charter goal','learned the metric','lead to merged changes','gaps, tiny n, missing events','prompt or cadence wrong','Ranking of plan items','## Rationale','Take no direct actions','never post to GitHub'])expect(prompt).toContain(part);
 expect(def.prompt).not.toContain('{{parameters}}');
});
describe('trigger.min_events (spec 028 AC-4)', () => {
  const withTrigger = (t: string) => text.replace('trigger: {schedule: 1d, events: [merge]}', `trigger: ${t}`);
  const load = (s: string) => { const dir = mkdtempSync(join(tmpdir(), 'registry-')); writeFileSync(join(dir, 'test.md'), s); return loadRegistry(dir, ['merge'], []); };
  it('accepts min_events with events and rejects 0 or a missing events list', () => {
    expect(load(withTrigger('{schedule: 7d, events: [merge], min_events: 10}')).test.trigger.min_events).toBe(10);
    expect(() => load(withTrigger('{schedule: 7d, events: [merge], min_events: 0}'))).toThrow();
    expect(() => load(withTrigger('{schedule: 7d, min_events: 3}'))).toThrow(/min_events needs events/);
  });
  it('leaves the filer and the audit on the default', () => {
    const r = loadRegistry(join(agentsDir, 'standing'), EVENT_NAMES, Object.keys(KINDS));
    expect(r['findings-filer']!.trigger.min_events).toBeUndefined();
    expect(r['action-audit']!.trigger.min_events).toBeUndefined();
  });
});
describe('standing registry', () => {
  function load(s = text) { const dir = mkdtempSync(join(tmpdir(), 'registry-')); writeFileSync(join(dir, 'test.md'), s); return loadRegistry(dir, ['merge'], []); }
  it('loads and renders', () => {
    const d = load().test;
    expect(d.actions).toEqual([]);
    expect(d).toMatchObject({name:'test',kind:'standing',trigger:{schedule:'1d',events:['merge']},tier:'strong',worktree:'none',profile:'none',input:'audit-input',output:'standing-result',bounds:{timeout_min:10,max_turns:10,max_cost_usd:1},prompt:'Hello {{agent}}\n'});
    expect(renderStandingPrompt(d.prompt, {agent:'test'})).toBe('Hello test\n');
  });
  it.each([
    ['schedule: 1d','schedule: 1.5d'], ['tier: strong','tier: strong\neffort: high'], ['tier: strong','tier: strong\nindependent: true\nfallback: other'], ['tier: strong','tier: standard\nfallback: other'],
  ])('loads %s -> %s', (a,b) => expect(() => load(text.replace(a,b))).not.toThrow());
  const P = '"^[a-z][a-z0-9-]*$" {"pattern":"^[a-z][a-z0-9-]*$"}';
  it.each([
    ['input: audit-input','input: audit-input\nunknown: true',': / must NOT have additional properties {"additionalProperty":"unknown"}'],
    ['name: test\n','',`: / must have required property 'name' {"missingProperty":"name"}`],
    ['worktree: none','worktree: issue',': /worktree must be equal to one of the allowed values {"allowedValues":["fresh","none"]}'],
    ['input: audit-input','input: audit-input\neffort: 3',': /effort must be string {"type":"string"}'],
    ['name: test','name: Bad Name',`: /name must match pattern ${P}`],
    ['profile: none',"profile: ''",`: /profile must match pattern ${P}`],
    ['trigger: {schedule: 1d, events: [merge]}','trigger: {}',': /trigger must NOT have fewer than 1 properties {"limit":1}'],
    ['trigger: {schedule: 1d, events: [merge]}','trigger: {schedule: 1d, foo: 1}',': /trigger must NOT have additional properties {"additionalProperty":"foo"}'],
    ['trigger: {schedule: 1d, events: [merge]}','trigger: {events: []}',': /trigger/events must NOT have fewer than 1 items {"limit":1}'],
    ['trigger: {schedule: 1d, events: [merge]}','trigger: {schedule: soon}',': /trigger/schedule must match pattern'],
    ['trigger: {schedule: 1d, events: [merge]}','trigger: [merge]',': /trigger must be object {"type":"object"}'],
    ['schedule: 1d','schedule: 1m',': trigger.schedule must be between 1h and 30d'],
    ['schedule: 1d','schedule: 31d',': trigger.schedule must be between 1h and 30d'],
    ['events: [merge]','events: [oops]',': trigger.events unknown or empty'],
    ['input: audit-input','input: audit-input\nactions: [oops]',': actions contains unknown kind'],
    ['profile: none','profile: from-issue',': profile must be none or a profile name'],
    ['output: standing-result','output: plan-result',': output must extend standing-result'],
    ['input: audit-input','input: nope',': input schema missing'],
    ['tier: strong','tier: strong\nfallback: other',': a strong-tier stage may not name a fallback unless independent'],
    ['name: test','name: other',': name must equal file name'],
    ['kind: standing','kind: wrong',': kind must be agent or standing'],
  ])('rejects %s -> %s with the exact message', (a,b,msg) => expect(() => load(text.replace(a,b))).toThrow(msg));
  it.each([['kind: standing','kind: wrong'], ['schedule: 1d','schedule: 1m'], ['events: [merge]','events: [oops]'], ['name: test','name: other'], ['worktree: none','worktree: issue'], ['tier: strong','tier: strong\nfallback: other'], ['input: audit-input','input: audit-input\nunknown: true'], ['output: standing-result','output: plan-result'], ['profile: none\n',''], ['profile: none','profile: none\nactions: [oops]']])('rejects %s -> %s', (a,b) => expect(() => load(text.replace(a,b))).toThrow(/test.md/));
  it('rejects unknown placeholders', () => expect(() => renderStandingPrompt('{{oops}}', {})).toThrow());
  it('loads every real agent and cross-checks action code', () => {
    const kinds=registryActionsCheck('agents/actions.yaml');
    expect(Object.keys(loadRegistry('agents/standing',EVENT_NAMES,kinds)).sort()).toEqual(['action-audit','charter-reflection','credential-check','delivery-reflection','disclosure-check','findings-filer','infra-health','meta-reflection']);
  });
  it('still loads an agent that names a kind raised to level 2', async()=>{
    const dir=await mkdtemp(join(tmpdir(),'level2-'));
    const actions=join(dir,'actions.yaml');await writeFile(actions,(await readFile('agents/actions.yaml','utf8')).replace('level: 1','level: 2'));
    const defs=join(dir,'standing');const {mkdir}=await import('node:fs/promises');await mkdir(defs);
    await writeFile(join(defs,'test.md'),text.replace('profile: none','profile: none\nactions: [set_parameter]'));
    expect(loadRegistry(defs,['merge'],registryActionsCheck(actions)).test.actions).toEqual(['set_parameter']);
  });
  it('parses durations', () => { expect(parseDuration('1h')).toBe(3600000); expect(parseDuration('2d')).toBe(172800000); expect(() => parseDuration('bad')).toThrow(); });
});
async function stateSetup(){
 const paths=statePaths(await mkdtemp(join(tmpdir(),'standing-')));await ensureStateDirs(paths);
 const registry=loadRegistry('agents/standing',EVENT_NAMES,registryActionsCheck('agents/actions.yaml'));
 const parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},registry));
 const now=new Date('2026-10-01');await initializeAgents(paths,registry,parameters,now);return {paths,registry,parameters,now};
}
it('initializes one interval out, deduplicates events, preserves concurrent deliveries and history',async()=>{
 const {paths,registry,parameters,now}=await stateSetup();
 expect((await readAgentState(paths,'findings-filer'))?.next_run).toBe('2026-10-02T00:00:00.000Z');
 await Promise.all([emit(paths,registry,'finding_queued',{count:1},now),emit(paths,registry,'issue_abandoned',{issue:1},now)]);
 await emit(paths,registry,'finding_queued',{count:1},now);
 expect((await readAgentState(paths,'findings-filer'))?.pending_events).toHaveLength(2);
 await initializeAgents(paths,registry,parameters,new Date('2026-10-03'));
 expect((await readAgentState(paths,'findings-filer'))?.next_run).toBe('2026-10-02T00:00:00.000Z');
 await pruneRemovedAgents(paths,{},parameters,now);expect((await readAgentState(paths,'findings-filer'))?.removed_at).toBe(now.toISOString());
 await pruneRemovedAgents(paths,{},parameters,new Date('2026-11-02'));expect(await readAgentState(paths,'findings-filer')).toBeNull();
});
it('builds the action audit from the context window, grouped by kind and status',async()=>{
 const {paths}=await stateSetup();
 await writeFile(paths.actionsLog,[{at:'2026-08-01',kind:'set_parameter',status:'failed'},{at:'2026-10-01',kind:'set_parameter',status:'undone'},{at:'2026-10-20',kind:'set_parameter',status:'refused'}].map(r=>JSON.stringify(r)).join('\n')+'\n');
 await writeFile(paths.parametersHistory,JSON.stringify({name:'slots',old:1,new:2})+'\n');
 const input=await buildAuditInput(paths,'2026-10-10T00:00:00Z',new Date('2026-10-27'));
 expect(input.kinds.set_parameter.entries).toHaveLength(2);expect(input.kinds.set_parameter.undone).toBe(1);expect(input.kinds.set_parameter.refused).toBe(1);expect(input.parameter_history).toHaveLength(1);
});
it('builds the action audit over torn lines and reports each file (spec 103 AC-5)',async()=>{
 const {paths}=await stateSetup();const NUL='\u0000'.repeat(20);
 const row=(at:string,status:string)=>JSON.stringify({at,kind:'set_parameter',status});
 await writeFile(paths.actionsLog,[row('2026-10-01','applied'),NUL,NUL+row('2026-10-20','refused')].join('\n')+'\n');
 await writeFile(paths.parametersHistory,[JSON.stringify({name:'slots',old:1,new:2}),NUL].join('\n')+'\n');
 const logs:Record<string,unknown>[]=[];
 const input=await buildAuditInput(paths,'2026-10-10T00:00:00Z',new Date('2026-10-27'),r=>{logs.push(r);});
 expect(input.kinds.set_parameter.entries).toHaveLength(2);expect(input.kinds.set_parameter.refused).toBe(1);expect(input.parameter_history).toHaveLength(1);
 expect(logs.map(l=>[l.kind,l.file,l.skipped,l.recovered])).toEqual([['jsonl-skipped-lines',paths.actionsLog,1,1],['jsonl-skipped-lines',paths.parametersHistory,1,0]]);
});
it('persists main check transitions without repeating after restart',async()=>{
 const {paths,registry,now}=await stateSetup();
 registry['findings-filer'].trigger.events!.push('ci_failure_main');
 const gh={checks:async()=>({runs:[{name:'test',id:9,status:'completed'}],failed:[{name:'test',id:9}]})} as unknown as GitHubClient;
 await watchMainChecks(gh,paths,registry,'sha',['test'],now);await watchMainChecks(gh,paths,registry,'sha',['test'],now);
 expect((await readAgentState(paths,'findings-filer'))?.pending_events).toHaveLength(1);
 expect(JSON.parse(await readFile(paths.mainChecks,'utf8'))).toEqual({$sha:'sha',test:'failed'});
 await watchMainChecks(gh,paths,registry,'new-sha',['test'],now);
 expect((await readAgentState(paths,'findings-filer'))?.pending_events).toHaveLength(2);
});
it('contents that are not a JSON object are no previous state, logged once and rewritten (spec 526 AC-1, AC-2, AC-3)',async()=>{
 const gh={checks:async()=>({runs:[{name:'test',id:9,status:'completed'}],failed:[{name:'test',id:9}]})} as unknown as GitHubClient;
 for(const [contents,withLog] of [['',true],['  \n',true],['\u0000'.repeat(20),true],['{"$sha":',true],['null',true],['[]',true],['7',true],['"x"',true],['',false]] as [string,boolean][]) {
  const {paths,registry,now}=await stateSetup();registry['findings-filer'].trigger.events!.push('ci_failure_main');
  await writeFile(paths.mainChecks,contents);const logs:Record<string,unknown>[]=[];
  const pending=async()=>(await readAgentState(paths,'findings-filer'))!.pending_events;
  await watchMainChecks(gh,paths,registry,'sha',['test'],now,withLog?r=>{logs.push(r);}:undefined);
  expect(await pending()).toHaveLength(1);
  expect(JSON.parse(await readFile(paths.mainChecks,'utf8'))).toEqual({$sha:'sha',test:'failed'});
  if(withLog){expect(logs).toHaveLength(1);expect(logs[0]).toMatchObject({kind:'state-file-unreadable',file:paths.mainChecks});expect(typeof logs[0].error).toBe('string');expect((logs[0].error as string).length).toBeGreaterThan(0);}
  // Consume the event so emit's own deduplication cannot mask a repeat.
  await updateAgentState(paths,'findings-filer',s=>({...s,pending_events:[]}));
  await watchMainChecks(gh,paths,registry,'sha',['test'],now,r=>{logs.push(r);});
  expect(await pending()).toHaveLength(0);expect(logs).toHaveLength(withLog?1:0);
 }
});
it('a missing file or a JSON object logs nothing, and a directory rejects (spec 526 AC-3, AC-5)',async()=>{
 const {paths,registry,now}=await stateSetup();registry['findings-filer'].trigger.events!.push('ci_failure_main');
 const calls:unknown[]=[];const gh={checks:async()=>{calls.push(1);return {runs:[{name:'test',id:9,status:'completed'}],failed:[{name:'test',id:9}]};}} as unknown as GitHubClient;
 const logs:Record<string,unknown>[]=[];const log=(r:Record<string,unknown>)=>{logs.push(r);};
 await watchMainChecks(gh,paths,registry,'sha',['test'],now,log);
 await writeFile(paths.mainChecks,JSON.stringify({$sha:'sha',test:'failed'}));
 await watchMainChecks(gh,paths,registry,'sha',['test'],now,log);
 expect(logs).toEqual([]);
 const {rm,mkdir}=await import('node:fs/promises');await rm(paths.mainChecks);await mkdir(paths.mainChecks);
 await updateAgentState(paths,'findings-filer',s=>({...s,pending_events:[]}));calls.length=0;
 await expect(watchMainChecks(gh,paths,registry,'sha',['test'],now,log)).rejects.toMatchObject({code:'EISDIR'});
 expect((await readAgentState(paths,'findings-filer'))!.pending_events).toEqual([]);expect(logs).toEqual([]);expect(calls).toEqual([]);
});
it('the watcher reads the required and the watched checks in one call (spec 220 AC-5)',async()=>{
 const {paths,registry,now}=await stateSetup();
 registry['findings-filer'].trigger.events!.push('ci_failure_main');
 const calls:unknown[][]=[];
 const gh={checks:async(...a:unknown[])=>{calls.push(a);return {runs:[{name:'test',id:9,status:'completed'},{name:'yanked',id:11,status:'completed',details_url:'https://github.com/o/r/actions/runs/1011/job/11'}],failed:[{name:'yanked',id:11}]};}} as unknown as GitHubClient;
 await watchMainChecks(gh,paths,registry,'sha',mainWatchedChecks({required_checks:['test'],watched_checks:['yanked']}),now);
 expect(calls).toEqual([['sha',['test','yanked']]]);
 expect((await readAgentState(paths,'findings-filer'))?.pending_events.map(e=>e.payload)).toEqual([{check:'yanked',run_id:1011,sha:'sha'}]);
 expect(JSON.parse(await readFile(paths.mainChecks,'utf8'))).toEqual({$sha:'sha',test:'passing',yanked:'failed'});
 // An empty required list still means every check run on the head, the watched ones among them.
 expect(mainWatchedChecks({required_checks:[],watched_checks:['yanked']})).toEqual([]);
});
it('emit with an excluded agent delivers to every other subscriber and changes nothing else (spec 020 AC-1, AC-3, AC-4)',async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'standing-')));await ensureStateDirs(paths);
 const registry=loadRegistry('agents/standing',EVENT_NAMES,registryActionsCheck('agents/actions.yaml'));
 registry['second-filer']={...registry['findings-filer'],name:'second-filer'};
 const parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},registry));
 const now=new Date('2026-10-01');await initializeAgents(paths,registry,parameters,now);
 const events=async(name:string)=>(await readAgentState(paths,name))!.pending_events;
 await emit(paths,registry,'finding_queued',{count:1,offset:0},now,'findings-filer');
 expect(await events('findings-filer')).toEqual([]);
 expect(await events('second-filer')).toEqual([{event:'finding_queued',payload:{count:1,offset:0},at:now.toISOString()}]);
 await emit(paths,registry,'finding_queued',{count:1,offset:0},now);
 expect(await events('second-filer')).toHaveLength(1);expect(await events('findings-filer')).toHaveLength(1);
 await expect(emit(paths,registry,'nope',{},now,'findings-filer')).rejects.toThrow('unknown event nope');
});

describe('failed_runs in the agent state (spec 181 AC-7)',()=>{
 it('is an optional non-negative integer',async()=>{
  const {paths}=await stateSetup();const s=(await readAgentState(paths,'findings-filer'))!;
  expect(s.failed_runs).toBeUndefined();
  await writeAgentState(paths,'findings-filer',{...s,failed_runs:4});
  expect((await readAgentState(paths,'findings-filer'))?.failed_runs).toBe(4);
  for(const bad of [-1,1.5])await expect(writeAgentState(paths,'findings-filer',{...s,failed_runs:bad})).rejects.toThrow(/invalid agent state/);
 });
});
describe('agent state is checked before it is written (spec 086 AC-5)',()=>{
 const good={last_run:null,next_run:null,pending_events:[],paused:false,paused_by:null,failures:0};
 it('rejects invalid states and leaves the file unchanged',async()=>{
  const paths=statePaths(await mkdtemp(join(tmpdir(),'state-')));await ensureStateDirs(paths);
  await writeAgentState(paths,'test',good);
  const file=join(paths.agents,'test.json'),before=await readFile(file,'utf8');
  const bad:[Record<string,unknown>,string][]=[
   [{...good,bogus:1},'/ must NOT have additional properties {"additionalProperty":"bogus"}'],
   [{...good,running:{run_id:'r'}},"/running must have required property 'started_at' {\"missingProperty\":\"started_at\"}"],
   [{...good,failures:-1},'/failures must be >= 0 {"comparison":">=","limit":0}'],
  ];
  for(const [s,msg] of bad){
   await expect(writeAgentState(paths,'test',s as never)).rejects.toThrow(`invalid agent state test: ${msg}`);
   await expect(updateAgentState(paths,'test',()=>s as never)).rejects.toThrow(`invalid agent state test: ${msg}`);
   expect(await readFile(file,'utf8')).toBe(before);
  }
 });
});

describe('trigger.min_interval (spec 239 AC-1)', () => {
  const withTrigger = (t: string) => {
    const d = mkdtempSync(join(tmpdir(), 'mi-'));
    writeFileSync(join(d, 'test.md'), readFileSync(join(agentsDir, 'standing', 'delivery-reflection.md'), 'utf8').replace(/^trigger:.*$/m, `trigger: ${t}`).replace('name: delivery-reflection', 'name: test'));
    return loadRegistry(d, EVENT_NAMES, Object.keys(KINDS));
  };
  it('accepts 24h with events', () => {
    expect(withTrigger('{schedule: 7d, events: [merge], min_events: 30, min_interval: 24h}').test!.trigger.min_interval).toBe('24h');
  });
  it.each(['30m', '31d', 'daily'])('rejects %s', v => {
    expect(() => withTrigger(`{schedule: 7d, events: [merge], min_interval: ${v}}`)).toThrow(/min_interval/);
  });
  it('rejects min_interval without events', () => {
    expect(() => withTrigger('{schedule: 7d, min_interval: 24h}')).toThrow(/min_interval/);
  });
  it('only delivery-reflection sets it, and its prompt carries the 7-day rule', () => {
    const r = loadRegistry(join(agentsDir, 'standing'), EVENT_NAMES, Object.keys(KINDS));
    expect(Object.values(r).filter(d => d.trigger.min_interval !== undefined).map(d => d.name)).toEqual(['delivery-reflection']);
    const body = r['delivery-reflection']!.prompt;
    const start = body.indexOf('Before pointing an item at an existing issue');
    expect(start).toBeGreaterThan(-1);
    const rule = body.slice(start, body.indexOf('Prefer few, specific items', start));
    expect(rule.length).toBeGreaterThan(0);
    for (const w of ['pointed_by', '7 days', 'deferred']) expect(rule).toContain(w);
  });
});

describe('the reflection agents (spec 028 AC-1 to AC-3)', () => {
  const r = loadRegistry(join(agentsDir, 'standing'), EVENT_NAMES, Object.keys(KINDS));
  const bounds = { timeout_min: 45, max_turns: 80, max_cost_usd: 8 };
  it('registers the seven standing agents', () => {
    expect(Object.keys(r).sort()).toEqual(['action-audit', 'charter-reflection', 'credential-check', 'delivery-reflection', 'disclosure-check', 'findings-filer', 'infra-health', 'meta-reflection']);
  });
  it('delivery waits for ten merges, charter weekly, meta monthly', () => {
    expect(r['delivery-reflection']).toMatchObject({ tier: 'strong', harness: 'claude', worktree: 'fresh', trigger: { schedule: '7d', events: ['merge'], min_events: 30, min_interval: '24h' }, bounds, actions: ['set_parameter', 'pause_agent', 'resume_agent', 'run_agent'], input: 'reflection-input', output: 'reflection-result' });
    expect(r['charter-reflection']).toMatchObject({ trigger: { schedule: '7d' }, bounds, actions: ['set_parameter', 'pause_agent', 'resume_agent', 'run_agent'] });
    expect(r['meta-reflection']).toMatchObject({ trigger: { schedule: '30d' }, bounds, actions: [] });
  });
  it('the charter prompt judges the console from the input (spec 324 AC-5)', () => {
    const body = r['charter-reflection']!.prompt.replace(/\s+/g, ' ');
    expect(body).not.toContain('does not exist');
    for (const w of ['console_available', '`console`', '`url`', 'deployed_commit', 'main_commit', 'behind_main', 'last_check_at', 'last_check_ok', 'tests included', 'no client id', 'failed check', 'existing_issue', '`parameters`']) expect(body).toContain(w);
  });
  it('the charter prompt cites the contacts metric and the weekly label view (spec 372 AC-5, spec 475 AC-5)', () => {
    const body = r['charter-reflection']!.prompt.replace(/\s+/g, ' ');
    expect(body).not.toContain('raw groups');
    expect(body).not.toContain('lower than the period-wide');
    for (const w of ['maintainer_contacts_per_week', 'maintainer_contacts_by_week', 'by_label', 'automate_contact', 'before and after', 'partial week', 'limitation', 'channel is `log`', 'lower than `events_summary`', 'questions_per_week', 'recurring: true', 'deferred', 'causal']) expect(body).toContain(w);
  });
  it('every prompt renders and forbids posting to GitHub', () => {
    for (const n of ['delivery-reflection', 'charter-reflection', 'meta-reflection']) {
      const out = renderStandingPrompt(r[n]!.prompt, { agent: n, events: '{}', parameters: '{}', profile_instructions: '', since: 'x', result_path: '/r.json' });
      expect(out).toContain('never post to GitHub');
    }
  });
});

describe('a prompt that is too long is not retried, and failed runs are counted (spec 181 AC-6, AC-7)',()=>{
 const TOO_LONG='Prompt is too long · the request is ~1182119 tokens (limit 1000000)';
 const AGENT='operator';
 /** A world in which only `operator` runs; a scripted `undefined` fails with `reason`. */
 async function world(results:Scripted[],reason?:string){
  const w=await standingWorld({[AGENT]:results});
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  if(reason)w.deps.adapterFor=()=>({...w.adapter,judge:(e:unknown[],exit:number|null,t:boolean)=>{const j=w.adapter.judge(e,exit,t);return j.reason==='exit'?{...j,reason}:j;}});
  for(const name of Object.keys(w.registry).filter(n=>n!==AGENT))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  const state=async()=>(await readAgentState(w.paths,AGENT))!;
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters},w.registry[AGENT]!,await state());
  const tick=async()=>{await w.scheduler.tick();for(let i=0;i<1000&&w.scheduler.active;i++)await new Promise(r=>setTimeout(r,25));};
  const runs=()=>w.adapter.runs.filter(r=>r.stage===AGENT);
  const recorded=async()=>(await readJsonLines<{kind:string;payload:{outcome:string;error?:string}}>(join(w.paths.events,'2026-10.jsonl'))).filter(e=>e.kind==='agent.run');
  const findings=async()=>(await readJsonLines<{finding:Record<string,string>}>(w.paths.findingsQueue)).map(f=>f.finding);
  return {w,logs,state,wake,tick,runs,recorded,findings};
 }
 it.each([0,1])('reports at once with failures at %i: one launch, one finding, one notification',async(failures)=>{
  const t=await world([undefined,{summary:'never'}],TOO_LONG);
  const event={event:'merge',payload:{},at:'2026-10-01T00:00:00.000Z'};
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),failures,pending_events:[event]});
  const due=new Date('2026-10-01T02:00:00Z');t.w.setNow(due);
  await t.tick();
  expect(t.runs()).toHaveLength(1);
  expect((await t.recorded()).map(e=>e.payload)).toMatchObject([{outcome:'failed',error:TOO_LONG}]);
  const dir=readdirSync(t.w.paths.runs).find(d=>d.startsWith('standing-operator'))!;
  const input_bytes=Buffer.byteLength(JSON.stringify(JSON.parse(readFileSync(join(t.w.paths.runs,dir,'input.json'),'utf8'))));
  expect(t.logs.filter(l=>l.kind==='standing-no-retry')).toEqual([{kind:'standing-no-retry',agent:AGENT,reason:'prompt too long',input_bytes}]);
  expect(await t.state()).toMatchObject({failures:0,failed_runs:1,pending_events:[],next_run:'2026-10-01T03:00:00.000Z',last_run:{outcome:'failed'}});
  expect(await t.findings()).toEqual([{what:'standing agent operator failed without retry: prompt too long',where:'agents/standing/operator.md',evidence:`${TOO_LONG}; input_bytes ${input_bytes}`,noticed_how:'standing run prompt too long'}]);
  expect(t.w.notifications).toHaveLength(1);
  expect(t.w.notifications[0]).toMatchObject({issue:0,gate:'standing',label:'operator:failed:prompt too long',text:expect.stringContaining('prompt too long')});
  t.w.setNow(new Date('2026-10-01T02:59:00Z'));await t.tick();
  expect(t.runs()).toHaveLength(1);
 },30000);
 it('another failure reason is retried at the next tick as before, and the first attempt counts no failed run',async()=>{
  const t=await world([undefined,undefined]);
  t.w.setNow(new Date('2026-10-01T02:00:00Z'));await t.tick();
  expect(await t.state()).toMatchObject({failures:1,last_run:null});
  expect((await t.state()).failed_runs).toBeUndefined();
  expect(t.logs.filter(l=>l.kind==='standing-no-retry')).toEqual([]);
  await t.tick();
  expect(t.runs()).toHaveLength(2);
  expect(await t.state()).toMatchObject({failures:0,failed_runs:1});
 },30000);
 it('counts four failed runs and clears the count on an ok one',async()=>{
  const t=await world([...Array(8).fill(undefined),{summary:'all well'}]);
  for(let i=0;i<8;i++)await t.wake();
  expect(await t.state()).toMatchObject({failures:0,failed_runs:4});
  await t.wake();
  expect(await t.state()).toMatchObject({failures:0,failed_runs:0,last_run:{outcome:'ok'}});
 },60000);
 it('leaves the count alone on a quota postponement',async()=>{
  const t=await world([RATE_LIMITED]);
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),failed_runs:2});
  await t.wake();
  expect(await t.state()).toMatchObject({failures:0,failed_runs:2,postponed_until:expect.any(String)});
 },30000);
});

describe('a run that reached its cost bound is not retried (spec 325 AC-4, AC-5)',()=>{
 const AGENT='operator';
 type End={outcome:'bounds'|'timeout'|'failed'|'ok';reason:string|null};
 const SPENT:End={outcome:'bounds',reason:'max budget reached'};
 /** Only `operator` runs; its Nth run is judged `ends[N]` (the script's own judgement when absent). */
 async function world(results:Scripted[],ends:(End|undefined)[],cost:number|null=14.42){
  const w=await standingWorld({[AGENT]:results});
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  let n=0;
  w.deps.adapterFor=()=>({...w.adapter,
   judge:(e:unknown[],exit:number|null,t:boolean)=>{const end=ends[n++];return end?{...end,apiErrorStatus:null,finalText:null}:w.adapter.judge(e,exit,t);},
   usage:(e:unknown[])=>({...w.adapter.usage(e),cost_usd:cost}),
  });
  for(const name of Object.keys(w.registry).filter(n=>n!==AGENT))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  const state=async()=>(await readAgentState(w.paths,AGENT))!;
  const tick=async()=>{await w.scheduler.tick();for(let i=0;i<1000&&w.scheduler.active;i++)await new Promise(r=>setTimeout(r,25));};
  const runs=()=>w.adapter.runs.filter(r=>r.stage===AGENT);
  const recorded=async()=>(await readJsonLines<{kind:string;run_id:string;payload:{outcome:string;error?:string}}>(join(w.paths.events,'2026-10.jsonl'))).filter(e=>e.kind==='agent.run');
  const findings=async()=>(await readJsonLines<{finding:Record<string,string>}>(w.paths.findingsQueue)).map(f=>f.finding);
  const usage=()=>readdirSync(w.paths.usage).map(f=>JSON.parse(readFileSync(join(w.paths.usage,f),'utf8')));
  return {w,logs,state,tick,runs,recorded,findings,usage};
 }
 const event={event:'merge',payload:{},at:'2026-10-01T00:00:00.000Z'};
 const later={event:'merge',payload:{n:2},at:'2026-10-01T02:00:00.000Z'};
 const valid={summary:'must not be applied',findings:[{what:'applied',where:'a',evidence:'b',noticed_how:'c'}]};
 it.each([[0,14.42],[1,14.42],[0,null],[1,null]])('with failures at %i and cost %s: one launch, one finding, one notification',async(failures,cost)=>{
  let arrive=async()=>{};
  const t=await world([()=>{void arrive();return valid;},{summary:'never'}],[SPENT],cost);
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),failures,failed_runs:2,pending_events:[event]});
  // An event delivered while the attempt runs (written before the adapter returns) stays pending.
  const file=join(t.w.paths.agents,`${AGENT}.json`);
  arrive=async()=>{const s=JSON.parse(readFileSync(file,'utf8'));writeFileSync(file,JSON.stringify({...s,pending_events:[...s.pending_events,later]}));};
  t.w.setNow(new Date('2026-10-01T02:00:00Z'));
  await t.tick();
  expect(t.runs()).toHaveLength(1);
  const [run]=await t.recorded();
  expect(run!.payload).toMatchObject({outcome:'failed',error:'max budget reached'});
  expect(t.usage()).toMatchObject([{outcome:'bounds',cost_usd:cost}]);
  const state=await t.state();
  expect(state).toMatchObject({failures:0,failed_runs:3,pending_events:[later],next_run:'2026-10-01T03:00:00.000Z',last_run:{outcome:'failed',at:'2026-10-01T02:00:00.000Z'}});
  expect(state.running).toBeUndefined();
  const id=t.usage()[0].run_id;
  const spent=`run_id ${id}; configured max_cost_usd ${t.w.registry[AGENT]!.bounds.max_cost_usd}; reported cost_usd ${cost??'unknown'}`;
  expect(t.logs.filter(l=>l.kind==='standing-no-retry')).toEqual([{kind:'standing-no-retry',agent:AGENT,reason:'max budget reached',run_id:id,max_cost_usd:t.w.registry[AGENT]!.bounds.max_cost_usd,cost_usd:cost}]);
  expect(await t.findings()).toEqual([{what:'standing agent operator failed without retry: max budget reached',where:'agents/standing/operator.md',evidence:`max budget reached; ${spent}`,noticed_how:'standing run cost bound'}]);
  expect(t.w.notifications).toEqual([expect.objectContaining({issue:0,gate:'standing',label:'operator:failed:max budget reached',text:`Standing agent operator failed without retry: max budget reached (${spent})`})]);
  // Without a new event, an ordinary tick before the next schedule launches nothing.
  await writeAgentState(t.w.paths,AGENT,{...state,pending_events:[]});
  t.w.setNow(new Date('2026-10-01T02:59:00Z'));await t.tick();
  expect(t.runs()).toHaveLength(1);
 },30000);
 it.each<[string,End]>([
  ['the turn bound',{outcome:'bounds',reason:'max_turns'}],['a timeout',{outcome:'timeout',reason:'max budget reached'}],['another failure',{outcome:'failed',reason:'max budget reached'}],
 ])('%s is retried as before',async(_name,end)=>{
  const t=await world([{summary:'x'},{summary:'all well'}],[end]);
  t.w.setNow(new Date('2026-10-01T02:00:00Z'));await t.tick();
  expect(await t.state()).toMatchObject({failures:1,last_run:null});
  expect(t.logs.filter(l=>l.kind==='standing-no-retry')).toEqual([]);
  await t.tick();
  expect(t.runs()).toHaveLength(2);
  expect(await t.state()).toMatchObject({failures:0,failed_runs:0,last_run:{outcome:'ok'}});
 },30000);
 it('a successful run reporting a cost over the threshold stays successful',async()=>{
  const t=await world([{summary:'all well'}],[],999);
  t.w.setNow(new Date('2026-10-01T02:00:00Z'));await t.tick();
  expect(await t.state()).toMatchObject({failures:0,failed_runs:0,last_run:{outcome:'ok'}});
  expect(t.logs.filter(l=>l.kind==='standing-no-retry')).toEqual([]);
 },30000);
});

describe('OpenAI standing candidates (381 AC-4, AC-5, AC-7)',()=>{
 const AGENT='operator';
 function full(now:Date){return {ok:true as const,reading:{at:now.toISOString(),five_hour:{usedPercent:100,windowDurationMins:300 as const,resetsAt:Math.floor(now.getTime()/1000)+3600},seven_day:{usedPercent:10,windowDurationMins:10080 as const,resetsAt:Math.floor(now.getTime()/1000)+86400}}};}
 it('waits before a primary run, retaining pending events, counters and schedule',async()=>{
  const w=await standingWorld({[AGENT]:[{summary:'never'}]});let reads=0;w.deps.openaiReader=async()=>{reads++;return full(w.deps.now());};
  const def={...w.registry[AGENT]!,harness:'pi' as const,model:'openai/test',fallback:undefined};
  const state={...(await readAgentState(w.paths,AGENT))!,failures:1,failed_runs:2,pending_events:[{event:'merge',payload:{},at:w.deps.now().toISOString()}]};await writeAgentState(w.paths,AGENT,state);
  await runStandingAgent({...w.deps,parameters:w.parameters},def,state);
  expect(reads).toBe(1);expect(w.adapter.runs).toEqual([]);const after=(await readAgentState(w.paths,AGENT))!;
  expect(after).toMatchObject({failures:1,failed_runs:2,pending_events:state.pending_events,next_run:state.next_run,postponed_until:new Date(w.deps.now().getTime()+3600000).toISOString()});
 },30000);
 it('forecasts a standing wait without consuming pending events or recording an actual limit',async()=>{
  const w=await standingWorld({[AGENT]:[{summary:'never'}]}),now=w.deps.now(),model='openai/test';
  const def={...w.registry[AGENT]!,harness:'pi' as const,model,fallback:undefined};const f=full(now);f.reading.five_hour.usedPercent=98;
  const samples=Array.from({length:5},(_,i)=>({duration:300,model:null,earlier:new Date(now.getTime()-(6-i)*60000).toISOString(),later:new Date(now.getTime()-(5-i)*60000).toISOString(),resetsAt:f.reading.five_hour.resetsAt,points:2,usd:1,runs:1,rate:2}));
  writeFileSync(w.paths.quota,JSON.stringify({seeded:true,limits:{},backoff:{},costs:{[`${AGENT}|${model}`]:[2]},openai_usage:{reading:f.reading,samples,source:'usable'}}));
  const state={...(await readAgentState(w.paths,AGENT))!,failures:1,pending_events:[{event:'merge',payload:{},at:now.toISOString()}]};await writeAgentState(w.paths,AGENT,state);
  await runStandingAgent({...w.deps,parameters:w.parameters},def,state);expect(w.adapter.runs).toEqual([]);expect((await readAgentState(w.paths,AGENT))!).toMatchObject({failures:1,pending_events:state.pending_events,next_run:state.next_run,postponed_until:new Date(now.getTime()+3600000).toISOString()});expect(JSON.parse(readFileSync(w.paths.quota,'utf8')).limits).toEqual({});
 },30000);
 it('checks a standard-tier OpenAI retry before executing it',async()=>{
  const w=await standingWorld({[AGENT]:[RATE_LIMITED,{summary:'never'}]});let reads=0;w.deps.openaiReader=async()=>{reads++;return full(w.deps.now());};
  const def={...w.registry[AGENT]!,tier:'standard' as const,harness:'claude' as const,fallback:'openai/test'};
  await runStandingAgent({...w.deps,parameters:w.parameters},def,(await readAgentState(w.paths,AGENT))!);
  expect(reads).toBe(1);expect(w.adapter.runs).toHaveLength(1);expect((await readAgentState(w.paths,AGENT))!.failures).toBe(0);
 },30000);
});
describe('a standing agent leaves no run in flight in the quota book (spec 260 AC-1)',()=>{
 const AGENT='operator';
 async function world(results:Scripted[]){
  const w=await standingWorld({[AGENT]:results});
  w.deps.log=()=>{};
  for(const name of Object.keys(w.registry).filter(n=>n!==AGENT))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters},w.registry[AGENT]!,(await readAgentState(w.paths,AGENT))!);
  const inFlight=()=>(JSON.parse(readFileSync(w.paths.quota,'utf8')).in_flight??{}) as Record<string,unknown>;
  return {w,wake,inFlight};
 }
 it('releases the decision\'s entry when the host-space check throws',async()=>{
  const t=await world([{summary:'never'}]);
  const seen:Record<string,unknown>[]=[];
  t.w.deps.freeSpace=async()=>{seen.push(t.inFlight());return {bytes:1,inodes:null};};
  await t.wake().catch(()=>{});
  expect(seen[0]).toHaveProperty(['agent:'+AGENT+'|'+AGENT]);
  expect(t.inFlight()).toEqual({});
 },30000);
 it('releases the decision\'s entry when the input build throws',async()=>{
  const t=await world([{summary:'never'}]);
  const seen:Record<string,unknown>[]=[];
  // The filer's input build reads GitHub; its read fails after the launch decision.
  t.w.registry[AGENT]={...t.w.registry[AGENT]!,output:'filer-result'} as never;
  t.w.deps.gh={...t.w.deps.gh,listOpenIssuesByAuthor:async()=>{seen.push(t.inFlight());throw new Error('GitHub 502');}} as never;
  await t.wake().catch(()=>{});
  expect(seen.length).toBeGreaterThan(0);
  expect(seen[0]).toHaveProperty(['agent:'+AGENT+'|'+AGENT]);
  expect(t.inFlight()).toEqual({});
 },30000);
 it('leaves none after a run that started and ended',async()=>{
  const t=await world([{summary:'all well'}]);
  await t.wake();
  expect(t.inFlight()).toEqual({});
 },30000);
});

// Spec 306 AC-3, AC-5: a standing agent the window plan defers waits unless its definition gives it a peer.
describe('a standing agent the window plan defers (spec 306)',()=>{
 const AGENT='operator',END='2026-10-01T05:00:00.000Z';
 async function world(results:Scripted[],patch:Record<string,unknown>={},usage?:Record<string,unknown>){
  const w=await standingWorld({[AGENT]:results});
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  for(const name of Object.keys(w.registry).filter(n=>n!==AGENT))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  w.registry[AGENT]={...w.registry[AGENT]!,...patch} as never;
  const def=w.registry[AGENT]!;
  w.setNow(new Date('2026-10-01T02:00:00Z'));
  writeFileSync(w.paths.quota,JSON.stringify({capacity:[{kind:'hit',window_start:'2026-09-30T00:00:00.000Z',window_end:'2026-09-30T05:00:00.000Z',observed_at:'2026-09-30T04:00:00.000Z',spent_usd:22,model_spend_usd:{[def.model]:22},run_id:'standing-fixture-hit'}],capacity_rule:3,seeded:true,limits:{},backoff:{},costs:{[`${AGENT}|${def.model}`]:[6]},in_flight:{},window:{start:'2026-10-01T00:00:00.000Z',end:END,spent_usd:17.5,sampled:false,model_spend_usd:{[def.model]:17.5}},...(usage?{claude_usage:usage}:{})}));
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters},def,(await readAgentState(w.paths,AGENT))!);
  const deferred=async()=>(await readJsonLines<{kind:string;payload:Record<string,unknown>}>(join(w.paths.events,'2026-10.jsonl'))).filter(e=>e.kind==='quota.deferred');
  return {w,logs,def,wake,deferred,state:async()=>(await readAgentState(w.paths,AGENT))!};
 }
 it('waits for the window\'s end without a fallback',async()=>{
  const t=await world([{summary:'never'}]);
  expect(t.def).toMatchObject({tier:'strong',harness:'claude'});expect(t.def.fallback).toBeUndefined();
  await t.wake();
  expect(t.w.adapter.runs).toEqual([]);
  expect(t.logs.filter(l=>l.kind==='quota-defer')).toHaveLength(1);
  expect((await t.deferred()).map(e=>e.payload.cause)).toEqual(['window']);
  expect((await t.state()).postponed_until).toBe(END);
  expect((await t.state()).limit_wait).toBeUndefined();
 },30000);
 it('waits to the reported weekly reset when the week is forecast full (spec 380 AC-6, AC-8)',async()=>{
  const sample=(usd:number,points:number,i:number)=>({resets_at:'2026-10-01T05:00:00Z',points,usd,model_usd:{mixed:usd},closed_at:`2026-09-2${i}T00:00:00Z`,bucket:'mixed'});
  const usage={
   report:{at:'2026-10-01T01:55:00.000Z',run_id:'rep',five_hour:{utilization:0.1,resets_at:'2026-10-01T05:00:00Z'},seven_day:{utilization:0.97,resets_at:'2026-10-03T10:00:00Z'}},
   unreported_at:null,since:[],open:{five_hour:null,seven_day:null},
   samples:{five_hour:[0,1,2,3].map(i=>sample(10,0.2,i)),seven_day:[0,1,2,3].map(i=>sample(40,0.4,i))},
   deferred:{five_hour:{},seven_day:{}},measure:'utilisation'};
  const t=await world([{summary:'never'}],{},usage);
  await t.wake();
  expect(t.w.adapter.runs).toEqual([]);
  const line=t.logs.find(l=>l.kind==='quota-defer')!;
  expect(line).toMatchObject({agent:AGENT,measure:'utilisation',window:'seven_day',estimate:6,in_flight:0,since_usd:0,utilization:0.97,report_at:'2026-10-01T01:55:00.000Z',until:'2026-10-03T10:00:00Z'});
  expect(line).not.toHaveProperty('spent');
  expect((await t.deferred()).map(e=>e.payload)).toMatchObject([{cause:'window',scope:'weekly',window:'seven_day',measure:'utilisation',resets_at:'2026-10-03T10:00:00Z'}]);
  expect((await t.state()).postponed_until).toBe('2026-10-03T10:00:00Z');
  expect((await t.state()).limit_wait).toBeUndefined();
 },30000);
 it('runs on an independent agent\'s fallback and logs the move',async()=>{
  const t=await world([{summary:'all well'}],{independent:true,fallback:'openai/gpt-6.1-sol'});
  await t.wake();
  expect(t.logs.filter(l=>l.kind==='quota-fallback')).toEqual([{kind:'quota-fallback',agent:AGENT,from:t.def.model,to:'openai/gpt-6.1-sol',key:'claude',cause:'window',estimate:6,in_flight:0,spent:17.5,capacity:22}]);
  expect(t.w.adapter.runs.map(r=>r.stage)).toEqual([AGENT]);
  expect(await t.deferred()).toEqual([]);
  expect((await t.state()).postponed_until).toBeUndefined();
 },30000);
});
describe('506 a changed default and a gained schedule reach an existing agent',()=>{
 const T=new Date('2026-12-01T00:00:00.000Z');
 const mk=(sched?:string):Record<string,any>=>({x:{name:'x',trigger:{...(sched?{schedule:sched}:{}),events:[]}}});
 const defs=(reg:Record<string,any>)=>loadParameterDefinitions('agents/parameters.yaml',{slots:1},reg);
 const setup=async(sched?:string)=>{
  const paths=statePaths(await mkdtemp(join(tmpdir(),'s506-')));await ensureStateDirs(paths);
  const reg=mk(sched);await initializeAgents(paths,reg,new ParameterStore(paths,defs(reg)),T);return {paths,reg};
 };
 const run=(paths:any,reg:any,now:Date,onU?:any)=>initializeAgents(paths,reg,new ParameterStore(paths,defs(reg)),now,onU);
 const lastRun={at:'2026-11-30T23:00:00.000Z',run_id:'r',outcome:'ok'};
 it('AC-3: a shortened schedule moves next_run, a lengthened one does not',async()=>{
  const {paths,reg}=await setup('1d');
  await updateAgentState(paths,'x',s=>({...s,last_run:lastRun,next_run:'2026-12-01T23:00:00.000Z'}));
  await run(paths,mk('12h'),new Date('2026-12-02'));
  expect((await new ParameterStore(paths,defs(mk('12h'))).read('schedule.x')).value).toBe('12h');
  expect((await readAgentState(paths,'x'))?.next_run).toBe('2026-12-01T11:00:00.000Z');
  const p2=(await setup('1d')).paths;
  await updateAgentState(p2,'x',s=>({...s,last_run:lastRun,next_run:'2026-12-01T23:00:00.000Z'}));
  await run(p2,mk('2d'),new Date('2026-12-02'));
  expect((await readAgentState(p2,'x'))?.next_run).toBe('2026-12-01T23:00:00.000Z');
  void reg;
 });
 it('AC-3: a value the maintainer set stays, and so does next_run',async()=>{
  const {paths}=await setup('1d');
  await new ParameterStore(paths,defs(mk('1d'))).setParameter('schedule.x','2d','maintainer');
  await updateAgentState(paths,'x',s=>({...s,last_run:lastRun,next_run:'2026-12-01T23:00:00.000Z'}));
  await run(paths,mk('12h'),new Date('2026-12-02'));
  expect((await new ParameterStore(paths,defs(mk('12h'))).read('schedule.x')).value).toBe('2d');
  expect((await readAgentState(paths,'x'))?.next_run).toBe('2026-12-01T23:00:00.000Z');
 });
 it('AC-3: an unreadable state is left as it is and handed to the handler',async()=>{
  const {paths}=await setup('1d');
  const f=join(paths.agents,'x.json');await writeFile(f,Buffer.alloc(16));
  const seen:string[]=[];
  await run(paths,mk('12h'),new Date('2026-12-02'),(a:string)=>seen.push(a));
  expect((await new ParameterStore(paths,defs(mk('12h'))).read('schedule.x')).value).toBe('12h');
  expect(seen).toContain('x');expect(await readFile(f)).toEqual(Buffer.alloc(16));
 });
 it('AC-4: an agent that gains a schedule is due one interval after T',async()=>{
  const {paths}=await setup();
  expect((await readAgentState(paths,'x'))?.next_run).toBeNull();
  await updateAgentState(paths,'x',s=>({...s,last_run:lastRun,paused:true,paused_by:'maintainer',removed_at:'2026-11-01T00:00:00.000Z'}));
  const t=new Date('2026-12-05T00:00:00.000Z');
  await run(paths,mk('1d'),t);
  const s=await readAgentState(paths,'x');
  expect(s).toMatchObject({next_run:'2026-12-06T00:00:00.000Z',last_run:lastRun,paused:true,paused_by:'maintainer'});
  expect(s?.removed_at).toBeUndefined();
  // an agent whose next_run is set keeps it; one with no schedule keeps null
  await run(paths,mk('1d'),new Date('2026-12-07'));
  expect((await readAgentState(paths,'x'))?.next_run).toBe('2026-12-06T00:00:00.000Z');
  const q=(await setup()).paths;await run(q,mk(),new Date('2026-12-07'));
  expect((await readAgentState(q,'x'))?.next_run).toBeNull();
 });
 it('AC-4: a regained schedule with a changed interval counts from T, not last_run',async()=>{
  const {paths}=await setup('1d');
  await updateAgentState(paths,'x',s=>({...s,next_run:null,last_run:{at:'2026-11-01T00:00:00.000Z',run_id:'r',outcome:'ok'}}));
  const t=new Date('2026-12-05T00:00:00.000Z');
  await run(paths,mk('12h'),t);
  expect((await new ParameterStore(paths,defs(mk('12h'))).read('schedule.x')).value).toBe('12h');
  expect((await readAgentState(paths,'x'))?.next_run).toBe('2026-12-05T12:00:00.000Z');
 });
 it('AC-5: a second initializeAgents changes no state file and adds no history line',async()=>{
  const {paths}=await setup('1d');
  await updateAgentState(paths,'x',s=>({...s,last_run:lastRun,next_run:'2026-12-01T23:00:00.000Z'}));
  await run(paths,mk('12h'),new Date('2026-12-02'));
  const st=await readFile(join(paths.agents,'x.json'),'utf8'),h=await readFile(paths.parametersHistory,'utf8');
  await run(paths,mk('12h'),new Date('2026-12-03'));
  expect(await readFile(join(paths.agents,'x.json'),'utf8')).toBe(st);expect(await readFile(paths.parametersHistory,'utf8')).toBe(h);
 });
});

// Spec 534 AC-3: the mark names a wait a limit caused; plan waits, the cost-cap relaunch and an outage backoff carry none.
describe('the limit_wait mark on a standing agent (spec 534 AC-3)',()=>{
 const AGENT='operator',WEEKLY="You've hit your weekly limit · resets Oct 15, 9am (UTC)";
 async function world(results:Scripted[]){
  const w=await standingWorld({[AGENT]:results});
  w.deps.log=()=>{};
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters},w.registry[AGENT]!,(await readAgentState(w.paths,AGENT))!);
  const state=async()=>(await readAgentState(w.paths,AGENT))!;
  return {w,wake,state};
 }
 const weekly=(w:Awaited<ReturnType<typeof world>>['w'])=>observeRun(w.paths,{run_id:'m1',issue:7,stage:'review',attempt:1,outcome:'failed',harness:'claude',model:'claude-fable-5-2',cost_usd:0,input_tokens:0,output_tokens:0,cache_read_tokens:0,cache_write_tokens:0,turns:1,tool_calls:0,wall_seconds:1,started_at:w.deps.now().toISOString(),ended_at:w.deps.now().toISOString(),events_path:''},{outcome:'failed',reason:WEEKLY,apiErrorStatus:429,finalText:null},w.deps.now());
 it('marks a launch the book blocks',async()=>{
  const t=await world([{summary:'never'}]);
  await weekly(t.w);await t.wake();
  expect(t.w.adapter.runs).toEqual([]);
  expect(await t.state()).toMatchObject({postponed_until:'2026-10-08T00:00:00.000Z',limit_wait:true});
 },30000);
 it('marks a run a limit cut',async()=>{
  const t=await world([RATE_LIMITED]);
  await t.wake();
  expect(t.w.adapter.runs).toHaveLength(1);
  const st=await t.state();
  expect(st.postponed_until).toBeDefined();expect(st.limit_wait).toBe(true);
 },30000);
 it('marks no cost-cap relaunch, which postpones to the run\'s own time',async()=>{
  const t=await world([RATE_LIMITED]);
  const def={...t.w.registry[AGENT]!,tier:'standard' as const,fallback:'openai/test'};
  t.w.deps.cfg={...t.w.deps.cfg,retry_cost_limit_usd:0.001};
  const base=t.w.adapter;
  t.w.deps.adapterFor=()=>({...base,usage:(e:unknown[])=>({...base.usage(e),cost_usd:5})}) as never;
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),limit_wait:true});
  await runStandingAgent({...t.w.deps,parameters:t.w.parameters},def,await t.state());
  const st=await t.state();
  expect(st.postponed_until).toBe(t.w.deps.now().toISOString());expect(st.limit_wait).toBeUndefined();
 },30000);
 it('marks no outage backoff, and drops an earlier mark',async()=>{
  const t=await world([NETWORK_DOWN]);
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),limit_wait:true});
  await t.wake();
  const st=await t.state();
  expect(st.outage).toBeDefined();expect(st.postponed_until).toBeDefined();expect(st.limit_wait).toBeUndefined();
 },30000);
 it('removes the mark when the run starts',async()=>{
  const t=await world([{summary:'all well'}]);
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),postponed_until:'2026-09-30T00:00:00.000Z',limit_wait:true});
  await t.wake();
  expect(t.w.adapter.runs).toHaveLength(1);
  const st=await t.state();expect(st.limit_wait).toBeUndefined();expect(st.postponed_until).toBeUndefined();
 },30000);
 it('restores the mark with the time when a priority hold stops the run before its child',async()=>{
  const t=await world([{summary:'never'}]);
  const was={postponed_until:'2026-09-30T00:00:00.000Z',limit_wait:true as const};
  await writeAgentState(t.w.paths,AGENT,{...(await t.state()),...was});
  const mustHold=vi.fn().mockReturnValueOnce(null).mockReturnValue('launch-order');
  const pp={standingHeld:()=>false,mustHold,known:()=>true};
  await runStandingAgent({...t.w.deps,parameters:t.w.parameters,pipelinePriority:pp as never},t.w.registry[AGENT]!,await t.state());
  expect(t.w.adapter.runs).toEqual([]);
  expect(await t.state()).toMatchObject(was);
 },30000);
});
