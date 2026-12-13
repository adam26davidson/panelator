import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeAdapter } from "../adapters/claude.ts";
import { readJsonlFile } from "../adapters/jsonl.ts";
import type { StatePaths } from "../state/paths.ts";
import { openIndex } from "./index.ts";
import { recordEvent } from "./store.ts";

export interface CostCorrectionCounts { corrected: number; unchanged: number; unreadable: number }

const EPSILON = 0.000001;

interface Row { at: string; issue: number | null; run_id: string | null; agent: string | null; payload: string }

/**
 * Spec 253 AC-2: before PR #1038 a resumed Claude run recorded the session's total cost. For each such `run.ended`, records
 * one `run.cost_corrected` with the cost the run added, computed by the adapter's own reading of the run's events. Runs once.
 */
export async function correctResumedCosts(paths: StatePaths, log: (rec: Record<string, unknown>) => void = () => {}): Promise<CostCorrectionCounts> {
  try {
    const { at: _at, ...stored } = JSON.parse(await readFile(paths.costCorrections, "utf8"));
    return stored as CostCorrectionCounts;
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  const counts: CostCorrectionCounts = { corrected: 0, unchanged: 0, unreadable: 0 };
  const db = openIndex(paths, { log });
  let ended: Row[];
  let done: Set<string>;
  try {
    ended = db.prepare("SELECT at, issue, run_id, agent, payload FROM events WHERE kind = 'run.ended' ORDER BY at, rowid").all() as unknown as Row[];
    done = new Set((db.prepare("SELECT run_id FROM events WHERE kind = 'run.cost_corrected'").all() as { run_id: string | null }[]).map((r) => r.run_id ?? ""));
  } finally { db.close(); }
  for (const row of ended) {
    let p: Record<string, unknown>;
    try { p = JSON.parse(row.payload) as Record<string, unknown>; } catch { continue; }
    if (!p.resumed_session_id || p.harness !== "claude") continue;
    const runId = String(p.run_id ?? row.run_id ?? "");
    if (!runId || done.has(runId)) continue;
    const recorded = typeof p.cost_usd === "number" ? p.cost_usd : null;
    let cost: number | null = null;
    try {
      const { records } = await readJsonlFile(join(paths.root, String(p.events_path)));
      cost = claudeAdapter.usage(records).cost_usd;
    } catch { cost = null; }
    if (cost === null) {
      const tokens = ["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"].reduce((n, k) => n + Number(p[k] ?? 0), 0);
      if (tokens !== 0) { counts.unreadable++; continue; }
      cost = 0;
    }
    if (recorded !== null && Math.abs(cost - recorded) <= EPSILON) { counts.unchanged++; continue; }
    await recordEvent(paths, {
      at: new Date().toISOString(), kind: "run.cost_corrected", run_id: runId,
      ...(row.issue === null ? {} : { issue: row.issue }), ...(row.agent ? { agent: row.agent } : {}),
      payload: { run_id: runId, recorded_cost_usd: recorded, cost_usd: cost },
    });
    done.add(runId);
    counts.corrected++;
  }
  await writeFile(paths.costCorrections, JSON.stringify({ at: new Date().toISOString(), ...counts }) + "\n");
  return counts;
}
