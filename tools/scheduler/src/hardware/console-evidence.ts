// Spec 446 AC-5: the scheduler's step that reads, fences and keeps the hardware evidence document of the delivery
// console. It starts the read-only console-evidence command as a child (through the starter it is handed), accepts the
// output only when the child exited 0 in time, printed at most MAX_EVIDENCE_BYTES, one line of JSON that validates
// against the closed schema, and keeps the accepted document in the state directory. It imports nothing of
// tools/hardware-check/ or tools/hil/, reads no environment, sends no notification and gates no stage.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { validate } from "../schema/validate.ts";
import type { ChildOutcome, ChildStarter } from "./reminders.ts";

export const HARDWARE_EVIDENCE_INTERVAL_MS = 600_000;
export const HARDWARE_EVIDENCE_TIMEOUT_MS = 10_000;
export const MAX_EVIDENCE_BYTES = 16384;
export const EVIDENCE_SCRIPT = "tools/hil/src/console-evidence.ts";

export type FailureReason = "spawn-failed" | "timeout" | "exit-nonzero" | "output-refused";

export interface HardwareEvidenceDeps {
  start: ChildStarter;
  node: string;
  /** Exactly PATH, HOME, PANELATOR_HIL_PORT, GITHUB_ACTIONS and RUNNER_ENVIRONMENT, as far as the process has them. */
  env: Record<string, string>;
  repoDir: string;
  /** `hardware.rig_host` of the configuration. */
  rigHost: boolean;
  /** The `hardware_reminders` block, when there is one. */
  reminders?: { register_dir: string; zone: string; hour: number };
  /** The state path of spec 426 (the rig host's observations). */
  historyPath: string;
  statePath: string;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
}

async function earlier(statePath: string): Promise<unknown> {
  try {
    const v: unknown = JSON.parse(await readFile(statePath, "utf8"));
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    const ev = (v as { evidence?: unknown }).evidence;
    return ev !== null && ev !== undefined && validate("hardware-console-evidence", ev).ok ? ev : null;
  } catch {
    return null;
  }
}

async function write(statePath: string, value: unknown): Promise<void> {
  const tmp = `${statePath}.tmp-${process.pid}`;
  try {
    await mkdir(dirname(statePath), { recursive: true });
    await writeFile(tmp, JSON.stringify(value));
    await rename(tmp, statePath);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

function accept(res: ChildOutcome): { ok: true; evidence: unknown } | { ok: false; reason: FailureReason } {
  if (res.outcome !== "ok") return { ok: false, reason: res.outcome };
  const text = res.stdout;
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_EVIDENCE_BYTES) return { ok: false, reason: "output-refused" };
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (body === "" || body.includes("\n")) return { ok: false, reason: "output-refused" };
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return { ok: false, reason: "output-refused" };
  }
  return validate("hardware-console-evidence", value).ok ? { ok: true, evidence: value } : { ok: false, reason: "output-refused" };
}

/** One pass of the step. Never throws. */
export async function hardwareConsoleEvidence(d: HardwareEvidenceDeps): Promise<void> {
  try {
    const at = d.now().toISOString();
    const args = [join(d.repoDir, EVIDENCE_SCRIPT), "--history", d.historyPath];
    if (d.rigHost) args.push("--rig-host");
    if (d.reminders) args.push("--register", d.reminders.register_dir, "--zone", d.reminders.zone, "--hour", String(d.reminders.hour));
    let res: ChildOutcome;
    try {
      res = await d.start({ command: d.node, args, cwd: d.repoDir, env: d.env, timeoutMs: HARDWARE_EVIDENCE_TIMEOUT_MS, maxBytes: MAX_EVIDENCE_BYTES });
    } catch {
      res = { outcome: "spawn-failed" };
    }
    const r = accept(res);
    if (r.ok) {
      await write(d.statePath, { read: { state: "ok", at }, evidence: r.evidence });
      return;
    }
    d.log({ kind: "hardware-console-evidence-failed", reason: r.reason });
    await write(d.statePath, { read: { state: "failed", at, reason: r.reason }, evidence: await earlier(d.statePath) });
  } catch {
    try {
      d.log({ kind: "hardware-console-evidence-failed", reason: "step-error" });
    } catch {
      // nothing more can be said
    }
  }
}
