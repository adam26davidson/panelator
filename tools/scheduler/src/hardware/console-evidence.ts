// Spec 446 AC-5: the scheduler's step that reads the bounded hardware evidence document for the
// maintainer console. It starts the read-only command as a child, fences what the child prints by
// size, shape and the closed schema of the document, and keeps the last accepted document with the
// state of the last read. It imports nothing of the hardware-check or hil packages, starts no
// process itself (the starter is a dependency), sends no notification, never throws, and its log
// line names the reason and nothing of the output.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { validate } from "../schema/validate.ts";
import type { ChildOutcome, ChildStarter } from "./reminders.ts";

export const HARDWARE_EVIDENCE_INTERVAL_MS = 600_000;
export const EVIDENCE_TIMEOUT_MS = 10_000;
export const MAX_EVIDENCE_BYTES = 16384;
export const EVIDENCE_SCRIPT = "tools/hil/src/console-evidence.ts";

export type ReadFailure = "spawn-failed" | "timeout" | "exit-nonzero" | "output-refused";
export type EvidenceRead = { state: "ok"; at: string } | { state: "failed"; at: string; reason: ReadFailure };
export interface EvidenceFile { read: EvidenceRead; evidence: unknown }

export interface HardwareConsoleEvidenceDeps {
  start: ChildStarter;
  node: string;
  /** Exactly PATH, HOME, PANELATOR_HIL_PORT, GITHUB_ACTIONS and RUNNER_ENVIRONMENT (those that are set). */
  env: Record<string, string>;
  repoDir: string;
  rigHost: boolean;
  block?: { register_dir: string; zone: string; hour: number };
  historyPath: string;
  statePath: string;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
}

/** The accepted document for one line of JSON that validates against the closed schema, null otherwise. */
export function acceptEvidence(output: string): unknown | null {
  try {
    if (typeof output !== "string" || Buffer.byteLength(output, "utf8") > MAX_EVIDENCE_BYTES) return null;
    const line = output.endsWith("\n") ? output.slice(0, -1) : output;
    if (line === "" || line.includes("\n") || line.includes("\r")) return null;
    const v: unknown = JSON.parse(line);
    return validate("hardware-console-evidence", v).ok ? v : null;
  } catch {
    return null;
  }
}

/** The state file as the snapshot reads it: one that validates, or null. */
export async function readEvidenceFile(path: string): Promise<EvidenceFile | null> {
  try {
    const f: unknown = JSON.parse(await readFile(path, "utf8"));
    return validate("console-state", f, "hardware").ok ? (f as EvidenceFile) : null;
  } catch {
    return null;
  }
}

export async function hardwareConsoleEvidence(d: HardwareConsoleEvidenceDeps): Promise<void> {
  try {
    const earlier = (await readEvidenceFile(d.statePath))?.evidence ?? null;
    const args = [join(d.repoDir, EVIDENCE_SCRIPT), "--history", d.historyPath];
    if (d.rigHost) args.push("--rig-host");
    if (d.block) args.push("--register", d.block.register_dir, "--zone", d.block.zone, "--hour", String(d.block.hour));
    let res: ChildOutcome;
    try {
      res = await d.start({ command: d.node, args, cwd: d.repoDir, env: d.env, timeoutMs: EVIDENCE_TIMEOUT_MS, maxBytes: MAX_EVIDENCE_BYTES });
    } catch {
      res = { outcome: "spawn-failed" };
    }
    const at = d.now().toISOString();
    let out: EvidenceFile;
    if (res.outcome !== "ok") out = { read: { state: "failed", at, reason: res.outcome }, evidence: earlier };
    else {
      const doc = acceptEvidence(res.stdout);
      out = doc === null ? { read: { state: "failed", at, reason: "output-refused" }, evidence: earlier } : { read: { state: "ok", at }, evidence: doc };
    }
    if (out.read.state === "failed") d.log({ kind: "hardware-console-evidence-failed", reason: out.read.reason });
    await mkdir(dirname(d.statePath), { recursive: true });
    const tmp = `${d.statePath}.tmp-${process.pid}`;
    await writeFile(tmp, `${JSON.stringify(out)}\n`);
    await rename(tmp, d.statePath);
  } catch {
    try {
      d.log({ kind: "hardware-console-evidence-failed", reason: "spawn-failed" });
    } catch {
      // nothing more can be said
    }
  }
}
