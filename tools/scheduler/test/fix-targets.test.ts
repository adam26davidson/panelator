import {describe,it,expect} from 'vitest';
import {advisoryClocks,lateByText,FIX_TARGET_HOURS,renderMissed,measurementOf,privateStart} from '../src/filer/fix-targets.ts';
import type {AdvisoryRow} from '../src/filer/advisory-ledger.ts';

const row=(id:string,o:Partial<AdvisoryRow>={}):AdvisoryRow=>({id,ref:'1',title:'T '+id,severity:'high',paths:[],created_at:'2026-12-01T00:00:00Z',state:'public',at:'2026-12-01T00:00:00Z',by:'disclosure-check',issue:3,...o});
const d=(s:string)=>new Date(s);

describe('spec 555 AC-3: the targets and the clock',()=>{
 it('the four targets',()=>expect(FIX_TARGET_HOURS).toEqual({critical:24,high:72,medium:168,low:336}));
 it('a high public row is late by 1 hours an hour past its target, and not at the boundary',()=>{
  const h=[row('A')];
  expect(advisoryClocks(h,d('2026-12-04T01:00:00Z')).get('A')).toMatchObject({late:true,lateByMs:3600_000});
  expect(lateByText(3600_000)).toBe('1 hours');
  expect(advisoryClocks(h,d('2026-12-04T00:00:00Z')).get('A')!.late).toBe(false);
 });
 it('hours below 48, days from then on, rounded down',()=>{expect(lateByText(47.9*3600_000)).toBe('47 hours');expect(lateByText(48*3600_000)).toBe('2 days');expect(lateByText(95*3600_000)).toBe('3 days');});
 it('a waiting row has no running clock until a private line of any id exists; then the pause before it is subtracted',()=>{
  const w=row('A',{severity:'critical',state:'waiting',issue:undefined,at:'2026-12-01T00:00:00Z'});
  expect(advisoryClocks([w],d('2026-12-20T00:00:00Z')).get('A')!.late).toBe(false);
  const h=[w,row('B',{state:'private',at:'2026-12-20T00:00:00Z',issue:undefined})];
  expect(privateStart(h)).toEqual(d('2026-12-20T00:00:00Z'));
  const c=advisoryClocks(h,d('2026-12-23T00:00:00Z')).get('A')!;
  expect(c.late).toBe(true);expect(lateByText(c.lateByMs)).toBe('2 days');
 });
 it('a return to new neither stops nor restarts the clock; never judged, duplicate and ended-without-merge have none',()=>{
  const h=[row('A'),row('A',{state:'new',at:'2026-12-02T00:00:00Z',issue:undefined})];
  expect(advisoryClocks(h,d('2026-12-10T00:00:00Z')).get('A')!.late).toBe(true);
  expect(advisoryClocks([row('N',{state:'new',issue:undefined})],d('2027-01-01T00:00:00Z')).size).toBe(0);
  expect(advisoryClocks([row('A'),row('A',{state:'duplicate',at:'2026-12-02T00:00:00Z'})],d('2027-01-01T00:00:00Z')).size).toBe(0);
  expect(advisoryClocks([row('A'),row('A',{state:'ended',end:'outside'})],d('2027-01-01T00:00:00Z')).size).toBe(0);
 });
 it('a merged id keeps its clock after it ends, stops at the merge, is never late, and is measured',()=>{
  const h=[row('A'),row('A',{state:'landing',at:'2026-12-02T00:00:00Z'}),row('A',{state:'merged',at:'2026-12-09T00:00:00Z',pr:4,merged_at:'2026-12-05T00:00:00Z'}),row('A',{state:'ended',end:'closed',pr:4,at:'2026-12-10T00:00:00Z'})];
  const c=advisoryClocks(h,d('2027-01-01T00:00:00Z')).get('A')!;
  expect(c.late).toBe(false);expect(c.elapsedMs).toBe(4*86400_000);
  expect(measurementOf(c)).toEqual({severity:'high',path:'private',target_hours:72,hours:96,within_target:false});
 });
});

describe('spec 555 AC-4: the report text',()=>{
 it('lists most severe first, then oldest verdict, with a bounded text',()=>{
  const h=[row('A',{severity:'low',at:'2026-10-01T00:00:00Z'}),row('B',{severity:'critical',at:'2026-11-02T00:00:00Z'}),row('C',{severity:'critical',at:'2026-11-01T00:00:00Z',state:'waiting',issue:undefined}),row('P',{state:'private',at:'2026-11-01T00:00:00Z',issue:undefined})];
  const late=[...advisoryClocks(h,d('2026-12-01T00:00:00Z')).values()].filter(c=>c.late);
  const t=renderMissed(late).split('\n');
  expect(t[0]).toBe(`Security fix target missed: ${late.length} advisories.`);
  expect(t.slice(1).map(l=>l.split(' ')[1])).toEqual(['C','B','P','A'].filter(i=>late.some(c=>c.id===i)));
  expect(t.find(l=>l.startsWith('- A'))).toContain('target 14 days');
  expect(renderMissed(late,200).length).toBeLessThanOrEqual(400);
 });
});
