import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { UsageRecord } from '../state/runs.ts';
import type { OpenAIReading, ReadFailure } from './openai-reader.ts';

export interface RateSample {
  duration: 300 | 10080;
  model: string | null;
  earlier: string;
  later: string;
  resetsAt: number;
  points: number;
  usd: number;
  runs: number;
  rate: number;
}
export interface OpenAIUsageState {
  reading?: OpenAIReading;
  samples: RateSample[];
  attempted_at?: string;
  completed_at?: string;
  source?: 'usable' | 'fallback';
  reason?: ReadFailure | 'missing' | 'stale' | 'reset' | 'evidence';
  disagreement?: boolean;
}
export const OPENAI_WINDOWS = ['five_hour', 'seven_day'] as const;
const WEEK = 7 * 86400_000;

/** Disk I/O belongs outside the quota-book lock. An unreadable record is not silently zero dollars. */
export async function collectOpenAICosts(directory: string): Promise<UsageRecord[]> {
  const out: UsageRecord[] = [];
  for (const name of await readdir(directory)) {
    if (!name.endsWith('.json')) continue;
    out.push(JSON.parse(await readFile(join(directory, name), 'utf8')) as UsageRecord);
  }
  return out;
}

/** Consecutive read pairs only; the latest reading is the deduplication cursor, not a second run ledger. */
export function learnOpenAI(state: OpenAIUsageState, later: OpenAIReading, records: UsageRecord[]): void {
  const earlier = state.reading;
  const end = Date.parse(later.at);
  if (earlier && Date.parse(earlier.at) >= end) return;
  state.samples = state.samples.filter(s => end - Date.parse(s.later) < WEEK);
  if (earlier) {
    const runs = new Map<string, UsageRecord>();
    let invalid = false;
    for (const r of records) {
      if (r.harness !== 'pi' || !r.model?.startsWith('openai/')) continue;
      const at = Date.parse(r.ended_at);
      if (!(at > Date.parse(earlier.at) && at <= end)) continue;
      if (!r.run_id || r.cost_estimated || typeof r.cost_usd !== 'number' || !Number.isFinite(r.cost_usd) || r.cost_usd < 0) invalid = true;
      const old = runs.get(r.run_id);
      if (old && (old.cost_usd !== r.cost_usd || old.model !== r.model)) invalid = true;
      runs.set(r.run_id, r);
    }
    const usd = [...runs.values()].reduce((a,r) => a + (r.cost_usd ?? 0), 0);
    const models = new Set([...runs.values()].map(r=>r.model));
    if (!invalid && usd > 0 && Number.isFinite(usd)) for (const key of OPENAI_WINDOWS) {
      const a=earlier[key], b=later[key], points=b.usedPercent-a.usedPercent;
      if (a.resetsAt !== b.resetsAt || points < 0) continue;
      const rate = points / usd;
      if (!Number.isFinite(rate)) continue;
      for (const model of [null, ...(models.size===1 ? [...models] : [])]) state.samples.push({ duration:b.windowDurationMins,model,earlier:earlier.at,later:later.at,resetsAt:b.resetsAt,points,usd,runs:runs.size,rate });
    }
  }
  // Nine newest samples per pool. Cap model pools too, so arbitrary model ids cannot grow the book forever.
  const pools=new Map<string,RateSample[]>();
  for(const sample of state.samples){const key=`${sample.duration}|${sample.model ?? ''}`;pools.set(key,[...(pools.get(key)??[]),sample].slice(-9));}
  const newest=[...pools.values()].sort((a,b)=>Date.parse(b.at(-1)!.later)-Date.parse(a.at(-1)!.later));
  state.samples=newest.slice(0,130).flat();
  state.reading=later;
}

export function openAIRate(state: OpenAIUsageState, duration: number, model: string, now: Date): number | null {
  for(const pool of [model,null]){
    const samples=state.samples.filter(s=>s.duration===duration&&s.model===pool&&Date.parse(s.later)<=now.getTime()&&now.getTime()-Date.parse(s.later)<WEEK).map(s=>s.rate).sort((a,b)=>a-b);
    if(samples.length>=5){const middle=Math.floor(samples.length/2);return samples.length%2?samples[middle]!:(samples[middle-1]!+samples[middle]!)/2;}
  }
  return null;
}

export function openAIUsable(state: OpenAIUsageState | undefined, now: Date): boolean {
  const r=state?.reading;
  return !!r&&state?.source==='usable'&&Date.parse(r.at)<=now.getTime()&&now.getTime()-Date.parse(r.at)<=60_000&&OPENAI_WINDOWS.every(k=>r[k].resetsAt*1000>now.getTime());
}
