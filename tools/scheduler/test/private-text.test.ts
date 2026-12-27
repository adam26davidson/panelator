import {describe,expect,it} from 'vitest';
import {privateNumbers} from '../src/gates/private-text.ts';
import {isAdvisoryRow,appendPrivateChainRow,readAdvisoryLedger} from '../src/filer/advisory-ledger.ts';
import {loadStageDefinitions,PROMPT_FRAGMENTS} from '../src/stages/definition.ts';
import {mkdtempSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {statePaths} from '../src/state/paths.ts';

const L=(text:string)=>({added:[{file:'specs/1/spec.md',line:3,text}],messages:[] as {sha:string;text:string}[],numbers:[3,4]});
describe('privateNumbers (spec 558 AC-9)',()=>{
 it('fails the private issue number',()=>expect(privateNumbers(L('Status: written 2026-12-28 for issue #3'))).toEqual([{where:'specs/1/spec.md:3',text:'Status: written 2026-12-28 for issue #3'}]));
 it('passes other numbers',()=>expect(privateNumbers(L('see issue #1273'))).toEqual([]));
 it('does not match inside longer numbers',()=>expect(privateNumbers(L('issue #33, PR 40'))).toEqual([]));
 it('fails a commit message naming the pull request',()=>expect(privateNumbers({added:[],messages:[{sha:'abc',text:'Fix (#4)'}],numbers:[3,4]})).toEqual([{where:'commit abc',text:'Fix (#4)'}]));
});
describe('stage fragment (spec 558 AC-8)',()=>{
 it('loads exactly the eight stages with the fragment present',()=>{
  const dir=join(__dirname,'../../../agents/stages');
  expect(Object.keys(loadStageDefinitions(dir)).sort()).toHaveLength(8);
  expect(existsSync(join(dir,'private-lane.md'))).toBe(true);expect(PROMPT_FRAGMENTS).toEqual(['private-lane.md']);
 });
});
describe('private-chain ledger rows (spec 558 AC-2)',()=>{
 const base={id:'G1',ref:null,title:'t',severity:'high',paths:[],created_at:'2026-12-01T00:00:00Z',state:'waiting',at:'2026-12-01T00:00:00Z',by:'filer'};
 it('accepts by private-chain and a positive private_issue only',()=>{
  expect(isAdvisoryRow({...base,by:'private-chain',private_issue:3})).toBe(true);
  expect(isAdvisoryRow({...base,private_issue:'3'})).toBe(false);
  expect(isAdvisoryRow({...base,private_issue:0})).toBe(false);
 });
 it('appends a private row keeping advisory fields, only from allowed states',async()=>{
  const root=mkdtempSync(join(tmpdir(),'panelator-test-'));
  try{
   const paths=statePaths(root);
   const {appendFile,mkdir}=await import('node:fs/promises');const {dirname}=await import('node:path');
   await mkdir(dirname(paths.advisoryLedger),{recursive:true});await appendFile(paths.advisoryLedger,JSON.stringify({...base,proposed_fix:'fix it'})+'\n');
   const now=new Date('2026-12-28T00:00:00Z');
   expect(await appendPrivateChainRow(paths,'G1',{state:'merged',private_issue:3},['private'],now)).toBeNull();
   const r=await appendPrivateChainRow(paths,'G1',{state:'private',private_issue:3},['waiting'],now);
   expect(r).toMatchObject({state:'private',by:'private-chain',private_issue:3,proposed_fix:'fix it',created_at:base.created_at});
   expect((await readAdvisoryLedger(paths))[0].state).toBe('private');
  }finally{rmSync(root,{recursive:true,force:true});}
 });
});
import {renderNotice} from '../src/filer/advisory-notice.ts';
describe('notice entries (spec 558 AC-13)',()=>{
 const r=(o:object)=>({row:{id:'G1',ref:null,title:'t',severity:'high',paths:[],created_at:'2026-12-01T00:00:00Z',state:'waiting',at:'2026-12-01T00:00:00Z',by:'private-chain',proposed_fix:'f',...o} as never,changed:false,gone:false});
 it('renders the private entry and the abandoned waiting entry',()=>{
  const t=renderNotice([r({state:'private',private_issue:7}),r({id:'G2',reason:'abandoned: bounds hit',private_issue:8})],null);
  expect(t).toContain('private, a private fix chain holds it (1)');
  expect(t).toContain('| private issue adam26davidson/panelator-security#7');
  expect(t).toContain('A private fix was given up (bounds hit) and needs your direction');
  expect(t).toContain('| private issue adam26davidson/panelator-security#8');
 });
});
