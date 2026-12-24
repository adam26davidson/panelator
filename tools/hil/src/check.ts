// The check run over the REST API (spec 106 AC-10), with the job's token.
import { OUTPUT_LIMIT, type HilResult } from "./result.ts";

export interface CheckApi {
  fetch: typeof fetch;
  apiUrl: string;
  repo: string;
  token: string;
  sleep: (ms: number) => Promise<void>;
}

/** A failed request; `status` is null when fetch threw. */
export class CheckError extends Error {
  readonly status: number | null;
  readonly body: string;

  constructor(message: string, status: number | null, body: string) {
    super(message);
    this.name = "CheckError";
    this.status = status;
    this.body = body;
  }
}

const WAITS_MS = [5000, 15000, 45000];

async function send(api: CheckApi, method: string, path: string, body: unknown): Promise<Response> {
  return api.fetch(`${api.apiUrl}/repos/${api.repo}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${api.token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function call(api: CheckApi, method: string, path: string, body: unknown): Promise<{ id: number }> {
  const res = await send(api, method, path, body);
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    throw new CheckError(`${method} ${path}: ${res.status} ${text}`, res.status, text);
  }
  return (await res.json()) as { id: number };
}

/** `detailsUrl`: the producing workflow run's URL (spec 424 AC-4); left out when unknown. */
export async function createCheck(api: CheckApi, name: string, sha: string, detailsUrl?: string): Promise<number> {
  const made = await call(api, "POST", "/check-runs", { name, head_sha: sha, status: "in_progress", ...(detailsUrl ? { details_url: detailsUrl } : {}) });
  return made.id;
}

export function summaryOf(result: HilResult): string {
  if (result.tests.length === 0) return result.reason ?? "no tests ran";
  return result.tests.map((t) => `${t.name}: ${t.status}${t.cause ? ` [${t.cause}]` : ""}${t.message ? ` (${t.message.replace(/\s+/g, " ")})` : ""}`).join("\n");
}

/** The summary at most OUTPUT_LIMIT characters: whole lines, then `… <k> more tests` (spec 258 AC-2). */
export function fitSummary(summary: string): string {
  if (summary.length <= OUTPUT_LIMIT) return summary;
  const lines = summary.split("\n");
  let used = 0;
  let keep = 0;
  for (let m = 0; m < lines.length; m++) {
    used += lines[m]!.length + 1;
    const tail = `… ${lines.length - m - 1} more tests`;
    if (used + tail.length > OUTPUT_LIMIT) break;
    keep = m + 1;
  }
  return [...lines.slice(0, keep), `… ${lines.length - keep} more tests`].join("\n");
}

export async function completeCheck(api: CheckApi, id: number, result: HilResult): Promise<void> {
  const path = `/check-runs/${id}`;
  const body = {
    status: "completed",
    conclusion: result.outcome === "pass" ? "success" : "failure",
    output: { title: `hil: ${result.outcome}`, summary: fitSummary(summaryOf(result)), text: JSON.stringify(result) },
  };
  for (let attempt = 0; ; attempt++) {
    let failure: CheckError;
    try {
      const res = await send(api, "PATCH", path, body);
      if (res.ok) return;
      const text = (await res.text()).slice(0, 300);
      failure = new CheckError(`PATCH ${path}: ${res.status} ${text}`, res.status, text);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failure = new CheckError(`PATCH ${path}: ${msg}`, null, msg.slice(0, 300));
    }
    const passing = failure.status === null || failure.status === 429 || failure.status >= 500;
    if (!passing || attempt >= WAITS_MS.length) throw failure;
    await api.sleep(WAITS_MS[attempt]!);
  }
}
