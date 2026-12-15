import type { HilResult } from "../../src/firmware/hil.ts";
import type { HilCheckRun } from "../../src/github/types.ts";

export function hilResult(outcome: HilResult["outcome"], extra: Partial<HilResult> = {}, board: Partial<HilResult["board"]> = {}): HilResult {
  const status = outcome === "bricked" || outcome === "absent" ? outcome : "ok";
  return {
    outcome, kind: "pr", sha: "a".repeat(40), run_id: 900,
    board: { status, firmware_sha: "a".repeat(40), uptime_s: 10, resets: 0, free_heap: 1, free_psram: 1, ...board },
    tests: outcome === "fail" ? [{ name: "push-screen", status: "fail", duration_ms: 5, message: "no frame seen" }]
      : outcome === "rig" ? [{ name: "relay-traffic", status: "fail", duration_ms: 5, message: "link degraded: rx rose by 66", cause: "link" }] : [],
    log: "serial tail", ...extra,
  };
}

export function hilRun(id: number, outcome: HilResult["outcome"], extra: Partial<HilResult> = {}, completed_at = "2026-12-01T00:00:00Z", board: Partial<HilResult["board"]> = {}): HilCheckRun {
  return { id, status: "completed", conclusion: outcome === "pass" ? "success" : "failure", completed_at, html_url: null, output_text: JSON.stringify(hilResult(outcome, extra, board)) };
}
