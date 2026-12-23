import { describe, expect, it } from 'vitest';
import { setup, routes, serviceRecords, issue, settled } from './helpers/loop-harness.ts';
import { readBook } from '../src/quota/book.ts';
import { ParameterStore } from '../src/parameters/store.ts';
import { loadParameterDefinitions } from '../src/parameters/definitions.ts';

function figures(now:Date,full=false){return {ok:true as const,reading:{at:now.toISOString(),five_hour:{usedPercent:full?100:10,windowDurationMins:300 as const,resetsAt:Math.floor(now.getTime()/1000)+3600},seven_day:{usedPercent:20,windowDurationMins:10080 as const,resetsAt:Math.floor(now.getTime()/1000)+86400}}};}
describe('381 AC-4 tick read cadence and admission',()=>{
 it('reads on the first writable tick before launch work, then honors the default interval',async()=>{
  let visible=false;
  const h=await setup(routes([issue(1)]),1,async(d,c)=>{visible=!!(await readBook(d.paths)).limits['pi:openai'];return c;});
  let calls=0;h.deps.openaiReader=async()=>{calls++;return figures(h.deps.now(),true);};
  await h.s.tick();await settled(h.s);expect(visible).toBe(true);expect(calls).toBe(1);
  const start=h.deps.now().getTime();
  for(const ms of [1000,299999,300000]){h.setNow(new Date(start+ms));await h.s.tick();await settled(h.s);}
  expect(calls).toBe(2);
 });
 it('throttles failed attempts, recovers once, and honors an overridden interval',async()=>{
  const h=await setup(routes([]));let calls=0;
  h.deps.parameters=new ParameterStore(h.paths,loadParameterDefinitions('agents/parameters.yaml',{slots:1},{}));
  await h.deps.parameters.setParameter('quota.openai_usage_interval','1m','test');
  let fail=true;h.deps.openaiReader=async()=>{calls++;return fail?{ok:false,reason:'spawn'}:figures(h.deps.now());};
  const start=h.deps.now().getTime();
  for(const ms of [0,1000,59999,60000]){h.setNow(new Date(start+ms));await h.s.tick();}
  expect(calls).toBe(2);expect(serviceRecords(h.paths).filter(r=>r.kind==='quota-openai-source'&&r.state==='fallback')).toHaveLength(1);
  fail=false;h.setNow(new Date(start+120000));await h.s.tick();
  expect(serviceRecords(h.paths).filter(r=>r.kind==='quota-openai-source'&&r.state==='usable')).toHaveLength(1);
 });
 it('does not read while the host remains paused',async()=>{
  const h=await setup(routes([]));let calls=0;h.deps.openaiReader=async()=>{calls++;return figures(h.deps.now());};
  h.setProbe('EAI_AGAIN');await h.deps.host!.pauseFor('EAI_AGAIN','offline');await h.s.tick();expect(calls).toBe(0);
 });
 it('does not read under a write-floor pause',async()=>{
  const h=await setup(routes([]));let calls=0;h.deps.openaiReader=async()=>{calls++;return figures(h.deps.now());};
  h.deps.freeSpace=async()=>({bytes:0,inodes:0});await h.s.tick();expect(calls).toBe(0);
 });
});
