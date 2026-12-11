import { readFile } from "node:fs/promises";
import type { ConsoleConfig } from "../config.ts";
import { SNAPSHOT_MAX_BYTES, type Trimmed } from "./state.ts";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Log = (rec: Record<string, unknown>) => void;

/** The scheduler's API key, from `credentials_path` (`{"api_key": "..."}`, mode 0600); never logged. */
export async function readApiKey(path: string): Promise<string> {
  const j = JSON.parse(await readFile(path, "utf8")) as { api_key?: unknown };
  if (typeof j.api_key !== "string" || !j.api_key) throw new Error("console credentials hold no api_key");
  return j.api_key;
}

export interface PusherDeps {
  cfg: ConsoleConfig; build: () => Promise<{ generated_at: string; trimmed?: Trimmed }>; fetch: Fetch; readKey?: () => Promise<string>;
  now: () => Date; log: Log;
  /** Test seam for the debounce timer. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  /** The PUT's abort timeout (default 10 s), so a console that accepts and never answers cannot hold the queue. */
  timeout_ms?: number;
}

/** A failed attempt whose `push-failed` record carries fields beside the reason. */
class PushError extends Error {
  readonly extra: Record<string, unknown>;
  constructor(message: string, extra: Record<string, unknown>) { super(message); this.extra = extra; }
}

/** Spec 219 AC-5: the answer's text for the log, the key replaced before line breaks are flattened and the text cut, so no part of it is logged. */
function answerText(body: string, apiKey: string): string {
  const t = apiKey ? body.split(apiKey).join("[redacted]") : body;
  return t.replace(/[\r\n]/g, " ").slice(0, 200);
}

/** Spec 051 AC-3: push the snapshot when it changed or `push_min_s` has passed; event pushes are debounced; outcomes push at once. */
export class ConsolePusher {
  #d: PusherDeps;
  #last: string | null = null;
  #lastAt = -Infinity;
  #failed: string | null = null;
  /** Whether the snapshot built for the previous attempt was cut (spec 219 AC-3). */
  #trimmed = false;
  #lastTry = -Infinity;
  #timer: unknown = null;
  #inflight: Promise<boolean> = Promise.resolve(true);
  constructor(d: PusherDeps) { this.#d = d; }

  async #push(): Promise<boolean> {
    const d = this.#d;
    this.#lastTry = d.now().getTime();
    try {
      const snap = await d.build();
      const cut = snap.trimmed !== undefined;
      if (cut && !this.#trimmed) d.log({ kind: "console", status: "snapshot-trimmed", trimmed: snap.trimmed, limit_bytes: SNAPSHOT_MAX_BYTES });
      else if (!cut && this.#trimmed) d.log({ kind: "console", status: "snapshot-fits" });
      this.#trimmed = cut;
      const { generated_at: _g, ...rest } = snap;
      const key = JSON.stringify(rest);
      const body = JSON.stringify(snap);
      const bytes = Buffer.byteLength(body, "utf8");
      if (bytes > SNAPSHOT_MAX_BYTES) throw new PushError(`snapshot over ${SNAPSHOT_MAX_BYTES} bytes after trimming`, { bytes });
      const apiKey = await (d.readKey ?? (() => readApiKey(d.cfg.credentials_path)))();
      const res = await d.fetch(`${d.cfg.url}/state`, { method: "PUT", signal: AbortSignal.timeout(d.timeout_ms ?? 10_000), headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" }, body });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text ? `PUT /state answered ${res.status}: ${answerText(text, apiKey)}` : `PUT /state answered ${res.status}`);
      }
      this.#last = key;
      this.#lastAt = d.now().getTime();
      if (this.#failed) d.log({ kind: "console", status: "push-recovered" });
      this.#failed = null;
      return true;
    } catch (e) {
      const msg = (e as Error).message;
      if (this.#failed !== msg) d.log({ kind: "console", status: "push-failed", reason: msg, ...(e instanceof PushError ? e.extra : {}) });
      this.#failed = msg;
      return false;
    }
  }

  /** Serialised so two triggers never race on the last-pushed record. */
  #run(): Promise<boolean> {
    const p = this.#inflight.then(() => this.#push());
    this.#inflight = p.catch(() => false);
    return p;
  }

  /** The tick's push: when the snapshot differs from the last pushed one, or `push_min_s` has passed. Never throws. */
  async tick(): Promise<void> {
    const d = this.#d;
    const elapsed = d.now().getTime() - this.#lastAt;
    if (elapsed >= d.cfg.push_min_s * 1000 || this.#failed !== null || this.#last === null) { await this.#run(); return; }
    const { generated_at: _g, ...rest } = await d.build().catch(() => ({ generated_at: "" }));
    if (JSON.stringify(rest) !== this.#last) await this.#run();
  }

  /** A change's own outcome: pushed at once. */
  async now(): Promise<void> { await this.#run(); }

  /** An event outside the tick: one push per `push_min_s` counted from the last attempt, failed or not; a burst of events shares one timer. */
  notify(): void {
    const d = this.#d;
    if (this.#timer) return;
    const wait = Math.max(0, this.#lastTry + d.cfg.push_min_s * 1000 - d.now().getTime());
    const fire = () => { this.#timer = null; void this.#run(); };
    this.#timer = (d.setTimer ?? setTimeout)(fire, wait);
  }

  /** Resolves when every push queued so far has finished (tests, shutdown). */
  async idle(): Promise<void> { await this.#inflight; }

  stop(): void { if (this.#timer) clearTimeout(this.#timer as NodeJS.Timeout); this.#timer = null; }
}
