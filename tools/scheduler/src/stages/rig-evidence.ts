// Spec 426: dated rig evidence for a stage's prompt. The scheduler starts the read-only
// rig-context command of its own checkout, fences what it prints by size, shape and
// character set, and substitutes a fixed sentence when the fence refuses. It knows nothing
// of the summary's fields, and it never gates a stage.
import { globToRegExp } from "../glob.ts";

export const RIG_WORDS = ["rig", "hil", "hardware", "firmware", "panel", "board", "devkit", "carrier", "wiring", "serial", "usb", "qr", "optical", "flash"] as const;
export const RIG_HEADING = "Rig evidence (panelator-hardware-evidence version 1";
export const RIG_TIMEOUT_MS = 10_000;
export const RIG_MAX_BYTES = 4096;
export const RIG_MAX_LINES = 12;

export const RIG_NOT_SUPPLIED =
  "No rig evidence is supplied, because nothing in this run's input concerns the rig. Read hardware/status.yaml before any claim or request about hardware.";
export const RIG_UNAVAILABLE =
  "Rig evidence could not be made for this run. This is not evidence of any wiring or of a disconnected board. hardware/status.yaml holds the last reported wiring. No optical or on-panel check is requested on this run's input.";
export const RIG_RESUME_LEAD =
  "Rig evidence at this resume, which replaces any earlier rig evidence in this session:";

export interface RigRun {
  profile: string | null;
  texts: (string | undefined)[];
  changedFiles: string[];
  firmwarePaths: string[];
}

const WORD_RE = new RegExp(`(?<![A-Za-z0-9])(?:${RIG_WORDS.join("|")})(?![A-Za-z0-9])`, "i");

export function rigRelevant(run: RigRun): boolean {
  if (run.profile === "firmware") return true;
  if (run.texts.some((t) => typeof t === "string" && WORD_RE.test(t))) return true;
  const globs = run.firmwarePaths.map((g) => globToRegExp(g));
  return run.changedFiles.some((f) => f.startsWith("hardware/") || globs.some((re) => re.test(f)));
}

const ALLOWED = /^[A-Za-z0-9 .,:;()'/_\n-]*$/;

export function acceptRigText(output: string): string | null {
  if (typeof output !== "string") return null;
  const text = output.endsWith("\n") ? output.slice(0, -1) : output;
  if (Buffer.byteLength(output, "utf8") > RIG_MAX_BYTES) return null;
  if (text.split("\n").length > RIG_MAX_LINES) return null;
  if (!text.startsWith(RIG_HEADING)) return null;
  if (!ALLOWED.test(text)) return null;
  return text;
}

export interface RigProcess {
  stdout: { on(event: "data", cb: (chunk: Buffer | string) => void): unknown };
  on(event: "error", cb: (err: unknown) => void): unknown;
  on(event: "close", cb: (code: number | null) => void): unknown;
  kill(): unknown;
}

export interface RigEvidenceDeps {
  start: (cmd: string, args: string[], opts: { cwd: string; env: Record<string, string> }) => RigProcess;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  node: string;
  repoDir: string;
  historyPath: string;
  declared: boolean;
  issue: number;
  log: (entry: Record<string, unknown>) => void;
  env?: Record<string, string | undefined>;
}

const ENV_KEYS = ["PATH", "HOME", "PANELATOR_HIL_PORT", "GITHUB_ACTIONS", "RUNNER_ENVIRONMENT"] as const;

type Reason = "spawn-failed" | "timeout" | "exit-nonzero" | "output-refused";

export async function rigEvidence(deps: RigEvidenceDeps): Promise<string> {
  const fail = (reason: Reason): string => {
    try {
      deps.log({ kind: "rig-evidence-failed", issue: deps.issue, reason });
    } catch {
      // logging never changes the result
    }
    return RIG_UNAVAILABLE;
  };
  try {
    const src = deps.env ?? process.env;
    const env: Record<string, string> = {};
    for (const k of ENV_KEYS) if (typeof src[k] === "string") env[k] = src[k]!;
    const args = ["tools/hil/src/rig-context.ts", "--history", deps.historyPath, ...(deps.declared ? ["--rig-host"] : [])];
    let child: RigProcess;
    try {
      child = deps.start(deps.node, args, { cwd: deps.repoDir, env });
    } catch {
      return fail("spawn-failed");
    }
    const setT = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const clearT = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    const result = await new Promise<Reason | { code: number | null; out: string }>((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const finish = (v: Reason | { code: number | null; out: string }) => {
        if (done) return;
        done = true;
        clearT(timer);
        resolve(v);
      };
      const timer = setT(() => {
        try { child.kill(); } catch { /* ignore */ }
        finish("timeout");
      }, RIG_TIMEOUT_MS);
      child.stdout.on("data", (c) => {
        if (done) return;
        const b = typeof c === "string" ? Buffer.from(c) : c;
        const room = RIG_MAX_BYTES + 1 - size;
        if (room > 0) {
          chunks.push(b.subarray(0, room));
          size += Math.min(room, b.length);
        }
        if (size > RIG_MAX_BYTES) {
          try { child.kill(); } catch { /* ignore */ }
          finish("output-refused");
        }
      });
      child.on("error", () => finish("spawn-failed"));
      child.on("close", (code) => finish({ code, out: Buffer.concat(chunks).toString("utf8") }));
    });
    if (typeof result === "string") return fail(result);
    if (result.code !== 0) return fail("exit-nonzero");
    return acceptRigText(result.out) ?? fail("output-refused");
  } catch {
    return fail("spawn-failed");
  }
}
