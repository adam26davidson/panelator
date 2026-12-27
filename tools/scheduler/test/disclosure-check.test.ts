import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parse} from 'yaml';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {appendAdvisoryRow,appendAdvisoryTransition,readAdvisoryLedger,type AdvisoryRow} from '../src/filer/advisory-ledger.ts';
import {readRunningToday,pathCovered,disclosurePlan,buildDisclosureInput,applyDisclosureResult,applyFailedDisclosure,summaryOf,DISCLOSURE_CHECKS_PER_DAY,type DisclosureInput,type RunningToday} from '../src/filer/disclosure-check.ts';
import {validate} from '../src/schema/validate.ts';
import {loadRegistry,renderStandingPrompt} from '../src/standing/registry.ts';
import {EVENT_NAMES} from '../src/standing/events.ts';
import {registryActionsCheck} from '../src/actions/index.ts';
import {runStandingAgent} from '../src/standing/run.ts';
import {readAgentState} from '../src/standing/state.ts';
import {readJsonLines} from '../src/state/jsonl.ts';
import {standingWorld,NETWORK_DOWN} from './helpers/e2e-routes.ts';

const NOW=new Date('2026-12-27T10:00:00Z');
const row=(id:string,o:Partial<AdvisoryRow>={}):AdvisoryRow=>({id,ref:null,title:'Title '+id,severity:'high',paths:['a.ts'],created_at:'2026-12-01T00:00:00Z',state:'new',at:'2026-12-01T00:00:00Z',by:'filer',...o});
async function setup(rows:AdvisoryRow[]=[]){
 const paths=statePaths(await mkdtemp(join(tmpdir(),'panelator-test-disc-')));await ensureStateDirs(paths);
 for(const r of rows)await appendAdvisoryRow(paths,r);
 return paths;
}
const draft=(id:string,description:string|null='desc '+id)=>({ghsa_id:id,summary:'S',severity:'high',description,created_at:'2026-12-01T00:00:00Z'});
const running=()=>readRunningToday('agents/running-today.yaml');

describe('spec 552 AC-1: what runs today',()=>{
 it('validates, names every credential and workflow, and keeps each directory in one list',async()=>{
  const file=parse(readFileSync('agents/running-today.yaml','utf8'));
  expect(validate('running-today',file)).toEqual({ok:true});
  const r=await running(),names=[...r.running,...r.not_running].map(e=>e.name);
  expect(new Set(names).size).toBe(names.length);
  for(const c of parse(readFileSync('agents/credentials.yaml','utf8')) as {name:string}[])expect(names).toContain(`credential:${c.name}`);
  for(const f of readdirSync('.github/workflows'))expect(names).toContain(`workflow:${f}`);
  for(const dir of ['backend/','console/','firmware/','sdk/','web/','widgets/','tools/','agents/','.github/']) {
   const hits=(list:{paths:string[]}[])=>list.filter(e=>e.paths.some(p=>p.startsWith(dir)||dir.startsWith(p)));
   const a=hits(r.running),b=hits(r.not_running);
   expect(a.length+b.length,dir).toBeGreaterThan(0);expect(a.length===0||b.length===0,dir).toBe(true);
  }
 });
 it('rejects a malformed file',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'panelator-test-rt-'));
  const bad=async(o:unknown)=>{await writeFile(join(dir,'f.yaml'),JSON.stringify(o));return readRunningToday(join(dir,'f.yaml'));};
  const e={name:'a',what:'w',paths:['x/'],reach:'r'};
  await expect(bad({running:[e]})).rejects.toThrow();
  await expect(bad({running:[{...e,paths:[]}],not_running:[]})).rejects.toThrow();
  await expect(bad({running:[e],not_running:[{name:'a',what:'w',paths:['y/'],why:'z'}]})).rejects.toThrow(/duplicate name/);
  await expect(bad({running:[{...e,paths:['../x']}],not_running:[]})).rejects.toThrow(/repository path/);
  await expect(bad({running:[{name:'a',what:'w',paths:['x/']}],not_running:[]})).rejects.toThrow();
 });
 it('covers a path only inside an entry',async()=>{
  const r=await running();
  expect(pathCovered('widgets/a/b.ts',r)).toBe(true);expect(pathCovered('widgets',r)).toBe(true);expect(pathCovered('widgetsx/a',r)).toBe(false);
  expect(pathCovered('package.json',r)).toBe(true);expect(pathCovered('nowhere/x',r)).toBe(false);
 });
});

describe('spec 552 AC-2: the agent',()=>{
 const def=()=>loadRegistry('agents/standing',EVENT_NAMES,registryActionsCheck('agents/actions.yaml'))['disclosure-check']!;
 it('is defined as the spec says and its prompt says what AC-2 lists',()=>{
  const d=def();
  expect(d).toMatchObject({harness:'pi',model:'openai/gpt-6.1-sol',fallback:'claude-fable-5-2',independent:true,tier:'strong',effort:'high',bounds:{timeout_min:30,max_turns:80,max_cost_usd:4},permission:'no-prompt',worktree:'fresh',profile:'none',input:'disclosure-check-input',output:'disclosure-check-result',actions:[],trigger:{schedule:'6h'}});
  const p=d.prompt;
  for(const s of ['CONFIDENTIAL','running_today','`safe`','`not_running`','neither list names','never describes the attack','quotes neither','older open advisory','When in doubt','counts only','never about an advisory']) expect(p.replace(/\s+/g,' '),s).toContain(s.replace(/\s+/g,' '));
  expect(()=>renderStandingPrompt(p,{agent:'x',events:[],parameters:{},profile_instructions:''})).not.toThrow();
 });
 it('has schemas that accept the three verdicts and refuse an action or a warning',()=>{
  const ok={summary:'s',verdicts:[{id:'A',verdict:'duplicate',of:'B',reason:'r'},{id:'C',verdict:'safe',title:'t',body:'b',class:'class:bug',paths:['web/'],reason:'r'},{id:'D',verdict:'private',severity:'high',proposed_fix:'f',reason:'r'}]};
  expect(validate('disclosure-check-result',ok)).toEqual({ok:true});
  expect(validate('disclosure-check-result',{...ok,findings:[]}).ok).toBe(true);
  expect(validate('disclosure-check-result',{...ok,actions:[]}).ok).toBe(false);
  expect(validate('disclosure-check-result',{...ok,warnings:[]}).ok).toBe(false);
  expect(validate('disclosure-check-result',{summary:'s'}).ok).toBe(false);
  expect(validate('disclosure-check-result',{summary:'s',verdicts:[{id:'D',verdict:'private',severity:'urgent',proposed_fix:'f',reason:'r'}]}).ok).toBe(false);
  expect(validate('disclosure-check-result',{summary:'s',verdicts:[{id:'D',verdict:'maybe'}]}).ok).toBe(false);
 });
});

describe('spec 552 AC-3: the input',()=>{
 const many=(n:number)=>Array.from({length:n},(_,i)=>row('A'+String(i).padStart(2,'0'),{severity:(['low','medium','high','critical'] as const)[i%4],created_at:`2026-11-${String(i%27+1).padStart(2,'0')}T00:00:00Z`}));
 const deps=async(paths:ReturnType<typeof statePaths>,ids:string[],now:()=>Date,list?:ReturnType<typeof vi.fn>)=>({paths,gh:{listDraftSecurityAdvisories:list??vi.fn(async()=>ids.map(i=>draft(i)))},now,runningToday:await running()});
 it('judges 10 a day, most severe first, and the next day the next 10',async()=>{
  const rows=many(38),paths=await setup(rows),ids=rows.map(r=>r.id);
  let now=NOW;const d=await deps(paths,ids,()=>now);
  const first=(await buildDisclosureInput(d))!;
  expect(first.judge).toHaveLength(10);expect(first.day_limit).toBe(DISCLOSURE_CHECKS_PER_DAY);
  expect(first.judge.map(j=>j.severity)).toEqual([...first.judge.map(j=>j.severity)].sort((a,b)=>['low','medium','high','critical'].indexOf(b)-['low','medium','high','critical'].indexOf(a)));
  expect(first.judge[0]!.severity).toBe('critical');
  expect(first.open).toHaveLength(38);
  for(const j of first.judge)await appendAdvisoryTransition(paths,{...row(j.id),state:'waiting',by:'disclosure-check',at:NOW.toISOString()});
  d.gh.listDraftSecurityAdvisories.mockClear();
  expect(await buildDisclosureInput(d)).toBeNull();expect(d.gh.listDraftSecurityAdvisories).not.toHaveBeenCalled();
  now=new Date('2026-12-28T00:00:01Z');
  const next=(await buildDisclosureInput(d))!;expect(next.judge).toHaveLength(10);
  expect(next.judge.some(j=>first.judge.some(f=>f.id===j.id))).toBe(false);
  expect(next.open.filter(o=>o.state==='waiting')).toHaveLength(10);
 });
 it('counts distinct ids of the day from the history, and orders ties by age then id',async()=>{
  const paths=await setup([row('B',{created_at:'2026-12-02T00:00:00Z'}),row('A',{created_at:'2026-12-02T00:00:00Z'}),row('C',{created_at:'2026-11-02T00:00:00Z'}),row('X')]);
  await appendAdvisoryTransition(paths,{...row('X'),state:'waiting',by:'disclosure-check',at:'2026-12-27T01:00:00Z'});
  await appendAdvisoryRow(paths,row('X',{state:'ended',by:'disclosure-check',at:'2026-12-27T02:00:00Z'}));
  const p=await disclosurePlan(paths,NOW);
  expect(p.remaining).toBe(9);expect(p.candidates.map(c=>c.id)).toEqual(['C','A','B']);
 });
 it('drops a candidate that is no longer a draft and fails with the listing',async()=>{
  const paths=await setup([row('A'),row('B')]);
  const d=await deps(paths,['B'],()=>NOW);
  expect((await buildDisclosureInput(d))!.judge.map(j=>j.id)).toEqual(['B']);
  const bad=await deps(paths,[],()=>NOW,vi.fn(async()=>{throw new Error('boom');}));
  await expect(buildDisclosureInput(bad)).rejects.toThrow('boom');
  expect((await readAdvisoryLedger(paths)).map(r=>r.state)).toEqual(['new','new']);
 });
 it('takes the finding and reason from the last security triage row, else the queue, else null; cuts open descriptions',async()=>{
  const paths=await setup([row('A',{ref:'2'}),row('B',{ref:'1'}),row('C',{ref:null}),row('E',{state:'ended'}),row('F',{state:'duplicate'})]);
  const f=(w:string)=>({what:w,where:'a.ts',evidence:'e',noticed_how:'n'});
  await writeFile(paths.findingsTriage,[{ref:'2',outcome:'security',reason:'first',run_id:'r',at:'t',finding:f('old')},{ref:'2',outcome:'security',reason:'filer says',run_id:'r',at:'t',finding:f('triaged')}].map(x=>JSON.stringify(x)+'\n').join(''));
  await writeFile(paths.findingsQueue,[{ref:'1',finding:f('queued')},{ref:'2',finding:f('q2')}].map(x=>JSON.stringify(x)+'\n').join(''));
  const d=await deps(paths,['A','B','C'],()=>NOW);d.gh.listDraftSecurityAdvisories=vi.fn(async()=>[draft('A','x'.repeat(5000)),draft('B'),draft('C',null)]);
  const input=(await buildDisclosureInput(d))!,by=Object.fromEntries(input.judge.map(j=>[j.id,j]));
  expect(by.A).toMatchObject({finding:f('triaged'),filer_reason:'filer says',description:'x'.repeat(5000)});
  expect(by.B).toMatchObject({finding:f('queued'),filer_reason:null});expect(by.C).toMatchObject({finding:null,filer_reason:null,description:null});
  expect(input.open.map(o=>o.id).sort()).toEqual(['A','B','C']);expect(input.open.find(o=>o.id==='A')!.description).toHaveLength(2000);
  expect(validate('disclosure-check-input',input)).toEqual({ok:true});
 });
});

type Ctx={paths:ReturnType<typeof statePaths>;input:DisclosureInput;gh:{closeDraftSecurityAdvisory:ReturnType<typeof vi.fn>;listOpenIssuesByAuthor:ReturnType<typeof vi.fn>;createIssue:ReturnType<typeof vi.fn>};log:ReturnType<typeof vi.fn>;apply:(verdicts:unknown[])=>ReturnType<typeof applyDisclosureResult>;rows:()=>Promise<Record<string,AdvisoryRow>>};
async function applyWorld(rows:AdvisoryRow[],finding?:unknown):Promise<Ctx> {
 const paths=await setup(rows);
 if(finding){await writeFile(paths.findingsTriage,JSON.stringify({ref:'1',outcome:'security',reason:'r',run_id:'x',at:'t',finding})+'\n');}
 const gh={closeDraftSecurityAdvisory:vi.fn(async(_id:string)=>{}),listOpenIssuesByAuthor:vi.fn(async():Promise<{number:number;body:string}[]>=>[]),createIssue:vi.fn(async(..._a:unknown[])=>101)};
 const log=vi.fn();
 const input=(await buildDisclosureInput({paths,gh:{listDraftSecurityAdvisories:async()=>rows.map(r=>draft(r.id))},now:()=>NOW,runningToday:await running()}))!;
 const apply=(verdicts:unknown[])=>applyDisclosureResult({paths,gh:gh as never,botLogin:'bot',classes:['class:product','class:bug','class:tooling','class:dependency'],priorityLabel:'priority',now:()=>NOW,log},input,{verdicts});
 return {paths,input,gh,log,apply,rows:async()=>Object.fromEntries((await readAdvisoryLedger(paths)).map(r=>[r.id,r]))};
}
const safe=(id:string,o:Record<string,unknown>={})=>({id,verdict:'safe',title:'Validate widget names in the loader',body:'Reject widget names that contain path separators so every name stays inside the widget directory.',class:'class:bug',paths:['widgets/loader.ts'],reason:'private reason',...o});
const priv=(id:string,o:Record<string,unknown>={})=>({id,verdict:'private',severity:'critical',proposed_fix:'Fix X in tools/y',reason:'because',...o});

describe('spec 552 AC-4 to AC-8: applying the verdicts',()=>{
 it('files an ordinary issue for a usable safe verdict and the row becomes public',async()=>{
  const w=await applyWorld([row('A',{title:'Secret flaw in widget loader',paths:['widgets/loader.ts']})]);
  const c=await w.apply([safe('A',{body:'Spec: 99\nTrack: x\nReject names with separators. <!-- panelator-finding:1 -->'})]);
  expect(c).toEqual({judged:1,duplicate:0,safe:1,private:0});
  expect(w.gh.createIssue).toHaveBeenCalledTimes(1);
  const [title,body,labels]=w.gh.createIssue.mock.calls[0] as [string,string,string[]];
  expect(title).toBe('Validate widget names in the loader');expect(labels).toEqual(['class:bug','validated','priority']);
  expect(body).not.toMatch(/Spec:|Track:|panelator-finding/);
  expect(body.endsWith('\n\n<!-- panelator-security-public:A -->')).toBe(true);
  expect(body).toContain('Affected paths: widgets/loader.ts\nSecurity advisory: A. An independent check judged it safe to disclose; this issue describes the change to make.');
  expect(body).not.toContain('private reason');
  expect((await w.rows()).A).toMatchObject({state:'public',issue:101,paths:['widgets/loader.ts'],by:'disclosure-check',ref:null,title:'Secret flaw in widget loader',created_at:'2026-12-01T00:00:00Z'});
  expect(w.gh.closeDraftSecurityAdvisory).not.toHaveBeenCalled();
 });
 it('is private for a private verdict, a missing verdict and an ignored one; ignores strangers and repeats',async()=>{
  const w=await applyWorld([row('A',{severity:'low'}),row('B'),row('C',{severity:'medium'})]);
  const long='y'.repeat(3000);
  const c=await w.apply([priv('A',{severity:'urgent',proposed_fix:long}),priv('A',{proposed_fix:'second'}),priv('Z'),{id:'C',verdict:'weird'}]);
  expect(c).toEqual({judged:3,duplicate:0,safe:0,private:3});
  const r=await w.rows();
  expect(r.A).toMatchObject({state:'waiting',severity:'low',proposed_fix:'y'.repeat(2000)});
  expect(r.B).toMatchObject({state:'waiting',severity:'high',proposed_fix:'none: the disclosure check did not judge it (no verdict)'});
  expect(r.C!.state).toBe('waiting');
  expect(w.log.mock.calls.map(x=>x[0]).filter(x=>x.kind==='disclosure-verdict-ignored')).toEqual([{kind:'disclosure-verdict-ignored',id:'A'},{kind:'disclosure-verdict-ignored',id:'Z'}]);
  expect(w.gh.createIssue).not.toHaveBeenCalled();expect(w.gh.closeDraftSecurityAdvisory).not.toHaveBeenCalled();
 });
 it('carries a valid private severity',async()=>{
  const w=await applyWorld([row('A',{severity:'low'})]);await w.apply([priv('A')]);
  expect((await w.rows()).A).toMatchObject({severity:'critical',proposed_fix:'Fix X in tools/y',reason:'because'});
 });
 it.each([
  ['an empty title',{title:'  '}],['a long title',{title:'t'.repeat(201)}],['an empty body',{body:' '}],['a long body',{body:'b'.repeat(20001)}],
  ['an unknown class',{class:'class:other'}],['no paths',{paths:[]}],['a path nowhere named',{paths:['nowhere/x.ts']}],['a traversal',{paths:['widgets/../tools/x']}],
  ['an absolute path',{paths:['/etc/passwd']}],['a path with a newline',{paths:['widgets/a\nSpec: 5']}],['a path with a comma',{paths:['widgets/a, tools/b']}],['a path past a directory boundary',{paths:['widgetsx/a']}],
 ])('takes %s as private and files nothing',async(_n,o)=>{
  const w=await applyWorld([row('A')]);
  expect(await w.apply([safe('A',o)])).toEqual({judged:1,duplicate:0,safe:0,private:1});
  expect(w.gh.createIssue).not.toHaveBeenCalled();expect((await w.rows()).A!.state).toBe('waiting');
 });
 it('takes a safe verdict that copies the advisory title or an evidence line as private',async()=>{
  const evidence='The loader joins the name with the base path without a check at line 40';
  const w=await applyWorld([row('A',{title:'Path traversal in the widget loader',ref:'1'})],{what:'w',where:'a.ts',evidence:`short\n${evidence}`,noticed_how:'n'});
  await w.apply([safe('A',{body:`See: PATH TRAVERSAL IN THE WIDGET LOADER.`})]);
  expect((await w.rows()).A!.state).toBe('waiting');
  const w2=await applyWorld([row('A',{ref:'1'})],{what:'w',where:'a.ts',evidence:`short\n${evidence}`,noticed_how:'n'});
  await w2.apply([safe('A',{body:`Because ${evidence.toUpperCase()}, change it.`})]);
  expect((await w2.rows()).A!.state).toBe('waiting');expect(w2.gh.createIssue).not.toHaveBeenCalled();
  const w3=await applyWorld([row('A',{title:'short title'})]);await w3.apply([safe('A',{title:'short title here'})]);expect((await w3.rows()).A!.state).toBe('public');
 });
 it('takes a failed issue call as private, with the status logged and no message',async()=>{
  const w=await applyWorld([row('A')]);w.gh.createIssue.mockRejectedValue(Object.assign(new Error('SECRET'),{status:422}));
  await w.apply([safe('A')]);
  expect((await w.rows()).A).toMatchObject({state:'waiting'});expect(JSON.stringify(w.log.mock.calls)).not.toContain('SECRET');
  expect(w.log).toHaveBeenCalledWith({kind:'advisory-issue-failed',id:'A',status:422});
 });
 it('uses an issue it filed before, found by its marker, and files none after an unwritten row',async()=>{
  const w=await applyWorld([row('A')]);
  const saved=await readFile(w.paths.advisoryLedger,'utf8');
  w.gh.createIssue.mockImplementation(async()=>{await rm(w.paths.advisoryLedger);await mkdir(w.paths.advisoryLedger);return 101;});
  await w.apply([safe('A')]);
  expect(w.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-ledger-unwritten',id:'A'}));
  await rm(w.paths.advisoryLedger,{recursive:true});await writeFile(w.paths.advisoryLedger,saved);
  expect((await w.rows()).A!.state).toBe('new');
  w.gh.createIssue.mockClear();w.gh.listOpenIssuesByAuthor.mockResolvedValue([{number:101,body:'x\n\n<!-- panelator-security-public:A -->'}]);
  await w.apply([safe('A')]);
  expect(w.gh.createIssue).not.toHaveBeenCalled();expect((await w.rows()).A).toMatchObject({state:'public',issue:101});
 });
 it('closes duplicates first, names the older advisory, and flattens a chain in one result',async()=>{
  const w=await applyWorld([row('A',{created_at:'2026-11-01T00:00:00Z'}),row('B',{created_at:'2026-11-02T00:00:00Z'}),row('C',{created_at:'2026-11-03T00:00:00Z'}),row('D',{created_at:'2026-11-04T00:00:00Z'})]);
  const dup=(id:string,of:string)=>({id,verdict:'duplicate',of,reason:'same'});
  const c=await w.apply([dup('D','B'),dup('C','B'),dup('B','A'),priv('A')]);
  expect(c).toEqual({judged:4,duplicate:3,safe:0,private:1});
  expect(w.gh.closeDraftSecurityAdvisory.mock.calls.map(x=>x[0])).toEqual(['B','C','D']);
  const r=await w.rows();expect(r.B).toMatchObject({state:'duplicate',duplicate_of:'A'});expect(r.C).toMatchObject({duplicate_of:'A'});expect(r.D).toMatchObject({duplicate_of:'A'});expect(r.A!.state).toBe('waiting');
 });
 it.each([['a newer advisory','A','B'],['itself','A','A'],['an unknown advisory','A','Q']])('takes a duplicate of %s as private and closes nothing',async(_n,id,of)=>{
  const w=await applyWorld([row('A',{created_at:'2026-11-01T00:00:00Z'}),row('B',{created_at:'2026-11-02T00:00:00Z'})]);
  await w.apply([{id,verdict:'duplicate',of,reason:'r'}]);
  expect(w.gh.closeDraftSecurityAdvisory).not.toHaveBeenCalled();expect((await w.rows()).A!.state).toBe('waiting');
 });
 it('takes a duplicate whose close fails as private and logs the status only',async()=>{
  const w=await applyWorld([row('A',{created_at:'2026-11-01T00:00:00Z'}),row('B',{created_at:'2026-11-02T00:00:00Z'})]);
  w.gh.closeDraftSecurityAdvisory.mockRejectedValue(Object.assign(new Error('SECRET'),{status:403}));
  await w.apply([{id:'B',verdict:'duplicate',of:'A',reason:'r'},priv('A')]);
  expect((await w.rows()).B).toMatchObject({state:'waiting'});expect(w.log).toHaveBeenCalledWith({kind:'advisory-close-failed',id:'B',status:403});expect(JSON.stringify(w.log.mock.calls)).not.toContain('SECRET');
 });
 it('summarises with counts only',()=>expect(summaryOf({judged:3,duplicate:1,safe:1,private:1})).toBe('Disclosure check: 3 judged (1 duplicate, 1 safe, 1 private).'));
});

describe('spec 552 AC-9: a failed run',()=>{
 it('makes every still-new advisory of the run private, with the reason cut',async()=>{
  const paths=await setup([row('A'),row('B'),row('C')]);
  await appendAdvisoryTransition(paths,{...row('B'),state:'public',issue:5,by:'disclosure-check'});
  expect(await applyFailedDisclosure({paths,now:()=>NOW},['A','B'],'z'.repeat(500))).toBe(1);
  const r=Object.fromEntries((await readAdvisoryLedger(paths)).map(x=>[x.id,x]));
  expect(r.A).toMatchObject({state:'waiting',by:'disclosure-check'});expect(r.A!.proposed_fix).toBe(`none: the disclosure check did not judge it (the disclosure check failed: ${'z'.repeat(200)})`);
  expect(r.B!.state).toBe('public');expect(r.C!.state).toBe('new');
 });
});

describe('spec 552 AC-3, AC-9, AC-10: the standing run',()=>{
 const AGENT='disclosure-check';
 async function world(results:unknown[],rows:AdvisoryRow[]=[]){
  const w=await standingWorld({[AGENT]:results as never[]});
  for(const r of rows){await appendAdvisoryRow(w.paths,r);w.advisories.push(draft(r.id,'SECRETDESC '+r.id));}
  const wake=async()=>runStandingAgent({...w.deps,parameters:w.parameters},w.registry[AGENT]!,(await readAgentState(w.paths,AGENT))!);
  const base=w.adapter.runs.length,runs=()=>w.adapter.runs.slice(base).filter(r=>r.stage===AGENT);
  const ledger=async()=>Object.fromEntries((await readAdvisoryLedger(w.paths)).map(r=>[r.id,r]));
  const events=async()=>(await readJsonLines<{kind:string;payload:Record<string,unknown>}>(join(w.paths.events,'2026-10.jsonl'))).filter(e=>e.kind==='agent.run');
  return {w,wake,runs,ledger,events};
 }
 const old=(o:Partial<AdvisoryRow>={})=>({created_at:'2026-09-01T00:00:00Z',...o});
 it('starts no harness and makes no GitHub call with nothing to judge, and records ok',async()=>{
  const t=await world([{summary:'never',verdicts:[]}]);
  await t.wake();
  expect(t.runs()).toHaveLength(0);expect(t.w.mock.calls).toEqual([]);
  expect((await t.events()).map(e=>e.payload)).toMatchObject([{outcome:'ok',summary:'Disclosure check: nothing to judge.'}]);
  expect(await readAgentState(t.w.paths,AGENT)).toMatchObject({summary:'Disclosure check: nothing to judge.',last_run:{outcome:'ok'},failures:0,next_run:'2026-10-01T06:00:00.000Z'});
 });
 it('applies the verdicts, sets the summary itself and queues findings as security',async()=>{
  const t=await world([{summary:'SECRETDESC A leaked',findings:[{what:'w',where:'x',evidence:'e',noticed_how:'n'}],verdicts:[priv('A'),priv('B',{severity:'low'})]}],[row('A',old()),row('B',old())]);
  await t.wake();
  expect(t.runs()).toHaveLength(1);
  const r=await t.ledger();expect(r.A).toMatchObject({state:'waiting',severity:'critical'});expect(r.B).toMatchObject({state:'waiting',severity:'low'});
  const want='Disclosure check: 2 judged (0 duplicate, 0 safe, 2 private).';
  expect((await t.events())[0]!.payload.summary).toBe(want);expect((await readAgentState(t.w.paths,AGENT))!.summary).toBe(want);
  const dir=readdirSync(t.w.paths.runs).find(d=>d.startsWith('standing-disclosure-check'))!;
  expect(JSON.parse(readFileSync(join(t.w.paths.runs,dir,'summary.json'),'utf8'))).toEqual({summary:want});
  const q=await readJsonLines<{finding:Record<string,unknown>}>(t.w.paths.findingsQueue);
  expect(q.map(x=>x.finding)).toEqual([{what:'w',where:'x',evidence:'e',noticed_how:'n',security:true}]);
 });
 it('makes the judged advisories private when the run fails, and keeps its reason out of the events',async()=>{
  const t=await world([undefined,undefined,undefined,undefined],[row('A',old()),row('B',old())]);
  await t.wake();
  expect(t.runs().length).toBeGreaterThan(0);
  const r=await t.ledger();expect(r.A!.state).toBe('waiting');expect(r.B!.state).toBe('waiting');expect(r.A!.proposed_fix).toMatch(/^none: the disclosure check did not judge it \(the disclosure check failed: /);
  const ev=(await t.events())[0]!.payload;expect(ev.outcome).toBe('failed');expect(ev.error).toBe('the disclosure check run failed');
  expect(t.w.issues).toHaveLength(0);
 });
 it('changes no row for a transient failure',async()=>{
  const t=await world([NETWORK_DOWN,NETWORK_DOWN,NETWORK_DOWN],[row('A',old())]);
  await t.wake();
  expect((await t.ledger()).A!.state).toBe('new');
 });
 it('fails before any harness when the listing fails, and changes no row',async()=>{
  const t=await world([{summary:'never',verdicts:[]}],[row('A',old())]);
  t.w.advisories.length=0;t.w.mock.routes.find(r=>r.method==='GET'&&String(r.path).includes('security-advisories'))!.reply=()=>({status:404,body:{message:'Not Found'}});
  await t.wake();
  expect(t.runs()).toHaveLength(0);expect((await t.ledger()).A!.state).toBe('new');
 },30000);
});
