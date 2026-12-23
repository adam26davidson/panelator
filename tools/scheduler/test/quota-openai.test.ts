import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOpenAIUsage, validateReading, type OpenAIReading } from '../src/quota/openai-reader.ts';
import { learnOpenAI, openAIRate, type OpenAIUsageState } from '../src/quota/openai-usage.ts';
import type { UsageRecord } from '../src/state/runs.ts';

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
 it('learns windows independently, aggregate only for mixed models, and accepts zero delta', () => {
  const s:OpenAIUsageState={reading:reading(0),samples:[]};const r=reading(1,0);r.seven_day.resetsAt++;
  learnOpenAI(s,r,[cost(1),cost(1,{run_id:'other',model:'openai/other'})]);
  expect(s.samples).toHaveLength(1);expect(s.samples[0]).toMatchObject({duration:300,model:null,rate:0});
  learnOpenAI(s,reading(2,-1),[cost(2)]);expect(s.samples).toHaveLength(1);
 });
});
describe('Codex read-only protocol (381 AC-1, AC-2)', () => {
  it.each(['ok', 'swap'])('normalizes %s and sends only the three closed methods despite notifications', async mode => {
    const { result, methods } = await probe(mode);
    expect(methods).toEqual(['initialize', 'initialized', 'account/rateLimits/read']);
    expect(result).toMatchObject({ ok: true, reading: { five_hour: { usedPercent: 42, windowDurationMins: 300 }, seven_day: { usedPercent: 103, windowDurationMins: 10080 } } });
  });
  it('initialization errors cannot elicit later methods', async () => {
    const { result, methods } = await probe('init-error');
    expect(result).toEqual({ ok: false, reason: 'rpc' });
    expect(methods).toEqual(['initialize']);
  });
  it.each(['milliseconds', 'duplicate', 'string', 'null', 'passed', 'unknown', 'error', 'malformed', 'overflow', 'exit', 'hang', 'refuse'])('fails closed and cleans up: %s', async mode => {
    expect((await probe(mode)).result.ok).toBe(false);
  });
  it('a missing binary is a bounded failure', async () => {
    expect(await readOpenAIUsage({ command: '/missing/codex' })).toEqual({ ok: false, reason: 'spawn' });
  });
  it('rejects invalid dates, negative and nonfinite usage', () => {
    for (const usedPercent of [-1, NaN, Infinity, '0']) expect(validateReading({ rateLimits: { primary: { usedPercent, windowDurationMins: 300, resetsAt: 1e99 }, secondary: {} } }, new Date())).toBeNull();
  });
});
