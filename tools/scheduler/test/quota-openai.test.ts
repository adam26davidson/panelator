import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOpenAIUsage, validateReading, type OpenAIReading } from '../src/quota/openai-reader.ts';
import { learnOpenAI, openAIRate, openAIUsable, type OpenAIUsageState } from '../src/quota/openai-usage.ts';
import type { UsageRecord } from '../src/state/runs.ts';
import { ensureStateDirs, statePaths } from '../src/state/paths.ts';
import { readBook, refreshOpenAIUsage, noteRunStarted, planLaunch, DEFAULT_QUOTA_PARAMS } from '../src/quota/book.ts';
import { writeFileSync } from 'node:fs';

const fixture = resolve('tools/scheduler/test/fixtures/openai-usage/codex.cjs');
async function probe(mode = 'ok') {
  const dir = mkdtempSync(join(tmpdir(), 'codex-'));
  const transcript = join(dir, 'transcript'), pidFile = join(dir, 'pid');
  const start = Date.now();
  const result = await readOpenAIUsage({ command: fixture, env: { ...process.env, FAKE_CODEX_MODE: mode, FAKE_CODEX_TRANSCRIPT: transcript, FAKE_CODEX_PID: pidFile } });
  const methods = existsSync(transcript) ? readFileSync(transcript, 'utf8').trim().split('\n').map(l => JSON.parse(l).method) : [];
  if (existsSync(pidFile)) expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow();
  expect(Date.now() - start).toBeLessThan(3300);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|planType|accountId|credits/i);
  return { result, methods };
}
const epoch = Date.parse('2026-12-23T00:00:00Z');
function reading(minute: number, used = minute * 2): OpenAIReading {
 return { at: new Date(epoch + minute * 60_000).toISOString(), five_hour: {usedPercent:used,windowDurationMins:300,resetsAt:epoch/1000+18000}, seven_day:{usedPercent:used,windowDurationMins:10080,resetsAt:epoch/1000+604800} };
}
function cost(minute: number, overrides: Partial<UsageRecord> = {}): UsageRecord {
 return { run_id:`run-${minute}`,harness:'pi',model:'openai/test',ended_at:new Date(epoch+minute*60_000).toISOString(),cost_usd:1,...overrides } as UsageRecord;
}
async function bookSetup(){const paths=statePaths(mkdtempSync(join(tmpdir(),'openai-book-')));await ensureStateDirs(paths);return paths;}
describe('OpenAI refresh and reported limits (381 AC-3 to AC-5, AC-9, AC-10)',()=>{
 it('persists sanitized independent state, derives/deduplicates a full limit and lifts only reported limits',async()=>{
  const paths=await bookSetup(),logs:Record<string,unknown>[]=[];
  let r=reading(0,100);const reader=async()=>({ok:true as const,reading:r});
  const opts={reader,now:()=>new Date(r.at),log:(x:Record<string,unknown>)=>logs.push(x),mode:'force' as const};
  await refreshOpenAIUsage(paths,opts);
  let b=await readBook(paths);expect(b.window).toBeNull();expect(b.limits['pi:openai']).toMatchObject({source:'stated',scope:'unknown',run_id:'',resets_at:new Date(r.seven_day.resetsAt*1000).toISOString()});expect(b.backoff).toEqual({});
  r=reading(1,100);await refreshOpenAIUsage(paths,opts);expect(logs.filter(l=>l.kind==='quota-limit')).toHaveLength(1);
  r=reading(2,20);await refreshOpenAIUsage(paths,opts);expect((await readBook(paths)).limits).toEqual({});
  b=await readBook(paths);b.limits['pi:openai']={key:'pi:openai',scope:'unknown',source:'backoff',resets_at:new Date(epoch+3600000).toISOString(),reason:'message',hit_at:r.at,run_id:'run'};writeFileSync(paths.quota,JSON.stringify(b));
  r=reading(3,10);await refreshOpenAIUsage(paths,opts);expect((await readBook(paths)).limits['pi:openai'].source).toBe('backoff');
  expect((await readBook(paths)).openai_usage?.reading).toEqual(r);
 });
 it('shares attempts outside the lock and retains successful state on repeated failure with transition logs',async()=>{
  const paths=await bookSetup(),logs:Record<string,unknown>[]=[];let calls=0,release!:(v:any)=>void;
  const reader=()=>{calls++;return new Promise<any>(r=>release=r);};
  const opts={reader,now:()=>new Date(epoch),log:(x:Record<string,unknown>)=>logs.push(x),mode:'force' as const};
  const a=refreshOpenAIUsage(paths,opts),b=refreshOpenAIUsage(paths,opts);
  await new Promise(r=>setTimeout(r,20));expect(calls).toBe(1);
  await noteRunStarted(paths,{what:'issue:1',stage:'review',model:'claude-test',started_at:new Date(epoch).toISOString()});
  release({ok:true,reading:reading(0,10)});await Promise.all([a,b]);
  expect((await readBook(paths)).in_flight['issue:1|review']).toBeDefined();
  for(let i=1;i<=2;i++)await refreshOpenAIUsage(paths,{...opts,now:()=>new Date(epoch+i*60000),reader:async()=>({ok:false,reason:'spawn'})});
  expect((await readBook(paths)).openai_usage?.reading).toEqual(reading(0,10));
  expect(logs.filter(l=>l.kind==='quota-openai-source'&&l.state==='fallback')).toHaveLength(1);
 });
 it('rejects late older results without changing newer state or learning pairs twice',async()=>{
  const paths=await bookSetup();let release!:(v:any)=>void;
  const pending=refreshOpenAIUsage(paths,{mode:'force',now:()=>new Date(epoch),reader:()=>new Promise<any>(r=>release=r)});
  await new Promise(r=>setTimeout(r,20));
  const b=await readBook(paths);b.openai_usage={reading:reading(2,20),samples:[],attempted_at:reading(2).at,source:'usable'};writeFileSync(paths.quota,JSON.stringify(b));
  release({ok:true,reading:reading(0,100)});await pending;
  expect((await readBook(paths)).openai_usage?.reading).toEqual(reading(2,20));expect((await readBook(paths)).limits).toEqual({});
 });
 it('recovers after a failed refresh even when the successful completion timestamp equals the cached reading',async()=>{
  const paths=await bookSetup();const now=()=>new Date(epoch),reader=async()=>({ok:true as const,reading:reading(0,10)});
  await refreshOpenAIUsage(paths,{mode:'force',now,reader});
  await refreshOpenAIUsage(paths,{mode:'force',now,reader:async()=>({ok:false,reason:'spawn'})});
  expect((await readBook(paths)).openai_usage?.source).toBe('fallback');
  await refreshOpenAIUsage(paths,{mode:'force',now,reader});expect((await readBook(paths)).openai_usage?.source).toBe('usable');
 });
 it('logs staleness without retrying every tick and recovers on the next usable read',async()=>{
  const paths=await bookSetup(),logs:any[]=[];let calls=0;
  const opts={mode:'tick' as const,log:(r:any)=>logs.push(r),reader:async()=>{calls++;return {ok:true as const,reading:reading(0,10)};}};
  await refreshOpenAIUsage(paths,{...opts,now:()=>new Date(epoch)});
  for(const ms of [60001,61000])await refreshOpenAIUsage(paths,{...opts,now:()=>new Date(epoch+ms)});
  expect(calls).toBe(1);expect(logs.filter(l=>l.kind==='quota-openai-source')).toMatchObject([{state:'usable'},{state:'fallback',reason:'stale'}]);
 });
 it.each(['force','launch'] as const)('a concurrent %s demand upgrades a not-due tick instead of sharing a skipped read',async mode=>{
  const paths=await bookSetup();await refreshOpenAIUsage(paths,{mode:'force',now:()=>new Date(epoch),reader:async()=>({ok:true,reading:reading(0,10)})});
  const now=new Date(epoch+31000);let calls=0;const r=reading(0,100);r.at=now.toISOString();
  const opts={now:()=>now,reader:async()=>{calls++;return {ok:true as const,reading:r};}};
  const tick=refreshOpenAIUsage(paths,{...opts,mode:'tick'});
  const demand=refreshOpenAIUsage(paths,{...opts,mode,after:mode==='force'?now.toISOString():undefined,runId:mode==='force'?'run':undefined});
  await Promise.all([tick,demand]);expect(calls).toBe(1);expect((await readBook(paths)).openai_usage?.reading).toEqual(r);
 });
 it('a run joining an ongoing qualifying read owns the observation and prevents a duplicate synthetic event',async()=>{
  const paths=await bookSetup();let release!:(v:any)=>void;const logs:any[]=[];
  const opts={mode:'force' as const,now:()=>new Date(epoch),reader:()=>new Promise<any>(r=>release=r),log:(r:any)=>logs.push(r)};
  const tick=refreshOpenAIUsage(paths,opts);await new Promise(r=>setTimeout(r,20));
  const run=refreshOpenAIUsage(paths,{...opts,after:new Date(epoch).toISOString(),runId:'failed-run'});
  release({ok:true,reading:reading(0,100)});await Promise.all([tick,run]);
  expect((await readBook(paths)).limits['pi:openai'].run_id).toBe('failed-run');expect(logs.filter(l=>l.kind==='quota-limit')).toEqual([]);
  expect(readdirSync(paths.events)).toEqual([]);
 });
 it('replaces a lifted window with the other full window and refreshes provenance even for an equal chosen reset',async()=>{
  const paths=await bookSetup();let r=reading(0,100);r.seven_day.usedPercent=10;
  const opts={mode:'force' as const,now:()=>new Date(r.at),reader:async()=>({ok:true as const,reading:r})};
  await refreshOpenAIUsage(paths,opts);expect((await readBook(paths)).limits['pi:openai'].openai_report?.windows.map(w=>w.duration)).toEqual([300]);
  r=reading(1,10);r.seven_day.usedPercent=100;r.seven_day.resetsAt=r.five_hour.resetsAt;
  await refreshOpenAIUsage(paths,opts);const l=(await readBook(paths)).limits['pi:openai'];expect(l.openai_report).toMatchObject({read_at:r.at,windows:[{duration:10080,resetsAt:r.five_hour.resetsAt}]});
  const events=readdirSync(paths.events).flatMap(f=>readFileSync(join(paths.events,f),'utf8').trim().split('\n').map(l=>JSON.parse(l)));
  expect(events.filter(e=>e.kind==='quota.limit')).toHaveLength(2);expect(events.every(e=>e.run_id==='')).toBe(true);
 });
 it('does not persist private extra fields from injected readers or provider errors',async()=>{
  const paths=await bookSetup(),logs:any[]=[];const raw={...reading(0,10),accountId:'PRIVATE_ACCOUNT',planType:'PRIVATE_PLAN',credits:'PRIVATE_CREDITS'};
  await refreshOpenAIUsage(paths,{mode:'force',now:()=>new Date(epoch),reader:async()=>({ok:true,reading:raw}),log:r=>logs.push(r)});
  await refreshOpenAIUsage(paths,{mode:'force',now:()=>new Date(epoch+1000),reader:async()=>({ok:false,reason:'PRIVATE_ERROR' as any}),log:r=>logs.push(r)});
  expect(readFileSync(paths.quota,'utf8')+JSON.stringify(logs)).not.toMatch(/PRIVATE_/);expect((await readBook(paths)).openai_usage?.reason).toBe('protocol');
 });
 it('throttles failed tick attempts, but launch refresh is independent',async()=>{
  const paths=await bookSetup();let calls=0;const reader=async()=>{calls++;return {ok:false as const,reason:'spawn' as const};};
  for(const ms of [0,1000,299999,300000])await refreshOpenAIUsage(paths,{reader,mode:'tick',now:()=>new Date(epoch+ms)});
  expect(calls).toBe(2);await refreshOpenAIUsage(paths,{reader,mode:'launch',now:()=>new Date(epoch+301000)});expect(calls).toBe(3);
 });
});
const openaiReq={what:'issue:1',stage:'review',tier:'standard' as const,harness:'pi' as const,model:'openai/test'};
describe('OpenAI candidate freshness and forecasting (381 AC-4, AC-5, AC-7, AC-9)',()=>{
 it('refreshes an absent direct candidate and an actual-limit-routed candidate, but not unrelated ordinary Claude',async()=>{
  const paths=await bookSetup();let calls=0;const now=new Date(epoch),reader=async()=>{calls++;return {ok:true as const,reading:reading(0,100)};};
  const ctx={reader,now:()=>now};
  const d=await planLaunch(paths,openaiReq,DEFAULT_QUOTA_PARAMS,now,undefined,ctx);expect(d.kind).toBe('wait');expect(calls).toBe(1);
  await planLaunch(paths,{...openaiReq,harness:'claude',model:'claude-test'},DEFAULT_QUOTA_PARAMS,now,undefined,ctx);expect(calls).toBe(1);
  const b=await readBook(paths);b.limits.claude={key:'claude',scope:'session',source:'backoff',resets_at:new Date(epoch+3600000).toISOString(),reason:'limit',hit_at:now.toISOString(),run_id:'r'};writeFileSync(paths.quota,JSON.stringify(b));
  await planLaunch(paths,{...openaiReq,harness:'claude',tier:'strong',model:'claude-test',fallback:'openai/gpt-6.3-astra'},DEFAULT_QUOTA_PARAMS,new Date(epoch+31000),undefined,{...ctx,now:()=>new Date(epoch+31000)});expect(calls).toBe(2);
 });
 it('honors the 30-second refresh and 60-second usability boundaries and passed resets',async()=>{
  const paths=await bookSetup();let calls=0;
  await refreshOpenAIUsage(paths,{mode:'force',now:()=>new Date(epoch),reader:async()=>({ok:true,reading:reading(0,10)})});
  const state=(await readBook(paths)).openai_usage!;
  expect(openAIUsable(state,new Date(epoch+60000))).toBe(true);expect(openAIUsable(state,new Date(epoch+60001))).toBe(false);
  const reset=structuredClone(state);reset.reading!.five_hour.resetsAt=(epoch+30000)/1000;expect(openAIUsable(reset,new Date(epoch+30000))).toBe(false);
  const ctx={now:()=>new Date(epoch+30000),reader:async()=>{calls++;return {ok:false as const,reason:'spawn' as const};}};
  await planLaunch(paths,openaiReq,DEFAULT_QUOTA_PARAMS,ctx.now(),undefined,ctx);expect(calls).toBe(0);
  ctx.now=()=>new Date(epoch+30001);await planLaunch(paths,openaiReq,DEFAULT_QUOTA_PARAMS,ctx.now(),undefined,ctx);expect(calls).toBe(1);
 });
 it('refreshes an OpenAI candidate reached only through the Claude window plan',async()=>{
  const paths=await bookSetup();const b=await readBook(paths),model='claude-fable-5-2';b.seeded=true;b.costs[`review|${model}`]=[6];
  b.window={start:new Date(epoch).toISOString(),end:new Date(epoch+3600000).toISOString(),spent_usd:17.5,sampled:false,model_spend_usd:{[model]:17.5}};
  b.capacity=[{kind:'hit',window_start:new Date(epoch-86400000).toISOString(),window_end:new Date(epoch-68400000).toISOString(),observed_at:new Date(epoch-70000000).toISOString(),spent_usd:22,model_spend_usd:{[model]:22},run_id:'hit'}];writeFileSync(paths.quota,JSON.stringify(b));
  let calls=0;const now=new Date(epoch+60000);
  const d=await planLaunch(paths,{...openaiReq,tier:'strong',harness:'claude',model,fallback:'openai/gpt-6.3-astra'},DEFAULT_QUOTA_PARAMS,now,undefined,{now:()=>now,reader:async()=>{calls++;return {ok:true,reading:reading(1,100)};}});
  expect(calls).toBe(1);expect(d.kind).toBe('wait');expect((await readBook(paths)).limits['pi:openai'].source).toBe('stated');
 });
 it('forecasts strictly above 100 for either tier, never persists forecast limits or increments backoff',async()=>{
  const paths=await bookSetup();const now=new Date(epoch+10*60000),r=reading(10,98);
  await refreshOpenAIUsage(paths,{mode:'force',reader:async()=>({ok:true,reading:r}),now:()=>now});
  const b=await readBook(paths);b.seeded=true;b.costs['review|openai/test']=[1];
  b.openai_usage!.samples=Array.from({length:5},(_,i)=>({duration:300 as const,model:null,earlier:reading(i).at,later:reading(i+1).at,resetsAt:r.five_hour.resetsAt,points:2,usd:1,runs:1,rate:2}));writeFileSync(paths.quota,JSON.stringify(b));
  let calls=0;const ctx={now:()=>now,reader:async()=>{calls++;return {ok:false as const,reason:'spawn' as const};}};
  expect((await planLaunch(paths,openaiReq,DEFAULT_QUOTA_PARAMS,now,undefined,ctx)).kind).toBe('run');
  b.costs['review|openai/test']=[2];writeFileSync(paths.quota,JSON.stringify(b));
  for(const tier of ['strong','standard'] as const){const d=await planLaunch(paths,{...openaiReq,tier},DEFAULT_QUOTA_PARAMS,now,undefined,ctx);expect(d).toMatchObject({kind:'wait',key:'pi:openai',openai:{estimate:2,windows:[{projection:102,rate:2}]}});}
  const routed=await planLaunch(paths,{...openaiReq,fallback:'claude-test'},DEFAULT_QUOTA_PARAMS,now,undefined,ctx);
  expect(routed).toMatchObject({kind:'run',model:'claude-test',note:{cause:'window',key:'pi:openai',openai:{model:'openai/test',estimate:2}}});
  const events=readdirSync(paths.events).flatMap(f=>readFileSync(join(paths.events,f),'utf8').trim().split('\n').map(l=>JSON.parse(l)));
  expect(events.filter(e=>e.kind==='quota.limit')).toEqual([]);expect(events.filter(e=>e.kind==='quota.deferred')).toMatchObject([{payload:{cause:'window',key:'pi:openai',estimate:2,windows:[{projection:102}]}},{payload:{cause:'window',key:'pi:openai'}}]);
  expect(calls).toBe(0);expect((await readBook(paths)).limits).toEqual({});expect((await readBook(paths)).backoff).toEqual({});
  expect((await planLaunch(paths,openaiReq,{...DEFAULT_QUOTA_PARAMS,planWindows:false},now,undefined,ctx)).kind).toBe('run');
 });
 it('failed refresh cannot forecast from old figures and never refreshes twice in one decision',async()=>{
  const paths=await bookSetup();let calls=0;
  await refreshOpenAIUsage(paths,{mode:'force',reader:async()=>({ok:true,reading:reading(0,99)}),now:()=>new Date(epoch)});
  const d=await planLaunch(paths,openaiReq,DEFAULT_QUOTA_PARAMS,new Date(epoch+61000),undefined,{now:()=>new Date(epoch+61000),reader:async()=>{calls++;return {ok:false,reason:'spawn'};}});
  expect(d.kind).toBe('run');expect(calls).toBe(1);
 });
});
describe('OpenAI learning (381 AC-3, AC-6)', () => {
 it('requires five samples, uses medians, attributes single models and bounds/ages evidence', () => {
  const state: OpenAIUsageState={reading:reading(0),samples:[]};
  for(let i=1;i<=5;i++){learnOpenAI(state,reading(i),[cost(i)]);if(i<5)expect(openAIRate(state,300,'openai/test',new Date(epoch+i*60_000))).toBeNull();}
  expect(openAIRate(state,300,'openai/test',new Date(epoch+5*60_000))).toBe(2);
  learnOpenAI(state,reading(6,210),[cost(6)]);
  expect(openAIRate(state,300,'openai/test',new Date(epoch+6*60_000))).toBe(2);
  for(let i=7;i<=20;i++)learnOpenAI(state,reading(i,210+(i-6)*2),[cost(i)]);
  expect(state.samples.filter(s=>s.duration===300&&s.model===null)).toHaveLength(9);
  expect(openAIRate(state,300,'openai/test',new Date(epoch+8*86400_000))).toBeNull();
  expect(JSON.parse(JSON.stringify(state))).toEqual(state);
 });
 it('deduplicates whole runs and uses (earlier,later], rejecting unknown or estimated costs', () => {
  for(const bad of [{cost_usd:null},{cost_usd:-1},{cost_estimated:true as const},{cost_usd:NaN}]){
   const s:OpenAIUsageState={reading:reading(0),samples:[]};learnOpenAI(s,reading(1),[cost(1,bad)]);expect(s.samples).toEqual([]);
  }
  const s:OpenAIUsageState={reading:reading(0),samples:[]};
  learnOpenAI(s,reading(1),[cost(0),cost(1),cost(1),cost(2),cost(1,{run_id:'claude',harness:'claude'})]);
  expect(s.samples).toHaveLength(4);expect(s.samples.every(x=>x.rate===2&&x.usd===1)).toBe(true);
  learnOpenAI(s,reading(1),[cost(1)]);learnOpenAI(s,reading(0),[cost(0)]);expect(s.samples).toHaveLength(4);
 });
 it('prefers eligible exact-model evidence, otherwise the aggregate, and rejects zero-dollar pairs',()=>{
  const s:OpenAIUsageState={reading:reading(0),samples:[]};learnOpenAI(s,reading(1),[cost(1,{cost_usd:0})]);expect(s.samples).toEqual([]);
  const at=new Date(epoch+10*60000);
  for(let i=0;i<5;i++)for(const model of [null,'openai/test'])s.samples.push({duration:300,model,earlier:reading(i).at,later:reading(i+1).at,resetsAt:reading(0).five_hour.resetsAt,points:model?7:2,usd:1,runs:1,rate:model?7:2});
  expect(openAIRate(s,300,'openai/test',at)).toBe(7);expect(openAIRate(s,300,'openai/other',at)).toBe(2);
  s.samples.pop();expect(openAIRate(s,300,'openai/test',at)).toBe(2);
 });
 it('learns windows independently, aggregate only for mixed models, and accepts zero delta', () => {
  const s:OpenAIUsageState={reading:reading(0),samples:[]};const r=reading(1,0);r.seven_day.resetsAt++;
  learnOpenAI(s,r,[cost(1),cost(1,{run_id:'other',model:'openai/other'})]);
  expect(s.samples).toHaveLength(1);expect(s.samples[0]).toMatchObject({duration:300,model:null,rate:0});
  learnOpenAI(s,reading(2,-1),[cost(2)]);expect(s.samples).toHaveLength(1);
 });
});
describe('Codex read-only protocol (381 AC-1, AC-2)', () => {
  it.each(['ok', 'swap', 'refuse-after'])('normalizes %s and sends only the three closed methods despite notifications', async mode => {
    const { result, methods } = await probe(mode);
    expect(methods).toEqual(['initialize', 'initialized', 'account/rateLimits/read']);
    expect(result).toMatchObject({ ok: true, reading: { five_hour: { usedPercent: 42, windowDurationMins: 300 }, seven_day: { usedPercent: 103, windowDurationMins: 10080 } } });
  });
  it('initialization errors cannot elicit later methods', async () => {
    const { result, methods } = await probe('init-error');
    expect(result).toEqual({ ok: false, reason: 'rpc' });
    expect(methods).toEqual(['initialize']);
  });
  it.each(['milliseconds', 'duplicate', 'string', 'null', 'passed', 'unknown', 'error', 'malformed', 'overflow', 'stderr-overflow', 'wrong-id', 'request', 'exit', 'hang', 'refuse'])('fails closed and cleans up: %s', async mode => {
    expect((await probe(mode)).result.ok).toBe(false);
  });
  it('a missing binary is a bounded failure', async () => {
    expect(await readOpenAIUsage({ command: '/missing/codex' })).toEqual({ ok: false, reason: 'spawn' });
  });
  it('rejects invalid dates, negative and nonfinite usage', () => {
    for (const usedPercent of [-1, NaN, Infinity, '0']) expect(validateReading({ rateLimits: { primary: { usedPercent, windowDurationMins: 300, resetsAt: 1e99 }, secondary: {} } }, new Date())).toBeNull();
  });
});
