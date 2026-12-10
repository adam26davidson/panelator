import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { record } from "../events/store.ts";
import type { RecentMerges } from "../shortlist/rank.ts";
import { readJsonLines } from "./jsonl.ts";
import type { StatePaths } from "./paths.ts";

export interface MergeRecord {
  issue: number;
  pr: number;
  cls: "feature" | "debt" | "none";
  work?: 'system'|'product';
  /** Spec 200 AC-9: the implementation PR of a correction-track issue. */
  track?: "correction";
  at: string;
}

const file = (p: StatePaths) => join(p.root, "merges.jsonl");

export async function appendMerge(p: StatePaths, m: MergeRecord): Promise<void> {
  await appendFile(file(p), JSON.stringify(m) + "\n");
  await record(p, "merge", m.at, { ...m }, { issue: m.issue });
}

export async function recentMerges(p: StatePaths, now: Date, days = 14, log?: (rec: Record<string, unknown>) => void): Promise<RecentMerges> {
  const cutoff = now.getTime() - days * 86_400_000;
  const out:RecentMerges = { feature: 0, debt: 0 };
  for (const m of await readJsonLines<MergeRecord>(file(p), { log })) {
    if (new Date(m.at).getTime() < cutoff) continue;
    if(m.work==='system')out.system=(out.system??0)+1; else if(m.work==='product')out.product=(out.product??0)+1;
    if (m.cls === "feature") out.feature++;
    else if (m.cls === "debt") out.debt++;
  }
  return out;
}
