import { spawn } from 'node:child_process';

export interface UsageWindow {
  usedPercent: number;
  windowDurationMins: 300 | 10080;
  /** Epoch seconds, not milliseconds. */
  resetsAt: number;
}
export interface OpenAIReading {
  at: string;
  five_hour: UsageWindow;
  seven_day: UsageWindow;
}
export type ReadFailure = 'spawn' | 'rpc' | 'protocol' | 'shape' | 'overflow' | 'exit' | 'timeout';
export type OpenAIReadResult = { ok: true; reading: OpenAIReading } | { ok: false; reason: ReadFailure };
export type OpenAIReader = (signal?: AbortSignal) => Promise<OpenAIReadResult>;
export const unavailableOpenAIReader: OpenAIReader = async () => ({ ok: false, reason: 'spawn' });

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Copy only validated quota figures. Never retain the server's object or account metadata. */
export function validateReading(value: unknown, now: Date): OpenAIReading | null {
  if (!Number.isFinite(now.getTime()) || !object(value) || !object(value.rateLimits)) return null;
  const windows: UsageWindow[] = [];
  for (const raw of [value.rateLimits.primary, value.rateLimits.secondary]) {
    if (!object(raw)) return null;
    const { usedPercent, windowDurationMins, resetsAt } = raw;
    if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent) || usedPercent < 0 ||
        (windowDurationMins !== 300 && windowDurationMins !== 10080) ||
        typeof resetsAt !== 'number' || !Number.isSafeInteger(resetsAt) ||
        !Number.isFinite(new Date(resetsAt * 1000).getTime()) ||
        resetsAt * 1000 <= now.getTime() || resetsAt * 1000 > now.getTime() + windowDurationMins * 60_000) return null;
    windows.push({ usedPercent, windowDurationMins, resetsAt });
  }
  const five = windows.find(w => w.windowDurationMins === 300), seven = windows.find(w => w.windowDurationMins === 10080);
  return five && seven ? { at: now.toISOString(), five_hour: five, seven_day: seven } : null;
}

// Closed wire vocabulary: neither replies nor callers can supply a method to an encoder.
const INITIALIZE = JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'panelator-scheduler', version: '1' } } }) + '\n';
const READ = JSON.stringify({ method: 'initialized' }) + '\n' + JSON.stringify({ id: 2, method: 'account/rateLimits/read', params: {} }) + '\n';
const DEADLINE_MS = 3000;
const MAX_BYTES = 1024 * 1024;

/** The entire process lifetime, including forced termination, fits inside three seconds. */
export function readOpenAIUsage(options: { command?: string; env?: NodeJS.ProcessEnv; now?: () => Date; signal?: AbortSignal } = {}): Promise<OpenAIReadResult> {
  return new Promise(resolve => {
    let child: ReturnType<typeof spawn>;
    try { child = spawn(options.command ?? 'codex', ['app-server'], { shell: false, stdio: 'pipe', env: options.env ?? process.env }); }
    catch { resolve({ ok: false, reason: 'spawn' }); return; }
    let bytes = 0, pending = '', phase: 'initialize' | 'read' | 'done' = 'initialize';
    let answer: unknown;
    let outcome: OpenAIReadResult | undefined;
    let settled = false;
    let force: ReturnType<typeof setTimeout> | undefined;
    const timeout = setTimeout(() => stop('timeout'), DEADLINE_MS - 200);
    const cleanup = () => {
      clearTimeout(deadline);
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', abort);
      if (force) clearTimeout(force);
      child.stdout?.removeAllListeners(); child.stderr?.removeAllListeners();
      child.stdin?.removeAllListeners(); child.removeAllListeners();
      child.stdin?.destroy(); child.stdout?.destroy(); child.stderr?.destroy();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      if (!outcome) {
        try {
          const reading = validateReading(answer, (options.now ?? (() => new Date()))());
          outcome = reading ? { ok: true, reading } : { ok: false, reason: 'shape' };
        } catch { outcome = { ok: false, reason: 'shape' }; }
      }
      cleanup(); resolve(outcome);
    };
    const stop = (failure?: ReadFailure) => {
      if (phase === 'done') return;
      phase = 'done';
      if (failure) outcome = { ok: false, reason: failure };
      child.stdin?.end();
      child.kill('SIGTERM');
      force = setTimeout(() => { child.kill('SIGKILL'); }, 50);
    };
    // Reserve cleanup time, then force termination and destroy inherited/open pipes at the deadline.
    const deadline = setTimeout(() => {
      outcome = { ok: false, reason: 'timeout' };
      phase = 'done'; child.kill('SIGKILL');
      finish();
    }, DEADLINE_MS - 10);
    const count = (data: Buffer): boolean => {
      bytes += data.length;
      if (bytes > MAX_BYTES) { outcome = { ok: false, reason: 'overflow' }; stop('overflow'); return false; }
      return true;
    };
    child.on('error', () => { outcome = { ok: false, reason: 'spawn' }; finish(); });
    child.on('close', () => { if (phase !== 'done') outcome = { ok: false, reason: 'exit' }; finish(); });
    child.stdout?.on('error', () => stop('protocol'));
    child.stderr?.on('error', () => stop('protocol'));
    child.stdin?.on('error', () => { stop('protocol'); });
    child.stderr?.on('data', (data: Buffer) => { count(data); });
    child.stdout?.on('data', (data: Buffer) => {
      if (!count(data) || phase === 'done') return;
      pending += data.toString('utf8');
      let end: number;
      while ((end = pending.indexOf('\n')) >= 0) {
        if ((phase as string) === 'done') return;
        const line = pending.slice(0, end); pending = pending.slice(end + 1);
        let msg: unknown;
        try { msg = JSON.parse(line); } catch { stop('protocol'); return; }
        if (!object(msg) || (Object.hasOwn(msg, 'jsonrpc') && msg.jsonrpc !== '2.0')) { stop('protocol'); return; }
        if (!Object.hasOwn(msg, 'id')) {
          if (typeof msg.method !== 'string' || !msg.method || Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error')) { stop('protocol'); return; }
          continue; // Notifications are data only. They never trigger an outbound message.
        }
        const id = phase === 'initialize' ? 1 : 2;
        if (msg.id !== id || Object.hasOwn(msg, 'method') || Object.hasOwn(msg, 'result') === Object.hasOwn(msg, 'error')) { stop('protocol'); return; }
        if (Object.hasOwn(msg, 'error')) { stop('rpc'); return; }
        if (!object(msg.result)) { stop('protocol'); return; }
        if (phase === 'initialize') { phase = 'read'; child.stdin?.write(READ); }
        else { answer = msg.result; stop(); }
      }
    });
    const abort = () => stop('timeout');
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    else child.stdin?.write(INITIALIZE);
  });
}
