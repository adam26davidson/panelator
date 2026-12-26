import {describe,it,expect,vi} from 'vitest';
import {stringify} from 'yaml';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {ParameterStore} from '../src/parameters/store.ts';
import {loadParameterDefinitions} from '../src/parameters/definitions.ts';
import {ActionLog} from '../src/actions/log.ts';
import {readAgentState,writeAgentState,type AgentState} from '../src/standing/state.ts';
import type {StandingDefinition} from '../src/types.ts';
import {readJsonLines} from '../src/filer/input.ts';
import {readdirSync,readFileSync,existsSync,writeFileSync} from 'node:fs';
import {buildAuditInput} from '../src/standing/audit-input.ts';
import {applyAction,flushHeldActions,KINDS,registryActionsCheck,loadActionLevels,type ActionContext} from '../src/actions/index.ts';
it('logs allowed actions, refuses locks and permissions, undoes and recovers pending',async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-'))); await ensureStateDirs(paths);
 const log=new ActionLog(paths.actionsLog,paths); const parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{}));
 const ctx={paths,parameters,log,levels:{set_parameter:1,undo:1},now:()=>new Date(),gh:{rerunWorkflowRun:async()=>{},cancelWorkflowRun:async()=>{}}} as ActionContext;
 const req={agent:'test',run_id:'run',kind:'set_parameter',args:{name:'system_work_share',value:0.5},why:'Adjust the balance of system work'};
 const a=await applyAction(ctx,req,['set_parameter']); expect(a.status).toBe('applied');
 expect((await parameters.read('system_work_share')).value).toBe(0.5);
 const u=await applyAction(ctx,{...req,kind:'undo',args:{action_id:a.id}},['undo']); expect(u.status).toBe('applied');
 expect((await parameters.read('system_work_share')).value).toBe(0.75);
 expect((await applyAction(ctx,{...req,kind:'undo',args:{action_id:a.id}},['undo'])).status).toBe('refused');
 expect((await applyAction(ctx,{...req,args:{name:'aws_cap_usd',value:5}},['set_parameter'])).status).toBe('refused');
 expect((await applyAction(ctx,req,[])).status).toBe('refused');
 const pending=await log.writePending({...req,undo:null}); await log.markStalePending(); expect((await log.list()).find(x=>x.id===pending.id)?.status).toBe('failed');
 expect(registryActionsCheck('agents/actions.yaml').sort()).toEqual(Object.keys(KINDS).sort());
 expect(Object.values(KINDS).every(k=>k.changesMode===false)).toBe(true);
});
it('enforces maintainer pauses, run marks, levels, rerun limits and inverse policy',async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
 const log=new ActionLog(paths.actionsLog,paths),parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{}));
 const calls:string[]=[];const ctx:ActionContext={paths,log,parameters,levels:Object.fromEntries(Object.keys(KINDS).map(k=>[k,1])),now:()=>new Date(),gh:{rerunWorkflowRun:async()=>{calls.push('rerun');},cancelWorkflowRun:async()=>{calls.push('cancel');}}};
 await writeAgentState(paths,'audit',{last_run:null,next_run:null,pending_events:[],paused:false,paused_by:null,failures:0});
 const request=(kind:string,args:Record<string,unknown>,maintainer=false)=>applyAction(ctx,{agent:maintainer?'maintainer':'test',run_id:'run',kind,args,why:'An independently verified operational change'},maintainer?'maintainer':Object.keys(KINDS));
 const paused=await request('pause_agent',{name:'audit'},true);expect(paused.undo).not.toBeNull();
 expect((await request('resume_agent',{name:'audit'})).reason).toContain('maintainer');
 expect((await request('undo',{action_id:paused.id})).status).toBe('refused');
 expect((await request('undo',{action_id:paused.id},true)).status).toBe('applied');
 expect((await readAgentState(paths,'audit'))?.paused).toBe(false);
 const run=await request('run_agent',{name:'audit'});expect(run.status).toBe('applied');expect((await request('undo',{action_id:run.id})).status).toBe('applied');expect((await readAgentState(paths,'audit'))?.next_run).toBeNull();
 const workflow=await request('rerun_workflow',{run_id:7});expect(workflow.status).toBe('applied');expect((await request('rerun_workflow',{run_id:7})).status).toBe('refused');
 expect((await request('undo',{action_id:workflow.id})).status).toBe('applied');expect(calls).toEqual(['rerun','cancel']);
 ctx.levels.set_parameter=2;
 const level=await request('set_parameter',{name:'system_work_share',value:0.4});expect(level.reason).toBe('level 2');expect(await readJsonLines(paths.findingsQueue)).toHaveLength(1);
 expect((await request('unknown',{})).status).toBe('refused');
 expect((await request('run_agent',{name:'audit',previous:'forged'})).status).toBe('refused');
});
it('applyAction is the only writer of the action log',()=>{
 const files:string[]=[];
 for(const dir of ['tools/scheduler/src','tools/scheduler/bin'])for(const f of readdirSync(dir,{recursive:true,encoding:'utf8'})){
  const rel=`${dir}/${f}`;if(rel.endsWith('.ts')&&readFileSync(rel,'utf8').includes('writePending('))files.push(rel);
 }
 expect(files.sort()).toEqual(['tools/scheduler/src/actions/index.ts','tools/scheduler/src/actions/log.ts']);
});
it('audit input: effects carry defined kinds, refusals carry what was asked',async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
 const log=new ActionLog(paths.actionsLog,paths),parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{}));
 const levels=loadActionLevels('agents/actions.yaml');
 const ctx={paths,parameters,log,levels,now:()=>new Date(),gh:{rerunWorkflowRun:async()=>{},cancelWorkflowRun:async()=>{}}} as ActionContext;
 const req={agent:'test',run_id:'run',kind:'set_parameter',args:{name:'system_work_share',value:0.5},why:'Adjust the balance of system work'};
 const a=await applyAction(ctx,req,['set_parameter']);expect(a.status).toBe('applied');
 expect((await applyAction(ctx,{...req,kind:'undo',args:{action_id:a.id}},['undo'])).status).toBe('applied');
 expect((await applyAction(ctx,{...req,kind:'parameter_mode',args:{name:'system_work_share',mode:'locked'}},['set_parameter'])).status).toBe('refused');
 const input=await buildAuditInput(paths,null,new Date());
 for(const [kind,g] of Object.entries(input.kinds as Record<string,any>))if(g.applied+g.failed+g.undone>0)expect(Object.hasOwn(levels,kind)).toBe(true);
 const g=(input.kinds as any).parameter_mode;
 expect(g).toMatchObject({refused:1,applied:0,failed:0,undone:0});
 expect(g.entries[0].reason).toBe('unknown action kind');
 expect((input.kinds as any).set_parameter.undone).toBe(1);expect((input.kinds as any).undo.applied).toBe(1);
});

it('refuses to log a malformed action row and records nothing (spec 086 AC-8)',async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-'))); await ensureStateDirs(paths);
 const log=new ActionLog(paths.actionsLog,paths);
 const req={agent:'test',run_id:'run',kind:'k',args:{},why:'a reason long enough to log'};
 await expect(log.writePending({...req,undo:{kind:'k'} as never})).rejects.toThrow(/^invalid action log entry: \/undo must be null/);
 expect(existsSync(paths.actionsLog)).toBe(false);
 const row=await log.writePending({...req,undo:null});
 const before=readFileSync(paths.actionsLog,'utf8');
 await expect(log.settle(row.id,'applied',undefined,{kind:'k'} as never)).rejects.toThrow(/^invalid action log entry: \/undo must be null/);
 expect(readFileSync(paths.actionsLog,'utf8')).toBe(before);
});

it('settles a pending row that follows a torn line and reports the torn line (spec 103 AC-5)',async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
 const log=new ActionLog(paths.actionsLog,paths);
 writeFileSync(paths.actionsLog,'\u0000'.repeat(25)+'\n');
 const pending=await log.writePending({agent:'test',run_id:'run',kind:'set_parameter',args:{name:'system_work_share',value:0.5},why:'Adjust the balance of system work',undo:null});
 await log.markStalePending();
 expect((await log.list()).find(x=>x.id===pending.id)?.status).toBe('failed');
 const reports=(await readJsonLines<{kind:string;file:string}>(paths.serviceLog)).filter(r=>r.kind==='jsonl-skipped-lines');
 expect(reports.length).toBeGreaterThan(0);expect(reports.every(r=>r.file===paths.actionsLog)).toBe(true);
});
it("the action log's settle writes back what its read returned (spec 198 AC-1)",async()=>{
 const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
 const log=new ActionLog(paths.actionsLog,paths);
 const base={agent:'test',run_id:'run',kind:'set_parameter',args:{name:'system_work_share',value:0.5},why:'Adjust the balance of system work',undo:null};
 const A={...base,id:'a',at:'2026-11-13T10:00:00.000Z',status:'applied'};
 const B={...base,id:'b',at:'2026-11-13T11:00:00.000Z',status:'pending'};
 const C={...base,id:'c',at:'2026-11-13T12:00:00.000Z',status:'pending'};
 const lines=[JSON.stringify(A),'\u0000'.repeat(12),'\u0000'.repeat(7)+JSON.stringify(B),'{"id":"x","at":"2026-11-13T2','',JSON.stringify(C)];
 writeFileSync(paths.actionsLog,lines.join('\n')+'\n');
 await log.markStalePending();
 const failed=(r:object)=>({...r,status:'failed',reason:'interrupted before settlement'});
 const text=readFileSync(paths.actionsLog,'utf8');
 expect(text).toBe([A,failed(B),failed(C)].map(r=>JSON.stringify(r)+'\n').join(''));
 expect(text).not.toContain('\u0000');
 const reports=async()=>(await readJsonLines<{kind:string;file:string;skipped:number;recovered:number;lines:number[]}>(paths.serviceLog)).filter(r=>r.kind==='jsonl-skipped-lines'&&r.file===paths.actionsLog);
 const first=await reports();
 expect(first.length).toBeGreaterThan(0);
 expect(first[0]).toMatchObject({skipped:2,recovered:1,lines:[2,3,4]});
 await log.list();
 expect((await reports()).length).toBe(first.length);
});
describe("action loaders reject malformed actions.yaml (spec 161)",()=>{
 const valid={level:1,description:'A kind.'};
 const write=async(content:string|object)=>{
  const path=join(await mkdtemp(join(tmpdir(),'actions-yaml-')),'actions.yaml');
  writeFileSync(path,typeof content==='string'?content:stringify(content));return path;
 };
 const everyKind=():Record<string,object>=>Object.fromEntries(Object.keys(KINDS).map(k=>[k,valid]));
 it.each(['','[]','- a','5','just text','null'])('AC-1 rejects a file that is not a map: %j',async text=>{
  const path=await write(text);
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: expected action map`));
 });
 it.each([
  ['0',{...valid,level:0}],['3',{...valid,level:3}],['the string "1"',{...valid,level:'1'}],
  ['1.5',{...valid,level:1.5}],['null',{...valid,level:null}],['absent',{description:valid.description}],
 ])('AC-2 rejects a bad level: %s',async(_,entry)=>{
  const path=await write({k:entry});
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: k: invalid action definition`));
 });
 it.each([['missing',{level:1}],['empty',{level:1,description:''}]])('AC-3 rejects a description that is %s',async(_,entry)=>{
  const path=await write({k:entry});
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: k: invalid action definition`));
 });
 it.each([
  ['a number',5],['a boolean',true],['a list',['x']],['a mapping',{a:'b'}],
  ['two lines split by LF','a\nb'],['two lines split by CR','a\rb'],['two lines split by CRLF','a\r\nb'],['ended by a newline','A kind.\n'],
 ])('spec 008 AC-8 rejects a description that is %s',async(_,description)=>{
  const path=await write({k:{level:1,description}});
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: k: invalid action definition`));
 });
 it('AC-4 rejects an extra key',async()=>{
  const path=await write({k:{...valid,extra:1}});
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: k: invalid action definition`));
 });
 it.each(['k:','k: level 1'])('AC-5 rejects an entry that is not a mapping: %j',async text=>{
  const path=await write(text);
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: k: invalid action definition`));
 });
 it('AC-6 names the bad entry, not the first one',async()=>{
  const path=await write({a:valid,b:{...valid,level:3}});
  expect(()=>loadActionLevels(path)).toThrow(new Error(`${path}: b: invalid action definition`));
 });
 it('AC-7 loads valid levels',async()=>{
  const path=await write({one:valid,two:{...valid,level:2}});
  expect(loadActionLevels(path)).toEqual({one:1,two:2});
 });
 it('AC-8 rejects a file entry with no code',async()=>{
  const path=await write({...everyKind(),no_such_kind:valid});
  expect(()=>registryActionsCheck(path)).toThrow(new Error(`${path}: action no_such_kind has no matching code/entry`));
 });
 it('AC-9 rejects a kind in code with no file entry',async()=>{
  const {undo:_,...rest}=everyKind();
  const path=await write(rest);
  expect(()=>registryActionsCheck(path)).toThrow(new Error(`${path}: action undo has no matching code/entry`));
 });
 it('AC-10 passes the level loader rejection through',async()=>{
  const path=await write({...everyKind(),undo:{...valid,level:3}});
  expect(()=>registryActionsCheck(path)).toThrow(new Error(`${path}: undo: invalid action definition`));
 });
 it('AC-10 returns exactly the kinds in code',async()=>{
  const path=await write(everyKind());
  expect(registryActionsCheck(path).sort()).toEqual(Object.keys(KINDS).sort());
 });
});

describe('a schedule change moves next_run (spec 337)',()=>{
 const NOW=new Date('2026-12-20T00:00:00.000Z'),DAY=86400000;
 const at=(days:number)=>new Date(NOW.getTime()+days*DAY).toISOString();
 const idle={pending_events:[],paused:false,paused_by:null,failures:0};
 const ran=(days:number,outcome='ok')=>({at:at(days),run_id:'r',outcome});
 const world=async(schedule='30d')=>{
  const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
  const def=(name:string)=>({name,trigger:{schedule}}) as unknown as StandingDefinition;
  const parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{audit:def('audit'),other:def('other')}));
  const log=new ActionLog(paths.actionsLog,paths);
  const ctx:ActionContext={paths,parameters,log,levels:loadActionLevels('agents/actions.yaml'),now:()=>NOW,gh:{rerunWorkflowRun:async()=>{},cancelWorkflowRun:async()=>{}}};
  const act=(kind:string,args:Record<string,unknown>,maintainer=true)=>applyAction(ctx,{agent:maintainer?'maintainer':'test',run_id:'run',kind,args,why:'An independently verified operational change'},maintainer?'maintainer':[kind]);
  const set=(value:unknown,maintainer=true,name='schedule.audit')=>act('set_parameter',{name,value},maintainer);
  const seed=(s:Partial<AgentState>,name='audit')=>writeAgentState(paths,name,{last_run:null,next_run:null,...idle,...s});
  const next=async()=>(await readAgentState(paths,'audit'))!.next_run;
  return {paths,parameters,act,set,seed,next};
 };
 it.each([
  ['the maintainer, after an ok run',true,'ok',at(29),at(6)],
  ['an allowed agent, after a failed run',false,'failed',at(29),at(6)],
  ['an earlier next_run stays',true,'ok',at(2),at(2)],
  ['a null next_run takes the candidate',true,'ok',null,at(6)],
 ] as const)('AC-1 an agent that has run: %s',async(_,maintainer,outcome,before,after)=>{
  const w=await world();await w.seed({last_run:ran(-1,outcome),next_run:before});
  expect((await w.set('7d',maintainer)).status).toBe('applied');
  expect(await w.next()).toBe(after);
 });
 it('AC-1 writes a candidate in the past as it is',async()=>{
  const w=await world();await w.seed({last_run:ran(-10),next_run:at(20)});
  await w.set('7d');expect(await w.next()).toBe(at(-3));
 });
 it.each([
  ['shortened','30d','7d',at(20),at(0)],
  ['shortened with a null next_run','30d','7d',null,at(0)],
  ['shortened with an earlier next_run','30d','7d',at(-1),at(-1)],
  ['set to the same value','7d','7d',at(20),at(0)],
  ['lengthened','7d','14d',at(5),at(5)],
  ['lengthened with a null next_run','7d','14d',null,null],
 ] as const)('AC-2 an agent that has never run: %s',async(_,old,value,before,after)=>{
  const w=await world(old);await w.seed({next_run:before});
  expect((await w.set(value)).status).toBe('applied');
  expect(await w.next()).toBe(after);
 });
 it('AC-3 a lengthened schedule leaves next_run',async()=>{
  const w=await world('7d');await w.seed({last_run:ran(-1),next_run:at(6)});
  await w.set('14d');expect(await w.next()).toBe(at(6));
 });
 it('AC-4 undo restores the parameter and does not push next_run back',async()=>{
  const w=await world();await w.seed({last_run:ran(-1),next_run:at(29)});
  const a=await w.set('7d');
  expect((await w.act('undo',{action_id:a.id})).status).toBe('applied');
  expect((await w.parameters.read('schedule.audit')).value).toBe('30d');
  expect(await w.next()).toBe(at(6));
 });
 it('AC-5 refusals, other parameters and mode changes leave every state; an applied change moves only next_run',async()=>{
  const w=await world();
  const state:Partial<AgentState>={last_run:ran(-1),next_run:at(29),pending_events:[{event:'merge',payload:{n:1},at:at(-1)}],paused:true,paused_by:'maintainer',failures:1,summary:'s'};
  await w.seed(state);await w.seed(state,'other');
  const raw=(name:string)=>readFileSync(join(w.paths.agents,`${name}.json`),'utf8');
  const audit=raw('audit'),other=raw('other');
  expect((await w.set('31d')).status).toBe('refused');
  expect((await w.set(0.5,true,'system_work_share')).status).toBe('applied');
  await w.parameters.setParameterMode('schedule.audit','locked','maintainer');
  expect((await w.set('7d',false)).status).toBe('refused');
  expect(raw('audit')).toBe(audit);expect(raw('other')).toBe(other);
  expect((await w.set('7d')).status).toBe('applied');
  expect(await readAgentState(w.paths,'audit')).toEqual({...JSON.parse(audit),next_run:at(6)});
  expect(raw('other')).toBe(other);
 });
 it('AC-6 a missing state file is not created',async()=>{
  const w=await world();
  expect((await w.set('7d')).status).toBe('applied');
  expect((await w.parameters.read('schedule.audit')).value).toBe('7d');
  expect(existsSync(join(w.paths.agents,'audit.json'))).toBe(false);
 });
 it('AC-6 an unreadable state file is left untouched',async()=>{
  const w=await world(),file=join(w.paths.agents,'audit.json'),nuls='\u0000'.repeat(64);
  writeFileSync(file,nuls);
  expect((await w.set('7d')).status).toBe('applied');
  expect((await w.parameters.read('schedule.audit')).value).toBe('7d');
  expect(readFileSync(file,'utf8')).toBe(nuls);
 });
});
describe('rerun_workflow limits (spec 366 AC-1, AC-2)',()=>{
 const setup=async()=>{
  const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
  const log=new ActionLog(paths.actionsLog,paths),parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{}));
  const st={calls:0,fail:false,time:new Date('2026-12-10T12:00:00Z')};
  const ctx:ActionContext={paths,log,parameters,levels:Object.fromEntries(Object.keys(KINDS).map(k=>[k,1])),now:()=>st.time,gh:{rerunWorkflowRun:async()=>{st.calls++;if(st.fail)throw new Error('Not Found');},cancelWorkflowRun:async()=>{}}};
  const request=(run_id:unknown)=>applyAction(ctx,{agent:'infra-health',run_id:'run',kind:'rerun_workflow',args:{run_id},why:'The main workflow failed and needs a re-run'},Object.keys(KINDS));
  return {st,log,request};
 };
 it('a failed request is not the day\'s re-run',async()=>{
  const {st,request}=await setup();st.fail=true;
  expect((await request(5)).status).toBe('failed');
  st.fail=false;expect((await request(5)).status).toBe('applied');expect(st.calls).toBe(2);
 });
 it('refuses a third request after two failed ones',async()=>{
  const {st,request}=await setup();st.fail=true;
  expect((await request(5)).status).toBe('failed');expect((await request(5)).status).toBe('failed');
  const third=await request(5);expect(third.status).toBe('refused');expect(third.reason).toBe('workflow rerun failed twice today');expect(st.calls).toBe(2);
 });
 it('an interrupted entry may have run',async()=>{
  const {log,request}=await setup();
  await log.writePending({agent:'infra-health',run_id:'run',kind:'rerun_workflow',args:{run_id:6},why:'The main workflow failed and needs a re-run',undo:null});
  await log.markStalePending();
  const r=await request(6);expect(r.status).toBe('refused');expect(r.reason).toBe('workflow already rerun today');
 });
 it('failed entries older than a day no longer count',async()=>{
  const {st,request}=await setup();st.fail=true;
  await request(8);await request(8);
  st.time=new Date(st.time.getTime()+25*3600000);st.fail=false;st.calls=0;
  expect((await request(8)).status).toBe('applied');expect(st.calls).toBe(1);
 });
 it('refuses a null run_id without calling GitHub',async()=>{
  const {st,request}=await setup();
  const r=await request(null);expect(r.status).toBe('refused');expect(r.reason).toBe('run_id must be positive integer');expect(st.calls).toBe(0);
 });
});

describe('a full state volume (spec 501)',()=>{
 const enospc=()=>Object.assign(new Error('ENOSPC: no space left on device, write'),{code:'ENOSPC'});
 const sweepReq=(path:string)=>({agent:'scheduler',run_id:'tick',kind:'sweep_volume',args:{path,age:'urgent'},why:'volume is under the sweep floors'});
 async function world() {
  const paths=statePaths(await mkdtemp(join(tmpdir(),'actions-')));await ensureStateDirs(paths);
  const log=new ActionLog(paths.actionsLog,paths),parameters=new ParameterStore(paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{}));
  const ctx={paths,parameters,log,levels:{sweep_volume:1,set_parameter:1},now:()=>new Date('2026-12-26T10:00:00Z'),repoDir:paths.root,gh:{rerunWorkflowRun:async()=>{},cancelWorkflowRun:async()=>{}}} as ActionContext;
  const apply=vi.spyOn(KINDS.sweep_volume,'apply').mockResolvedValue({undo:null});
  const held:{id:string;action:string;status:string;error:string}[]=[];
  const err=vi.spyOn(process.stderr,'write').mockImplementation(((c:unknown)=>{for(const l of String(c).split('\n')){const i=l.indexOf('{');if(i>=0&&l.includes('"action-row-held"'))held.push(JSON.parse(l.slice(i)));}return true;}) as typeof process.stderr.write);
  const rows=()=>existsSync(paths.actionsLog)?readFileSync(paths.actionsLog,'utf8').trim().split('\n').map(l=>JSON.parse(l)):[];
  const fileHeld=()=>existsSync(paths.serviceLog)?readFileSync(paths.serviceLog,'utf8').split('\n').filter(l=>l.includes('"action-row-held"')).map(l=>JSON.parse(l)):[];
  const done=()=>{apply.mockRestore();err.mockRestore();};
  return {paths,log,parameters,ctx,apply,held,fileHeld,rows,done};
 }
 it('holds a refused sweep without running its handler, then writes it before the next action (AC-2, AC-3)',async()=>{
  const {installEnospc}=await import('./helpers/enospc-fs.mjs');
  const w=await world();const sw=installEnospc(w.paths.root);
  try {
   const row=await applyAction(w.ctx,sweepReq('/not/a/volume'),['sweep_volume']);
   expect(row).toMatchObject({status:'refused',reason:'path is not a checked volume',undo:null,agent:'scheduler',run_id:'tick',kind:'sweep_volume',at:'2026-12-26T10:00:00.000Z'});
   expect(w.apply).not.toHaveBeenCalled();
   expect(w.held).toEqual([{at:expect.any(String),kind:'action-row-held',id:row.id,action:'sweep_volume',status:'refused',error:expect.stringContaining('ENOSPC')}]);
   expect(w.rows()).toEqual([]);
   // still full: the flush keeps the parts and says nothing
   await flushHeldActions(new ActionLog(w.paths.actionsLog,w.paths));
   expect(w.held).toHaveLength(1);expect(w.rows()).toEqual([]);
   sw.on=false;
   const next=await applyAction({...w.ctx,log:new ActionLog(w.paths.actionsLog,w.paths)},{...sweepReq(w.paths.root)},['sweep_volume']);
   expect(w.rows().map(r=>r.id)).toEqual([row.id,next.id]);
   expect(w.rows()[0].status).toBe('refused');
   await flushHeldActions(w.log);
   expect(w.rows().filter(r=>r.id===row.id)).toHaveLength(1);
  } finally {sw.restore();w.done();}
 });
 it('runs an applied sweep once, holds one line, and settles a held row written once (AC-1, AC-2)',async()=>{
  const {installEnospc}=await import('./helpers/enospc-fs.mjs');
  const w=await world();const sw=installEnospc(w.paths.root);
  try {
   const row=await applyAction(w.ctx,sweepReq(w.paths.root),['sweep_volume']);
   expect(row.status).toBe('applied');expect(w.apply).toHaveBeenCalledTimes(1);expect(w.held).toHaveLength(1);expect(w.held[0].id).toBe(row.id);
   sw.on=false;await flushHeldActions(w.log);
   expect(w.rows()).toEqual([expect.objectContaining({id:row.id,status:'applied',undo:null})]);
  } finally {sw.restore();w.done();}
 });
 it('holds only the settlement when the pending row was written (AC-2)',async()=>{
  const w=await world();
  const rewrite=vi.spyOn(w.log,'rewriteRow').mockRejectedValueOnce(enospc());
  try {
   const row=await applyAction(w.ctx,sweepReq(w.paths.root),['sweep_volume']);
   expect(row.status).toBe('applied');expect(w.rows()).toEqual([expect.objectContaining({id:row.id,status:'pending'})]);
   expect(w.fileHeld()).toHaveLength(1);
   await flushHeldActions(w.log);
   expect(w.rows()).toEqual([expect.objectContaining({id:row.id,status:'applied'})]);
   await flushHeldActions(w.log);expect(w.rows()).toHaveLength(1);
  } finally {rewrite.mockRestore();w.done();}
 });
 it('holds a failing event and logs a non-space flush failure once (AC-2, AC-3)',async()=>{
  const w=await world();
  const ev=vi.spyOn(w.log,'recordEvent').mockRejectedValueOnce(enospc()).mockRejectedValueOnce(enospc()).mockRejectedValue(new Error('boom'));
  try {
   const row=await applyAction(w.ctx,sweepReq(w.paths.root),['sweep_volume']);
   expect(row.status).toBe('applied');expect(w.rows()).toHaveLength(1);expect(w.fileHeld()).toHaveLength(1);
   await flushHeldActions(w.log);await flushHeldActions(w.log);
   const errors=readFileSync(w.paths.serviceLog,'utf8').split('\n').filter(l=>l.includes('"kind":"error"'));
   expect(errors).toHaveLength(1);expect(errors[0]).toContain(`action log: held row ${row.id}: boom`);
   ev.mockRestore();await flushHeldActions(w.log);
   expect(w.rows()).toHaveLength(1);
  } finally {ev.mockRestore();w.done();}
 });
 it('still stops every other kind at its pending row (AC-4)',async()=>{
  const {installEnospc}=await import('./helpers/enospc-fs.mjs');
  const w=await world();const sw=installEnospc(w.paths.root);
  try {
   const before=(await w.parameters.read('system_work_share')).value;
   await expect(applyAction(w.ctx,{agent:'t',run_id:'r',kind:'set_parameter',args:{name:'system_work_share',value:0.5},why:'Adjust the balance of system work'},['set_parameter'])).rejects.toMatchObject({code:'ENOSPC'});
   expect((await w.parameters.read('system_work_share')).value).toBe(before);
   expect(w.held).toEqual([]);
  } finally {sw.restore();w.done();}
 });
});
