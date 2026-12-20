// Test helper (spec 351): a preload (`node --import`) that answers every request of a real service process from memory.
// PANELATOR_NET_DIR holds `mode` (read at each request) and receives `requests`, one line per request.
// Modes: up; down (every request fails to resolve); hang (no request answers until aborted); deny (the token is 401).
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.PANELATOR_NET_DIR;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init.method ?? "GET";
  const mode = readFileSync(join(dir, "mode"), "utf8").trim();
  appendFileSync(join(dir, "requests"), `${method} ${url.host}${url.pathname}\n`);
  if (mode === "down") throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" }) });
  if (mode === "hang") {
    return new Promise((_resolve, reject) => {
      // A pending request holds the process open, as a socket would.
      const held = setInterval(() => {}, 1000);
      init.signal?.addEventListener("abort", () => { clearInterval(held); reject(init.signal.reason); });
    });
  }
  // The App client's pagination reads the response's own URL.
  const answer = (body, status) => Object.defineProperty(json(body, status), "url", { value: url.href });
  if (method === "HEAD") return new Response(null, { status: 200 });
  if (url.pathname.endsWith("/access_tokens")) return mode === "deny" ? answer({ message: "Bad credentials" }, 401) : answer({ token: "ghs_test", expires_at: "2099-01-01T00:00:00Z", permissions: {}, repository_selection: "selected" }, 201);
  if (url.pathname === "/app") return answer({ id: 1, slug: "bot" });
  if (url.pathname === "/app/installations") return answer([{ id: 1, repository_selection: "selected" }]);
  if (url.pathname === "/installation/repositories") return answer({ total_count: 1, repositories: [{ full_name: "o/r" }] });
  return answer([]);
};
