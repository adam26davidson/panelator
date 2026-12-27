import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,appendFile,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {readAdvisoryLedger,appendAdvisoryRow,appendAdvisoryRows,appendAdvisoryTransition,readAdvisoryHistory,pathsOfWhere,backfillAdvisories,type AdvisoryRow} from '../src/filer/advisory-ledger.ts';

const row=(id:string,o:Partial<AdvisoryRow>={}):AdvisoryRow=>({id,ref:'1',title:'T '+id,severity:'high',paths:['a.ts'],created_at:'2026-12-01T00:00:00Z',state:'new',at:'2026-12-01T00:00:00Z',by:'filer',...o});
async function setup(){const paths=statePaths(await mkdtemp(join(tmpdir(),'panelator-test-adv-')));await ensureStateDirs(paths);return paths;}
const lines=(rows:unknown[])=>rows.map(r=>JSON.stringify(r)+'\n').join('');

describe('spec 549 AC-1: the ledger',()=>{
 it('a missing file is empty; the current row of an id is its last line',async()=>{
  const paths=await setup();expect(await readAdvisoryLedger(paths)).toEqual([]);
  await writeFile(paths.advisoryLedger,lines([row('A'),row('B'),row('A',{state:'duplicate',at:'2026-12-02T00:00:00Z'})]));
  const cur=await readAdvisoryLedger(paths);expect(cur.map(r=>[r.id,r.state])).toEqual([['A','duplicate'],['B','new']]);
 });
 it('skips a line that does not parse or has no shape, logging its number and no content',async()=>{
  const paths=await setup(),log=vi.fn();
  await writeFile(paths.advisoryLedger,lines([row('A')])+'not json SECRETCONTENT\n'+JSON.stringify({...row('C'),state:'bogus'})+'\n'+JSON.stringify({...row('D'),severity:'urgent'})+'\n'+lines([row('B')]));
  expect((await readAdvisoryLedger(paths,log)).map(r=>r.id)).toEqual(['A','B']);
  const skipped=log.mock.calls.map(c=>c[0]).filter(r=>r.kind==='advisory-ledger-line-skipped');
  expect(skipped.map(r=>r.line)).toEqual([2,3,4]);expect(JSON.stringify(skipped)).not.toContain('SECRET');
 });
 it('a later invalid line does not hide the last valid row',async()=>{
  const paths=await setup();await writeFile(paths.advisoryLedger,lines([row('A'),row('A',{state:'ended'})])+'{broken\n');
  expect((await readAdvisoryLedger(paths))[0]!.state).toBe('ended');
 });
 it('propagates a read failure other than a missing file',async()=>{
  const paths=await setup();await mkdir(paths.advisoryLedger);
  await expect(readAdvisoryLedger(paths)).rejects.toThrow();
 });
 it('takes the paths of where',()=>{
  expect(pathsOfWhere('a.ts:12, b/c.rs:3-9; a.ts ;; ,d.ts')).toEqual(['a.ts','b/c.rs','d.ts']);
  expect(pathsOfWhere('')).toEqual([]);expect(pathsOfWhere(undefined)).toEqual([]);
 });
 it('appends a row only when the id has none, even for overlapping writers',async()=>{
  const paths=await setup();
  const res=await Promise.all([appendAdvisoryRow(paths,row('A')),appendAdvisoryRow(paths,row('A',{by:'backfill'})),appendAdvisoryRow(paths,row('B'))]);
  expect(res.filter(Boolean)).toHaveLength(2);
  expect((await readFile(paths.advisoryLedger,'utf8')).trim().split('\n')).toHaveLength(2);
  expect(await appendAdvisoryRows(paths,[])).toEqual([]);
 });
});

describe('spec 549 AC-4: the backfill',()=>{
 const draft=(i:number,o:Record<string,unknown>={})=>({ghsa_id:'GHSA-'+i,summary:'S'+i,severity:'medium',description:'d',created_at:'2026-11-01T00:00:00Z',...o});
 it('adds 38 rows once and none the second time',async()=>{
  const paths=await setup(),list=Array.from({length:38},(_,i)=>draft(i)),gh={listDraftSecurityAdvisories:vi.fn(async()=>list)};
  const d={paths,gh,now:()=>new Date('2026-12-27T09:00:00Z')};
  const a=await backfillAdvisories(d);expect(a.added).toBe(38);expect(a.drafts?.size).toBe(38);
  const rows=await readAdvisoryLedger(paths);expect(rows).toHaveLength(38);
  expect(rows[0]).toMatchObject({by:'backfill',state:'new',ref:null,paths:[],severity:'medium',created_at:'2026-11-01T00:00:00Z',at:'2026-12-27T09:00:00.000Z'});
  expect((await backfillAdvisories(d)).added).toBe(0);expect((await readFile(paths.advisoryLedger,'utf8')).trim().split('\n')).toHaveLength(38);
 });
 it('takes ref and paths from the triage row, then the marker and the queue, then nothing; an odd severity reads high; a repeated id once',async()=>{
  const paths=await setup();
  await writeFile(paths.findingsQueue,lines([{finding:{what:'w',where:'q.ts:4'}},{finding:{what:'x',where:'r.ts, s.ts'}}]));
  await writeFile(paths.findingsTriage,lines([{ref:'2',outcome:'security',reason:'r',run_id:'x',at:'2026-11-01T00:00:00Z',advisory:'GHSA-1',finding:{what:'x',where:'t.ts:1'}},{ref:'9',outcome:'security',reason:'r',run_id:'x',at:'2026-11-01T00:00:00Z',advisory:'GHSA-1',finding:{what:'x',where:'last.ts'}}]));
  const gh={listDraftSecurityAdvisories:vi.fn(async()=>[
   draft(1),draft(1),
   draft(2,{description:'x <!-- panelator-security-finding:1 -->',severity:'urgent'}),
   draft(3,{description:'<!-- panelator-security-finding:77 -->',created_at:null}),
  ])};
  await backfillAdvisories({paths,gh,now:()=>new Date('2026-12-27T09:00:00Z')});
  const rows=await readAdvisoryLedger(paths);expect(rows.map(r=>[r.id,r.ref,r.paths,r.severity])).toEqual([['GHSA-1','9',['last.ts'],'medium'],['GHSA-2','1',['q.ts'],'high'],['GHSA-3','77',[],'medium']]);
  expect(rows[2]!.created_at).toBe('2026-12-27T09:00:00.000Z');
 });
 it('a failed listing logs the status alone, adds nothing and reports no drafts',async()=>{
  const paths=await setup(),log=vi.fn(),gh={listDraftSecurityAdvisories:vi.fn(async()=>{throw Object.assign(new Error('TOKEN leaked text'),{status:502});})};
  const r=await backfillAdvisories({paths,gh,now:()=>new Date(),log});
  expect(r).toEqual({drafts:null,added:0});expect(log).toHaveBeenCalledWith({kind:'advisory-backfill-failed',status:502});
  expect(await readAdvisoryLedger(paths)).toEqual([]);
 });
});

describe('spec 552 AC-8: the rows of the check',()=>{
 it('reads by disclosure-check and each optional field, and skips a wrong type',async()=>{
  const paths=await setup(),log=vi.fn();
  await writeFile(paths.advisoryLedger,lines([row('A',{by:'disclosure-check',state:'duplicate',duplicate_of:'B'}),row('C',{by:'disclosure-check',state:'public',issue:7}),row('D',{by:'disclosure-check',state:'waiting',proposed_fix:'do it'})])
   +[{duplicate_of:''},{duplicate_of:3},{issue:0},{issue:'7'},{issue:1.5},{proposed_fix:4}].map((o,i)=>JSON.stringify({...row('X'+i),...o})+'\n').join(''));
  expect((await readAdvisoryLedger(paths,log)).map(r=>r.id)).toEqual(['A','C','D']);
  expect(log.mock.calls.filter(c=>c[0].kind==='advisory-ledger-line-skipped')).toHaveLength(6);
 });
 it('history keeps every valid line; a transition is written only from a current new row',async()=>{
  const paths=await setup();await writeFile(paths.advisoryLedger,lines([row('A'),row('B')]));
  expect(await appendAdvisoryTransition(paths,row('A',{state:'waiting',by:'disclosure-check',proposed_fix:'x'}))).toBe(true);
  expect(await appendAdvisoryTransition(paths,row('A',{state:'public',by:'disclosure-check',issue:3}))).toBe(false);
  expect(await appendAdvisoryTransition(paths,row('Z',{state:'waiting',by:'disclosure-check'}))).toBe(false);
  expect((await readAdvisoryHistory(paths)).map(r=>[r.id,r.state])).toEqual([['A','new'],['B','new'],['A','waiting']]);
  expect((await readAdvisoryLedger(paths)).map(r=>[r.id,r.state])).toEqual([['A','waiting'],['B','new']]);
 });
 it('spec 555 AC-1: a fix-follow row with pr, merged_at and end is read; a wrong type is skipped; a transition runs from the given states',async()=>{
  const paths=await setup(),log=vi.fn();
  await writeFile(paths.advisoryLedger,lines([row('A',{state:'public',issue:3}),row('B',{state:'public',issue:4})])+JSON.stringify({...row('C'),pr:'7'})+'\n'+JSON.stringify({...row('D'),end:'gone'})+'\n'+JSON.stringify({...row('E'),merged_at:'x'})+'\n');
  expect((await readAdvisoryLedger(paths,log)).map(r=>r.id)).toEqual(['A','B']);expect(log).toHaveBeenCalledTimes(3);
  expect(await appendAdvisoryTransition(paths,row('A',{state:'merged',by:'fix-follow',pr:9,merged_at:'2026-12-02T00:00:00Z'}))).toBe(false);
  expect(await appendAdvisoryTransition(paths,row('A',{state:'merged',by:'fix-follow',pr:9,merged_at:'2026-12-02T00:00:00Z'}),log,['public'])).toBe(true);
  expect(await appendAdvisoryTransition(paths,row('A',{state:'ended',by:'fix-follow',pr:9,end:'published'}),log,['public'])).toBe(false);
  expect(await appendAdvisoryTransition(paths,row('A',{state:'ended',by:'fix-follow',pr:9,end:'published'}),log,['merged'])).toBe(true);
  expect((await readAdvisoryLedger(paths)).find(r=>r.id==='A')).toMatchObject({state:'ended',end:'published',pr:9});
 });
});
