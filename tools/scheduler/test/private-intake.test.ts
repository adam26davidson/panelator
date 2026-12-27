import {mkdtempSync} from 'node:fs';
import {appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {ensureStateDirs, statePaths} from '../src/state/paths.ts';
import {readAdvisoryLedger, type AdvisoryRow} from '../src/filer/advisory-ledger.ts';
import {listClaims} from '../src/state/claims.ts';

const h=vi.hoisted(()=>({ready:true,push:{pushed:true} as {pushed:boolean;reason?:string},order:[] as string[]}));
vi.mock('../src/lanes/private.ts',async(orig)=>({...(await orig<typeof import('../src/lanes/private.ts')>()),laneReady:async()=>h.ready,pushMain:async()=>{h.order.push('push');return h.push;}}));
const {privateIntake,privateMarker}=await import('../src/lanes/intake.ts');

const row=(id:string,severity:AdvisoryRow['severity'],created_at:string,over:Partial<AdvisoryRow>={}):AdvisoryRow=>({id,ref:null,title:`T ${id}`,severity,paths:['a/b.ts'],created_at,state:'waiting',at:created_at,by:'disclosure-check',proposed_fix:'fix it',...over});

async function world(rows:AdvisoryRow[]) {
 const paths=statePaths(mkdtempSync(join(tmpdir(),'panelator-test-intake-')));
 const lanePaths=statePaths(mkdtempSync(join(tmpdir(),'panelator-test-intake-lane-')));
 await ensureStateDirs(paths);await ensureStateDirs(lanePaths);
 await appendFile(paths.advisoryLedger,rows.map(r=>JSON.stringify(r)+'\n').join(''));
 const issues:{number:number;author:string;body:string;labels:string[]}[]=[];
 let failAfterCreate=false;
 const gh={
  listOpenIssues:async()=>{h.order.push('list');return issues as never;},
  createIssue:async(title:string,body:string,labels:string[])=>{h.order.push('create');const n=issues.length+3;issues.push({number:n,author:'bot',body,labels});if(failAfterCreate){failAfterCreate=false;throw new Error('timeout');}return n;},
  ensureLabel:async()=>{},addLabels:async()=>{},setIssueBody:async(n:number,b:string)=>{issues.find(i=>i.number===n)!.body=b;},
  issueLabels:async(n:number)=>issues.find(i=>i.number===n)!.labels,isIssueOpen:async()=>true,
 };
 const ctx={paths,lanePaths,lane:{} as never,gh:gh as never,botLogin:'bot',cfg:{labels:{}} as never,now:()=>new Date('2026-12-28T00:00:00Z'),ensureWorktree:async(n:number)=>({path:`/wt/${n}`})};
 return {ctx,paths,lanePaths,issues,failNext:()=>{failAfterCreate=true;}};
}
beforeEach(()=>{h.ready=true;h.push={pushed:true};h.order=[];});

describe('spec 558 AC-1: intake',()=>{
 const four=()=>[row('H-new','high','2026-12-20T00:00:00Z'),row('C','critical','2026-12-21T00:00:00Z'),row('H-old','high','2026-12-10T00:00:00Z'),row('C-ab','critical','2026-12-01T00:00:00Z',{reason:'abandoned: x',private_issue:2})];
 it('takes the most severe, oldest takeable row, pushes first, and files once',async()=>{
  const w=await world(four());
  expect(await privateIntake(w.ctx)).toEqual({taken:'C'});
  expect(h.order.indexOf('push')).toBeLessThan(h.order.indexOf('create'));
  expect(w.issues[0]!.body).toContain(privateMarker('C'));
  const cur=(await readAdvisoryLedger(w.paths)).find(r=>r.id==='C')!;
  expect(cur).toMatchObject({state:'private',by:'private-chain',private_issue:3});
  expect((await listClaims(w.lanePaths)).map(c=>c.issue)).toEqual([3]);
  expect(await privateIntake(w.ctx)).toEqual({taken:null});
  expect(w.issues).toHaveLength(1);
 });
 it('finds the issue by its marker after a failed call and files no second one',async()=>{
  const w=await world(four());w.failNext();
  await expect(privateIntake(w.ctx)).rejects.toThrow('timeout');
  expect(await privateIntake(w.ctx)).toEqual({taken:'C'});
  expect(w.issues).toHaveLength(1);
 });
 it('does nothing when the lane is not ready or pushMain refuses',async()=>{
  const w=await world(four());
  h.ready=false;expect(await privateIntake(w.ctx)).toEqual({taken:null});
  h.ready=true;h.push={pushed:false,reason:'no'};expect(await privateIntake(w.ctx)).toEqual({taken:null});
  expect(w.issues).toHaveLength(0);
 });
 it('retries an abandoned row whose issue is open without the abandoned label, before every other row, dropping the Spec line',async()=>{
  const w=await world(four());
  w.issues.push({number:2,author:'bot',body:'Spec: specs/1-x/spec.md\ntext',labels:[]});
  expect(await privateIntake(w.ctx)).toEqual({taken:'C-ab'});
  expect(w.issues[0]!.body).toBe('text');
  const [c]=await listClaims(w.lanePaths);
  expect(c).toMatchObject({issue:2});expect(c!.state.prMerged).toBe(false);
 });
});
