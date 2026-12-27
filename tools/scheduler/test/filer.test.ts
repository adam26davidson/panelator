import {describe,it,expect,vi} from 'vitest';
import {readAdvisoryLedger,appendAdvisoryRow} from '../src/filer/advisory-ledger.ts';
import {mkdtemp,appendFile,readFile,unlink,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {GitHubClient} from '../src/github/client.ts';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {buildFilerInput,pendingCount,filerBacklog,oldestUnsettledAt,readJsonLines,type FilerDeps,type FilerInput,type TriageEntry} from '../src/filer/input.ts';
import {openIndex} from '../src/events/index.ts';
import {supersessions,resolveSuperseded} from '../src/filer/blocked.ts';
import {applyFilerResult,resolveClass,type Decision} from '../src/filer/apply.ts';
// A pass-through, so a test can crash the triage log between two writes (spec 019 AC-2) and count its reads (spec 333 AC-6).
vi.mock('node:fs/promises',async(orig)=>{const m=await orig<typeof import('node:fs/promises')>();return {...m,appendFile:vi.fn(m.appendFile),readFile:vi.fn(m.readFile)};});
const finding={what:'A verified bug',where:'file.ts',evidence:'reproduced',noticed_how:'test'};
const issue={title:'Bug',body:'Verified details\nSpec: no-smuggled-spec',class:'class:bug'};
async function setup(){
 const paths=statePaths(await mkdtemp(join(tmpdir(),'filer-')));await ensureStateDirs(paths);
 const gh={listIssues:vi.fn(async(_o:unknown)=>[] as unknown[]),listOpenIssuesByLabel:vi.fn(async()=>[]),listOpenIssuesByAuthor:vi.fn(async()=>[]),searchOpenIssuesByMarker:vi.fn(async()=>[]),listComments:vi.fn(async()=>[]),createIssue:vi.fn(async(_title:string,_body:string,_labels:string[])=>42),comment:vi.fn(async()=>({id:1})),removeLabel:vi.fn(async()=>{}),closeIssue:vi.fn(async()=>{}),addLabels:vi.fn(async(_n:number,_l:string[])=>{}),findDraftSecurityAdvisory:vi.fn(async():Promise<string|null>=>null),createDraftSecurityAdvisory:vi.fn(async()=> 'GHSA-private')};
 const notify=vi.fn(async()=>{}),now=()=>new Date('2026-10-27T00:00:00Z');
 const d:FilerDeps={paths,gh:gh as unknown as GitHubClient,botLogin:'bot',classes:['class:bug'],stopsPipelineLabel:'stops-pipeline',notify,now};
 const input:FilerInput={records:[{ref:'1',finding}],abandoned:[],open_issues:[],cursor:0,issue_classes:['class:bug'],stops_pipeline_label:'stops-pipeline'};
 return {paths,gh,d,input,notify};
}
it('bounds and orders batches, records decisions before cursor; rejects incomplete or extra decisions',async()=>{
 const {paths,d}=await setup();for(let i=0;i<25;i++)await appendFile(paths.findingsQueue,JSON.stringify({finding:{...finding,what:String(i)}})+'\n');
 const input=await buildFilerInput(d);expect(input.records).toHaveLength(20);expect(input.records[0].ref).toBe('1');expect(input.records[19].ref).toBe('20');
 await expect(applyFilerResult(d,'run',input,{summary:'x',decisions:[]})).rejects.toThrow(/each input/);
 expect(await readJsonLines(paths.findingsTriage)).toEqual([]);
 await applyFilerResult(d,'run',input,{summary:'x',decisions:input.records.map(r=>({ref:r.ref,outcome:'discard',reason:'not an issue'}))});
 expect(await readJsonLines(paths.findingsTriage)).toHaveLength(20);expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(20);
});
it('files validated bot issues without a Spec line and does not apply twice after a cursor crash',async()=>{
 const {d,input,gh,paths}=await setup();const result={summary:'file',decisions:[{ref:'1',outcome:'file' as const,reason:'verified',issue}]};
 await applyFilerResult(d,'run',input,result);expect(gh.createIssue).toHaveBeenCalledWith('Bug',expect.stringContaining('<!-- panelator-finding:run:1 -->'),['class:bug','validated']);expect(gh.createIssue.mock.calls[0][1]).not.toContain('Spec:');
 await unlink(paths.findingsCursor);await applyFilerResult(d,'new-run',input,result);expect(gh.createIssue).toHaveBeenCalledTimes(1);
});
it.each(['file','merge_into','escalate'] as const)('never publishes a security record even for %s',async(outcome)=>{
 const {d,input,gh,paths}=await setup();input.records[0].finding={...finding,security:true};
 await applyFilerResult(d,'run',input,{summary:'private',decisions:[{ref:'1',outcome,reason:'verified security',issue,issue_number:1,question:{kind:'technical',question:'Is this a flaw?',options:[{label:'fix',cost:'small'}],recommendation:'fix'}}]});
 expect(gh.createIssue).not.toHaveBeenCalled();expect(gh.comment).not.toHaveBeenCalled();expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(1);expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].advisory).toBe('GHSA-private');
});
it('a discarded security-flagged record stays a discard with no advisory',async()=>{
 const {d,input,gh,paths}=await setup();input.records[0].finding={...finding,security:true};
 await applyFilerResult(d,'run',input,{summary:'no',decisions:[{ref:'1',outcome:'discard',reason:'false positive'}]});
 expect(gh.createDraftSecurityAdvisory).not.toHaveBeenCalled();expect(gh.createIssue).not.toHaveBeenCalled();expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].outcome).toBe('discard');
});
it('advisory failure is consumed privately and offered again',async()=>{
 const {d,input,gh,paths,notify}=await setup();await appendFile(paths.findingsQueue,JSON.stringify({finding:{...finding,security:true}})+'\n');
 gh.createDraftSecurityAdvisory.mockRejectedValueOnce(new Error('403'));
 await applyFilerResult(d,'run',input,{summary:'security',decisions:[{ref:'1',outcome:'security',reason:'private',advisory:{title:'Secret',description:'Details',severity:'high'}}]});
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(1);expect((await buildFilerInput(d)).records[0].advisory_failed).toBe(true);expect(notify).toHaveBeenCalledTimes(1);expect(gh.createIssue).not.toHaveBeenCalled();
});
it('merge_into comments on a bot issue, or files a fallback for missing targets',async()=>{
 const {d,input,gh}=await setup();await applyFilerResult(d,'run',input,{summary:'merge',decisions:[{ref:'1',outcome:'merge_into',reason:'same issue',issue_number:4}]});expect(gh.createIssue).toHaveBeenCalledTimes(1);
 const x=await setup();x.gh.listOpenIssuesByAuthor.mockResolvedValue([{number:4}] as never);
 await applyFilerResult(x.d,'run',x.input,{summary:'merge',decisions:[{ref:'1',outcome:'merge_into',reason:'same issue',issue_number:4}]});expect(x.gh.comment).toHaveBeenCalledTimes(1);expect(x.gh.createIssue).not.toHaveBeenCalled();
});
const stopper={...issue,stops_pipeline:true};
it('labels a created issue stops-pipeline only when the decision says so (spec 063 AC-3)',async()=>{
 for(const outcome of ['file','escalate'] as const){
  const {d,input,gh,paths}=await setup();
  await applyFilerResult(d,'run',input,{summary:'f',decisions:[{ref:'1',outcome,reason:'v',issue:stopper,question:{kind:'technical',question:'q?',options:[{label:'a',cost:'c'}],recommendation:'a'}}]});
  expect(gh.createIssue).toHaveBeenCalledWith('Bug',expect.any(String),['class:bug','validated','stops-pipeline']);
  expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].stops_pipeline).toBe(true);
 }
 for(const flag of [false,undefined]){
  const {d,input,gh,paths}=await setup();
  await applyFilerResult(d,'run',input,{summary:'f',decisions:[{ref:'1',outcome:'file',reason:'v',issue:{...issue,stops_pipeline:flag}}]});
  expect(gh.createIssue).toHaveBeenCalledWith('Bug',expect.any(String),['class:bug','validated']);
  expect(gh.addLabels).not.toHaveBeenCalled();
  expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].stops_pipeline).toBeUndefined();
 }
});
it('merge_into adds the label to an open target, or files the fallback with it (spec 063 AC-3)',async()=>{
 const x=await setup();x.gh.listOpenIssuesByAuthor.mockResolvedValue([{number:4}] as never);
 await applyFilerResult(x.d,'run',x.input,{summary:'m',decisions:[{ref:'1',outcome:'merge_into',reason:'same',issue_number:4,issue:stopper}]});
 expect(x.gh.comment).toHaveBeenCalledTimes(1);expect(x.gh.addLabels).toHaveBeenCalledWith(4,['stops-pipeline']);expect(x.gh.createIssue).not.toHaveBeenCalled();
 const y=await setup();
 await applyFilerResult(y.d,'run',y.input,{summary:'m',decisions:[{ref:'1',outcome:'merge_into',reason:'same',issue_number:4,issue:stopper}]});
 expect(y.gh.createIssue).toHaveBeenCalledWith('Bug',expect.any(String),['class:bug','validated','stops-pipeline']);expect(y.gh.addLabels).not.toHaveBeenCalled();
});
it('uses stable source markers after a crash between issue creation and triage',async()=>{
 const {d,input,gh}=await setup();gh.listOpenIssuesByAuthor.mockResolvedValue([{number:9,author:'bot',body:'<!-- panelator-finding:old-run:1 -->'}] as never);
 await applyFilerResult(d,'new-run',input,{summary:'file',decisions:[{ref:'1',outcome:'file',reason:'verified',issue}]});expect(gh.createIssue).not.toHaveBeenCalled();
});
it('escalations are design-flaw issues for spec/question-check, not direct questions',async()=>{
 const {d,input,gh}=await setup();await applyFilerResult(d,'run',input,{summary:'flaw',decisions:[{ref:'1',outcome:'escalate',reason:'design conflict',issue,question:{kind:'technical',question:'Which design?',options:[{label:'fix',cost:'one day'}],recommendation:'fix'}}]});
 expect(gh.createIssue.mock.calls[0]?.[1]).toMatch(/^Possible design flaw/);expect(gh.createIssue.mock.calls[0]?.[1]).toContain('one day');
});
it('allows two abandoned retries, then defers; supports defer, close and rewrite',async()=>{
 const {d,input,paths,gh}=await setup();input.records=[];input.abandoned=[{ref:'issue:7',issue:{number:7} as never,comments:[],ledgers:[],retries:0}];
 let at=new Date('2026-10-01');d.now=()=>at;
 for(let i=0;i<3;i++){await applyFilerResult(d,`run-${i}`,input,{summary:'retry',decisions:[{ref:'issue:7',outcome:'retry',reason:'Use the new design this time'}]});at=new Date(at.getTime()+8*86400000);}
 expect(gh.removeLabel).toHaveBeenCalledTimes(2);expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>t.outcome)).toEqual(['retry','retry','defer']);
 for(const outcome of ['defer','close','rewrite'] as const){at=new Date(at.getTime()+8*86400000);await applyFilerResult(d,outcome,input,{summary:outcome,decisions:[{ref:'issue:7',outcome,reason:'reason',issue}]});}
 expect(gh.closeIssue).toHaveBeenCalledTimes(2);
});
it('marks repeat discards with the earlier reason',async()=>{
 const {d,input,paths}=await setup();await applyFilerResult(d,'run',input,{summary:'discard',decisions:[{ref:'1',outcome:'discard',reason:'already fixed'}]});
 await appendFile(paths.findingsQueue,JSON.stringify({finding})+'\n'+JSON.stringify({finding})+'\n');
 const next=await buildFilerInput(d);expect(next.records[0].ref).toBe('2');expect(next.records[0].repeat).toBe('already fixed');
});
// Spec 093 AC-4: a repeat matches only the same cause.
it.each([
 ['standing agent findings-filer failed twice','agents/standing/findings-filer.md'],
 ['pending work keeps failing','issue #7, pending chain_error event'],
])('marks a %s record as a repeat only when its cause matches (spec 093 AC-4)',async(prefix,where)=>{
 const {d,paths}=await setup();
 const f=(cause:string,evidence:string)=>({what:`${prefix}: ${cause}`,where,evidence,noticed_how:'scheduler'});
 await appendFile(paths.findingsTriage,row('9',{reason:'R',at:'2026-10-20T00:00:00Z',finding:f('rate limited (429)','429 once')} as Partial<TriageEntry>));
 await queue(paths,[f('EAI_AGAIN','dns'),f('rate limited (429)','429 again, other run')]);
 const input=await buildFilerInput(d);
 expect(input.records).toHaveLength(2);expect(input.records[0].repeat).toBeUndefined();expect(input.records[1].repeat).toBe('R');
});
// Spec 014 (issues #33 and #26).
const queue=async(paths:{findingsQueue:string},findings:object[])=>{for(const f of findings)await appendFile(paths.findingsQueue,JSON.stringify({finding:f})+'\n');};
const row=(ref:string,extra:Partial<TriageEntry>={})=>JSON.stringify({ref,outcome:'discard',reason:'r',run_id:'old',at:'2026-10-26T00:00:00Z',...extra})+'\n';
it('lists a failed advisory still inside the cursor window once (#33 regression, AC-1, AC-2)',async()=>{
 const {d,paths}=await setup();
 await queue(paths,Array.from({length:25},(_,i)=>({...finding,what:String(i),security:i===2})));
 // Refs 1 to 3 were settled by a batch that aborted before the cursor was written; ref 3's advisory failed.
 await appendFile(paths.findingsTriage,row('1')+row('2')+row('3',{outcome:'security',failed:true,attempt:1,reason:'advisory failed: Resource not accessible by integration'}));
 const input=await buildFilerInput(d);const refs=input.records.map(r=>r.ref);
 expect(new Set(refs).size).toBe(refs.length);expect(refs).toHaveLength(20);
 expect(refs.filter(r=>r==='3')).toHaveLength(1);expect(refs).not.toContain('1');expect(refs).not.toContain('2');
 expect(input.records.find(r=>r.ref==='3')).toMatchObject({advisory_failed:true,advisory_attempts:1});
 expect(input.cursor).toBe(3);expect(refs.slice(1)).toEqual(Array.from({length:19},(_,i)=>String(i+4)));
 await applyFilerResult(d,'run',input,{summary:'x',decisions:refs.map(ref=>({ref,outcome:'discard' as const,reason:'not an issue'}))});
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(22);
});
it('accepts one decision per distinct ref and refuses a repeated decision (AC-3)',async()=>{
 const {d,input}=await setup();input.records=[{ref:'1',finding},{ref:'1',finding,advisory_failed:true}];
 await expect(applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'discard',reason:'a'},{ref:'1',outcome:'discard',reason:'b'}]})).rejects.toThrow(/each input/);
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'discard',reason:'a'}]});
});
it('moves the cursor past the applied part of a batch aborted half way (AC-4)',async()=>{
 const {d,paths,gh}=await setup();await queue(paths,[finding,{...finding,what:'b'},{...finding,what:'c'}]);
 gh.createIssue.mockResolvedValueOnce(42).mockRejectedValueOnce(new Error('issue list incomplete: got 6, server reports 7'));
 const input=await buildFilerInput(d);
 await expect(applyFilerResult(d,'run',input,{summary:'x',decisions:input.records.map(r=>({ref:r.ref,outcome:'file' as const,reason:'verified',issue}))})).rejects.toThrow(/incomplete/);
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(1);
 expect((await buildFilerInput(d)).records.map(r=>r.ref)).toEqual(['2','3']);
});
const capIssue={number:42,author:'bot',title:'The GitHub App cannot create draft security advisories',body:'Capability needed\n\n<!-- panelator-capability:security-advisories -->'};
const denied=(extra='')=>Object.assign(new Error(`Resource not accessible by integration${extra}`),{status:403});
const advisory={title:'Secret title',description:'Secret description',severity:'high' as const};
const secret={...finding,what:'Token leaks in logs',evidence:'secret-evidence',security:true};
async function securitySetup(findings:object[]){
 const x=await setup();x.d.classes=['class:bug','class:tooling'];await queue(x.paths,findings);
 let at=new Date('2026-10-27T00:00:00Z');x.d.now=()=>at;
 const clock={plus:(ms:number)=>{at=new Date(at.getTime()+ms);}};
 const run=async(i:number|string,outcome:Decision['outcome']='security')=>{const input=await buildFilerInput(x.d);await applyFilerResult(x.d,`run-${i}`,input,{summary:'s',decisions:input.records.map(r=>({ref:r.ref,outcome,reason:'private',advisory,issue,issue_number:4,question:{kind:'technical' as const,question:'q?',options:[{label:'a',cost:'b'}],recommendation:'a'}}))});return input;};
 return {...x,clock,run};
}
it.each(['file','merge_into','escalate'] as const)('a retried advisory stays private when the filer now says %s (review 1)',async(outcome)=>{
 // The model judged it security without the queue flag; its advisory failed once.
 const {paths,gh,run}=await securitySetup([finding]);
 await appendFile(paths.findingsTriage,row('1',{outcome:'security',failed:true,attempt:1,failure:'permission'}));
 gh.listOpenIssuesByAuthor.mockResolvedValue([{number:4,title:'t',labels:[]}] as never);
 const input=await run(0,outcome);expect(input.records[0]).toMatchObject({ref:'1',advisory_failed:true});
 expect(gh.createIssue).not.toHaveBeenCalled();expect(gh.comment).not.toHaveBeenCalled();expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(1);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'1',outcome:'security',advisory:'GHSA-private'});
});
it('holds a permission failure after three attempts and raises one content-free capability issue (AC-5, AC-6)',async()=>{
 const {paths,gh,notify,run}=await securitySetup([secret,{...secret,what:'Second leak'}]);
 // A 403 whose message echoes payload text: only the status and a fixed phrase may go public (review 3).
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied(': Secret title'));
 expect((await run(0)).records.map(r=>r.ref)).toEqual(['1','2']);
 expect((await run(1)).records.map(r=>[r.ref,r.advisory_attempts])).toEqual([['1',1],['2',1]]);
 expect(gh.createIssue).not.toHaveBeenCalled();
 // The listing stays empty: the issue created for ref 1 is remembered for ref 2 in the same batch (review 4).
 await run(2);
 const triage=await readJsonLines<TriageEntry>(paths.findingsTriage);
 expect(triage.slice(-2)).toEqual([expect.objectContaining({ref:'1',failed:true,attempt:3,held:true,capability_issue:42}),expect.objectContaining({ref:'2',held:true,capability_issue:42})]);
 expect(gh.createIssue).toHaveBeenCalledTimes(1);
 const [title,body,labels]=gh.createIssue.mock.calls[0];
 expect(labels).toEqual(['class:tooling','validated']);expect(body).toContain('<!-- panelator-capability:security-advisories -->');expect(body).toMatch(/kind `capability`/);expect(body).toContain('HTTP 403');
 // Spec 026 AC-2: the capability issue is recorded as filed, with its body as created.
 {const db=openIndex(paths);const rows=db.prepare("SELECT issue, payload FROM events WHERE kind = 'issue.filed'").all() as {issue:number;payload:string}[];db.close();
  expect(rows).toHaveLength(1);expect(rows[0].issue).toBe(42);expect(JSON.parse(rows[0].payload)).toEqual({number:42,by:'bot',class:'class:tooling',labels:['class:tooling','validated'],marker:'<!-- panelator-capability:security-advisories -->',body});}
 for(const text of ['Token leaks','Second leak','secret-evidence','Secret title','Secret description'])expect(title+body).not.toContain(text);
 const held=notify.mock.calls.map(c=>String((c as unknown[])[0])).filter(t=>t.includes('held'));
 expect(held).toHaveLength(2);expect(held[0]).toContain('Secret title');
});
it('holds other advisory errors privately, with no capability issue (review 3)',async()=>{
 const {paths,gh,notify,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValueOnce(denied()).mockRejectedValue(Object.assign(new Error('Validation failed: Secret title'),{status:422}));
 // Every failure counts toward the bound; the kind of the holding failure decides whether an issue is filed (round 2, 3).
 for(let i=0;i<3;i++)await run(i);
 const last=(await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1);
 expect(last).toMatchObject({ref:'1',attempt:3,held:true,failure:'error'});expect(last?.capability_issue).toBeUndefined();
 expect(gh.createIssue).not.toHaveBeenCalled();
 expect(String((notify.mock.calls.at(-1) as unknown[]|undefined)?.[0])).toMatch(/held.*Secret title/);
});
it('probes one held ref a day while the capability issue is open, re-holding on the first failure (review 2, 5)',async()=>{
 const {d,paths,gh,notify,clock,run}=await securitySetup([secret,{...secret,what:'Second leak'}]);
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)await run(i);
 gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 expect((await buildFilerInput(d)).records).toEqual([]);
 clock.plus(25*3600000);
 const probe=await buildFilerInput(d);expect(probe.records.map(r=>[r.ref,r.advisory_attempts])).toEqual([['1',2]]);
 const notes=notify.mock.calls.length;
 await applyFilerResult(d,'probe',probe,{summary:'s',decisions:[{ref:'1',outcome:'security',reason:'private',advisory}]});
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'1',attempt:3,held:true,capability_issue:42});
 expect(gh.createIssue).toHaveBeenCalledTimes(1);expect(notify.mock.calls.length).toBe(notes);
 // The next probe is the other ref; once the issue closes, every held ref is offered, each re-held by one failure.
 expect((await buildFilerInput(d)).records.map(r=>r.ref)).toEqual(['2']);
 gh.listOpenIssuesByAuthor.mockResolvedValue([]);
 expect((await buildFilerInput(d)).records.map(r=>[r.ref,r.advisory_attempts])).toEqual([['1',2],['2',2]]);
 // A probe that succeeds closes the capability issue once, listing it once per batch (review 6).
 gh.createDraftSecurityAdvisory.mockResolvedValue('GHSA-ok');gh.listOpenIssuesByAuthor.mockReset();gh.listOpenIssuesByAuthor.mockResolvedValueOnce([]).mockResolvedValue([{...capIssue,labels:[]}] as never);
 await run('ok');
 expect(gh.listOpenIssuesByAuthor).toHaveBeenCalledTimes(2);expect(gh.searchOpenIssuesByMarker).not.toHaveBeenCalled();expect(gh.closeIssue).toHaveBeenCalledTimes(1);expect(gh.closeIssue.mock.calls[0]).toEqual([42,'']);expect(gh.comment).toHaveBeenCalledWith(42,expect.stringMatching(/advisor/i));
 expect((await buildFilerInput(d)).records).toEqual([]);
});
it('a successful advisory with no held row does not list issues (review 6)',async()=>{
 const {gh,run}=await securitySetup([secret]);
 await run(0);expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(1);expect(gh.listOpenIssuesByAuthor).toHaveBeenCalledTimes(1);expect(gh.searchOpenIssuesByMarker).not.toHaveBeenCalled();
});
it('the last held ref succeeding still closes the capability issue (review 6)',async()=>{
 const {gh,clock,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)await run(i);
 gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 clock.plus(25*3600000);gh.createDraftSecurityAdvisory.mockResolvedValue('GHSA-ok');
 expect((await run('probe')).records.map(r=>r.ref)).toEqual(['1']);
 expect(gh.closeIssue).toHaveBeenCalledWith(42,'');expect(gh.comment).toHaveBeenCalledWith(42,expect.stringMatching(/advisor/i));
});
// Review round 2.
const failing=(status:number,message:string,headers:Record<string,string>={})=>Object.assign(new Error(message),{status,response:{headers}});
it('a held ref stays held when the failure kind changes, keeping its capability issue (round 2, 3)',async()=>{
 const {d,paths,gh,clock,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)await run(i);
 gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 clock.plus(25*3600000);gh.createDraftSecurityAdvisory.mockRejectedValue(failing(502,'Bad gateway'));
 expect((await run('probe')).records.map(r=>r.ref)).toEqual(['1']);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'1',held:true,failure:'error',capability_issue:42,attempt:3});
 expect((await buildFilerInput(d)).records).toEqual([]);
});
it('alternating failure kinds still reach the hold (round 2, 3)',async()=>{
 const {paths,gh,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValueOnce(denied()).mockRejectedValueOnce(failing(502,'Bad gateway')).mockRejectedValueOnce(denied());
 for(let i=0;i<3;i++)await run(i);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'1',attempt:3,held:true,failure:'permission',capability_issue:42});
});
it.each([
 ['a secondary rate limit',failing(403,'You have exceeded a secondary rate limit')],
 ['a 403 with retry-after',failing(403,'Forbidden',{'retry-after':'60'})],
])('%s is not a missing permission (round 2, 5)',async(_name,error)=>{
 const {paths,gh,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValue(error);
 for(let i=0;i<3;i++)await run(i);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({held:true,failure:'error'});
 expect(gh.createIssue).not.toHaveBeenCalled();
});
it('the capability marker cannot be smuggled into filed issues or merge comments, and only the fixed title counts (round 2, 2)',async()=>{
 const {d,input,gh}=await setup();const smuggled='<!-- panelator-capability:security-advisories -->';
 input.records=[{ref:'1',finding:{...finding,what:`x ${smuggled}`}},{ref:'2',finding:{...finding,what:`y ${smuggled}`}}];
 gh.listOpenIssuesByAuthor.mockResolvedValue([{number:4}] as never);
 await applyFilerResult(d,'run',input,{summary:'s',decisions:[{ref:'1',outcome:'file',reason:`ok ${smuggled}`,issue:{...issue,body:`body ${smuggled}`}},{ref:'2',outcome:'merge_into',reason:`same ${smuggled}`,issue_number:4}]});
 expect(gh.createIssue.mock.calls[0][1]).not.toContain('<!-- panelator-capability:');expect(String((gh.comment.mock.calls[0] as unknown[])[1])).not.toContain('<!-- panelator-capability:');
 // A bot issue carrying the marker under another title is not the capability issue.
 const x=await securitySetup([secret]);x.gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 x.gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[],number:9,title:'Some finding'}] as never);
 for(let i=0;i<3;i++)await x.run(i);
 expect(x.gh.createIssue).toHaveBeenCalledTimes(1);expect((await readJsonLines<TriageEntry>(x.paths.findingsTriage)).at(-1)?.capability_issue).toBe(42);
});
it('discarding the last held ref closes the capability issue; a close already commented is not commented again (round 2, nits)',async()=>{
 const {d,gh,clock,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)await run(i);
 gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 clock.plus(25*3600000);
 gh.listComments.mockResolvedValue([{author:'bot',body:'done <!-- panelator-capability-closed -->'}] as never);
 const probe=await buildFilerInput(d);
 await applyFilerResult(d,'discard',probe,{summary:'s',decisions:[{ref:'1',outcome:'discard',reason:'false positive'}]});
 expect(gh.closeIssue).toHaveBeenCalledWith(42,'');expect(gh.comment).not.toHaveBeenCalled();
});
it('comments again when only another account carried the closed marker (spec 153 AC-2)',async()=>{
 const {d,gh,clock,run}=await securitySetup([secret]);
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)await run(i);
 gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 clock.plus(25*3600000);
 gh.listComments.mockResolvedValue([{author:'maintainer',body:'done <!-- panelator-capability-closed -->'}] as never);
 const probe=await buildFilerInput(d);
 await applyFilerResult(d,'discard',probe,{summary:'s',decisions:[{ref:'1',outcome:'discard',reason:'false positive'}]});
 expect(gh.closeIssue).toHaveBeenCalledWith(42,'');expect(gh.comment).toHaveBeenCalledTimes(1);expect((gh.comment.mock.calls as unknown as string[][])[0][1]).toContain('<!-- panelator-capability-closed -->');
});
// Spec 018: the filer's class labels.
const live=['class:product','class:bug','class:tooling','class:dependency'];
it('lists the accepted class labels in the filer input (AC-1)',async()=>{
 const {d,paths}=await setup();d.classes=live;await queue(paths,[finding]);
 expect((await buildFilerInput(d)).issue_classes).toEqual(live);
});
it('applies the live batch shape: "tooling" without the prefix on file and merge_into decisions (AC-2 regression)',async()=>{
 const {d,input,gh,paths}=await setup();d.classes=live;
 input.records=[{ref:'16',finding},{ref:'17',finding},{ref:'18',finding}];
 const tooling={title:'Tooling gap',body:'what, where, evidence',class:'tooling'};
 await applyFilerResult(d,'run',input,{summary:'live',decisions:[
  {ref:'16',outcome:'file',reason:'verified',issue:tooling},
  {ref:'17',outcome:'merge_into',reason:'same as #32',issue_number:32,issue:tooling},
  {ref:'18',outcome:'file',reason:'verified',issue:{...tooling,class:'Class:Dependency'}},
 ]});
 expect(gh.createIssue.mock.calls.map(c=>c[2])).toEqual([['class:tooling','validated'],['class:tooling','validated'],['class:dependency','validated']]);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>t.ref)).toEqual(['16','17','18']);
});
it('resolves case and whitespace differences, exact labels first (AC-2)',async()=>{
 const {d,input,gh}=await setup();d.classes=live;
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'file',reason:'v',issue:{...issue,class:' BUG '}}]});
 expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:bug','validated']);
});
it('an unresolvable class falls back to class:bug, is logged, and the rest of the batch applies (AC-3)',async()=>{
 const {d,input,gh,paths}=await setup();d.classes=live;const log=vi.fn();d.log=log;
 input.records=[{ref:'1',finding},{ref:'2',finding}];
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[
  {ref:'1',outcome:'file',reason:'v',issue:{...issue,class:'class:security-ish'}},
  {ref:'2',outcome:'file',reason:'v',issue:{...issue,class:'class:tooling'}},
 ]});
 expect(gh.createIssue.mock.calls.map(c=>c[2][0])).toEqual(['class:bug','class:tooling']);
 expect(log).toHaveBeenCalledWith(expect.objectContaining({kind:'filer-class-fallback',ref:'1',class:'class:security-ish',used:'class:bug'}));
 expect(log).toHaveBeenCalledTimes(1);
 const rows=await readJsonLines<TriageEntry>(paths.findingsTriage);
 expect(rows[0].reason).toContain("class 'class:security-ish' is not configured");expect(rows).toHaveLength(2);
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(2);
});
it('without class:bug configured the fallback is the first configured class (AC-3)',async()=>{
 const {d,input,gh}=await setup();d.classes=['class:product','class:tooling'];
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'file',reason:'v',issue:{...issue,class:'bug'}}]});
 expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:product','validated']);
});
it('a value matching two labels is not resolved; an exact match wins (AC-2, review)',()=>{
 const twins=['class:product','class:Tooling','class:tooling'];
 expect(resolveClass('TOOLING',twins)).toBeNull();
 expect(resolveClass('class:Tooling',twins)).toBe('class:Tooling');
 expect(resolveClass('class:tooling',twins)).toBe('class:tooling');
 expect(resolveClass('product',twins)).toBe('class:product');
});
it('an ambiguous class falls back on apply (AC-2, AC-3, review)',async()=>{
 const {d,input,gh}=await setup();d.classes=['class:product','class:Tooling','class:tooling'];
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'file',reason:'v',issue:{...issue,class:'TOOLING'}}]});
 expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:product','validated']);
});
it('falls back on escalate and rewrite too, logging each (AC-3, review)',async()=>{
 const {d,input,gh,paths}=await setup();d.classes=live;const log=vi.fn();d.log=log;
 input.abandoned=[{ref:'issue:7',issue:{number:7} as never,comments:[],ledgers:[],retries:0}];
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[
  {ref:'1',outcome:'escalate',reason:'flaw',issue:{...issue,class:'nope'},question:{kind:'technical',question:'Which?',options:[{label:'a',cost:'small'}],recommendation:'a'}},
  {ref:'issue:7',outcome:'rewrite',reason:'rewrite it',issue:{...issue,class:'nope'}},
 ]});
 expect(gh.createIssue.mock.calls.map(c=>c[2][0])).toEqual(['class:bug','class:bug']);
 expect(log.mock.calls.map(c=>c[0].ref)).toEqual(['1','issue:7']);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).every(t=>t.reason.includes("class 'nope' is not configured"))).toBe(true);
});
it('a bad class on a discard, security or merge into an open issue is not used, annotated or logged (AC-3, review)',async()=>{
 const {d,input,gh,paths}=await setup();d.classes=live;const log=vi.fn();d.log=log;
 gh.listOpenIssuesByAuthor.mockResolvedValue([{number:32}] as never);
 // Distinct findings: a finding judged security once keeps every later record of it private (spec 019 AC-2).
 input.records=[{ref:'1',finding},{ref:'2',finding:{...finding,what:'two'}},{ref:'3',finding:{...finding,what:'three'}}];
 const bad={...issue,class:'nope'};
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[
  {ref:'1',outcome:'discard',reason:'no',issue:bad},
  {ref:'2',outcome:'security',reason:'private',issue:bad,advisory:{title:'S',description:'D',severity:'low'}},
  {ref:'3',outcome:'merge_into',reason:'same as #32',issue_number:32,issue:bad},
 ]});
 expect(log).not.toHaveBeenCalled();expect(gh.createIssue).not.toHaveBeenCalled();
 expect(gh.comment).toHaveBeenCalledTimes(1);expect((gh.comment.mock.calls[0] as unknown as [number,string])[1]).not.toContain('not configured');
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).some(t=>t.reason.includes('not configured'))).toBe(false);
});
it('a confidential record with an unresolvable class still gets its advisory, no issue and no fallback (AC-3, review)',async()=>{
 const {d,input,gh,paths}=await setup();d.classes=live;const log=vi.fn();d.log=log;
 input.records[0].finding={...finding,security:true};
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'file',reason:'v',issue:{...issue,class:'nope'}}]});
 expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(1);expect(gh.createIssue).not.toHaveBeenCalled();expect(log).not.toHaveBeenCalled();
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].reason).not.toContain('not configured');
});
it('logs a fallback only for decisions applied: not for settled refs nor after a mid-batch abort (AC-3, review)',async()=>{
 const {d,input,gh,paths}=await setup();d.classes=live;const log=vi.fn();d.log=log;
 input.records=[{ref:'1',finding},{ref:'2',finding},{ref:'3',finding}];
 await appendFile(paths.findingsTriage,row('1'));
 gh.createIssue.mockResolvedValueOnce(42).mockRejectedValueOnce(new Error('boom'));
 const bad={...issue,class:'nope'};
 await expect(applyFilerResult(d,'run',input,{summary:'x',decisions:['1','2','3'].map(ref=>({ref,outcome:'file' as const,reason:'v',issue:bad}))})).rejects.toThrow('boom');
 expect(log.mock.calls.map(c=>c[0].ref)).toEqual(['2']);
});
// Spec 019 (issue #63).
const loop={what:'standing agent findings-filer failed twice',where:'agents/standing/findings-filer.md',evidence:'rate limited (429)',noticed_how:'standing run retry exhausted'};
const queued=(f:object,i:number,extra:object={})=>JSON.stringify({issue:0,stage:'findings-filer',run_id:`run-${i}`,timestamp:new Date(Date.UTC(2026,9,28,0,i)).toISOString(),finding:f,...extra})+'\n';
it('collapses the live shape: hundreds of identical copies take one batch place (AC-1 regression)',async()=>{
 const {d,paths}=await setup();
 let text='';for(let i=0;i<300;i++)text+=queued(loop,i);for(let i=0;i<5;i++)text+=queued({...finding,what:`real ${i}`},300+i,{issue:13,stage:'review'});
 // A copy whose finding lists its fields in another order is still the same record.
 text+=queued({noticed_how:loop.noticed_how,evidence:loop.evidence,where:loop.where,what:loop.what},400);
 await appendFile(paths.findingsQueue,text);
 const input=await buildFilerInput(d);
 expect(input.records.map(r=>r.ref)).toEqual(['1','301','302','303','304','305']);
 expect(input.records[0].duplicate_refs).toEqual([...Array.from({length:299},(_,i)=>String(i+2)),'306']);
 expect(input.records[1].duplicate_refs).toBeUndefined();
 await applyFilerResult(d,'run',input,{summary:'x',decisions:input.records.map(r=>({ref:r.ref,outcome:'discard' as const,reason:'fixed by spec 013'}))});
 const triage=await readJsonLines<TriageEntry>(paths.findingsTriage);
 expect(triage).toHaveLength(306);expect(triage.find(t=>t.ref==='306')).toMatchObject({outcome:'discard',reason:'same record as ref 1: fixed by spec 013',run_id:'run'});
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(306);
 expect((await buildFilerInput(d)).records).toEqual([]);
});
it('records differing in anything but run and time stay separate; settled copies are not listed (AC-1)',async()=>{
 const {d,paths}=await setup();
 await appendFile(paths.findingsQueue,queued(loop,0)+queued({...loop,evidence:'other'},1)+queued(loop,2,{issue:7})+queued(loop,3)+queued(loop,4));
 await appendFile(paths.findingsTriage,row('4'));
 const input=await buildFilerInput(d);
 expect(input.records.map(r=>[r.ref,r.duplicate_refs])).toEqual([['1',['5']],['2',undefined],['3',undefined]]);
});
it('the batch fills with distinct records and copies past the batch still ride on their entry (AC-1)',async()=>{
 const {d,paths}=await setup();
 let text='';for(let i=0;i<25;i++)text+=queued({...finding,what:String(i)},i);text+=queued({...finding,what:'0'},25);
 await appendFile(paths.findingsQueue,text);
 const input=await buildFilerInput(d);
 expect(input.records).toHaveLength(20);expect(input.records[0].duplicate_refs).toEqual(['26']);expect(input.records.at(-1)!.ref).toBe('20');
});
it('a filed entry settles its copies onto the same issue with one GitHub issue (AC-2)',async()=>{
 const {d,paths,gh}=await setup();
 await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1)+queued(finding,2));
 const input=await buildFilerInput(d);
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'file',reason:'verified',issue}]});
 expect(gh.createIssue).toHaveBeenCalledTimes(1);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>[t.ref,t.outcome,t.issue])).toEqual([['1','file',42],['2','file',42],['3','file',42]]);
});
it('a failed advisory settles no copies; they ride on its retry and settle when it succeeds (AC-2)',async()=>{
 const {d,paths,gh}=await setup();
 await appendFile(paths.findingsQueue,queued(secret,0)+queued(secret,1));
 gh.createDraftSecurityAdvisory.mockRejectedValueOnce(new Error('boom'));
 const first=await buildFilerInput(d);expect(first.records[0].duplicate_refs).toEqual(['2']);
 await applyFilerResult(d,'run-1',first,{summary:'x',decisions:[{ref:'1',outcome:'security',reason:'private',advisory}]});
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>t.ref)).toEqual(['1']);
 const retry=await buildFilerInput(d);expect(retry.records).toHaveLength(1);expect(retry.records[0]).toMatchObject({ref:'1',advisory_failed:true,duplicate_refs:['2']});
 await applyFilerResult(d,'run-2',retry,{summary:'x',decisions:[{ref:'1',outcome:'security',reason:'private',advisory}]});
 expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(2);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'2',outcome:'security',advisory:'GHSA-private'});
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(2);
});
it('decisions cover entries only: a decision for a duplicate ref is refused (AC-3)',async()=>{
 const {d,paths}=await setup();await appendFile(paths.findingsQueue,queued(loop,0)+queued(loop,1));
 const input=await buildFilerInput(d);
 await expect(applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'1',outcome:'discard',reason:'a'},{ref:'2',outcome:'discard',reason:'b'}]})).rejects.toThrow(/each input/);
 expect(await readFile(join(import.meta.dirname,'../../../agents/standing/findings-filer.md'),'utf8')).toMatch(/duplicate_refs[\s\S]*settles them all/);
});
it('copies of a held advisory are not sent on their own; they ride on its probe and settle privately (AC-1, review 1)',async()=>{
 // The model judged the record security without the queue flag, so only its failed advisory keeps the copies private.
 const {paths,gh,clock,run}=await securitySetup([]);
 await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1)+queued(finding,2));
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)expect((await run(i)).records.map(r=>[r.ref,r.duplicate_refs])).toEqual([['1',['2','3']]]);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'1',held:true,capability_issue:42});
 gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 expect((await run(3,'file')).records).toEqual([]);
 expect(gh.createIssue).toHaveBeenCalledTimes(1);
 clock.plus(25*3600000);gh.createDraftSecurityAdvisory.mockResolvedValue('GHSA-ok');
 expect((await run('probe','file')).records).toEqual([expect.objectContaining({ref:'1',advisory_failed:true,duplicate_refs:['2','3']})]);
 expect(gh.createIssue).toHaveBeenCalledTimes(1);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).slice(-3).map(t=>[t.ref,t.outcome,t.advisory,!!t.failed])).toEqual([['1','security','GHSA-ok',false],['2','security','GHSA-ok',false],['3','security','GHSA-ok',false]]);
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(3);
});
it('copies of a held advisory released with its capability issue ride on the release (AC-1, review 1)',async()=>{
 const {d,paths,gh,run}=await securitySetup([]);
 await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1));
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());
 for(let i=0;i<3;i++)await run(i);
 // The maintainer answered: the capability issue is closed and every held ref is released at once (spec 014 AC-8).
 expect((await buildFilerInput(d)).records).toEqual([expect.objectContaining({ref:'1',advisory_failed:true,duplicate_refs:['2']})]);
});
it('an entry and its copies are kept by one write, so a crash cannot split them (AC-2, review 2)',async()=>{
 const {d,paths,gh}=await setup();
 await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1)+queued(finding,2));
 const real=(await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).appendFile;
 let writes=0;vi.mocked(appendFile).mockImplementation(async(...a:Parameters<typeof real>)=>{if(a[0]===paths.findingsTriage&&++writes>1)throw new Error('crash');return real(...a);});
 try{await applyFilerResult(d,'run',await buildFilerInput(d),{summary:'x',decisions:[{ref:'1',outcome:'file',reason:'verified',issue}]});}
 catch{/* the crash */}
 finally{vi.mocked(appendFile).mockImplementation(real);}
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>[t.ref,t.issue])).toEqual([['1',42],['2',42],['3',42]]);
 expect((await buildFilerInput(d)).records).toEqual([]);expect(gh.createIssue).toHaveBeenCalledTimes(1);
});
it('a record identical to one already judged security stays private (AC-2, review 2)',async()=>{
 // A copy queued after its entry settled is an entry of its own; it carries no flag and no failed advisory.
 const {d,paths,gh}=await setup();
 await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1));
 await appendFile(paths.findingsTriage,row('1',{outcome:'security',advisory:'GHSA-old',finding}));
 const input=await buildFilerInput(d);expect(input.records.map(r=>[r.ref,r.advisory_failed])).toEqual([['2',undefined]]);
 await applyFilerResult(d,'run',input,{summary:'x',decisions:[{ref:'2',outcome:'file',reason:'public?',issue}]});
 expect(gh.createIssue).not.toHaveBeenCalled();expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(1);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).at(-1)).toMatchObject({ref:'2',outcome:'security',advisory:'GHSA-private'});
});
it('merge_into settles copies onto the open target, or onto the fallback issue when it is closed (AC-2, review 4)',async()=>{
 for(const open of [true,false]) {
  const {d,paths,gh}=await setup();
  await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1)+queued(finding,2));
  if(open)gh.listOpenIssuesByAuthor.mockResolvedValue([{number:4,title:'t',labels:[]}] as never);
  await applyFilerResult(d,'run',await buildFilerInput(d),{summary:'x',decisions:[{ref:'1',outcome:'merge_into',reason:'same bug',issue_number:4,issue}]});
  const want=open?['merge_into',4]:['file',42];
  expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>[t.ref,t.outcome,t.issue])).toEqual(['1','2','3'].map(r=>[r,...want]));
  expect(gh.comment).toHaveBeenCalledTimes(open?1:0);expect(gh.createIssue).toHaveBeenCalledTimes(open?0:1);
 }
});
it('an escalation settles its copies onto the one design-flaw issue (AC-2, review 4)',async()=>{
 const {d,paths,gh}=await setup();
 await appendFile(paths.findingsQueue,queued(finding,0)+queued(finding,1));
 await applyFilerResult(d,'run',await buildFilerInput(d),{summary:'x',decisions:[{ref:'1',outcome:'escalate',reason:'flaw',issue,question:{kind:'technical',question:'q?',options:[{label:'a',cost:'b'}],recommendation:'a'}}]});
 expect(gh.createIssue).toHaveBeenCalledTimes(1);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).map(t=>[t.ref,t.outcome,t.issue])).toEqual([['1','escalate',42],['2','escalate',42]]);
});

// Spec 037: applying a filer result lists the open issues at most once.
const listings=(gh:Awaited<ReturnType<typeof setup>>['gh'])=>[gh.listOpenIssuesByAuthor,gh.searchOpenIssuesByMarker,gh.listOpenIssuesByLabel,(gh as unknown as {listOpenIssues?:{mock:{calls:unknown[]}}}).listOpenIssues].reduce((n,f)=>n+(f?.mock.calls.length??0),0);
const recs=(n:number)=>Array.from({length:n},(_,i)=>({ref:String(i+1),finding:{...finding,what:`bug ${i+1}`}}));
const abandonedRec=(n:number)=>({ref:`issue:${n}`,issue:{number:n,title:'Old',body:'old',labels:[]}}) as never;
const botIssue=(number:number,body='')=>({number,title:'t',author:'bot',body,labels:[],labelEvents:[],state:'open',createdAt:'2026-10-01T00:00:00Z'});
const filed=(ref:string):Decision=>({ref,outcome:'file',reason:'verified',issue});
it('AC-1: a batch of 20 files lists once, by author',async()=>{
 const {d,gh,paths}=await setup();const input:FilerInput={...(await setup()).input,records:recs(20)};
 await applyFilerResult(d,'run',input,{summary:'s',decisions:input.records.map(r=>filed(r.ref))});
 expect(listings(gh)).toBe(1);expect(gh.listOpenIssuesByAuthor).toHaveBeenCalledWith('bot');expect(gh.createIssue).toHaveBeenCalledTimes(20);
 expect(await readJsonLines<TriageEntry>(paths.findingsTriage)).toHaveLength(20);
});
it('AC-2: a mixed batch lists once and keeps each effect',async()=>{
 const {d,gh,input}=await setup();gh.listOpenIssuesByAuthor.mockResolvedValue([botIssue(4),botIssue(7)] as never);
 const q={kind:'technical' as const,question:'q?',options:[{label:'a',cost:'b'}],recommendation:'a'};
 const full:FilerInput={...input,records:recs(3),abandoned:[abandonedRec(7)]};
 await applyFilerResult(d,'run',full,{summary:'s',decisions:[filed('1'),{ref:'2',outcome:'escalate',reason:'r',issue,question:q},{ref:'3',outcome:'merge_into',reason:'same',issue_number:4},{ref:'issue:7',outcome:'rewrite',reason:'better',issue}]});
 expect(listings(gh)).toBe(1);expect(gh.createIssue).toHaveBeenCalledTimes(3);expect(gh.comment).toHaveBeenCalledWith(4,expect.any(String));expect(gh.closeIssue).toHaveBeenCalledWith(7,expect.stringContaining('Superseded'));
});
it('AC-3: decisions needing no lookup make no listing',async()=>{
 const {d,gh,input}=await setup();const full:FilerInput={...input,records:recs(1),abandoned:[abandonedRec(5),abandonedRec(6),abandonedRec(8)]};
 await applyFilerResult(d,'run',full,{summary:'s',decisions:[{ref:'1',outcome:'discard',reason:'no'},{ref:'issue:5',outcome:'retry',reason:'r'},{ref:'issue:6',outcome:'close',reason:'c'},{ref:'issue:8',outcome:'defer',reason:'d'}]});
 expect(listings(gh)).toBe(0);
});
it('AC-4: the marker check reads the bot listing',async()=>{
 const {d,gh,input,paths}=await setup();gh.listOpenIssuesByAuthor.mockResolvedValue([botIssue(9,'<!-- panelator-finding:old-run:1 -->')] as never);
 await applyFilerResult(d,'new-run',input,{summary:'s',decisions:[filed('1')]});
 expect(gh.createIssue).not.toHaveBeenCalled();expect(gh.searchOpenIssuesByMarker).not.toHaveBeenCalled();expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].issue).toBe(9);
 const x=await setup();// authored by someone else, so not in the bot's listing
 await applyFilerResult(x.d,'new-run',x.input,{summary:'s',decisions:[filed('1')]});expect(x.gh.createIssue).toHaveBeenCalledTimes(1);
});
it('AC-5: the merge target is read from the cache; a missing one files',async()=>{
 const {d,gh,input,paths}=await setup();gh.listOpenIssuesByAuthor.mockResolvedValue([botIssue(4)] as never);
 await applyFilerResult(d,'run',input,{summary:'s',decisions:[{ref:'1',outcome:'merge_into',reason:'same',issue_number:4}]});
 expect(gh.comment).toHaveBeenCalledTimes(1);expect(gh.createIssue).not.toHaveBeenCalled();expect(listings(gh)).toBe(1);
 const x=await setup();x.gh.listOpenIssuesByAuthor.mockResolvedValue([botIssue(5)] as never);
 await applyFilerResult(x.d,'run',x.input,{summary:'s',decisions:[{ref:'1',outcome:'merge_into',reason:'same',issue_number:4}]});
 expect(x.gh.createIssue).toHaveBeenCalledTimes(1);expect(listings(x.gh)).toBe(1);expect((await readJsonLines<TriageEntry>(x.paths.findingsTriage))[0].reason).toContain('merge target closed or not bot-authored');
 void paths;
});
it('AC-6: the capability lookup and a file share one listing',async()=>{
 const {d,gh,paths,run}=await securitySetup([secret]);d.classes=['class:bug','class:tooling'];
 gh.createDraftSecurityAdvisory.mockRejectedValue(denied());for(let i=0;i<2;i++)await run(i);
 gh.listOpenIssuesByAuthor.mockClear();gh.listOpenIssuesByAuthor.mockResolvedValue([{...capIssue,labels:[]}] as never);
 const input:FilerInput={records:[{ref:'1',finding:secret},{ref:'2',finding:{...finding,what:'plain'}}],abandoned:[],open_issues:[],cursor:0,issue_classes:['class:bug'],stops_pipeline_label:'stops-pipeline'};
 const before=listings(gh);
 await applyFilerResult(d,'run-3',input,{summary:'s',decisions:[{ref:'1',outcome:'security',reason:'p',advisory},filed('2')]});
 expect(listings(gh)-before).toBe(1);expect(gh.createIssue).toHaveBeenCalledTimes(1);expect((await readJsonLines<TriageEntry>(paths.findingsTriage)).find(t=>t.ref==='1'&&t.held)).toMatchObject({held:true,capability_issue:42});expect(gh.searchOpenIssuesByMarker).not.toHaveBeenCalled();
});
it('AC-7: an issue created in the batch is a merge target',async()=>{
 const {d,gh,input}=await setup();const full:FilerInput={...input,records:recs(2)};
 await applyFilerResult(d,'run',full,{summary:'s',decisions:[filed('1'),{ref:'2',outcome:'merge_into',reason:'same',issue_number:42}]});
 expect(gh.comment).toHaveBeenCalledWith(42,expect.any(String));expect(gh.createIssue).toHaveBeenCalledTimes(1);expect(listings(gh)).toBe(1);
});
it('AC-8: an issue closed in the batch is no longer a merge target',async()=>{
 const {d,gh,input}=await setup();gh.listOpenIssuesByAuthor.mockResolvedValue([botIssue(7)] as never);
 const full:FilerInput={...input,records:recs(1),abandoned:[abandonedRec(7)]};
 await applyFilerResult(d,'run',full,{summary:'s',decisions:[{ref:'issue:7',outcome:'rewrite',reason:'better',issue},{ref:'1',outcome:'merge_into',reason:'same',issue_number:7}]});
 expect(gh.comment).not.toHaveBeenCalled();expect(gh.createIssue).toHaveBeenCalledTimes(2);expect(listings(gh)).toBe(1);
 const x=await setup();x.gh.listOpenIssuesByAuthor.mockResolvedValue([botIssue(7)] as never);
 await applyFilerResult(x.d,'run',{...x.input,records:recs(2),abandoned:[abandonedRec(7)]},{summary:'s',decisions:[filed('1'),{ref:'issue:7',outcome:'close',reason:'c'},{ref:'2',outcome:'merge_into',reason:'same',issue_number:7}]});
 expect(x.gh.closeIssue).toHaveBeenCalledWith(7,expect.any(String));expect(x.gh.comment).not.toHaveBeenCalledWith(7,expect.stringContaining('same'));expect(x.gh.createIssue).toHaveBeenCalledTimes(2);expect(listings(x.gh)).toBe(1);
});
it('AC-9: a failed listing aborts the batch with nothing applied',async()=>{
 const {d,gh,input,paths}=await setup();gh.listOpenIssuesByAuthor.mockRejectedValue(new Error('issue list incomplete: got 6, server reports 7'));
 const full:FilerInput={...input,records:recs(3),cursor:0};
 await expect(applyFilerResult(d,'run',full,{summary:'s',decisions:full.records.map(r=>filed(r.ref))})).rejects.toThrow('issue list incomplete: got 6, server reports 7');
 expect(gh.createIssue).not.toHaveBeenCalled();expect(await readJsonLines(paths.findingsTriage)).toEqual([]);expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(0);
});

// Spec 066: a filed issue can be blocked on its predecessors.
const dep=(number:number,state:'open'|'closed',labels:string[]=[])=>({number,title:'t',author:'someone',body:'',labels,labelEvents:[],state,createdAt:'2026-10-01T00:00:00Z'});
const blockedIssue=(blocked_by?:number[],blocked_until?:string)=>({...issue,...(blocked_by?{blocked_by}:{}),...(blocked_until?{blocked_until}:{})});
const fileBlocked=(i:ReturnType<typeof blockedIssue>,ref='1'):Decision=>({ref,outcome:'file',reason:'verified',issue:i});
const bot=(number:number,labels:string[],body='')=>({...botIssue(number,body),labels});
const botComment=(body:string,author='bot')=>({id:1,author,at:'',body});
const calls=(f:unknown)=>(f as {mock:{calls:any[][]}}).mock.calls;
it('066 AC-3: a blocked_by file is created blocked, lists all issues once and says what it waits for',async()=>{
 const {d,gh,input,paths}=await setup();gh.listIssues.mockResolvedValue([dep(94,'open'),dep(132,'open')]);
 const two:FilerInput={...input,records:recs(2)};
 await applyFilerResult(d,'run',two,{summary:'s',decisions:[fileBlocked(blockedIssue([132,94]),'1'),fileBlocked(blockedIssue([94]),'2')]});
 expect(gh.listIssues).toHaveBeenCalledTimes(1);expect(gh.listIssues).toHaveBeenCalledWith({state:'all',labelEvents:false});
 expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:bug','validated','blocked']);
 expect(gh.comment.mock.calls[0]).toEqual([42,'Blocked until #94, #132 are done.\n\n<!-- panelator-blocked-by:94,132 -->']);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].blocked_by).toEqual([94,132]);
});
it('066 AC-3: a batch with no blocked_by never lists all issues; stops_pipeline adds its label',async()=>{
 const x=await setup();await applyFilerResult(x.d,'run',x.input,{summary:'s',decisions:[filed('1')]});expect(x.gh.listIssues).not.toHaveBeenCalled();expect(x.gh.comment).not.toHaveBeenCalled();
 const {d,gh,input}=await setup();gh.listIssues.mockResolvedValue([dep(94,'open')]);
 await applyFilerResult(d,'run',input,{summary:'s',decisions:[fileBlocked({...blockedIssue([94]),stops_pipeline:true} as never)]});
 expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:bug','validated','blocked','stops-pipeline']);
});
it('066 AC-3: done and unknown numbers are dropped, an abandoned one is dropped as unbuilt, all dropped files unblocked',async()=>{
 const {d,gh,input,paths}=await setup();const log=vi.fn();d.log=log;gh.listIssues.mockResolvedValue([dep(1,'closed'),dep(2,'closed',['abandoned']),dep(3,'open')]);
 await applyFilerResult(d,'run',input,{summary:'s',decisions:[fileBlocked(blockedIssue([1,2,9]))]});
 expect(calls(gh.comment).length).toBe(0);
 const row=(await readJsonLines<TriageEntry>(paths.findingsTriage))[0];expect(row.reason).toContain('(blocked_by #1 is done)');expect(row.reason).toContain('(blocked_by #9 does not exist)');expect(row.reason).toContain('(blocked_by #2 was closed without being built)');
 expect(log).toHaveBeenCalledWith({kind:'filer-blocked-by-unknown',run_id:'run',ref:'1',issue:9});
 const y=await setup();y.gh.listIssues.mockResolvedValue([dep(1,'closed')]);
 await applyFilerResult(y.d,'run',y.input,{summary:'s',decisions:[fileBlocked(blockedIssue([1]))]});
 expect(y.gh.createIssue.mock.calls[0][2]).toEqual(['class:bug','validated']);expect(y.gh.comment).not.toHaveBeenCalled();
});
it('066 AC-4: a blocked_until file is created blocked with a hand-lifted comment and no listing',async()=>{
 const {d,gh,input,paths}=await setup();const text='an ESP-IDF project exists under firmware/';
 await applyFilerResult(d,'run',input,{summary:'s',decisions:[fileBlocked(blockedIssue(undefined,text))]});
 expect(gh.listIssues).not.toHaveBeenCalled();expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:bug','validated','blocked']);
 expect(gh.comment.mock.calls[0]).toEqual([42,`Blocked until ${text}. Nothing lifts this label by itself: remove it by hand when the condition holds.\n\n<!-- panelator-blocked-until -->`]);
 expect((await readJsonLines<TriageEntry>(paths.findingsTriage))[0].blocked_until).toBe(text);
});
it('066 AC-3: a rewrite with blocked_by files blocked before it closes the abandoned issue',async()=>{
 const {d,gh,input}=await setup();gh.listIssues.mockResolvedValue([dep(94,'open')]);gh.listOpenIssuesByAuthor.mockResolvedValue([bot(7,[])] as never);
 const order:string[]=[];gh.createIssue.mockImplementation(async()=>{order.push('create');return 42;});gh.closeIssue.mockImplementation(async()=>{order.push('close');});
 await applyFilerResult(d,'run',{...input,records:[],abandoned:[abandonedRec(7)]},{summary:'s',decisions:[{ref:'issue:7',outcome:'rewrite',reason:'better',issue:blockedIssue([94])}]});
 expect(order).toEqual(['create','close']);expect(gh.createIssue.mock.calls[0][2]).toContain('blocked');
});
it('066 AC-5: a crash after the create posts the missing comment once',async()=>{
 const found=(x:Awaited<ReturnType<typeof setup>>)=>x.gh.listOpenIssuesByAuthor.mockResolvedValue([bot(9,['blocked'],'<!-- panelator-finding:old:1 -->')] as never);
 const x=await setup();found(x);await applyFilerResult(x.d,'new',x.input,{summary:'s',decisions:[fileBlocked(blockedIssue(undefined,'x is true'))]});
 expect(x.gh.listComments).toHaveBeenCalledTimes(1);expect(x.gh.createIssue).not.toHaveBeenCalled();expect(x.gh.comment).toHaveBeenCalledWith(9,expect.stringContaining('<!-- panelator-blocked-until -->'));
 const y=await setup();found(y);y.gh.listComments.mockResolvedValue([botComment('Blocked until #4.\n\n<!-- panelator-blocked-by:4 -->')] as never);
 await applyFilerResult(y.d,'new',y.input,{summary:'s',decisions:[fileBlocked(blockedIssue([4]))]});expect(y.gh.comment).not.toHaveBeenCalled();
});
describe('135: the crash path posts the filtered block and records it',()=>{
 const found=async(blocked=true,comments:unknown[]=[])=>{
  const x=await setup();x.gh.listOpenIssuesByAuthor.mockResolvedValue([bot(9,blocked?['blocked']:[],'<!-- panelator-finding:old:1 -->')] as never);
  x.gh.listComments.mockResolvedValue(comments as never);return x;
 };
 const rows=(x:Awaited<ReturnType<typeof setup>>)=>readJsonLines<TriageEntry>(x.paths.findingsTriage);
 it('AC-2: drops a done number, posts one filtered comment and sets the row',async()=>{
  const x=await found();x.gh.listIssues.mockResolvedValue([dep(4,'open'),dep(5,'closed')]);
  await applyFilerResult(x.d,'new',x.input,{summary:'s',decisions:[fileBlocked(blockedIssue([4,5]))]});
  expect(x.gh.createIssue).not.toHaveBeenCalled();expect(x.gh.comment).toHaveBeenCalledTimes(1);
  expect(x.gh.comment).toHaveBeenCalledWith(9,'Blocked until #4 are done.\n\n<!-- panelator-blocked-by:4 -->');
  const row=(await rows(x))[0];expect(row.blocked_by).toEqual([4]);expect(row.issue).toBe(9);expect(row.reason.endsWith(' (blocked_by #5 is done)')).toBe(true);
 });
 it('AC-2: drops an unknown number and logs it',async()=>{
  const x=await found();const log=vi.fn();x.d.log=log;x.gh.listIssues.mockResolvedValue([dep(4,'open')]);
  await applyFilerResult(x.d,'new',x.input,{summary:'s',decisions:[fileBlocked(blockedIssue([4,8]))]});
  expect((await rows(x))[0].reason.endsWith(' (blocked_by #8 does not exist)')).toBe(true);
  expect(log).toHaveBeenCalledWith({kind:'filer-blocked-by-unknown',run_id:'new',ref:'1',issue:8});
 });
 it('AC-2: a blocked_until crash path posts the comment and records the text',async()=>{
  const x=await found();await applyFilerResult(x.d,'new',x.input,{summary:'s',decisions:[fileBlocked(blockedIssue(undefined,'x is true'))]});
  expect(x.gh.comment).toHaveBeenCalledWith(9,expect.stringContaining('<!-- panelator-blocked-until -->'));expect((await rows(x))[0].blocked_until).toBe('x is true');
 });
 it('AC-3: with every number dropped it removes blocked, posts nothing and later re-points skip it',async()=>{
  const x=await found();x.gh.listIssues.mockResolvedValue([dep(4,'closed')]);
  x.gh.listOpenIssuesByAuthor.mockResolvedValue([bot(9,['blocked'],'<!-- panelator-finding:old:1 -->'),bot(7,[])] as never);
  await applyFilerResult(x.d,'new',{...x.input,abandoned:[abandonedRec(7)]},{summary:'s',decisions:[fileBlocked(blockedIssue([4,8])),{ref:'issue:7',outcome:'rewrite',reason:'better',issue:blockedIssue()}]});
  expect(x.gh.removeLabel).toHaveBeenCalledWith(9,'blocked');expect(x.gh.comment).not.toHaveBeenCalledWith(9,expect.anything());
  const row=(await rows(x))[0];expect(row.blocked_by).toBeUndefined();expect(row.reason).toContain('(blocked_by #4 is done)');expect(row.reason).toContain('(blocked_by #8 does not exist)');
  expect(calls(x.gh.listComments).filter(c=>c[0]===9)).toHaveLength(1);
 });
 it('AC-4: a filed comment or a missing blocked label stops the crash path but the row keeps its fields',async()=>{
  const x=await found(true,[botComment('Blocked until #4.\n\n<!-- panelator-blocked-by:4 -->')]);x.gh.listIssues.mockResolvedValue([dep(4,'open'),dep(5,'closed')]);
  await applyFilerResult(x.d,'new',x.input,{summary:'s',decisions:[fileBlocked(blockedIssue([4,5]))]});
  expect(x.gh.comment).not.toHaveBeenCalled();expect(x.gh.removeLabel).not.toHaveBeenCalled();expect((await rows(x))[0].blocked_by).toEqual([4]);
  const y=await found(false);y.gh.listIssues.mockResolvedValue([dep(4,'closed')]);
  await applyFilerResult(y.d,'new',y.input,{summary:'s',decisions:[fileBlocked(blockedIssue([4]))]});
  expect(y.gh.comment).not.toHaveBeenCalled();expect(y.gh.removeLabel).not.toHaveBeenCalled();
  const z=await found(false);await applyFilerResult(z.d,'new',z.input,{summary:'s',decisions:[fileBlocked(blockedIssue(undefined,'x is true'))]});
  expect(z.gh.comment).not.toHaveBeenCalled();expect((await rows(z))[0].blocked_until).toBe('x is true');
 });
});
it('066 AC-5: model text cannot carry the scheduler\'s block markers',async()=>{
 const {d,gh,input}=await setup();const evil='<!-- panelator-blocked-by:1 --> <!--  PANELATOR-unblocked-by:1 --> <!-- panelator-blocked-until -->';
 await applyFilerResult(d,'run',input,{summary:'s',decisions:[{ref:'1',outcome:'file',reason:evil,issue:{title:evil,body:evil,class:'class:bug',blocked_until:evil}}]});
 const sent=[gh.createIssue.mock.calls[0][0],gh.createIssue.mock.calls[0][1],calls(gh.comment)[0][1] as string].join('\n');
 expect(sent.match(/panelator-(un)?blocked/gi)).toEqual(['panelator-blocked']);// only the scheduler's own marker in its comment
});
it('066 AC-1: a block on another outcome is rejected before any effect',async()=>{
 const {d,gh,input}=await setup();
 const bad:Decision={ref:'1',outcome:'merge_into',reason:'r',issue_number:4,issue:blockedIssue([4])};
 await expect(applyFilerResult(d,'run',input,{summary:'s',decisions:[bad]})).rejects.toThrow();expect(gh.createIssue).not.toHaveBeenCalled();
});
describe('066 AC-6: a rewrite re-points the issues blocked on what it supersedes',()=>{
 const rw=(i=blockedIssue()):Decision=>({ref:'issue:94',outcome:'rewrite',reason:'better',issue:i});
 const go=async(open:unknown[],comments:Record<number,unknown[]>,decisions:Decision[],records:FilerInput['records']=[])=>{
  const x=await setup();const log=vi.fn();x.d.log=log;x.gh.listIssues.mockResolvedValue([dep(132,'open'),dep(94,'open')]);x.gh.listOpenIssuesByAuthor.mockResolvedValue([bot(94,[]),...open] as never);
  x.gh.listComments.mockImplementation((async(n:number)=>comments[n]??[]) as never);x.gh.createIssue.mockResolvedValue(150);
  await applyFilerResult(x.d,'run',{...x.input,records,abandoned:[abandonedRec(94)]},{summary:'s',decisions});return {...x,log};
 };
 it('posts the new block and logs it',async()=>{
  const {gh,log}=await go([bot(140,['blocked'])],{140:[botComment('<!-- panelator-blocked-by:94,132 -->')]},[rw()]);
  expect(gh.comment).toHaveBeenCalledWith(140,'Blocked until #132, #150 are done (#94 was superseded by #150).\n\n<!-- panelator-blocked-by:132,150 -->');
  expect(log).toHaveBeenCalledWith({kind:'filer-block-repointed',run_id:'run',issue:140,from:94,to:150});
 });
 it('leaves other blocks and unblocked issues alone',async()=>{
  const {gh}=await go([bot(141,['blocked']),bot(142,['blocked']),bot(143,['blocked']),bot(144,[])],{
   141:[botComment('<!-- panelator-blocked-by:132 -->')],142:[botComment('<!-- panelator-blocked-until -->')],
   143:[botComment('<!-- panelator-blocked-by:94 -->'),botComment('<!-- panelator-unblocked-by:94 -->')],144:[botComment('<!-- panelator-blocked-by:94 -->')]},[rw()]);
  expect(calls(gh.comment).filter(c=>c[0]!==94)).toEqual([]);expect(calls(gh.listComments).map(c=>c[0])).not.toContain(144);
 });
 it('writes a later file in the batch with the replacement, and re-points an earlier one',async()=>{
  const r2=[{ref:'2',finding}];
  const later=await go([],{},[rw(),fileBlocked(blockedIssue([94]),'2')],r2);
  expect(calls(later.gh.comment).at(-1)![1]).toContain('<!-- panelator-blocked-by:150 -->');
  const earlier=await go([],{},[fileBlocked(blockedIssue([94]),'2'),rw()],r2);
  expect(earlier.gh.createIssue.mock.calls[0][2]).toContain('blocked');
 });
});

it('offers the records after a hole and a recovered record, and the cursor stops before the hole (spec 103 AC-5)',async()=>{
 const {paths,d,gh}=await setup();const NUL='\u0000'.repeat(30),rec=(what:string)=>JSON.stringify({finding:{...finding,what}});
 await appendFile(paths.findingsQueue,[rec('one'),NUL,rec('three'),NUL+rec('four'),rec('five')].map(l=>l+'\n').join(''));
 const row=(ref:string)=>JSON.stringify({ref,outcome:'discard',reason:'r',run_id:'x',at:'2026-10-26T00:00:00Z'})+'\n';
 await appendFile(paths.findingsTriage,NUL+'\n'+row('1')+row('3'));
 const logs:Record<string,unknown>[]=[];d.log=r=>{logs.push(r);};
 const input=await buildFilerInput(d);
 expect(input.records.map(r=>r.ref)).toEqual(['4','5']);expect(input.records[0].finding.what).toBe('four');expect(input.cursor).toBe(1);
 const reports=logs.filter(l=>l.kind==='jsonl-skipped-lines');
 expect(reports.map(r=>[r.file,r.skipped,r.recovered])).toEqual([[paths.findingsQueue,1,1],[paths.findingsTriage,1,0]]);
 await applyFilerResult(d,'run',input,{summary:'x',decisions:input.records.map(r=>({ref:r.ref,outcome:'discard' as const,reason:'not an issue'}))});
 expect(JSON.parse(await readFile(paths.findingsCursor,'utf8')).line).toBe(1);
 const again=await buildFilerInput(d);expect(again.records).toEqual([]);expect(gh.createIssue).not.toHaveBeenCalled();
});

describe('pendingCount (spec 197 AC-1, AC-7)',()=>{
 const row=(ref:string):TriageEntry=>({ref,outcome:'discard',reason:'r',run_id:'x',at:'2026-10-26T00:00:00Z'});
 it('is the queue length minus k when refs 1..k are settled and every record is present',()=>{
  const queue=Array.from({length:6},(_,i)=>({n:i}));
  expect(pendingCount(queue,0,[row('1'),row('2'),row('3')])).toBe(3);
  expect(pendingCount(queue,2,[row('1'),row('2')])).toBe(4);
 });
 it('is 0 when the cursor is at or beyond the queue length',()=>{
  expect(pendingCount([{},{}],2,[])).toBe(0);expect(pendingCount([{},{}],5,[])).toBe(0);
 });
 it('counts refs 4 and 5 over the queue of spec 103 AC-5',()=>{
  const queue=[{},undefined,{},{},{}];
  expect(pendingCount(queue,0,[row('1'),row('3')])).toBe(2);
 });
});

describe('filerBacklog and oldestUnsettledAt (spec 385 AC-1, AC-9)',()=>{
 const row=(ref:string,extra:Partial<TriageEntry>={}):TriageEntry=>({ref,outcome:'discard',reason:'r',run_id:'x',at:'2026-10-26T00:00:00Z',...extra});
 const rec=(what:string,timestamp?:string)=>({finding:{...finding,what},...(timestamp?{timestamp}:{})});
 it('counts distinct keys',()=>{
  const q=[rec('a','2026-12-01T00:00:00Z'),rec('a','2026-12-02T00:00:00Z'),rec('a','2026-12-03T00:00:00Z'),rec('b','2026-12-04T00:00:00Z'),rec('c','2026-12-05T00:00:00Z')];
  expect(filerBacklog(q,0,[])).toEqual({count:3,newest_at:'2026-12-05T00:00:00Z'});
 });
 it('leaves out a copy of a failed advisory',()=>{
  const q=[rec('a','2026-12-01T00:00:00Z'),rec('b','2026-12-02T00:00:00Z'),rec('a','2026-12-03T00:00:00Z')];
  expect(filerBacklog(q,0,[row('1',{outcome:'security',failed:true})])).toEqual({count:1,newest_at:'2026-12-02T00:00:00Z'});
 });
 it('does not count a torn line, a settled place or a record with a row',()=>{
  const q=[rec('a'),undefined,rec('b'),rec('c'),rec('d')];
  expect(filerBacklog(q,0,[row('1'),row('4')]).count).toBe(2);
 });
 it('is 0 and null for an empty or settled queue',()=>{
  expect(filerBacklog([],0,[])).toEqual({count:0,newest_at:null});
  expect(filerBacklog([rec('a'),rec('b')],2,[])).toEqual({count:0,newest_at:null});
 });
 it('a counted record is in the next batch',async()=>{
  const {paths,d}=await setup();
  for(let i=0;i<25;i++)await appendFile(paths.findingsQueue,JSON.stringify({finding:{...finding,what:String(i)},timestamp:'2026-12-01T00:00:00Z'})+'\n');
  const queue=await readJsonLines<unknown>(paths.findingsQueue,{positional:true});
  expect(filerBacklog(queue,0,[]).count).toBe(25);
  expect((await buildFilerInput(d)).records.length).toBeGreaterThanOrEqual(1);
 });
 it('oldest: earliest timestamp as written, skipping settled, torn, unparsable',()=>{
  const q=[rec('a','2026-12-01T00:00:00Z'),undefined,rec('b','not a date'),rec('c','2026-12-20T00:04:52Z'),rec('d','2026-12-22T10:00:00Z')];
  expect(oldestUnsettledAt(q,0,[row('1')])).toBe('2026-12-20T00:04:52Z');
  expect(oldestUnsettledAt(q,0,[])).toBe('2026-12-01T00:00:00Z');
  expect(oldestUnsettledAt([],0,[])).toBeNull();
  expect(oldestUnsettledAt([rec('a','2026-12-01T00:00:00Z')],1,[])).toBeNull();
 });
});

describe('218 AC-1: supersessions and resolveSuperseded',()=>{
 const row=(ref:string,outcome:string,issue?:number,failed?:boolean)=>({ref,outcome,issue,failed});
 it('maps unfailed rewrites and follows chains',()=>{
  const m=supersessions([row('issue:94','rewrite',150),row('issue:150','rewrite',171),row('issue:7','rewrite',8,true),row('issue:9','close',9),row('3','rewrite',4),row('issue:5','rewrite',5)]);
  expect([...m]).toEqual([[94,150],[150,171]]);
  expect(resolveSuperseded(94,m)).toBe(171);expect(resolveSuperseded(150,m)).toBe(171);expect(resolveSuperseded(132,m)).toBe(132);
 });
 it('a later row replaces an earlier one and a cycle ends',()=>{
  expect(supersessions([row('issue:1','rewrite',2),row('issue:1','rewrite',3)]).get(1)).toBe(3);
  const c=supersessions([row('issue:1','rewrite',2),row('issue:2','rewrite',1)]);
  expect(resolveSuperseded(1,c)).toBe(2);expect(resolveSuperseded(2,c)).toBe(1);
 });
});
describe('218 AC-2, AC-3: a filing follows the record; a rewrite re-points before it closes',()=>{
 it('follows an earlier batch\'s rewrite',async()=>{
  const {d,gh,input,paths}=await setup();
  await appendFile(paths.findingsTriage,JSON.stringify({ref:'issue:94',outcome:'rewrite',reason:'r',run_id:'old',at:'2026-01-01T00:00:00.000Z',issue:150})+'\n');
  gh.listIssues.mockResolvedValue([dep(132,'open'),dep(150,'open')]);
  await applyFilerResult(d,'run',input,{summary:'s',decisions:[fileBlocked(blockedIssue([94,132]))]});
  expect(calls(gh.comment)[0][1]).toBe('Blocked until #132, #150 are done.\n\n<!-- panelator-blocked-by:132,150 -->');
  const rows=await readJsonLines<TriageEntry>(paths.findingsTriage);expect(rows.at(-1)!.blocked_by).toEqual([132,150]);
 });
 it('drops a number the batch itself closed earlier',async()=>{
  const {d,gh,input}=await setup();
  // The listing is made after the close but still shows 97 open: the batch remembers its own close.
  gh.listIssues.mockResolvedValue([dep(97,'open',['abandoned'])]);
  const inp={...input,records:[{ref:'2',finding}],abandoned:[abandonedRec(97)]};
  await applyFilerResult(d,'run',inp,{summary:'s',decisions:[{ref:'issue:97',outcome:'close',reason:'no'},fileBlocked(blockedIssue([97]),'2')]});
  expect(gh.createIssue.mock.calls[0][2]).toEqual(['class:bug','validated']);expect(gh.comment).not.toHaveBeenCalled();
 });
 it('posts the re-point comment before closing the superseded issue',async()=>{
  const {d,gh,input}=await setup();gh.listIssues.mockResolvedValue([dep(132,'open'),dep(94,'open')]);
  gh.listOpenIssuesByAuthor.mockResolvedValue([bot(94,[]),bot(140,['blocked'])] as never);
  gh.listComments.mockImplementation((async(n:number)=>n===140?[botComment('<!-- panelator-blocked-by:94 -->')]:[]) as never);gh.createIssue.mockResolvedValue(150);
  await applyFilerResult(d,'run',{...input,records:[],abandoned:[abandonedRec(94)]},{summary:'s',decisions:[{ref:'issue:94',outcome:'rewrite',reason:'b',issue:blockedIssue()}]});
  const c=gh.comment.mock.invocationCallOrder[gh.comment.mock.calls.findIndex(x=>(x as unknown[])[0]===140)],k=gh.closeIssue.mock.invocationCallOrder[gh.closeIssue.mock.calls.findIndex(x=>(x as unknown[])[0]===94)];
  expect(c).toBeLessThan(k);
 });
});

describe('333: only an issue no triage row records is taken over',()=>{
 const q={kind:'technical' as const,question:'Is the new design wrong too?',options:[{label:'a',cost:'b'}],recommendation:'a'};
 const marked=(number:number,run:string,ref='issue:7')=>bot(number,[],`Earlier\n\n<!-- panelator-finding:${run}:${ref} -->`);
 const logged=(ref:string,outcome:string,extra:Partial<TriageEntry>={})=>JSON.stringify({ref,outcome,reason:'r',run_id:'old-run',at:'2026-10-01T00:00:00Z',...extra})+'\n';
 const escalated=logged('issue:7','escalate',{issue:20});
 const rewritten={title:'Rewritten title',body:'Rewritten body',class:'class:bug'};
 const rewrite=(i:NonNullable<Decision['issue']>=rewritten):Decision=>({ref:'issue:7',outcome:'rewrite',reason:'better',issue:i});
 /** Applies one batch and returns the effects, the rows and how often the triage log was read while applying. */
 const apply=async(decision:Decision,open:unknown[],log='',prepare?:(x:Awaited<ReturnType<typeof setup>>)=>void)=>{
  const x=await setup();if(log)await appendFile(x.paths.findingsTriage,log);
  x.gh.listOpenIssuesByAuthor.mockResolvedValue(open as never);prepare?.(x);
  const input:FilerInput=decision.ref.startsWith('issue:')?{...x.input,records:[],abandoned:[abandonedRec(7)]}:x.input;
  vi.mocked(readFile).mockClear();
  await applyFilerResult(x.d,'new-run',input,{summary:'s',decisions:[decision]});
  const reads=vi.mocked(readFile).mock.calls.filter(c=>c[0]===x.paths.findingsTriage).length;
  expect(listings(x.gh)).toBe(1);expect(reads).toBe(1);
  return {...x,rows:await readJsonLines<TriageEntry>(x.paths.findingsTriage)};
 };
 const untouched=(gh:Awaited<ReturnType<typeof setup>>['gh'],n:number)=>{
  for(const f of [gh.comment,gh.removeLabel,gh.addLabels,gh.closeIssue])expect(calls(f).map(c=>c[0])).not.toContain(n);
 };
 it.each([
  ['the latest row',escalated],
  ['an earlier row',escalated+logged('issue:7','defer')],
 ])('AC-1: a rewrite after an escalation files its own issue (recorded by %s)',async(_,log)=>{
  const {gh,rows}=await apply(rewrite(),[marked(20,'old-run')],log);
  expect(gh.createIssue).toHaveBeenCalledTimes(1);
  const [title,body,labels]=gh.createIssue.mock.calls[0];
  expect(title).toBe('Rewritten title');expect(body).toContain('Rewritten body');expect(body.endsWith('<!-- panelator-finding:new-run:issue:7 -->')).toBe(true);expect(labels).toContain('class:bug');
  expect(gh.closeIssue).toHaveBeenCalledWith(7,expect.stringMatching(/^Superseded by #42:/));
  expect(rows.at(-1)).toMatchObject({ref:'issue:7',outcome:'rewrite',issue:42});
  untouched(gh,20);
 });
 it('AC-2: the block and the re-point follow the new issue',async()=>{
  const {gh,rows}=await apply(rewrite({...rewritten,blocked_by:[94]}),[marked(20,'old-run'),bot(140,['blocked'])],escalated,x=>{
   x.gh.listIssues.mockResolvedValue([dep(94,'open'),dep(7,'open')]);
   x.gh.listComments.mockImplementation((async(n:number)=>n===140?[botComment('<!-- panelator-blocked-by:7 -->')]:[]) as never);
  });
  expect(gh.createIssue.mock.calls[0]?.[2]).toContain('blocked');
  expect(gh.comment).toHaveBeenCalledWith(42,'Blocked until #94 are done.\n\n<!-- panelator-blocked-by:94 -->');
  expect(gh.comment).toHaveBeenCalledWith(140,'Blocked until #42 are done (#7 was superseded by #42).\n\n<!-- panelator-blocked-by:42 -->');
  expect(rows.at(-1)!.blocked_by).toEqual([94]);
  untouched(gh,20);
 });
 it('AC-3: a second escalation files its own question',async()=>{
  const {gh,rows}=await apply({ref:'issue:7',outcome:'escalate',reason:'flaw',issue:rewritten,question:q},[marked(20,'old-run')],escalated);
  expect(gh.createIssue).toHaveBeenCalledTimes(1);
  const body=gh.createIssue.mock.calls[0][1];
  expect(body.startsWith('Possible design flaw')).toBe(true);expect(body).toContain(q.question);
  expect(rows.at(-1)).toMatchObject({ref:'issue:7',outcome:'escalate',issue:42});
  untouched(gh,20);
 });
 const crashed:[string,string,Decision][]=[
  ['file','1',{ref:'1',outcome:'file',reason:'r',issue}],
  ['escalate','1',{ref:'1',outcome:'escalate',reason:'r',issue,question:q}],
  ['escalate','issue:7',{ref:'issue:7',outcome:'escalate',reason:'r',issue,question:q}],
  ['rewrite','issue:7',rewrite()],
 ];
 describe.each(crashed)('AC-4: a crashed %s of %s files nothing twice',(_,ref,decision)=>{
  // A record's ref is decided again only after a failed row.
  const own=(n?:number)=>logged(ref,'file',{failed:true,...(n===undefined?{}:{issue:n})});
  it.each([
   ['an empty log',''],
   ['other refs\' rows, one naming the issue',logged('2','file',{issue:9})+logged('issue:8','escalate',{issue:20})],
   ['its own rows naming no issue',own()],
   ['its own rows naming another issue',own(19)],
  ])('with %s',async(_case,log)=>{
   const {gh,rows}=await apply(decision,[marked(9,'crashed-run',ref)],log);
   expect(gh.createIssue).not.toHaveBeenCalled();expect(rows.at(-1)).toMatchObject({ref,issue:9});
  });
 });
 it.each([
  ['after',[marked(20,'old-run'),marked(41,'crashed-run')]],
  ['before',[marked(41,'crashed-run'),marked(20,'old-run')]],
 ])('AC-5: the unrecorded issue is taken over when listed %s the recorded one',async(_,open)=>{
  const {gh,rows}=await apply(rewrite(),open,escalated);
  expect(gh.createIssue).not.toHaveBeenCalled();
  expect(gh.closeIssue).toHaveBeenCalledWith(7,expect.stringMatching(/^Superseded by #41:/));
  expect(rows.at(-1)).toMatchObject({ref:'issue:7',outcome:'rewrite',issue:41});
 });
});

// Spec 545: a retry that waits for open issues.
describe('545: a retry may wait for issues',()=>{
 const aband=(n:number,labels:string[]=['validated','class:product','abandoned'],comments:unknown[]=[])=>({ref:`issue:${n}`,issue:{number:n,title:'Old',body:'old',labels},comments,ledgers:[],retries:0}) as never;
 const retry=(blocked_by?:number[],n=907):Decision=>({ref:`issue:${n}`,outcome:'retry',reason:'wait',...(blocked_by?{blocked_by}:{})});
 const go=async(x:Awaited<ReturnType<typeof setup>>,a:unknown,dec:Decision,prior='')=>{
  if(prior)await appendFile(x.paths.findingsTriage,prior);
  await applyFilerResult(x.d,'run',{...x.input,records:[],abandoned:[a as never]},{summary:'s',decisions:[dec]});
  return readJsonLines<TriageEntry>(x.paths.findingsTriage);
 };
 const live='Blocked until #1627, #1644 are done.\n\n<!-- panelator-blocked-by:1627,1644 -->';
 it('AC-1: a defer with a top-level blocked_by is rejected with no GitHub call',async()=>{
  const x=await setup();
  await expect(applyFilerResult(x.d,'run',{...x.input,records:[],abandoned:[aband(907)]},{summary:'s',decisions:[{...retry([1]),outcome:'defer'}]})).rejects.toThrow('a retry alone may wait for issues: issue:907');
  for(const f of [x.gh.comment,x.gh.addLabels,x.gh.removeLabel,x.gh.listIssues])expect(f).not.toHaveBeenCalled();
 });
 it('AC-2: blocks before it comments and drops abandoned, in that order',async()=>{
  const x=await setup();x.gh.listIssues.mockResolvedValue([dep(1627,'open'),dep(1644,'open')]);
  const order:string[]=[];
  (x.gh.comment as any).mockImplementation(async(_n:number,b:string)=>{order.push(b.startsWith('Retry')?'retry-comment':'marker');return {id:1};});
  x.gh.addLabels.mockImplementation(async()=>{order.push('addLabels');});(x.gh.removeLabel as any).mockImplementation(async(_n:number,l:string)=>{order.push(`remove:${l}`);});
  const rows=await go(x,aband(907),retry([1644,1627]));
  expect(order).toEqual(['marker','addLabels','retry-comment','remove:abandoned']);
  expect(x.gh.listIssues).toHaveBeenCalledTimes(1);
  expect(calls(x.gh.comment)[0]).toEqual([907,live]);expect(calls(x.gh.addLabels)[0]).toEqual([907,['blocked']]);
  expect(calls(x.gh.comment)[1][1]).toContain('Retry: wait');
  expect(rows[0]).toMatchObject({outcome:'retry',issue:907,blocked_by:[1627,1644]});
 });
 it('AC-2: a dropped number is noted, the own number is dropped, and all dropped retries as today',async()=>{
  const x=await setup();x.gh.listIssues.mockResolvedValue([dep(1627,'closed'),dep(907,'open')]);
  const rows=await go(x,aband(907),retry([1627,907]));
  expect(rows[0].blocked_by).toBeUndefined();expect(rows[0].reason).toContain('(blocked_by #1627 is done)');expect(rows[0].reason).toContain('(blocked_by #907 is this issue)');
  expect(x.gh.addLabels).not.toHaveBeenCalled();expect(calls(x.gh.comment)).toHaveLength(1);expect(calls(x.gh.removeLabel)).toEqual([[907,'abandoned']]);
 });
 it('AC-3: a live marker is reused; the label is added when missing',async()=>{
  const x=await setup();x.gh.listIssues.mockResolvedValue([dep(1627,'open'),dep(1644,'open')]);
  const rows=await go(x,aband(907,['abandoned'],[botComment(live)]),retry([1627,1644]));
  expect(calls(x.gh.comment)).toHaveLength(1);expect(calls(x.gh.addLabels)).toEqual([[907,['blocked']]]);expect(rows[0].blocked_by).toEqual([1627,1644]);
  const y=await setup();y.gh.listIssues.mockResolvedValue([dep(1627,'open'),dep(1644,'open')]);
  await go(y,aband(907,['abandoned','blocked'],[botComment(live)]),retry([1627,1644]));
  expect(calls(y.gh.comment)).toHaveLength(1);expect(y.gh.addLabels).not.toHaveBeenCalled();
 });
 it('AC-3: a live marker with nothing kept is retired',async()=>{
  const x=await setup();
  const rows=await go(x,aband(907,['abandoned','blocked'],[botComment(live)]),retry());
  expect(calls(x.gh.comment)[0][1]).toBe('Unblocked: nothing is left to wait for (the retry waits for nothing).\n\n<!-- panelator-unblocked-by:1627,1644 -->');
  expect(calls(x.gh.removeLabel)).toEqual([[907,'blocked'],[907,'abandoned']]);expect(rows[0].blocked_by).toBeUndefined();
 });
 it('AC-3: a live marker without the label and nothing kept posts the unblock and writes no label',async()=>{
  const x=await setup();
  const rows=await go(x,aband(907,['abandoned'],[botComment(live)]),retry());
  expect(calls(x.gh.comment)[0][1]).toBe('Unblocked: nothing is left to wait for (the retry waits for nothing).\n\n<!-- panelator-unblocked-by:1627,1644 -->');
  expect(calls(x.gh.removeLabel)).toEqual([[907,'abandoned']]);expect(x.gh.addLabels).not.toHaveBeenCalled();expect(rows[0].blocked_by).toBeUndefined();
 });
 it('AC-3: the retry limit gives a defer and writes nothing',async()=>{
  const x=await setup();
  const prior=row('issue:907',{outcome:'retry',at:'2026-09-01T00:00:00Z'})+row('issue:907',{outcome:'retry',at:'2026-09-10T00:00:00Z'});
  const rows=await go(x,aband(907),retry([1627]),prior);
  expect(rows.at(-1)).toMatchObject({outcome:'defer',reason:'retry limit of two exhausted'});
  for(const f of [x.gh.comment,x.gh.addLabels,x.gh.removeLabel,x.gh.listIssues])expect(f).not.toHaveBeenCalled();
 });
 it('AC-3: a hand-set blocked stays on a plain retry and a retry with blocked_by',async()=>{
  for(const dec of [retry(),retry([1627,1644])]) {
   const x=await setup();x.gh.listIssues.mockResolvedValue([dep(1627,'open'),dep(1644,'open')]);
   const rows=await go(x,aband(907,['abandoned','blocked']),dec);
   expect(calls(x.gh.removeLabel)).toEqual([[907,'abandoned']]);expect(x.gh.addLabels).not.toHaveBeenCalled();
   expect(calls(x.gh.comment)).toHaveLength(1);expect(calls(x.gh.comment)[0][1]).toContain('Retry: wait');
   expect(rows[0].blocked_by).toBeUndefined();
   if(dec.blocked_by)expect(rows[0].reason).toContain(' (blocked_by #1627, #1644 not applied: blocked is held by hand)');
  }
 });
 it('AC-7: a waiting issue is not offered; a re-abandoned one is after seven days',async()=>{
  const x=await setup();x.gh.listIssues.mockResolvedValue([dep(1627,'open')]);
  await go(x,aband(907),retry([1627]));
  x.gh.listOpenIssuesByLabel.mockResolvedValue([]);
  expect((await buildFilerInput(x.d)).abandoned).toEqual([]);
  x.gh.listOpenIssuesByLabel.mockResolvedValue([{...bot(907,['abandoned']),author:'bot'}] as never);
  expect((await buildFilerInput(x.d)).abandoned).toEqual([]);
  const later:FilerDeps={...x.d,now:()=>new Date('2026-11-10T00:00:00Z')};
  expect((await buildFilerInput(later)).abandoned.map(a=>a.ref)).toEqual(['issue:907']);
 });
});
describe('spec 549 AC-2, AC-3: the advisory ledger and no notice per advisory',()=>{
 const sec={ref:'1',outcome:'security' as const,reason:'private',advisory:{title:'Secret',description:'Details',severity:'critical' as const}};
 async function secSetup(where='a.ts:3, b.ts'){
  const s=await setup();s.input.records[0].finding={...finding,where,security:true};return s;
 }
 it('a created advisory writes one row and sends no notice',async()=>{
  const {d,input,gh,notify,paths}=await secSetup();
  await applyFilerResult(d,'run',input,{summary:'s',decisions:[sec]});
  expect(notify).not.toHaveBeenCalled();
  const rows=await readAdvisoryLedger(paths);
  expect(rows).toEqual([{id:'GHSA-private',ref:'1',title:'Secret',severity:'critical',paths:['a.ts','b.ts'],created_at:'2026-10-27T00:00:00.000Z',state:'new',at:'2026-10-27T00:00:00.000Z',by:'filer'}]);
  expect(gh.createDraftSecurityAdvisory).toHaveBeenCalledTimes(1);
 });
 it('an advisory found again by its marker is recorded, and an id already held gets no second row',async()=>{
  const {d,input,gh,notify,paths}=await secSetup();
  gh.findDraftSecurityAdvisory.mockResolvedValue('GHSA-found');
  await applyFilerResult(d,'run',input,{summary:'s',decisions:[sec]});
  expect(gh.createDraftSecurityAdvisory).not.toHaveBeenCalled();expect(notify).not.toHaveBeenCalled();
  expect((await readAdvisoryLedger(paths)).map(r=>r.id)).toEqual(['GHSA-found']);
  // The same id again for another ref: still one line.
  const two=await secSetup();await appendAdvisoryRow(two.paths,{id:'GHSA-private',ref:'9',title:'Old',severity:'low',paths:[],created_at:'2026-10-01T00:00:00Z',state:'duplicate',at:'2026-10-02T00:00:00Z',by:'backfill'});
  await applyFilerResult(two.d,'run',two.input,{summary:'s',decisions:[sec]});
  expect(await readAdvisoryLedger(two.paths)).toMatchObject([{id:'GHSA-private',ref:'9',state:'duplicate'}]);
  expect((await readFile(two.paths.advisoryLedger,'utf8')).trim().split('\n')).toHaveLength(1);
 });
 it('a confidential record applied as security is recorded too',async()=>{
  const {d,input,paths,notify}=await secSetup();
  await applyFilerResult(d,'run',input,{summary:'s',decisions:[{ref:'1',outcome:'file',reason:'v',issue}]});
  expect(notify).not.toHaveBeenCalled();expect(await readAdvisoryLedger(paths)).toHaveLength(1);
 });
 it('a failed advisory writes no row and sends the failure notice as before',async()=>{
  const {d,input,gh,notify,paths}=await secSetup();gh.createDraftSecurityAdvisory.mockRejectedValueOnce(new Error('403 nope'));
  await applyFilerResult(d,'run',input,{summary:'s',decisions:[sec]});
  expect(await readAdvisoryLedger(paths)).toEqual([]);expect(notify).toHaveBeenCalledTimes(1);expect(notify).toHaveBeenCalledWith('advisory failed: 403 nope','1');
 });
 it('a ledger that cannot be written is logged by id and the batch goes on',async()=>{
  const {d,input,paths,notify}=await secSetup();const log=vi.fn();d.log=log;
  await mkdir(paths.advisoryLedger);
  await applyFilerResult(d,'run',input,{summary:'s',decisions:[sec]});
  expect(log).toHaveBeenCalledWith({kind:'advisory-ledger-unwritten',id:'GHSA-private'});
  const t=await readJsonLines<TriageEntry>(paths.findingsTriage);expect(t[0]).toMatchObject({outcome:'security',advisory:'GHSA-private'});expect(t[0].failed).toBeUndefined();expect(notify).not.toHaveBeenCalled();
 });
});
it('spec 558 AC-11: a private record is triaged with lane private and its finding.triaged event goes to the lane store alone',async()=>{
 const {d,input,paths}=await setup();
 const lanePaths=statePaths(paths.privateLaneRecords);await ensureStateDirs(lanePaths);
 input.records[0]={ref:'1',finding:{...finding,what:'CONFIDENTIAL-CANARY',security:true},lane:'private'};
 await applyFilerResult(d,'run',input,{summary:'private',decisions:[{ref:'1',outcome:'discard',reason:'CANARY-REASON'}]});
 const rows=await readJsonLines<TriageEntry>(paths.findingsTriage);
 expect(rows).toHaveLength(1);expect(rows[0].lane).toBe('private');
 const kinds=(p:ReturnType<typeof statePaths>)=>{const db=openIndex(p);const r=db.prepare("SELECT payload FROM events WHERE kind = 'finding.triaged'").all() as {payload:string}[];db.close();return r.map(x=>x.payload);};
 expect(kinds(paths)).toEqual([]);
 const priv=kinds(lanePaths);expect(priv).toHaveLength(1);expect(priv[0]).toContain('CANARY-REASON');
});
