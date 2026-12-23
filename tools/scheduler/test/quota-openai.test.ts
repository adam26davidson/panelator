import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOpenAIUsage, validateReading } from '../src/quota/openai-reader.ts';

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
