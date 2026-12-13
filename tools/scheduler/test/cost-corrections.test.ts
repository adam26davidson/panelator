import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { correctResumedCosts } from "../src/events/cost-corrections.ts";
import { openIndex } from "../src/events/index.ts";
import { recordEvent } from "../src/events/store.ts";
import { validate } from "../src/schema/validate.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const limited = { type: "result", subtype: "success", total_cost_usd: 0.69, usage: zero, model_usage_since_last_result: {} };
const usage = (run_id: string, extra: Record<string, unknown> = {}) => ({
  run_id, issue: 130, stage: "implement", attempt: 1, outcome: "failed", harness: "claude", model: "m", cost_usd: 0.69,
  input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 0, tool_calls: 0, wall_seconds: 2,
  started_at: "2026-11-22T10:30:07.000Z", ended_at: "2026-11-22T10:30:09.000Z", events_path: `runs/${run_id}/events.jsonl`, ...extra,
});

async function world() {
  const p = statePaths(mkdtempSync(join(tmpdir(), "costfix-")));
  await ensureStateDirs(p);
  const put = async (u: Record<string, unknown>, events: unknown[] | null) => {
    if (events) {
      const f = join(p.root, String(u.events_path));
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    }
    await recordEvent(p, { at: String(u.ended_at), kind: "run.ended", issue: 130, run_id: String(u.run_id), payload: u });
  };
  return { p, put };
}
const corrections = (p: ReturnType<typeof statePaths>) => {
  const db = openIndex(p);
  try { return (db.prepare("SELECT run_id, issue, payload FROM events WHERE kind = 'run.cost_corrected'").all() as { run_id: string; issue: number; payload: string }[]).map((r) => ({ ...r, payload: JSON.parse(r.payload) })); } finally { db.close(); }
};

describe("correctResumedCosts (spec 253 AC-2)", () => {
  it("corrects a resumed run's cost once, leaves a first run, and writes its marker", async () => {
    const { p, put } = await world();
    await put(usage("r1"), null);
    await put(usage("r2", { resumed_session_id: "s" }), [limited]);
    expect(await correctResumedCosts(p)).toEqual({ corrected: 1, unchanged: 0, unreadable: 0 });
    const c = corrections(p);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ run_id: "r2", issue: 130, payload: { run_id: "r2", recorded_cost_usd: 0.69, cost_usd: 0 } });
    const line = readFileSync(join(p.events, readFileSyncMonth(p)), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.kind === "run.cost_corrected");
    expect(validate("event", line).ok).toBe(true);
    expect(await correctResumedCosts(p)).toEqual({ corrected: 1, unchanged: 0, unreadable: 0 });
    expect(corrections(p)).toHaveLength(1);
    expect(JSON.parse(readFileSync(p.costCorrections, "utf8")).at).toBeTypeOf("string");
  });
  it("skips a run already corrected and counts a matching cost unchanged", async () => {
    const { p, put } = await world();
    await put(usage("r3", { resumed_session_id: "s", cost_usd: 0 }), [limited]);
    await put(usage("r4", { resumed_session_id: "s" }), [limited]);
    await recordEvent(p, { at: "2026-12-13T00:00:00.000Z", kind: "run.cost_corrected", run_id: "r4", payload: { run_id: "r4", recorded_cost_usd: 0.69, cost_usd: 0 } });
    expect(await correctResumedCosts(p)).toEqual({ corrected: 0, unchanged: 1, unreadable: 0 });
  });
  it("a missing events file: zero tokens correct to 0, tokens are unreadable", async () => {
    const { p, put } = await world();
    await put(usage("r5", { resumed_session_id: "s" }), null);
    await put(usage("r6", { resumed_session_id: "s", output_tokens: 50 }), null);
    expect(await correctResumedCosts(p)).toEqual({ corrected: 1, unchanged: 0, unreadable: 1 });
    expect(corrections(p).map((c) => c.run_id)).toEqual(["r5"]);
  });
});

function readFileSyncMonth(p: ReturnType<typeof statePaths>) {
  return new Date().toISOString().slice(0, 7) + ".jsonl";
}
