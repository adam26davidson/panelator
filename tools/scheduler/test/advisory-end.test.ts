import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {readAdvisoryLedger,readAdvisoryHistory,type AdvisoryRow} from '../src/filer/advisory-ledger.ts';
import {advisoryFollow,readFollowState,boundedRows,isDeployed,ADVISORY_FOLLOW_INTERVAL_MIN,type FollowDeps} from '../src/filer/advisory-end.ts';
import {PUBLISH_CAPABILITY_MARKER,PUBLISH_CAPABILITY_TITLE} from '../src/filer/input.ts';
import type {Notification} from '../src/notify/types.ts';

const BOT='bot[bot]';
const row=(id:string,o:Partial<AdvisoryRow>={}):AdvisoryRow=>({id,ref:'1',title:'Secret title '+id,severity:'high',paths:['backend/a.rs'],created_at:'2026-12-01T00:00:00Z',state:'public',at:'2026-12-01T00:00:00Z',by:'disclosure-check',issue:10,...o});
const lines=(rows:AdvisoryRow[])=>rows.map(r=>JSON.stringify(r)+'\n').join('');
interface Pr {number:number;head_ref:string;base_ref:string;body:string;merged:boolean;merged_at:string|null;merge_commit_sha:string|null;files:string[];added?:string[]}
const pr=(number:number,o:Partial<Pr>={}):Pr=>({number,head_ref:`issue-10`,base_ref:'main',body:'',merged:true,merged_at:'2026-12-02T00:00:00Z',merge_commit_sha:'c'.repeat(40),files:['backend/a.rs'],...o});
interface W {issues?:Record<number,{state:'open'|'closed';prs:number[]}|null>;prs?:Pr[];comments?:Record<number,{author:string;body:string}[]>;drafts?:string[]|Error;files?:Record<string,string>;bodies?:{n:number;author:string;body:string;state:'open'|'closed';title?:string}[];publish?:()=>void;start?:string|null;anc?:boolean;consoleCommit?:string|null}
async function world(rows:AdvisoryRow[],w:W={},now='2026-12-03T10:00:00Z'){
 const paths=statePaths(await mkdtemp(join(tmpdir(),'panelator-test-end-')));await ensureStateDirs(paths);
 await writeFile(paths.advisoryLedger,lines(rows));
 let at=new Date(now);const sent:Notification[]=[],log=vi.fn(),writes:string[]=[],created:{title:string;body:string}[]=[];
 const bodies=w.bodies?[...w.bodies]:[];
 const gh={
  issue:vi.fn(async(n:number)=>{const i=w.issues?.[n];if(i===undefined||i===null)return null;return {number:n,author:BOT,state:i.state,labels:[],closedAt:null,pullRequests:i.prs};}),
  pullRequest:vi.fn(async(n:number)=>{const p=w.prs?.find(x=>x.number===n);if(!p)throw Object.assign(new Error('nf'),{status:404});return p as never;}),
  pullRequestSummary:vi.fn(async(n:number)=>({number:n,title:'t',files:w.prs!.find(x=>x.number===n)!.files})),
  pullRequestAddedFiles:vi.fn(async(n:number)=>w.prs!.find(x=>x.number===n)?.added??[]),
  fileAtRef:vi.fn(async(p:string)=>w.files?.[p]??null),
  listComments:vi.fn(async(n:number)=>(w.comments?.[n]??[]).map((c,i)=>({id:i,at:'',...c}))),
  listIssues:vi.fn(async()=>bodies.map(b=>({number:b.n,title:b.title??'',author:b.author,body:b.body,labels:[],labelEvents:[],createdAt:'',state:b.state,assignees:[]}))),
  listOpenIssuesByAuthor:vi.fn(async()=>bodies.filter(b=>b.state==='open').map(b=>({number:b.n,title:b.title??'',author:b.author,body:b.body,labels:[],labelEvents:[],createdAt:'',state:'open' as const,assignees:[]}))),
  createIssue:vi.fn(async(title:string,body:string)=>{writes.push('createIssue');created.push({title,body});const n=900+created.length;bodies.push({n,author:BOT,body,title,state:'open'});return n;}),
  comment:vi.fn(async(n:number)=>{writes.push('comment');return {id:1,created_at:''};}),
  closeIssue:vi.fn(async(n:number,_c?:string)=>{writes.push('closeIssue');const b=bodies.find(x=>x.n===n);if(b)b.state='closed';}),
  listDraftSecurityAdvisories:vi.fn(async()=>{if(w.drafts instanceof Error)throw w.drafts;return (w.drafts??rows.map(r=>r.id)).map(id=>({ghsa_id:id,summary:'',severity:null,description:null,created_at:null}));}),
  closeDraftSecurityAdvisory:vi.fn(async(id:string)=>{writes.push('close:'+id);}),
  publishSecurityAdvisory:vi.fn(async(id:string)=>{w.publish?.();writes.push('publish:'+id);}),
 };
 const notifier={notify:vi.fn(async(n:Notification)=>{sent.push(n);return {channel:'telegram' as const};})};
 const deps=():FollowDeps=>({paths,gh:gh as never,notifier,now:()=>at,log,botLogin:BOT,classes:['class:bug','class:tooling'],startCommit:w.start===undefined?'d'.repeat(40):w.start,isAncestor:async()=>w.anc??true,consoleCommit:async()=>w.consoleCommit??null});
 const run=()=>advisoryFollow(deps());
 const merged=async(id:string)=>(await readAdvisoryHistory(paths)).find(r=>r.id===id&&r.state==='merged');
 const cur=async(id:string)=>(await readAdvisoryLedger(paths)).find(r=>r.id===id)!;
 return {paths,gh,notifier,sent,log,writes,created,run,cur,merged,setNow:(s:string)=>{at=new Date(s);},w};
}

describe('spec 555 AC-2: a public fix that merges',()=>{
 it('an open issue changes nothing; a closed one with a merged issue branch PR becomes merged',async()=>{
  const x=await world([row('A')],{issues:{10:{state:'open',prs:[]}}});
  await x.run();expect((await x.cur('A')).state).toBe('public');
  const y=await world([row('A')],{issues:{10:{state:'closed',prs:[5,6]}},prs:[pr(5),pr(6,{head_ref:'spec-10',merged_at:'2026-12-03T00:00:00Z'})]});
  await y.run();
  expect(await y.merged('A')).toMatchObject({state:'merged',pr:5,merged_at:'2026-12-02T00:00:00Z',by:'fix-follow',issue:10,title:'Secret title A'});
 });
 it('takes a closing-keyword PR when no issue branch matches, and the latest of several',async()=>{
  const x=await world([row('A')],{issues:{10:{state:'closed',prs:[5,6]}},prs:[pr(5,{head_ref:'x',body:'Fixes #10'}),pr(6,{head_ref:'y',body:'Closes #10',merged_at:'2026-12-02T12:00:00Z'})]});
  await x.run();expect((await x.cur('A')).pr).toBe(6);
 });
 it('a spec PR alone is not the fix: the row returns to new without its issue, twice at most',async()=>{
  const x=await world([row('A')],{issues:{10:{state:'closed',prs:[6]}},prs:[pr(6,{head_ref:'spec-10'})]});
  await x.run();
  const r=await x.cur('A');expect(r.state).toBe('new');expect(r.issue).toBeUndefined();expect(r.reason).toBe('the public issue #10 was closed without a merged fix');
  // two returns in the ledger: the next closure is bounded.
  const h=[row('A'),row('A',{state:'new',reason:'the public issue #10 was closed without a merged fix'}),row('A',{issue:11}),row('A',{state:'new',reason:'the public issue #11 was closed without a merged fix'}),row('A',{issue:12})];
  const y=await world(h,{issues:{12:{state:'closed',prs:[]}},prs:[]});
  await y.run();expect((await y.cur('A')).state).toBe('public');
  expect(Object.keys((await readFollowState(y.paths))!).sort()).toEqual(['followed_at','measured','publish','reported']);
  expect((await readAdvisoryHistory(y.paths)).length).toBe(5);
  expect(await boundedRows(await readAdvisoryHistory(y.paths),y.gh as never,BOT)).toEqual(new Set(['A']));
  // an open third issue, or a split that waits, is not bounded.
  const z=await world(h,{issues:{12:{state:'open',prs:[]}},prs:[]});
  expect(await boundedRows(await readAdvisoryHistory(z.paths),z.gh as never,BOT)).toEqual(new Set());
  // a failed read leaves the row out and logs the status only.
  z.gh.issue.mockRejectedValue(Object.assign(new Error('SECRET'),{status:502}));const log=vi.fn();
  expect(await boundedRows(await readAdvisoryHistory(z.paths),z.gh as never,BOT,log)).toEqual(new Set());
  expect(log).toHaveBeenCalledWith(expect.objectContaining({id:'A',status:502}));expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
 });
 it('a missing issue returns the row to new; a failed read leaves it and logs the status only',async()=>{
  const x=await world([row('A')],{issues:{}});await x.run();expect((await x.cur('A')).state).toBe('new');
  const y=await world([row('A')],{});y.gh.issue.mockRejectedValue(Object.assign(new Error('SECRET'),{status:502}));
  await y.run();expect((await y.cur('A')).state).toBe('public');
  expect(JSON.stringify(y.log.mock.calls)).not.toContain('SECRET');expect(y.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-follow-failed',id:'A',status:502}));
 });
 it('a split waits for unfiled and open children, then follows the latest child fix',async()=>{
  const design='docs/designs/d.md';
  const base:W={issues:{10:{state:'closed',prs:[6]},21:{state:'closed',prs:[7]},22:{state:'open',prs:[]}},prs:[pr(6,{head_ref:'spec-10',added:[design]}),pr(7,{head_ref:'issue-21',merged_at:'2026-12-02T05:00:00Z'})],files:{[design]:'## Children\n- planned: a\n- planned: b\n'}};
  const kid=(n:number,state:'open'|'closed')=>({n,author:BOT,state,body:`<!-- panelator-child:${design}:x${n} -->`});
  const none=await world([row('A')],{...base,bodies:[]});await none.run();expect((await none.cur('A')).state).toBe('public');
  const partial=await world([row('A')],{...base,bodies:[kid(21,'closed')]});await partial.run();expect((await partial.cur('A')).state).toBe('public');
  const open=await world([row('A')],{...base,bodies:[kid(21,'closed'),kid(22,'open')]});await open.run();expect((await open.cur('A')).state).toBe('public');
  const done=await world([row('A')],{...base,issues:{...base.issues,22:{state:'closed',prs:[8]}},prs:[...base.prs!,pr(8,{head_ref:'issue-22',merged_at:'2026-12-02T09:00:00Z'})],bodies:[kid(21,'closed'),kid(22,'closed')]});
  await done.run();expect(await done.merged('A')).toMatchObject({pr:8});
 });
 it('a no-change close whose named PR cannot be read for a reason other than 404 leaves the row public and closes nothing',async()=>{
  const head='### Closed by the scheduler: this issue needs no change\n';
  const x=await world([row('A')],{issues:{10:{state:'closed',prs:[]}},prs:[pr(5)],comments:{10:[{author:BOT,body:head+'\n**Merged pull requests:** #5'}]}});
  x.gh.pullRequest.mockRejectedValue(Object.assign(new Error('SECRET'),{status:502}));
  await x.run();expect((await x.cur('A')).state).toBe('public');expect(x.writes).toEqual([]);
  expect(x.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-follow-failed',id:'A',status:502}));expect(JSON.stringify(x.log.mock.calls)).not.toContain('SECRET');
 });
 it('a no-change close names merged PRs (followed) or none (the draft is closed, ended without pr)',async()=>{
  const head='### Closed by the scheduler: this issue needs no change\n';
  const x=await world([row('A')],{issues:{10:{state:'closed',prs:[]}},prs:[pr(5)],comments:{10:[{author:BOT,body:head+'\n**Merged pull requests:** #5'}]}});
  await x.run();expect(await x.merged('A')).toMatchObject({pr:5});
  const y=await world([row('A')],{issues:{10:{state:'closed',prs:[]}},comments:{10:[{author:BOT,body:head+'nothing named'}]}});
  await y.run();expect(await y.cur('A')).toMatchObject({state:'ended',end:'closed'});expect((await y.cur('A')).pr).toBeUndefined();expect(y.writes).toEqual(['close:A']);
  const z=await world([row('A')],{issues:{10:{state:'closed',prs:[]}},comments:{10:[{author:BOT,body:head}]}});
  z.gh.closeDraftSecurityAdvisory.mockRejectedValue(Object.assign(new Error('x'),{status:500}));
  await z.run();expect((await z.cur('A')).state).toBe('public');expect(z.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-end-failed'}));
 });
});

describe('spec 555 AC-6, AC-7: the end of an advisory',()=>{
 const m=(id:string,o:Partial<AdvisoryRow>={})=>row(id,{state:'merged',pr:5,merged_at:'2026-12-02T00:00:00Z',...o});
 it('a public fix of a product path is closed, never published',async()=>{
  const x=await world([row('A'),m('A',{by:'fix-follow'})],{prs:[pr(5)]});await x.run();
  expect(x.writes).toEqual(['close:A']);expect(await x.cur('A')).toMatchObject({state:'ended',end:'closed',pr:5});
 });
 it('a private fix of a product path is published; of the delivery tooling it is closed; paths fall back to the changed files',async()=>{
  const land=row('A',{state:'landing'});
  const x=await world([row('A',{state:'private'}),land,m('A')],{prs:[pr(5)]});await x.run();expect(x.writes).toEqual(['publish:A']);expect(await x.cur('A')).toMatchObject({end:'published',pr:5});
  const y=await world([land,m('A',{paths:['tools/x.ts']})],{prs:[pr(5,{files:['tools/x.ts']})]});await y.run();expect(y.writes).toEqual(['close:A']);
  const z=await world([land,m('A',{paths:[]})],{prs:[pr(5,{files:['web/src/a.ts']})]});await z.run();expect(z.writes).toEqual(['publish:A']);
  const q=await world([land,m('A',{paths:['webhooks/x']})],{prs:[pr(5,{files:['webhooks/x']})]});await q.run();expect(q.writes).toEqual(['close:A']);
 });
 it('waits for the scheduler restart and the console deploy; evidence that cannot be read waits',async()=>{
  const d=(o:{start?:string|null;anc?:boolean;con?:string|null})=>({startCommit:o.start===undefined?'s':o.start,isAncestor:async()=>o.anc??true,consoleCommit:async()=>o.con??null});
  expect(await isDeployed(d({}),'c',['backend/a.rs'])).toBe(true);
  expect(await isDeployed(d({anc:false}),'c',['tools/scheduler/src/filer/apply.ts'])).toBe(false);
  expect(await isDeployed(d({anc:true}),'c',['tools/scheduler/src/filer/apply.ts'])).toBe(true);
  expect(await isDeployed(d({anc:true}),'c',['tools/scheduler/test/x.ts'])).toBe(true);
  expect(await isDeployed(d({start:null}),'c',['agents/a.yaml'])).toBe(false);
  expect(await isDeployed(d({anc:false}),'c',['console/src/a.ts'])).toBe(true);
  expect(await isDeployed(d({anc:false,con:'k'}),'c',['console/src/a.ts'])).toBe(false);
  expect(await isDeployed(d({}),null,['console/src/a.ts'])).toBe(false);
  const x=await world([m('A')],{prs:[pr(5,{files:['tools/scheduler/src/a.ts']})],anc:false});await x.run();expect(x.writes).toEqual([]);expect((await x.cur('A')).state).toBe('merged');
 });
 it('an advisory no longer a draft ends outside; a failed listing ends nothing; a merged row without pr is logged',async()=>{
  const x=await world([m('A')],{drafts:[],prs:[pr(5)]});await x.run();expect(await x.cur('A')).toMatchObject({state:'ended',end:'outside',pr:5});expect(x.writes).toEqual([]);
  const y=await world([m('A')],{drafts:new Error('down'),prs:[pr(5)]});await y.run();expect((await y.cur('A')).state).toBe('merged');
  const z=await world([row('A',{state:'merged',merged_at:'2026-12-02T00:00:00Z'})],{prs:[]});await z.run();expect(z.log).toHaveBeenCalledWith({kind:'advisory-end-unplaced',id:'A'});
  const f=await world([m('A')],{prs:[pr(5)]});f.gh.closeDraftSecurityAdvisory.mockRejectedValue(Object.assign(new Error('boom'),{status:500}));
  await f.run();expect((await f.cur('A')).state).toBe('merged');expect(f.log).toHaveBeenCalledWith({kind:'advisory-end-failed',id:'A',action:'close',status:500});
 });
});

describe('spec 555 AC-10: a refused publication',()=>{
 const refuse=()=>{throw Object.assign(new Error('Resource not accessible by integration SECRET'),{status:403});};
 const rows=(...ids:string[])=>ids.flatMap(id=>[row(id,{state:'landing'}),row(id,{state:'merged',pr:5,merged_at:'2026-12-02T00:00:00Z'})]);
 it('files one capability issue for two refusals, with fixed text, and holds both',async()=>{
  const x=await world(rows('A','B'),{prs:[pr(5)],publish:refuse});await x.run();
  expect(x.created).toHaveLength(1);expect(x.created[0]!.title).toBe(PUBLISH_CAPABILITY_TITLE);
  expect(x.created[0]!.body).toContain(PUBLISH_CAPABILITY_MARKER);expect(x.created[0]!.body).not.toMatch(/SECRET|GHSA|Secret title|\bA\b.*backend/);
  const st=(await readFollowState(x.paths))!;expect(Object.keys(st.publish).sort()).toEqual(['A','B']);
  expect((await x.cur('A')).state).toBe('merged');
 });
 it('while the issue is open one held advisory is tried a day; once closed all are, and success closes the issue',async()=>{
  let fail=true;
  const x=await world(rows('A','B'),{prs:[pr(5)],publish:()=>{if(fail)refuse();}});await x.run();
  x.gh.publishSecurityAdvisory.mockClear();x.setNow('2026-12-03T11:00:00Z');await x.run();expect(x.gh.publishSecurityAdvisory).not.toHaveBeenCalled();
  x.setNow('2026-12-04T11:00:00Z');await x.run();expect(x.gh.publishSecurityAdvisory).toHaveBeenCalledTimes(1);expect(x.created).toHaveLength(1);
  // the maintainer closes the issue; every refused advisory is tried at the next follow run.
  await x.gh.closeIssue(901,'');fail=false;x.gh.publishSecurityAdvisory.mockClear();x.setNow('2026-12-04T12:00:00Z');await x.run();
  expect(x.gh.publishSecurityAdvisory).toHaveBeenCalledTimes(2);
  expect((await x.cur('A')).state).toBe('ended');expect((await readFollowState(x.paths))!.publish).toEqual({});
 });
 it('an open capability issue is closed with its marker comment once nothing is held',async()=>{
  let fail=true;
  const x=await world(rows('A'),{prs:[pr(5)],publish:()=>{if(fail)refuse();}});await x.run();
  fail=false;x.setNow('2026-12-05T11:00:00Z');await x.run();
  expect(x.writes.filter(w=>w==='comment'||w==='closeIssue')).toEqual(['comment','closeIssue']);
 });
 it('a rate limit is not a refusal: the row stays merged with no capability issue',async()=>{
  const x=await world(rows('A'),{prs:[pr(5)],publish:()=>{throw Object.assign(new Error('You have exceeded a secondary rate limit'),{status:403});}});await x.run();
  expect(x.created).toEqual([]);expect(x.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-end-failed',action:'publish',status:403}));
 });
});

describe('spec 555 AC-8, AC-9: the follow state and the interval',()=>{
 it('reads a missing file as empty and an unparsable one as unreadable, leaving it',async()=>{
  const x=await world([row('A',{state:'new'})]);expect(await readFollowState(x.paths)).toEqual({followed_at:null,reported:{},measured:{},publish:{}});
  await writeFile(x.paths.advisoryFollow,'{"followed_at":3}');await x.run();
  expect(x.log).toHaveBeenCalledWith({kind:'advisory-follow-state-unreadable'});expect(await readFile(x.paths.advisoryFollow,'utf8')).toBe('{"followed_at":3}');
  // a fifth key is not the shape of AC-8.
  const extra=JSON.stringify({followed_at:null,reported:{},measured:{},publish:{},bounded:{A:12}});
  await writeFile(x.paths.advisoryFollow,extra);x.log.mockClear();
  expect(await readFollowState(x.paths,x.log)).toBeNull();expect(x.log).toHaveBeenCalledWith({kind:'advisory-follow-state-unreadable'});
  await x.run();expect(await readFile(x.paths.advisoryFollow,'utf8')).toBe(extra);
 });
 it('reads GitHub only with a public or merged row, and at most every 15 minutes',async()=>{
  const idle=await world([row('A',{state:'waiting',issue:undefined})]);await idle.run();expect(idle.gh.issue).not.toHaveBeenCalled();expect(idle.gh.listDraftSecurityAdvisories).not.toHaveBeenCalled();
  const x=await world([row('A')],{issues:{10:{state:'open',prs:[]}}});await x.run();await x.run();expect(x.gh.issue).toHaveBeenCalledTimes(1);
  x.setNow('2026-12-03T10:14:00Z');await x.run();expect(x.gh.issue).toHaveBeenCalledTimes(1);
  x.setNow(new Date(Date.parse('2026-12-03T10:00:00Z')+ADVISORY_FOLLOW_INTERVAL_MIN*60000).toISOString());await x.run();expect(x.gh.issue).toHaveBeenCalledTimes(2);
 });
});

describe('spec 555 AC-4, AC-11, AC-13: the late report, the measurement and what is written',()=>{
 it('reports a missed target once, with the fixed identity and a count-only record_text; a suppressed notice is retried',async()=>{
  const x=await world([row('A',{severity:'critical'})],{issues:{10:{state:'open',prs:[]}}},'2026-12-03T10:00:00Z');
  x.notifier.notify.mockResolvedValueOnce({channel:'suppressed'} as never);
  await x.run();expect(x.sent).toHaveLength(0);expect(x.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-target-notice-failed'}));
  x.setNow('2026-12-03T10:05:00Z');await x.run();
  expect(x.notifier.notify).toHaveBeenCalledTimes(2);
  const n=x.sent[0]!;expect(n).toMatchObject({issue:0,gate:'security',label:'security-target-missed',record_text:'Security fix target missed: 1 advisories.'});
  expect(n.text).toContain('- A [critical] Secret title A | target 24 hours from the verdict on 2026-12-01 | late by 34 hours | waits on: the public fix of issue #10');
  x.setNow('2026-12-04T10:00:00Z');await x.run();expect(x.sent).toHaveLength(1);
  expect(Object.keys((await readFollowState(x.paths))!.reported)).toEqual(['A']);
 });
 it('a fix merged just before the target is followed first and not reported late; a throwing notifier is logged',async()=>{
  const x=await world([row('A',{severity:'critical'})],{issues:{10:{state:'closed',prs:[5]}},prs:[pr(5)]},'2026-12-03T10:00:00Z');
  await x.run();expect(x.sent).toHaveLength(0);expect(await x.merged('A')).toBeDefined();
  const y=await world([row('B',{severity:'critical'})],{issues:{10:{state:'open',prs:[]}}});y.notifier.notify.mockRejectedValue(new Error('down'));
  await y.run();expect(y.log).toHaveBeenCalledWith(expect.objectContaining({kind:'advisory-target-notice-failed'}));expect((await readFollowState(y.paths))!.reported).toEqual({});
 });
 it('measures a merge once, with severity and timing only',async()=>{
  const x=await world([row('A',{severity:'high',at:'2026-12-01T00:00:00Z'}),row('A',{state:'merged',pr:5,merged_at:'2026-12-02T12:00:00Z'})],{drafts:['A'],prs:[pr(5)]});
  await x.run();await x.run();
  const dir=x.paths.events,files=await readdir(dir),evs=(await Promise.all(files.map(f=>readFile(join(dir,f),'utf8')))).join('').trim().split('\n').map(l=>JSON.parse(l)).filter(e=>e.kind==='advisory.merged');
  expect(evs).toHaveLength(1);expect(evs[0].payload).toEqual({severity:'high',path:'public',target_hours:72,hours:36,within_target:true});
  expect(evs[0].issue).toBeUndefined();expect(JSON.stringify(evs[0])).not.toMatch(/Secret|"A"|GHSA/);
 });
 it('a follow run over rows in every state makes only reads and the allowed writes; any other client call fails the test',async()=>{
  const all=[row('N',{state:'new',issue:undefined}),row('D',{state:'duplicate',issue:undefined}),row('P'),row('W',{state:'waiting',issue:undefined}),row('V',{state:'private',issue:undefined}),row('L',{state:'landing',issue:undefined}),row('M',{state:'merged',pr:5,merged_at:'2026-12-02T00:00:00Z'}),row('E',{state:'ended'})];
  const x=await world(all,{issues:{10:{state:'open',prs:[]}},prs:[pr(5)]});
  const READS=new Set(['issue','pullRequest','pullRequestSummary','pullRequestAddedFiles','fileAtRef','listComments','listIssues','listOpenIssuesByAuthor','listDraftSecurityAdvisories']);
  const WRITES=new Set(['createIssue','comment','closeIssue','closeDraftSecurityAdvisory','publishSecurityAdvisory']);
  const seen:string[]=[],stray:string[]=[];
  const spy=new Proxy(x.gh as Record<string,unknown>,{get:(t,k)=>{const n=String(k);if(!READS.has(n)&&!WRITES.has(n)){stray.push(n);return undefined;}seen.push(n);return t[n];}});
  await advisoryFollow({paths:x.paths,gh:spy as never,notifier:x.notifier,now:()=>new Date('2026-12-03T10:00:00Z'),log:x.log,botLogin:BOT,classes:['class:bug'],startCommit:'d'.repeat(40),isAncestor:async()=>true,consoleCommit:async()=>null});
  expect(stray).toEqual([]);
  expect(x.writes.every(w=>/^(close|publish):(M)$/.test(w)||w==='createIssue')).toBe(true);
  expect(x.writes.filter(w=>/^(close|publish):/.test(w))).toEqual(['close:M']);
  for(const id of ['N','D','W','V','L','P','E'])expect(x.writes).not.toContain('close:'+id);
  expect(seen).not.toContain('comment');
 });
});
