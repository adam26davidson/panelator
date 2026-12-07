import type { Fetch } from "./push.ts";

/**
 * `console check` (spec 129 AC-4): the requests that show a deployed console works, from the laptop. The API key is read
 * from its file and sent in a header; it is in no output line.
 */
export interface CheckConsoleOptions {
  url: string;
  /** The OAuth app's client id; empty before the app exists. */
  clientId: string;
  readKey: () => Promise<string>;
  build: () => Promise<unknown>;
  /** The last change id recorded here; the changes after it are listed and none is applied. */
  cursor: () => Promise<number>;
  fetch: Fetch;
}

export interface CheckLine { ok: boolean; detail: string }

const TIMEOUT_MS = 30_000;
const AUTHORIZE = "https://github.com/login/oauth/authorize";

const get = (fetch: Fetch, url: string, init: RequestInit = {}) => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });

/** Check 5, also the `console-sign-in` credential probe: where the sign-in route sends a browser. */
export async function checkSignIn(o: { url: string; clientId: string; fetch: Fetch }): Promise<CheckLine> {
  const res = await get(o.fetch, `${o.url}/auth/login`);
  const status = String(res.status);
  if (!o.clientId) return res.status === 503 ? { ok: true, detail: `${status} (sign-in not configured yet)` } : { ok: false, detail: `${status}, expected 503 without a client id` };
  if (res.status !== 302) return { ok: false, detail: `${status}, expected a 302 to GitHub` };
  const to = URL.parse(res.headers.get("location") ?? "");
  if (!to || `${to.origin}${to.pathname}` !== AUTHORIZE) return { ok: false, detail: `${status}, not a redirect to ${AUTHORIZE}` };
  if (to.searchParams.get("client_id") !== o.clientId) return { ok: false, detail: `${status}, the redirect carries another client id` };
  return { ok: true, detail: status };
}

export async function checkConsole(o: CheckConsoleOptions): Promise<{ lines: string[]; ok: boolean }> {
  const url = o.url.replace(/\/+$/, "");
  let key: string | null = null;
  let noKey = "";
  try {
    key = await o.readKey();
  } catch (e) {
    noKey = `no API key: ${(e as Error).message}`;
  }
  const auth = () => {
    if (key === null) throw new Error(noKey);
    return { authorization: `Bearer ${key}` };
  };

  const checks: [string, () => Promise<CheckLine>][] = [
    ["GET /", async () => {
      const res = await get(o.fetch, `${url}/`);
      const ok = res.status === 200 && (res.headers.get("content-type") ?? "").includes("text/html");
      return { ok, detail: ok ? "200" : `${res.status}, expected 200 with HTML` };
    }],
    ["GET /state without a session", async () => {
      const res = await get(o.fetch, `${url}/state`);
      const leaked = /"(snapshot|generated_at)"/.test(await res.text());
      if (leaked) return { ok: false, detail: `${res.status}, a snapshot was returned` };
      return { ok: res.status === 401, detail: res.status === 401 ? "401" : `${res.status}, expected 401` };
    }],
    ["PUT /state", async () => {
      const headers = { ...auth(), "content-type": "application/json" };
      const res = await get(o.fetch, `${url}/state`, { method: "PUT", headers, body: JSON.stringify(await o.build()) });
      return { ok: res.ok, detail: String(res.status) };
    }],
    ["GET /changes", async () => {
      const headers = auth();
      const res = await get(o.fetch, `${url}/changes?after=${await o.cursor()}&wait=1`, { headers });
      if (res.status !== 200) return { ok: false, detail: `${res.status}, expected 200` };
      const body = (await res.json().catch(() => null)) as { changes?: unknown } | null;
      return Array.isArray(body?.changes) ? { ok: true, detail: `200 (${body.changes.length} pending, none applied)` } : { ok: false, detail: "200, not a list of changes" };
    }],
    ["GET /auth/login", () => checkSignIn({ url, clientId: o.clientId, fetch: o.fetch })],
  ];

  const lines: string[] = [];
  let ok = true;
  for (const [name, run] of checks) {
    let r: CheckLine;
    try {
      r = await run();
    } catch (e) {
      r = { ok: false, detail: (e as Error).message };
    }
    // An error message could quote a request header.
    const detail = key ? r.detail.split(key).join("<key>") : r.detail;
    ok &&= r.ok;
    lines.push(`${r.ok ? "ok" : "failed"}  ${name}: ${detail}`);
  }
  return { lines, ok };
}
