import {describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadStageDefinitions} from '../src/stages/definition.ts';
import {privateLaneBlock,withPrivateLaneBlock} from '../src/stages/private-lane.ts';
import {privateNumbers,privateNumbersFailure} from '../src/gates/private-text.ts';
import {appendAdvisoryRow,appendPrivateChainRow,readAdvisoryLedger,isAdvisoryRow,type AdvisoryRow} from '../src/filer/advisory-ledger.ts';
import {statePaths,ensureStateDirs} from '../src/state/paths.ts';
import {renderNotice,listedRows,STATE_ENTRIES} from '../src/filer/advisory-notice.ts';

describe('spec 558 AC-8: prompt fragment',()=>{
 it('is skipped by the stage loader, which still returns the eight stages',()=>{
  expect(Object.keys(loadStageDefinitions('agents/stages')).sort()).toEqual(['design','fix','implement','no-change-check','plan','question-check','review','spec']);
 });
 it('opens the prompt with the advisory id and the required points',()=>{
  const p=withPrivateLaneBlock('STAGE PROMPT','GHSA-aaaa-bbbb-cccc');
  expect(p.startsWith('PRIVATE LANE')).toBe(true);
  expect(p.endsWith('STAGE PROMPT')).toBe(true);
  const b=privateLaneBlock('GHSA-aaaa-bbbb-cccc');
  expect(b).toContain('written <date> for advisory GHSA-aaaa-bbbb-cccc');
  expect(b).toContain('No hardware run exists in the private lane: leave on-rig checks unverified.');
  expect(b).not.toContain('{{');
 });
});
describe('spec 558 AC-9: privateNumbers',()=>{
 const base={added:[],messages:[],numbers:[3,4]};
 it('fails an added line naming the private issue',()=>{
  const f=privateNumbers({...base,added:[{file:'specs/1/spec.md',line:2,text:'Status: written 2026-12-28 for issue #3'}]});
  expect(f).toEqual([{where:'specs/1/spec.md:2',text:'Status: written 2026-12-28 for issue #3'}]);
  expect(privateNumbersFailure('GHSA-x',f)).toContain('Name the advisory GHSA-x instead of the private repository\'s numbers.');
 });
 it('passes unrelated numbers',()=>{
  expect(privateNumbers({...base,added:[{file:'a',line:1,text:'see issue #1273 and PR 30'}]})).toEqual([]);
 });
 it('fails a commit message naming a private pull request, in every form',()=>{
  for(const t of ['Fix (#4)','PR 4','pull request #4','Pull Request 4','issue 3'])
   expect(privateNumbers({...base,messages:[{sha:'abcdef0123456789',text:t}]}).length,t).toBe(1);
 });
});
describe('spec 558 AC-2: ledger rows',()=>{
 const row:AdvisoryRow={id:'GHSA-1',ref:'7',title:'T',severity:'high',paths:['a'],created_at:'2026-12-01T00:00:00Z',state:'waiting',at:'2026-12-02T00:00:00Z',by:'disclosure-check',proposed_fix:'fix it'};
 it('validates by and private_issue',()=>{
  expect(isAdvisoryRow({...row,by:'private-chain',private_issue:4})).toBe(true);
  expect(isAdvisoryRow({...row,by:'private-chain',private_issue:'4'})).toBe(false);
 });
 it('writes private, abandoned and no-change rows with guards',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'panelator-test-'));
  try{
   const paths=statePaths(dir);await ensureStateDirs(paths);
   await appendAdvisoryRow(paths,{...row,state:'new'});
   expect(await appendPrivateChainRow(paths,'GHSA-1',4,{kind:'private'},new Date())).toBe(false);
   const {appendAdvisoryTransition}=await import('../src/filer/advisory-ledger.ts');
   await appendAdvisoryTransition(paths,row,undefined,['new']);
   expect(await appendPrivateChainRow(paths,'GHSA-1',4,{kind:'private'},new Date())).toBe(true);
   expect(await appendPrivateChainRow(paths,'GHSA-1',4,{kind:'private'},new Date())).toBe(false);
   expect(await appendPrivateChainRow(paths,'GHSA-1',4,{kind:'abandoned',reason:'x'.repeat(300)},new Date())).toBe(true);
   const cur=(await readAdvisoryLedger(paths))[0];
   expect(cur.state).toBe('waiting');expect(cur.reason).toBe('abandoned: '+'x'.repeat(200));
   expect(cur.proposed_fix).toBe('fix it');expect(cur.by).toBe('private-chain');expect(cur.private_issue).toBe(4);expect(cur.created_at).toBe(row.created_at);
   expect(await appendPrivateChainRow(paths,'GHSA-1',4,{kind:'no-change',ground:'g'},new Date())).toBe(false);
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
});
describe('spec 558 AC-13: notice',()=>{
 const mk=(o:Partial<AdvisoryRow>):AdvisoryRow=>({id:'GHSA-1',ref:null,title:'T',severity:'high',paths:[],created_at:'2026-12-01T00:00:00Z',state:'waiting',at:'2026-12-02T00:00:00Z',by:'private-chain',proposed_fix:'F',...o});
 it('has the entries',()=>{
  expect(STATE_ENTRIES.private!.words).toBe('private, a private fix chain holds it');
  expect(STATE_ENTRIES.waiting!.words).toBe('waiting, judged exploitable or in doubt');
 });
 it('renders the abandoned and private lines',()=>{
  const rows=[mk({reason:'abandoned: bounds',private_issue:5}),mk({id:'GHSA-2',state:'private',private_issue:6})];
  const t=renderNotice(listedRows(rows,null,null),null);
  expect(t).toContain('A private fix was given up (bounds) and needs your direction');
  expect(t).toContain('| fix: F | private issue adam26davidson/panelator-security#5');
  expect(t).toContain('| private issue adam26davidson/panelator-security#6');
  expect(t).toContain('The private chain specifies, builds, reviews and tests the fix');
 });
});

import {laneDriverDeps,LANE_RECORD_KEYS,inFlightWhat} from '../src/lanes/chain-deps.ts';
import {lanes} from '../src/lanes/lane.ts';
import {Octokit} from 'octokit';
describe('spec 558 AC-3: laneDriverDeps',()=>{
 const paths=statePaths('/s');
 const cfg={repo:'o/r',private_lane:{repo:'o/sec',actions_minutes:1,usd_per_minute:1,funds_request_usd:1}};
 const [pub,priv]=lanes(cfg,paths,'/clone');
 const deps={cfg,paths,repoDir:'/clone',gh:{} as never,fetchOrigin:async()=>{}} as never;
 it('differs from the public deps in exactly the fourteen keys',()=>{
  const d=laneDriverDeps(deps,priv!,new Octokit());
  expect(d.cfg.repo).toBe('o/sec');expect(d.repoDir).toBe(paths.privateLaneClone);expect(d.tokenFile).toBe(paths.privateLaneToken);
  expect(d.gh.repo).toBe('sec');expect(d.gh.owner).toBe('o');
  const diff=Object.keys(paths).filter(k=>(d.paths as never)[k]!==(paths as never)[k]).sort();
  expect(diff).toEqual([...LANE_RECORD_KEYS,'worktrees'].sort());
  expect(diff).toHaveLength(14);
  expect(d.paths.worktrees).toBe(paths.privateLaneWorktrees);
  for(const k of LANE_RECORD_KEYS)expect((d.paths as never)[k] as string).toContain(paths.privateLaneRecords);
 });
 it('leaves the public deps unchanged and keys the quota book by lane',()=>{
  expect(laneDriverDeps(deps,pub!,new Octokit())).toBe(deps);
  expect(inFlightWhat('private',7)).toBe('private:7');expect(inFlightWhat(undefined,7)).toBe('issue:7');
 });
});
