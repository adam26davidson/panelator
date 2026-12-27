import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {appendAdvisoryRow,readAdvisoryLedger,type AdvisoryRow} from '../src/filer/advisory-ledger.ts';
import {advisoryNotice,renderNotice,listedRows,ADVISORY_NOTICE_HOUR_UTC,STATE_ENTRIES} from '../src/filer/advisory-notice.ts';
import {MESSAGE_MAX} from '../src/notify/telegram.ts';
import type {Notification} from '../src/notify/types.ts';

const row=(id:string,o:Partial<AdvisoryRow>={}):AdvisoryRow=>({id,ref:'1',title:'Title '+id,severity:'high',paths:['a.ts'],created_at:'2026-12-01T00:00:00Z',state:'new',at:'2026-12-01T00:00:00Z',by:'filer',...o});
async function world(opts:{drafts?:string[]|Error;rows?:AdvisoryRow[]}={}){
 const paths=statePaths(await mkdtemp(join(tmpdir(),'panelator-test-notice-')));await ensureStateDirs(paths);
 for(const r of opts.rows??[])await appendAdvisoryRow(paths,r);
 let at=new Date('2026-12-27T09:05:00Z');const sent:Notification[]=[],log=vi.fn();
 const state={drafts:opts.drafts as string[]|Error|undefined,fail:false,list:vi.fn()};
 const gh={listDraftSecurityAdvisories:vi.fn(async()=>{
  if(state.drafts instanceof Error)throw state.drafts;
  return (state.drafts??(opts.rows??[]).map(r=>r.id)).map(id=>({ghsa_id:id,summary:'S',severity:'low',description:'',created_at:'2026-12-01T00:00:00Z'}));
 })};
 const notifier={notify:vi.fn(async(n:Notification)=>{if(state.fail)throw new Error('telegram down');sent.push(n);return {channel:'telegram' as const};})};
 const run=()=>advisoryNotice({paths,gh,notifier,now:()=>at,log});
 return {paths,gh,notifier,sent,log,state,run,setNow:(s:string)=>{at=new Date(s);}};
}

describe('spec 549 AC-5: when the notice is due',()=>{
 it('runs from 09:00 UTC, once a UTC day, and not before',async()=>{
  const w=await world({rows:[row('A')]});
  w.setNow('2026-12-27T08:59:00Z');await w.run();expect(w.gh.listDraftSecurityAdvisories).not.toHaveBeenCalled();expect(w.sent).toHaveLength(0);
  w.setNow('2026-12-27T09:00:00Z');await w.run();expect(w.sent).toHaveLength(1);expect(ADVISORY_NOTICE_HOUR_UTC).toBe(9);
  w.setNow('2026-12-27T15:00:00Z');w.gh.listDraftSecurityAdvisories.mockClear();await w.run();expect(w.sent).toHaveLength(1);expect(w.gh.listDraftSecurityAdvisories).not.toHaveBeenCalled();
  w.setNow('2026-12-28T09:00:00Z');await w.run();expect(w.sent).toHaveLength(2);
  expect(JSON.parse(await readFile(w.paths.advisoryNotice,'utf8'))).toEqual({day:'2026-12-28',sent_at:'2026-12-28T09:00:00.000Z',states:{A:'new'}});
 });
 it('a day with nothing listed sends nothing, is done, and keeps the last notice time and states',async()=>{
  const w=await world({rows:[row('A',{state:'ended'})]});
  await writeFile(w.paths.advisoryNotice,JSON.stringify({day:'2026-12-26',sent_at:'2026-12-26T09:00:00.000Z',states:{A:'ended'}}));
  await w.run();expect(w.sent).toHaveLength(0);
  expect(JSON.parse(await readFile(w.paths.advisoryNotice,'utf8'))).toEqual({day:'2026-12-27',sent_at:'2026-12-26T09:00:00.000Z',states:{A:'ended'}});
  w.gh.listDraftSecurityAdvisories.mockClear();await w.run();expect(w.gh.listDraftSecurityAdvisories).not.toHaveBeenCalled();
 });
});

describe('spec 549 AC-6: what the notice says',()=>{
 it('38 new rows: first line, one group, within the limit; the next day 0 changed and no marker',async()=>{
  const rows=Array.from({length:38},(_,i)=>row('GHSA-'+String(i).padStart(2,'0'),{title:'T'.repeat(300),paths:['a','b','c','d','e']}));
  const w=await world({rows});await w.run();
  const t=w.sent[0]!.text;
  expect(t.split('\n')[0]).toBe('Security advisories: 38 listed, 38 changed since the first notice.');
  expect(t.length).toBeLessThanOrEqual(MESSAGE_MAX);expect(t).toContain('new, not yet judged (38)');expect(t).toContain(STATE_ENTRIES.new!.next);
  expect(t).toMatch(/\.\.\. and \d+ more advisories; the full list is the ledger findings\/advisories\.jsonl in the scheduler's state directory\.$/);
  expect(t).toContain('| paths: a, b, c +2 more (changed)');expect(t).not.toContain('T'.repeat(101));
  w.setNow('2026-12-28T09:00:00Z');await w.run();
  const u=w.sent[1]!.text;expect(u.split('\n')[0]).toBe('Security advisories: 38 listed, 0 changed since 2026-12-27.');expect(u).not.toContain('(changed)');
  expect(JSON.parse(await readFile(w.paths.advisoryNotice,'utf8')).states).toHaveProperty('GHSA-37','new');
 });
 it('orders by severity then oldest, marks a missing draft only after a good listing, and says none stated',()=>{
  const rows=[row('L',{severity:'low'}),row('N2',{created_at:'2026-12-02T00:00:00Z',paths:[]}),row('N1',{created_at:'2026-12-01T00:00:00Z'}),row('C',{severity:'critical',created_at:'2026-12-09T00:00:00Z'})];
  const t=renderNotice(listedRows(rows,null,new Set(['L','N1','C'])),null);
  const ids=t.split('\n').filter(l=>l.startsWith('- ')).map(l=>l.split(' ')[1]);expect(ids).toEqual(['C','N1','N2','L']);
  expect(t).toContain('- N2 [high] Title N2 | paths: none stated (changed) (no longer a draft on GitHub)');
  expect(renderNotice(listedRows(rows,null,null),null)).not.toContain('no longer a draft');
 });
 it('groups by state in the table order, a state with no entry is named and listed only when changed',()=>{
  const rows=[row('P',{state:'public'}),row('D',{state:'private'}),row('N')];
  const last={day:'2026-12-26',sent_at:'2026-12-26T09:00:00Z',states:{P:'public',D:'new',N:'new'}};
  const listed=listedRows(rows,last,null);expect(listed.map(l=>l.row.id).sort()).toEqual(['D','N']);
  const t=renderNotice(listed,last);expect(t.indexOf('new, not yet judged (1)')).toBeLessThan(t.indexOf('private (1)'));expect(t).toContain('Next step: not defined yet');
  expect(t.split('\n')[0]).toBe('Security advisories: 2 listed, 1 changed since 2026-12-26.');
 });
 it('spec 552 AC-11: the four entries, the suffixes after the paths and the daily listing of waiting',()=>{
  const rows=[row('W',{state:'waiting',proposed_fix:'Line one\n  and two '+'x'.repeat(200)}),row('P',{state:'public',issue:77}),row('D',{state:'duplicate',duplicate_of:'GHSA-old'}),row('N')];
  const last={day:'2026-12-26',sent_at:'2026-12-26T09:00:00Z',states:{W:'waiting',P:'public',D:'duplicate',N:'new'}};
  const listed=listedRows(rows,last,null);expect(listed.map(l=>l.row.id).sort()).toEqual(['N','W']);
  const t=renderNotice(listedRows(rows,null,new Set(['W'])),null);
  for(const k of ['new','duplicate','public','waiting'] as const){expect(t).toContain(STATE_ENTRIES[k]!.words);expect(t).toContain(STATE_ENTRIES[k]!.next);}
  expect(t).toContain('- P [high] Title P | paths: a.ts | issue #77 (changed)');
  expect(t).toContain('- D [high] Title D | paths: a.ts | duplicate of GHSA-old (changed) (no longer a draft on GitHub)');
  const w=t.split('\n').find(l=>l.startsWith('- W'))!;expect(w).toMatch(/\| paths: a\.ts \| fix: Line one and two x+ \(changed\)$/);
  expect(w.split(' | fix: ')[1]!.replace(' (changed)','').length).toBe(120);
  expect(STATE_ENTRIES.waiting!.waits).toBe(true);expect(STATE_ENTRIES.public!.waits).toBe(false);expect(STATE_ENTRIES.duplicate!.waits).toBe(false);
 });
 it('counts UTF-16 units, cutting whole lines, even with astral characters',()=>{
  const rows=Array.from({length:60},(_,i)=>row('G'+i,{title:'😀'.repeat(100),paths:['ü/'.repeat(50)]}));
  const t=renderNotice(listedRows(rows,null,null),null);expect(t.length).toBeLessThanOrEqual(MESSAGE_MAX-200);expect(t).toMatch(/and \d+ more advisories/);
  expect(t.split('\n').filter(l=>l.startsWith('- ')).every(l=>l.includes('| paths:'))).toBe(true);
 });
});

describe('spec 549 AC-7, AC-8: identity, privacy and failure',()=>{
 it('sends under the one identity with a count-only record text',async()=>{
  const w=await world({rows:[row('GHSA-SECRET',{title:'private title'}),row('B')]});await w.run();
  expect(w.sent[0]).toMatchObject({issue:0,gate:'security',label:'security-advisories',record_text:'Security advisory notice: 2 advisories listed.'});
  expect(w.sent[0]!.record_text).not.toContain('SECRET');
 });
 it('a throwing notifier writes no state and the step runs again; a failed listing still reports the ledger',async()=>{
  const w=await world({rows:[row('A')],drafts:new Error('boom')});w.state.fail=true;await w.run();
  expect(w.log.mock.calls.map(c=>c[0].kind)).toContain('advisory-notice-failed');expect(existsSync(w.paths.advisoryNotice)).toBe(false);
  w.state.fail=false;w.setNow('2026-12-27T09:10:00Z');await w.run();expect(w.sent).toHaveLength(1);expect(w.log.mock.calls.map(c=>c[0].kind)).toContain('advisory-backfill-failed');
  expect(w.sent[0]!.text).not.toContain('no longer a draft');
 });
 it('an unreadable ledger sends nothing, logs, and does not throw',async()=>{
  const w=await world();await mkdir(w.paths.advisoryLedger);
  await expect(w.run()).resolves.toBeUndefined();expect(w.sent).toHaveLength(0);expect(existsSync(w.paths.advisoryNotice)).toBe(false);
  expect(w.log.mock.calls.map(c=>c[0].kind)).toContain('advisory-notice-failed');
 });
 it('backfills the draft advisories before it reports',async()=>{
  const w=await world({drafts:['X','Y']});await w.run();
  expect((await readAdvisoryLedger(w.paths)).map(r=>r.id)).toEqual(['X','Y']);expect(w.sent[0]!.text.split('\n')[0]).toContain('2 listed');
 });

describe('spec 555 AC-5, AC-12: late rows, merged and ended entries, bounded and waiting sentences',()=>{
 const text=(w:Awaited<ReturnType<typeof world>>)=>w.sent[w.sent.length-1]!.text;
 it('lists an unchanged late public row daily with the late marker before (changed)',async()=>{
  const w=await world({rows:[row('A',{state:'public',issue:7,at:'2026-12-20T00:00:00Z'})]});
  await w.run();expect(text(w)).toContain('| issue #7 (late by 4 days) (changed)');
  w.setNow('2026-12-28T09:05:00Z');await w.run();
  expect(w.sent).toHaveLength(2);expect(text(w)).toContain('| issue #7 (late by 5 days)');expect(text(w)).not.toContain('(changed)');
 });
 it('a merged row is listed every day, changed once, and never late; an ended row once with its suffix',async()=>{
  const w=await world({rows:[row('A',{state:'public',issue:7,at:'2026-12-20T00:00:00Z'})]});
  await w.run();
  const {appendFile}=await import('node:fs/promises');
  await appendFile(w.paths.advisoryLedger,JSON.stringify(row('A',{state:'merged',issue:7,pr:9,merged_at:'2026-12-26T00:00:00Z',by:'fix-follow',at:'2026-12-26T01:00:00Z'}))+'\n');
  w.setNow('2026-12-28T09:05:00Z');await w.run();expect(text(w)).toContain('merged, its fix is on the public main (1)');expect(text(w)).toContain('| pr #9 (changed)');expect(text(w)).not.toContain('late by');
  w.setNow('2026-12-29T09:05:00Z');await w.run();expect(text(w)).toContain('| pr #9');expect(text(w)).not.toContain('(changed)');
  await appendFile(w.paths.advisoryLedger,JSON.stringify(row('A',{state:'ended',end:'published',pr:9,by:'fix-follow',at:'2026-12-29T10:00:00Z'}))+'\n');
  w.setNow('2026-12-30T09:05:00Z');await w.run();expect(text(w)).toContain('| published after pr #9 (changed)');
  w.setNow('2026-12-31T09:05:00Z');await w.run();expect(w.sent).toHaveLength(4);
 });
 it('the ended suffixes',()=>{
  const l=(r:AdvisoryRow)=>renderNotice(listedRows([r],null,null),null);
  expect(l(row('A',{state:'ended',end:'closed',pr:3}))).toContain('| closed after pr #3');
  expect(l(row('A',{state:'ended',end:'closed'}))).toContain('| closed, main already holds the fix');
  expect(l(row('A',{state:'ended',end:'outside',pr:3}))).toContain('| ended outside the pipeline');
 });
 it('a bounded public row is listed every day before its target, with the decide sentence; an unbounded one is not',async()=>{
  const ret=(id:string,n:number)=>row(id,{state:'new',reason:`the public issue #${n} was closed without a merged fix`,at:'2026-12-25T00:00:00Z'});
  const pub=(id:string,n:number)=>row(id,{state:'public',issue:n,severity:'low',at:'2026-12-25T00:00:00Z'});
  // A: two returns and a closed third issue (bounded); B: two returns and an open third issue; C: a closed issue, no returns.
  const all=[pub('A',10),ret('A',10),pub('A',11),ret('A',11),pub('A',12),pub('B',20),ret('B',20),pub('B',21),ret('B',21),pub('B',22),pub('C',30)];
  const w=await world({drafts:['A','B','C']});await writeFile(w.paths.advisoryLedger,all.map(r=>JSON.stringify(r)+'\n').join(''));
  const issues:Record<number,'open'|'closed'>={12:'closed',22:'open',30:'closed'};
  const reads:number[]=[];
  Object.assign(w.gh,{
   issue:vi.fn(async(n:number)=>{reads.push(n);return {number:n,author:'bot',state:issues[n]!,labels:[],closedAt:null,pullRequests:[]};}),
   pullRequest:vi.fn(),pullRequestAddedFiles:vi.fn(async()=>[]),fileAtRef:vi.fn(async()=>null),listComments:vi.fn(async()=>[]),listIssues:vi.fn(async()=>[]),
  });
  const run=()=>advisoryNotice({paths:w.paths,gh:w.gh as never,notifier:w.notifier,now:()=>new Date(day),log:w.log,botLogin:'bot'});
  let day='2026-12-27T09:05:00Z';await run();
  day='2026-12-28T09:05:00Z';await run();
  expect(reads.sort()).toEqual([12,12,22,22]);
  const text=()=>w.sent[w.sent.length-1]!.text;
  expect(text()).toContain('please decide how this flaw is fixed. Who: you.');expect(text()).toContain('- A [low]');expect(text()).not.toContain('- B [low]');expect(text()).not.toContain('- C [low]');
  day='2026-12-29T09:05:00Z';await run();expect(text()).toContain('- A [low]');expect(text()).not.toContain('late by');
 });
 it('the waiting sentence appears only while no private line exists',async()=>{
  const w=await world({rows:[row('A',{state:'waiting',issue:undefined})]});
  await w.run();expect(text(w)).toContain('does not run until the private chain takes its first advisory.');
  const {appendFile}=await import('node:fs/promises');
  await appendFile(w.paths.advisoryLedger,JSON.stringify(row('P',{state:'private',issue:undefined}))+'\n');
  w.setNow('2026-12-28T09:05:00Z');await w.run();expect(text(w)).not.toContain('does not run until');
 });
});
});
