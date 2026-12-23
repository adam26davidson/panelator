// Spec 025: the repair turn and the debounce on finding_queued wakes, through the real runner and tick.
import {describe,it,expect,vi} from 'vitest';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {StageRun} from '../src/adapters/types.ts';
import {readJsonLines,type TriageEntry} from '../src/filer/input.ts';
import {appendFindings} from '../src/state/findings.ts';
import {emit} from '../src/standing/events.ts';
import {eventsWake,backlogWake,runningUnits,DEBOUNCED_EVENTS,readAgentState,writeAgentState,type AgentState} from '../src/standing/state.ts';
import {standingWorld,RATE_LIMITED} from './helpers/e2e-routes.ts';
import {runStandingAgent} from '../src/standing/run.ts';
import {applyAction,loadActionLevels,type ActionContext} from '../src/actions/index.ts';
import {ActionLog} from '../src/actions/log.ts';
type World=Awaited<ReturnType<typeof standingWorld>>;
const idle=async(w:World)=>{for(let i=0;i<1000&&w.scheduler.active;i++)await new Promise(r=>setTimeout(r,25));expect(w.scheduler.active).toBe(0);};
const tick=async(w:World)=>{await w.scheduler.tick();await idle(w);};
const queue=(w:World,what='a finding')=>appendFindings(w.paths,{issue:7,stage:'review',run_id:'r1',timestamp:w.deps.now().toISOString()},[{what,where:'a.txt',evidence:'observed',noticed_how:'review'}]);
const filerRuns=(w:World)=>w.adapter.runs.filter(r=>r.stage==='findings-filer');
const FILER='findings-filer';
const unknownShape={summary:'x',decisions:[{ref:'1',outcome:'file',reason:'r',title:'only a title'}]};
const good={summary:'ok',decisions:[{ref:'1',outcome:'discard',reason:'not an issue'}]};
describe('recorded shapes through the runner (spec 025 AC-2)',()=>{
 it('a recorded flat decision is applied, with the raw result and a note kept on the run',async()=>{
  const w=await standingWorld({[FILER]:[{summary:'x',decisions:[{ref:'1',outcome:'file',title:'Flat',body:'Flat body',class:'class:bug'}]}]});
  await queue(w);await tick(w);
  expect(filerRuns(w)).toHaveLength(1);
  expect((await readJsonLines<TriageEntry>(w.paths.findingsTriage))[0]).toMatchObject({ref:'1',outcome:'file'});
  const dir=readdirSync(w.paths.runs).find(d=>d.startsWith('standing-findings-filer'))!;
  expect(JSON.parse(readFileSync(join(w.paths.runs,dir,'outcome.json'),'utf8')).normalised).toEqual(['1: flat title, body, class gathered into issue','1: missing reason replaced by a placeholder']);
  expect(JSON.parse(readFileSync(join(w.paths.runs,dir,'result.json'),'utf8')).decisions[0].title).toBe('Flat');
 },30000);
});
// A harness like the real one: no write tool, so the JSON arrives only as the final text.
const finalTextOnly=(w:World,wrap:(text:string)=>string=t=>t)=>{
 const texts:string[]=[];
 const adapter={...w.adapter,
  buildCommand(run:StageRun){const c=w.adapter.buildCommand(run);if(String(run.stage)===FILER)texts.push(wrap(c.argv.pop()!));return c;},
  judge(e:unknown[],exit:number|null,t:boolean){const j=w.adapter.judge(e,exit,t);return j.outcome==='ok'&&texts.length?{...j,finalText:texts.at(-1)!}:j;},
 };
 w.deps.adapterFor=()=>adapter;
};
// A resume whose session is gone: the process starts and reports nothing, not even an init event.
const resumeUnavailable=(w:World)=>{
 const empty=join(mkdtempSync(join(tmpdir(),'no-events-')),'empty.jsonl');writeFileSync(empty,'');
 w.deps.adapterFor=()=>({...w.adapter,buildCommand(run:StageRun){const c=w.adapter.buildCommand(run);if(run.resume)c.argv[2]=empty;return c;}});
};
const usage=(w:World)=>readdirSync(w.paths.usage).map(f=>JSON.parse(readFileSync(join(w.paths.usage,f),'utf8')) as {run_id:string;resume_fallback?:string});
describe('a result in the final text, with no result file (spec 025 AC-1, AC-2)',()=>{
 it('is read past prose and a code fence, normalised, applied and kept in result.json',async()=>{
  const w=await standingWorld({[FILER]:[{summary:'x',decisions:[{ref:'1',outcome:'file',title:'Flat',body:'Flat body',class:'class:bug'}]}]});
  finalTextOnly(w,t=>`Here is my result.\n\n\`\`\`json\n${t}\n\`\`\``);
  await queue(w);await tick(w);
  expect(filerRuns(w)).toHaveLength(1);
  expect((await readJsonLines<TriageEntry>(w.paths.findingsTriage))[0]).toMatchObject({ref:'1',outcome:'file'});
  const dir=readdirSync(w.paths.runs).find(d=>d.startsWith('standing-findings-filer'))!;
  expect(JSON.parse(readFileSync(join(w.paths.runs,dir,'result.json'),'utf8')).decisions[0].title).toBe('Flat');
 },30000);
 it('an invalid final text gets the repair turn, whose own final text is the result',async()=>{
  const w=await standingWorld({[FILER]:[unknownShape,good]});finalTextOnly(w);
  await queue(w);await tick(w);
  const runs=filerRuns(w);expect(runs).toHaveLength(2);expect(runs[1].resume?.sessionId).toBe(runs[0].sessionId);
  expect(await readAgentState(w.paths,FILER)).toMatchObject({failures:0,last_run:{outcome:'ok'}});
  expect((await readJsonLines<TriageEntry>(w.paths.findingsTriage)).map(t=>t.outcome)).toEqual(['discard']);
 },30000);
});
describe('a repair turn whose session cannot be resumed (spec 025 AC-6)',()=>{
 it('runs fresh under the turn cap, with the full prompt, and a valid result applies',async()=>{
  let fresh:StageRun|undefined;
  const w=await standingWorld({[FILER]:[unknownShape,unknownShape,(run:StageRun)=>{fresh=run;return good;}]});resumeUnavailable(w);
  await queue(w);await tick(w);
  const runs=filerRuns(w);expect(runs).toHaveLength(3);expect(runs[1].resume).toBeDefined();expect(runs[2].resume).toBeUndefined();
  expect(fresh!.runId).toMatch(/-repair-fresh$/);expect(fresh!.bounds.max_turns).toBeLessThanOrEqual(5);
  expect(fresh!.prompt).toContain('You are findings-filer');
  expect(usage(w).find(u=>u.run_id.endsWith('-repair-fresh'))?.resume_fallback).toContain('no init');
  expect(await readAgentState(w.paths,FILER)).toMatchObject({failures:0,last_run:{outcome:'ok'}});
 },30000);
 it('an invalid fresh result counts as the failure',async()=>{
  const w=await standingWorld({[FILER]:[unknownShape,unknownShape,unknownShape]});resumeUnavailable(w);
  await queue(w);await tick(w);
  expect(filerRuns(w)).toHaveLength(3);expect((await readAgentState(w.paths,FILER))?.failures).toBe(1);
 },30000);
});
describe('a restart while a repair turn is running (spec 025 AC-6)',()=>{
 const repair='panelator-stage-standing-findings-filer-1-5-repair';
 const interrupted=async(active:(unit:string)=>boolean)=>{
  const w=await standingWorld({[FILER]:[good]});await queue(w);
  await writeAgentState(w.paths,FILER,{...(await readAgentState(w.paths,FILER))!,running:{run_id:'standing-findings-filer-1-5-repair',started_at:w.deps.now().toISOString()}});
  const asked:string[]=[];w.deps.unitActive=async u=>{asked.push(u);return active(u);};
  await tick(w);return {w,asked};
 };
 it.each([repair,`${repair}-fresh`])('%s still active starts no second run',async unit=>{
  const {w}=await interrupted(u=>u===unit);expect(filerRuns(w)).toHaveLength(0);
 },30000);
 it('neither unit active starts it again',async()=>{
  const {w,asked}=await interrupted(()=>false);expect(filerRuns(w)).toHaveLength(1);
  expect(asked).toEqual(expect.arrayContaining([repair,`${repair}-fresh`]));
 },30000);
 it('an ordinary run is checked under its own id only',()=>{expect(runningUnits('standing-x-1-5')).toEqual(['panelator-stage-standing-x-1-5']);});
});
describe('the repair turn (spec 025 AC-3 to AC-6)',()=>{
 it('resumes the session once with the errors, turn-capped, and the repaired result applies',async()=>{
  let repair:StageRun|undefined;
  const w=await standingWorld({[FILER]:[unknownShape,(run:StageRun)=>{repair=run;return good;}]});
  await queue(w);await tick(w);
  const runs=filerRuns(w);expect(runs).toHaveLength(2);
  expect(runs[1].resume?.sessionId).toBe(runs[0].sessionId);
  expect(repair!.runId).toMatch(/-repair$/);
  expect(repair!.prompt).toContain("must have required property 'issue'");expect(repair!.prompt).toMatch(/final message/);
  expect(repair!.bounds.max_turns).toBeLessThanOrEqual(5);
  expect(await readAgentState(w.paths,FILER)).toMatchObject({failures:0,last_run:{outcome:'ok'},pending_events:[]});
  expect((await readJsonLines<TriageEntry>(w.paths.findingsTriage)).map(t=>t.outcome)).toEqual(['discard']);
  expect(w.notifications).toHaveLength(0);
 },30000);
 it('a second invalid result is a failure; the next attempt is fresh, with no repair of its own: three runs at most',async()=>{
  const w=await standingWorld({[FILER]:[unknownShape,unknownShape,unknownShape,good]});
  await queue(w);await tick(w);
  expect(filerRuns(w)).toHaveLength(2);expect((await readAgentState(w.paths,FILER))?.failures).toBe(1);
  await tick(w);
  const runs=filerRuns(w);expect(runs).toHaveLength(3);expect(runs[2].resume).toBeUndefined();
  expect(await readAgentState(w.paths,FILER)).toMatchObject({failures:0,last_run:{outcome:'failed'}});
  expect((await readJsonLines<{finding:{what:string}}>(w.paths.findingsQueue)).at(-1)?.finding.what).toBe('standing agent findings-filer failed twice: result: invalid');
  expect(w.notifications).toHaveLength(1);
  expect(w.notifications[0]).toMatchObject({issue:0,gate:'standing',label:'findings-filer:failed:result: invalid',text:expect.stringMatching(/^Standing agent findings-filer failed twice: /)});
  expect(w.clears).toEqual([]);
 },30000);
 it('a repair turn that reaches the cost bound settles the wake: nothing applied, no later retry (spec 325 AC-4)',async()=>{
  const w=await standingWorld({[FILER]:[unknownShape,good,good]});
  let n=0;
  w.deps.adapterFor=()=>({...w.adapter,judge:(e:unknown[],exit:number|null,t:boolean)=>++n===2?{outcome:'bounds',reason:'max budget reached',apiErrorStatus:null,finalText:null}:w.adapter.judge(e,exit,t)});
  await queue(w);await tick(w);await tick(w);
  expect(filerRuns(w)).toHaveLength(2);
  expect(await readAgentState(w.paths,FILER)).toMatchObject({failures:0,failed_runs:1,last_run:{outcome:'failed'},pending_events:[]});
  expect(await readJsonLines<TriageEntry>(w.paths.findingsTriage)).toEqual([]);
  expect(w.notifications).toEqual([expect.objectContaining({label:'findings-filer:failed:max budget reached'})]);
  expect((await readJsonLines<{finding:{what:string;evidence:string}}>(w.paths.findingsQueue)).at(-1)?.finding).toMatchObject({what:'standing agent findings-filer failed without retry: max budget reached',evidence:expect.stringContaining('-repair; configured max_cost_usd')});
 },30000);
 it('a run that failed some other way gets no repair turn',async()=>{
  const w=await standingWorld({[FILER]:[undefined,good]});
  await queue(w);await tick(w);
  expect(filerRuns(w)).toHaveLength(1);expect((await readAgentState(w.paths,FILER))?.failures).toBe(1);
 },30000);
 it('a repair turn that is rate limited postpones the agent and counts no failure',async()=>{
  const w=await standingWorld({[FILER]:[unknownShape,RATE_LIMITED]});
  await queue(w);await tick(w);
  const s=(await readAgentState(w.paths,FILER))!;
  expect(filerRuns(w)).toHaveLength(2);expect(s.failures).toBe(0);expect(s.postponed_until).toBeTruthy();expect(s.pending_events.length).toBeGreaterThan(0);
 },30000);
});
describe('eventsWake min_events (spec 028 AC-4)',()=>{
 const st=(n:number,failures=0):AgentState=>({last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'ok'},next_run:null,paused:false,paused_by:null,pending_events:Array.from({length:n},()=>({event:'merge',payload:{},at:'2026-10-01T00:00:00.000Z'})),failures});
 const now=Date.parse('2026-10-02T00:00:00Z');
 it('is not due at nine merges and is due at ten',()=>{expect(eventsWake(st(9),now,0,10)).toBe(false);expect(eventsWake(st(10),now,0,10)).toBe(true);});
 it('defaults to one event, and the retry after a failure runs with what is pending',()=>{expect(eventsWake(st(1),now,0)).toBe(true);expect(eventsWake(st(9,1),now,0,10)).toBe(true);});
});
describe('eventsWake min_interval (spec 239 AC-2)',()=>{
 const H=3600000;
 const st=(over:Partial<AgentState>={}):AgentState=>({last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'ok'},next_run:null,paused:false,paused_by:null,pending_events:Array.from({length:30},()=>({event:'merge',payload:{},at:'x'})),failures:0,...over});
 const at=(h:number)=>Date.parse('2026-10-01T00:00:00Z')+h*H;
 it('holds events until the interval has passed',()=>{expect(eventsWake(st(),at(23),0,30,24*H)).toBe(false);expect(eventsWake(st(),at(24),0,30,24*H)).toBe(true);});
 it('does not hold without a last run, or the retry',()=>{expect(eventsWake(st({last_run:null}),at(1),0,30,24*H)).toBe(true);expect(eventsWake(st({failures:1}),at(1),0,30,24*H)).toBe(true);});
 it('an urgent event does not bypass it',()=>{expect(eventsWake(st({pending_events:[{event:'maintainer_reply',payload:{},at:'x'}]}),at(1),0,1,24*H)).toBe(false);});
 it('without an interval nothing changes',()=>{expect(eventsWake(st(),at(1),0,30)).toBe(true);});
});
describe('eventsWake (spec 025 AC-12 to AC-14)',()=>{
 const H=3600000;
 const state=(over:Partial<AgentState>):AgentState=>({last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'ok'},next_run:null,paused:false,paused_by:null,pending_events:[{event:'finding_queued',payload:{},at:'x'}],failures:0,...over});
 const wakes=(over:Partial<AgentState>,now='2026-10-01T05:59:00Z',ms=6*H)=>eventsWake(state(over),Date.parse(now),ms);
 it('holds finding_queued within the interval from the last run',()=>{expect(wakes({})).toBe(false);});
 it('wakes once the interval has passed',()=>{expect(wakes({},'2026-10-01T06:00:00Z')).toBe(true);});
 it('wakes when nothing has run yet',()=>{expect(wakes({last_run:null})).toBe(true);});
 it('wakes for nothing with no events',()=>{expect(wakes({pending_events:[]},'2026-10-09T00:00:00Z')).toBe(false);});
 it('an interval of zero turns it off',()=>{expect(wakes({},'2026-10-01T00:00:00Z',0)).toBe(true);});
 it('does not hold the retry after a first failure',()=>{expect(wakes({failures:1})).toBe(true);});
 it.each(['issue_abandoned','capability_answered','merge','maintainer_reply','ci_failure_main','infra_alarm','credential_expiry'])('%s is not held',event=>{
  expect(wakes({pending_events:[{event,payload:{},at:'x'}]})).toBe(true);
  expect(wakes({pending_events:[{event:'finding_queued',payload:{},at:'x'},{event,payload:{},at:'x'}]})).toBe(true);
 });
 it('only finding_queued is debounced',()=>{expect(DEBOUNCED_EVENTS).toEqual(['finding_queued']);});
});
describe('trigger.min_interval through tick (spec 239 AC-2)',()=>{
 const decided={summary:'ok',decisions:[{ref:'1',outcome:'discard',reason:'no'}]};
 const setup=async(nextRun:string|null)=>{
  const w=await standingWorld({[FILER]:[decided]});
  w.registry[FILER]={...w.registry[FILER]!,trigger:{schedule:'7d',events:['merge'],min_events:1,min_interval:'24h'}};
  for(const n of Object.keys(w.registry).filter(n=>n!==FILER))await writeAgentState(w.paths,n,{...(await readAgentState(w.paths,n))!,paused:true});
  const pending=[{event:'merge',payload:{},at:'2026-10-01T00:00:00.000Z'}];
  await writeAgentState(w.paths,FILER,{...(await readAgentState(w.paths,FILER))!,last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'ok'},next_run:nextRun,pending_events:pending,failures:0});
  w.setNow(new Date('2026-10-01T01:00:00Z'));
  return w;
 };
 it('an agent held by its interval with next_run in the future starts no run and keeps its events',async()=>{
  const w=await setup('2026-10-08T00:00:00.000Z');await tick(w);
  expect(filerRuns(w)).toHaveLength(0);expect((await readAgentState(w.paths,FILER))?.pending_events).toHaveLength(1);
  w.setNow(new Date('2026-10-02T00:01:00Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(1);
 },30000);
 it('an agent held by its interval whose next_run has passed is due',async()=>{
  const w=await setup('2026-10-01T00:30:00.000Z');await tick(w);
  expect(filerRuns(w)).toHaveLength(1);
 },30000);
});
describe('the event debounce through tick (spec 025 AC-12 to AC-15)',()=>{
 // The fixture's hourly operator agent, and the 6-hourly infra health agent, would take the one slot at these times.
 const afterRun=async(w:World)=>{await writeAgentState(w.paths,'operator',{...(await readAgentState(w.paths,'operator'))!,paused:true});await writeAgentState(w.paths,'action-audit',{...(await readAgentState(w.paths,'action-audit'))!,paused:true});await writeAgentState(w.paths,'infra-health',{...(await readAgentState(w.paths,'infra-health'))!,paused:true});await queue(w,'first');await tick(w);expect(filerRuns(w)).toHaveLength(1);await queue(w,'second');};
 const decidedOne={summary:'ok',decisions:[{ref:'1',outcome:'discard',reason:'no'}]};
 const decidedTwo={summary:'ok',decisions:[{ref:'2',outcome:'discard',reason:'no'}]};
 it('holds a finding_queued wake, keeps the event, and runs when the interval passes',async()=>{
  const w=await standingWorld({[FILER]:[decidedOne,decidedTwo]});await afterRun(w);
  w.setNow(new Date('2026-10-01T05:00:00Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(1);
  expect((await readAgentState(w.paths,FILER))?.pending_events).toHaveLength(1);
  w.setNow(new Date('2026-10-01T06:01:00Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(2);expect((await readAgentState(w.paths,FILER))?.pending_events).toEqual([]);
 },30000);
 it('the schedule still fires inside the interval',async()=>{
  const w=await standingWorld({[FILER]:[decidedOne,decidedTwo]});await afterRun(w);
  await writeAgentState(w.paths,FILER,{...(await readAgentState(w.paths,FILER))!,next_run:'2026-10-01T01:00:00.000Z'});
  w.setNow(new Date('2026-10-01T01:00:30Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(2);
 },30000);
 it.each(['issue_abandoned','capability_answered'])('%s starts a run at once',async event=>{
  const w=await standingWorld({[FILER]:[decidedOne,decidedTwo]});await afterRun(w);
  w.setNow(new Date('2026-10-01T00:30:00Z'));
  await emit(w.paths,w.registry,event,{issue:7},w.deps.now());await tick(w);
  expect(filerRuns(w)).toHaveLength(2);expect((await readAgentState(w.paths,FILER))?.pending_events).toEqual([]);
 },30000);
 it('the interval is a parameter, read at each tick',async()=>{
  const w=await standingWorld({[FILER]:[decidedOne,decidedTwo]});await afterRun(w);
  expect((await w.parameters.read('standing.event_debounce')).value).toBe('6h');
  await w.parameters.setParameter('standing.event_debounce','0m','maintainer');
  w.setNow(new Date('2026-10-01T00:01:00Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(2);
 },30000);
 it('a first failure is still retried at the next tick',async()=>{
  const w=await standingWorld({[FILER]:[decidedOne,undefined,decidedTwo]});await afterRun(w);
  w.setNow(new Date('2026-10-01T06:01:00Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(2);expect((await readAgentState(w.paths,FILER))?.failures).toBe(1);
  w.setNow(new Date('2026-10-01T06:02:00Z'));await tick(w);
  expect(filerRuns(w)).toHaveLength(3);
 },30000);
});

describe('backlogWake predicate (spec 385 AC-2, AC-4, AC-5)',()=>{
 const H=3600000,now=Date.parse('2026-10-01T00:01:00Z');
 const st=(over:Partial<AgentState>={}):AgentState=>({last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'ok'},next_run:null,paused:false,paused_by:null,pending_events:[],failures:0,...over});
 const full={count:20,newest_at:'2026-10-01T00:00:30Z'};
 const row=(ref:string,run_id='r')=>({ref,run_id});
 it('threshold 0 turns it off; one below is false; at the threshold is true',()=>{
  expect(backlogWake(st(),full,0,[row('1')],now)).toBe(false);
  expect(backlogWake(st(),{...full,count:19},20,[row('1')],now)).toBe(false);
  expect(backlogWake(st(),full,20,[row('1')],now)).toBe(true);
 });
 it('pending events play no part',()=>{
  const ev=[{event:'finding_queued',payload:{},at:'x'}];
  expect(backlogWake(st({pending_events:ev}),full,20,[row('1')],now)).toBe(true);
  expect(backlogWake(st({pending_events:[]}),full,20,[row('1')],now)).toBe(true);
 });
 it('no last_run is due',()=>{expect(backlogWake(st({last_run:null}),{count:20,newest_at:null},20,[],now)).toBe(true);});
 it('a first failure is due with no event pending and a failed last run',()=>{
  expect(backlogWake(st({failures:1,last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'failed'}}),{count:20,newest_at:null},20,[],now)).toBe(true);
 });
 it('a retry that failed too is not repeated by the backlog',()=>{
  expect(backlogWake(st({last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r',outcome:'failed'}}),full,20,[row('1')],now)).toBe(false);
  expect(backlogWake(st({failures:2}),full,20,[row('1')],now)).toBe(false);
 });
 it('an ok run that settled nothing is not repeated unless a newer record is counted',()=>{
  expect(backlogWake(st(),{count:20,newest_at:null},20,[],now)).toBe(false);
  expect(backlogWake(st(),{count:20,newest_at:'2026-09-30T00:00:00Z'},20,[],now)).toBe(false);
  expect(backlogWake(st(),full,20,[],now)).toBe(true);
  expect(backlogWake(st(),{count:20,newest_at:null},20,[row('issue:7')],now)).toBe(false);
  expect(backlogWake(st(),{count:20,newest_at:null},20,[row('12')],now)).toBe(true);
  expect(backlogWake(st(),{count:20,newest_at:null},20,[row('12','other')],now)).toBe(false);
 });
 it('min_interval holds it',()=>{
  expect(backlogWake(st(),full,20,[row('1')],now,24*H)).toBe(false);
  expect(backlogWake(st(),full,20,[row('1')],now+24*H,24*H)).toBe(true);
 });
});
describe('the backlog wake through tick (spec 385 AC-3, AC-6, AC-8)',()=>{
 const decide=(from:number)=>({summary:'ok',decisions:Array.from({length:20},(_,i)=>({ref:String(from+i),outcome:'discard',reason:'no'}))});
 const setup=async(n:number,results:unknown[])=>{
  const w=await standingWorld({[FILER]:results as never[]});
  for(const name of Object.keys(w.registry).filter(x=>x!==FILER))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true});
  await writeAgentState(w.paths,FILER,{...(await readAgentState(w.paths,FILER))!,last_run:{at:'2026-10-01T00:00:00.000Z',run_id:'r0',outcome:'ok'},next_run:'2026-10-20T00:00:00.000Z',pending_events:[],failures:0});
  w.setNow(new Date('2026-10-01T00:01:00Z'));
  for(let i=0;i<n;i++)await queue(w,`finding ${i}`);
  return w;
 };
 it('two runs follow a queue of 45, then none',async()=>{
  const w=await setup(45,[decide(1),decide(21)]);
  await tick(w);expect(filerRuns(w)).toHaveLength(1);
  w.setNow(new Date('2026-10-01T00:02:00Z'));await tick(w);expect(filerRuns(w)).toHaveLength(2);
  w.setNow(new Date('2026-10-01T00:03:00Z'));await tick(w);expect(filerRuns(w)).toHaveLength(2);
  const triage=await readJsonLines<TriageEntry>(w.paths.findingsTriage);expect(triage).toHaveLength(40);
 },60000);
 it('a paused filer and a postponed filer start no run',async()=>{
  const w=await setup(25,[decide(1)]);
  await writeAgentState(w.paths,FILER,{...(await readAgentState(w.paths,FILER))!,paused:true});await tick(w);expect(filerRuns(w)).toHaveLength(0);
  await writeAgentState(w.paths,FILER,{...(await readAgentState(w.paths,FILER))!,paused:false,postponed_until:'2026-10-02T00:00:00.000Z'});await tick(w);expect(filerRuns(w)).toHaveLength(0);
 },30000);
 it('a parameter of 0 leaves the debounce in force',async()=>{
  const w=await setup(25,[decide(1)]);
  await w.parameters.setParameter('filer.backlog_wake',0,'maintainer');
  await tick(w);expect(filerRuns(w)).toHaveLength(0);
 },30000);
 it('a read that throws is logged, starts no run and lets the tick finish',async()=>{
  const w=await setup(25,[decide(1)]);
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  const {mkdirSync,rmSync}=await import('node:fs');rmSync(w.paths.findingsCursor,{force:true});mkdirSync(w.paths.findingsCursor);
  await tick(w);
  expect(logs.some(l=>l.kind==='filer-backlog-read-failed')).toBe(true);expect(filerRuns(w)).toHaveLength(0);
 },30000);
});

describe('the standing runner clears its conditions on an ok run (spec 102 AC-6)',()=>{
 it('an ok run clears exactly the failure prefix and the outage label, a failed one clears nothing',async()=>{
  const w=await standingWorld({[FILER]:[good]});
  await queue(w);await tick(w);
  expect(await readAgentState(w.paths,FILER)).toMatchObject({last_run:{outcome:'ok'}});
  expect(w.clears).toEqual([{issue:0,gate:'standing',labelPrefix:'findings-filer:failed:'},{issue:0,gate:'infra',label:'findings-filer:outage'}]);
  const f=await standingWorld({[FILER]:[unknownShape,unknownShape,unknownShape]});
  await queue(f);await tick(f);await tick(f);
  expect(await readAgentState(f.paths,FILER)).toMatchObject({last_run:{outcome:'failed'}});
  expect(f.clears).toEqual([]);
 },30000);
 it('a clear that rejects leaves the run recorded ok and the error logged',async()=>{
  const w=await standingWorld({[FILER]:[good]});
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  w.clearFails.v=true;
  await queue(w);await tick(w);
  expect(await readAgentState(w.paths,FILER)).toMatchObject({failures:0,last_run:{outcome:'ok'}});
  expect(logs.filter(l=>l.kind==='error'&&l.agent===FILER&&String(l.error).startsWith('notify clear: '))).toHaveLength(2);
 },30000);
});

describe('infra health over a torn service log (spec 103 AC-3)',()=>{
 it('reaches the model and logs no standing-error',async()=>{
  const w=await standingWorld({'infra-health':[{summary:'all well'}]});
  await writeAgentState(w.paths,'infra-health',{...(await readAgentState(w.paths,'infra-health'))!,paused:false,paused_by:null});
  for(const name of [FILER,'action-audit','operator'])await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  const due=new Date('2026-10-01T07:00:00Z');w.setNow(due);
  const at=new Date(due.getTime()-3600_000).toISOString();
  writeFileSync(w.paths.serviceLog,'\u0000'.repeat(40)+'\n'+'\u0000'.repeat(40)+JSON.stringify({at,kind:'tick'})+'\n');
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  await tick(w);
  expect(w.adapter.ran).toEqual(['infra-health']);
  expect(logs.filter(r=>r.kind==='standing-error')).toEqual([]);
  // the runner passes d.log to the builder: the torn service log is reported once
  expect(logs.filter(r=>r.kind==='jsonl-skipped-lines')).toMatchObject([{file:w.paths.serviceLog,skipped:1,recovered:1}]);
 },30000);
 it('the action audit run reports a torn parameter history through the runner log (spec 103 AC-5)',async()=>{
  const w=await standingWorld({'action-audit':[{summary:'all well'}]});
  await writeAgentState(w.paths,'action-audit',{...(await readAgentState(w.paths,'action-audit'))!,paused:false,paused_by:null});
  for(const name of Object.keys(w.registry).filter(n=>n!=='action-audit'))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  const due=new Date('2026-10-20T07:00:00Z');w.setNow(due);
  await writeAgentState(w.paths,'action-audit',{...(await readAgentState(w.paths,'action-audit'))!,next_run:due.toISOString()});
  writeFileSync(w.paths.parametersHistory,'\u0000'.repeat(40)+'\n');
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r as Record<string,unknown>);};
  await tick(w);
  expect(w.adapter.ran).toEqual(['action-audit']);
  expect(logs.filter(r=>r.kind==='jsonl-skipped-lines'&&r.file===w.paths.parametersHistory)).toMatchObject([{skipped:1,recovered:0}]);
 },30000);
});

describe('infra health over an unreadable state file (spec 132 AC-4)',()=>{
 const NULS='\u0000'.repeat(64);
 const run=async()=>{
  const w=await standingWorld({'infra-health':[{summary:'looked'}]});
  const logs:Record<string,unknown>[]=[];w.deps.log=r=>{logs.push(r);};
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters},w.registry['infra-health']!,(await readAgentState(w.paths,'infra-health'))!);
  const infraRuns=()=>w.adapter.runs.filter(r=>r.stage==='infra-health');
  const recorded=async()=>(await readJsonLines<{kind:string;agent?:string;payload:{outcome:string;error?:string}}>(join(w.paths.events,'2026-10.jsonl'))).filter(e=>e.kind==='agent.run');
  return {w,logs,wake,infraRuns,recorded};
 };
 it('runs the model with the file listed in unreadable_files',async()=>{
  const {w,logs,wake,infraRuns,recorded}=await run();
  writeFileSync(w.paths.diskSweep,NULS);
  await wake();
  expect(infraRuns()).toHaveLength(1);
  const dir=readdirSync(w.paths.runs).find(d=>d.startsWith('standing-infra-health'))!;
  const sent=JSON.parse(readFileSync(join(w.paths.runs,dir,'input.json'),'utf8'));
  expect(sent.events.input.disk_sweep).toBeNull();
  expect(sent.events.input.unreadable_files).toEqual([{file:w.paths.diskSweep,error:`${w.paths.diskSweep}: 64 leading NUL bytes`}]);
  expect(logs.filter(l=>l.kind==='standing-error')).toEqual([]);
  expect((await recorded()).map(e=>e.payload.outcome)).toEqual(['ok']);
 },30000);
 it("runs the model over another agent's unreadable state, listing the file (spec 178 AC-5)",async()=>{
  const {w,logs,wake,infraRuns,recorded}=await run();
  const file=join(w.paths.agents,'operator.json');
  writeFileSync(file,NULS);
  await wake();
  expect(infraRuns()).toHaveLength(1);
  const dir=readdirSync(w.paths.runs).find(d=>d.startsWith('standing-infra-health'))!;
  const sent=JSON.parse(readFileSync(join(w.paths.runs,dir,'input.json'),'utf8'));
  expect(sent.events.input.agents.operator).toBeUndefined();
  expect(sent.events.input.unreadable_files).toEqual([{file,error:`${file}: 64 leading NUL bytes`}]);
  expect(logs.filter(l=>l.kind==='standing-error')).toEqual([]);
  expect((await recorded()).map(e=>e.payload.outcome)).toEqual(['ok']);
  expect(readFileSync(file,'utf8')).toBe(NULS);
 },30000);
});

describe('a shortened schedule starts the agent (spec 337 AC-7)',()=>{
 it('the next tick runs it once and schedules from the run end',async()=>{
  const AGENT='action-audit',DAY=86400000;
  const w=await standingWorld({[AGENT]:[{summary:'all well'}]});
  for(const name of Object.keys(w.registry).filter(n=>n!==AGENT))await writeAgentState(w.paths,name,{...(await readAgentState(w.paths,name))!,paused:true,paused_by:'maintainer'});
  await w.parameters.setParameter(`schedule.${AGENT}`,'7d','maintainer');
  const now=w.deps.now().getTime(),iso=(ms:number)=>new Date(ms).toISOString();
  await writeAgentState(w.paths,AGENT,{last_run:{at:iso(now-2*DAY),run_id:'r',outcome:'ok'},next_run:iso(now+5*DAY),pending_events:[],paused:false,paused_by:null,failures:0});
  await tick(w);expect(w.adapter.ran).toEqual([]);
  const ctx:ActionContext={paths:w.paths,parameters:w.parameters,log:new ActionLog(w.paths.actionsLog,w.paths),levels:loadActionLevels(join(w.deps.agentsDir,'actions.yaml')),now:w.deps.now,gh:w.gh};
  const applied=await applyAction(ctx,{agent:'maintainer',run_id:'cli',kind:'set_parameter',args:{name:`schedule.${AGENT}`,value:'1d'},why:'Run the audit every day from now on'},'maintainer');
  expect(applied.status).toBe('applied');
  expect((await readAgentState(w.paths,AGENT))?.next_run).toBe(iso(now-DAY));
  await tick(w);expect(w.adapter.ran).toEqual([AGENT]);
  expect(await readAgentState(w.paths,AGENT)).toMatchObject({last_run:{outcome:'ok'},next_run:iso(now+DAY)});
  await tick(w);expect(w.adapter.ran).toEqual([AGENT]);
 },30000);
});
// Spec 370 AC-3: an event-subscribing agent is held, without consuming anything, while a pipeline-stopping chain is active.
import {PipelinePriority} from '../src/service/pipeline-priority.ts';
describe('standing agents under a pipeline-stopping chain (spec 370 AC-3)',()=>{
 const episode=()=>{const p=new PipelinePriority();p.observe({ok:true,labelled:new Set([3])},[{issue:3,started_at:'2026-12-01T00:00:00Z',state:{stage:'implement'}} as never]);return p;};
 it('holds the filer with its pending events, counters and run record untouched, then runs once after the episode',async()=>{
  const w=await standingWorld({[FILER]:[good]});
  await queue(w);
  // The filer is woken by the finding event: its pending events are the evidence of retained work.
  await emit(w.paths,w.registry,'finding_queued',{issue:7},w.deps.now());
  const before=JSON.stringify((await readAgentState(w.paths,FILER))!);
  const p=episode();
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters,pipelinePriority:p},w.registry[FILER]!,(await readAgentState(w.paths,FILER))!);
  await wake();
  expect(filerRuns(w)).toHaveLength(0);
  expect(JSON.stringify((await readAgentState(w.paths,FILER))!)).toBe(before);
  expect(readdirSync(w.paths.usage)).toEqual([]);
  p.observe({ok:true,labelled:new Set()},[]);
  await wake();
  expect(filerRuns(w)).toHaveLength(1);
 },30000);
 it('does not hold infra health during an episode, and unknown label state holds only event agents',async()=>{
  const w=await standingWorld({});
  const p=episode();
  expect(p.standingHeld(w.registry['infra-health']!)).toBe(false);
  expect(p.standingHeld(w.registry[FILER]!)).toBe(true);
  expect(p.standingHeld(w.registry['action-audit']!)).toBe(false);
  const unknown=new PipelinePriority();
  expect(unknown.standingHeld(w.registry['infra-health']!)).toBe(false);
  expect(unknown.standingHeld(w.registry[FILER]!)).toBe(true);
 },30000);

 it('rechecks the event-subscription hold at the first invocation: a stopper claimed while the run was preparing holds it, work retained',async()=>{
  const w=await standingWorld({[FILER]:[good]});
  await queue(w);
  await emit(w.paths,w.registry,'finding_queued',{issue:7},w.deps.now());
  const before=JSON.stringify((await readAgentState(w.paths,FILER))!);
  const p=episode();p.beginLaunch(3).started();
  // the early check (before preparation) sees no episode; the stopper is claimed and its child spawned before the first invocation
  const held=vi.spyOn(p,'standingHeld').mockReturnValueOnce(false);
  await runStandingAgent({...w.deps,parameters:w.parameters,pipelinePriority:p},w.registry[FILER]!,(await readAgentState(w.paths,FILER))!);
  expect(held).toHaveBeenCalledTimes(2);
  expect(filerRuns(w)).toHaveLength(0);
  expect(JSON.stringify((await readAgentState(w.paths,FILER))!)).toBe(before);
 },30000);
 it('serves a known unserved stopper before infra health at its first invocation, though infra health is exempt from the event hold',async()=>{
  const w=await standingWorld({});
  const p=episode();
  const order=vi.spyOn(p,'mustHold').mockReturnValueOnce(null).mockReturnValue('launch-order');
  const infra=w.registry['infra-health']!;
  const before=JSON.stringify((await readAgentState(w.paths,'infra-health'))!);
  await runStandingAgent({...w.deps,parameters:w.parameters,pipelinePriority:p},infra,(await readAgentState(w.paths,'infra-health'))!);
  expect(order).toHaveBeenCalledTimes(2);
  expect(w.adapter.ran).toEqual([]);
  expect(JSON.stringify((await readAgentState(w.paths,'infra-health'))!)).toBe(before);
 },30000);
});
