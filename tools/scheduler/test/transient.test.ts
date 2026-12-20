import { describe, expect, it } from "vitest";
import { RequestError } from "octokit";
import { join } from "node:path";
import { claudeAdapter } from "../src/adapters/claude.ts";
import { readJsonlFile } from "../src/adapters/jsonl.ts";
import { forgiveTransientChainErrors, outageBackoffS, OUTAGE_ALARM_MS, OUTAGE_CEILING_MS, failureCause, transientCause, transientRun, HARNESS_AUTH } from "../src/chain/transient.ts";
import { ledgerOf, initialChainState, POSTPONE_WAIT_S } from "../src/chain/machine.ts";

const errno = (code: string, message = `${code} x`) => Object.assign(new Error(message), { code });
const gh = (status: number, message = "x", headers: Record<string, string> = {}) =>
  new RequestError(message, status, { request: { method: "GET", url: "https://api.github.com/x", headers: {} }, response: { status, url: "", headers, data: { message } } });
/** What a failed execFile of git looks like: the message carries the command and git's stderr. */
const gitErr = (cmd: string, stderr: string) => Object.assign(new Error(`Command failed: git ${cmd}\n${stderr}`), { code: 128, stderr });

describe("transientCause (spec 015 AC-4)", () => {
  it("classifies DNS and socket errors by code", () => {
    expect(transientCause(errno("EAI_AGAIN", "getaddrinfo EAI_AGAIN api.github.com"))).toBe("EAI_AGAIN");
    expect(transientCause(errno("ENOTFOUND"))).toBe("ENOTFOUND");
    expect(transientCause(errno("ECONNRESET", "read ECONNRESET"))).toBe("ECONNRESET");
    expect(transientCause(errno("ETIMEDOUT"))).toBe("ETIMEDOUT");
    expect(transientCause(errno("UND_ERR_CONNECT_TIMEOUT"))).toBe("UND_ERR_CONNECT_TIMEOUT");
    expect(transientCause(new Error("socket hang up"))).toBe("socket hang up");
  });

  it("looks through Octokit's wrapped fetch failure to its cause", () => {
    const fetchFailed = Object.assign(new TypeError("fetch failed"), { cause: errno("EAI_AGAIN", "getaddrinfo EAI_AGAIN api.github.com") });
    const wrapped = Object.assign(new RequestError("getaddrinfo EAI_AGAIN api.github.com", 500, { request: { method: "GET", url: "u", headers: {} } }), { cause: fetchFailed });
    expect(transientCause(wrapped)).toBe("EAI_AGAIN");
    // A message alone carries the code too (an error rethrown with the message only).
    expect(transientCause(new Error("getaddrinfo EAI_AGAIN api.github.com"))).toBe("EAI_AGAIN");
  });

  it("classifies GitHub 5xx as transient and 4xx, rate limits included, as genuine", () => {
    expect(transientCause(gh(502, "Bad Gateway"))).toBe("HTTP 502");
    expect(transientCause(gh(503, "Service Unavailable"))).toBe("HTTP 503");
    expect(transientCause(gh(404, "Not Found"))).toBeNull();
    expect(transientCause(gh(422, "Validation Failed"))).toBeNull();
    expect(transientCause(gh(403, "You have exceeded a secondary rate limit", { "retry-after": "60" }))).toBeNull();
    expect(transientCause(gh(429, "API rate limit exceeded"))).toBeNull();
  });

  it("classifies git transport failures by git's message", () => {
    expect(transientCause(gitErr("fetch -q origin", "fatal: unable to access 'https://github.com/o/r/': Could not resolve host: github.com"))).toBe("Could not resolve host");
    expect(transientCause(gitErr("ls-remote --heads origin x", "ssh: Could not resolve hostname github.com: Temporary failure in name resolution\nfatal: Could not read from remote repository."))).toBe("Could not resolve hostname");
    expect(transientCause(gitErr("push", "error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502"))).toBe("RPC failed");
    expect(transientCause(gitErr("fetch", "fatal: The remote end hung up unexpectedly"))).toBe("The remote end hung up unexpectedly");
  });

  it("matches git's messages whatever their case", () => {
    expect(transientCause(gitErr("fetch", "fatal: the remote end hung up unexpectedly"))).toBe("The remote end hung up unexpectedly");
    expect(transientCause(gitErr("fetch", "fatal: unable to access 'https://github.com/o/r/': could not resolve host: github.com"))).toBe("Could not resolve host");
  });

  it("classifies undici's body timeout and an aborted or timed-out request as transient", () => {
    expect(transientCause(errno("UND_ERR_BODY_TIMEOUT"))).toBe("UND_ERR_BODY_TIMEOUT");
    expect(transientCause(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }))).toBe("AbortError");
    expect(transientCause(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))).toBe("TimeoutError");
    // Octokit wraps the fetch's AbortError as a 500 whose cause it is.
    const wrapped = Object.assign(new RequestError("This operation was aborted", 500, { request: { method: "GET", url: "u", headers: {} } }), { cause: Object.assign(new Error("This operation was aborted"), { name: "AbortError" }) });
    expect(transientCause(wrapped)).not.toBeNull();
  });

  it("never classifies a 4xx as transient, whatever its message says", () => {
    expect(transientCause(gh(403, "upstream said ECONNRESET"))).toBeNull();
    expect(transientCause(gh(404, "Could not resolve host"))).toBeNull();
  });

  it("classifies everything else as genuine", () => {
    expect(transientCause(gitErr("rebase origin/main", "CONFLICT (content): Merge conflict in a.txt"))).toBeNull();
    expect(transientCause(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBeNull();
    expect(transientCause(new Error("boom"))).toBeNull();
    expect(transientCause("a string")).toBeNull();
    expect(transientCause(null)).toBeNull();
  });

  it("stops after five levels of cause", () => {
    let e: Error = errno("EAI_AGAIN");
    for (let i = 0; i < 6; i++) e = Object.assign(new Error(`wrap ${i}`), { cause: e });
    expect(transientCause(e)).toBeNull();
  });
});

describe("outageBackoffS (spec 015 AC-5)", () => {
  it("doubles from 60 s and caps at POSTPONE_WAIT_S", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(outageBackoffS)).toEqual([60, 120, 240, 480, 960, POSTPONE_WAIT_S, POSTPONE_WAIT_S, POSTPONE_WAIT_S]);
    expect(OUTAGE_ALARM_MS).toBe(2 * 3600_000);
    expect(OUTAGE_CEILING_MS).toBe(24 * 3600_000);
  });
});

describe("forgiveTransientChainErrors (spec 015 AC-11)", () => {
  const base = ledgerOf(initialChainState(13));
  it("lowers chainErrors once per transient chain-error entry and marks the entry", () => {
    const ledger = { ...base, chainErrors: 1, history: ["plan attempt 1 failed: x", "chain error in verify: getaddrinfo EAI_AGAIN api.github.com"] };
    const r = forgiveTransientChainErrors(ledger);
    expect(r.forgiven).toBe(1);
    expect(r.ledger.chainErrors).toBe(0);
    expect(r.ledger.history).toEqual(["plan attempt 1 failed: x", "chain error in verify (transient, not counted): getaddrinfo EAI_AGAIN api.github.com"]);
    // Idempotent: a second pass forgives nothing.
    expect(forgiveTransientChainErrors(r.ledger)).toEqual({ ledger: r.ledger, forgiven: 0 });
  });
  it("keeps a genuine chain error and never goes below 0", () => {
    const ledger = { ...base, chainErrors: 0, history: ["chain error in fix: boom", "chain error in verify: Command failed: git fetch\nfatal: Could not resolve host: github.com"] };
    const r = forgiveTransientChainErrors(ledger);
    expect(r.forgiven).toBe(1);
    expect(r.ledger.chainErrors).toBe(0);
    expect(r.ledger.history[0]).toBe("chain error in fix: boom");
  });
  it("never forgives a chain error recorded since spec 015: past the ceiling, or a genuine 4xx naming a network code (AC-11, AC-13)", () => {
    const ledger = { ...base, chainErrors: 1, history: [
      "chain error in verify (counted): outage past ceiling: getaddrinfo EAI_AGAIN api.github.com",
      "chain error in fix (counted): upstream said ECONNRESET",
    ] };
    expect(forgiveTransientChainErrors(ledger)).toEqual({ ledger, forgiven: 0 });
  });
});

describe("transientRun (spec 045 AC-1)", () => {
  const LIVE = "API Error: Can't reach the API server — check your internet or DNS (EAI_AGAIN)";
  const j = (reason: string | null, apiErrorStatus: number | null, outcome: "failed" | "timeout" | "bounds" | "ok" = "failed") => ({ outcome, reason, apiErrorStatus, finalText: null });
  it("labels the live reason by its code and the same message without one by the message", () => {
    expect(transientCause(new Error(LIVE))).toBe("EAI_AGAIN");
    expect(transientRun(j(LIVE, null))).toBe("EAI_AGAIN");
    expect(transientRun(j("API Error: Can't reach the API server", null))).toBe("Can't reach the API server");
    expect(transientRun(j("api error: CAN\u2019T REACH THE API SERVER (check)", null))).toBe("Can't reach the API server");
  });
  it("treats a 5xx as transient and names it", () => {
    expect(transientRun(j("overloaded", 529))).toBe("HTTP 529");
  });
  it("treats every other class as genuine", () => {
    expect(transientRun(j("read ECONNRESET", 401))).toBeNull();
    expect(transientRun(j("rate limited", 429))).toBeNull();
    expect(transientRun(j("exit 1", null))).toBeNull();
    expect(transientRun(j("result: invalid", null))).toBeNull();
    expect(transientRun(j("max turns reached", null, "bounds"))).toBeNull();
    expect(transientRun(j("max budget reached", null, "bounds"))).toBeNull();
    expect(transientRun(j("stage timeout", null, "timeout"))).toBeNull();
  });
});

describe("ENOSPC (spec 059 AC-1)", () => {
  it("labels Node's error code, git's stderr and the pre-flight error", () => {
    expect(transientCause(Object.assign(new Error("write failed"), { code: "ENOSPC" }))).toBe("ENOSPC");
    expect(transientCause(Object.assign(new Error("Command failed: git commit"), { stderr: "fatal: unable to write: No space left on device" }))).toBe("ENOSPC");
    expect(transientCause(Object.assign(new Error("host space low: /tmp has 100 MiB free and 5000 free inodes (floor 512 MiB, 1000 inodes)"), { code: "ENOSPC" }))).toBe("ENOSPC");
    expect(transientCause(new Error("enospc: no space left on device"))).toBe("ENOSPC");
    expect(transientCause({ message: "wrapped", cause: { code: "ENOSPC" } })).toBe("ENOSPC");
  });
  it("keeps a GitHub 422 naming ENOSPC genuine", () => {
    expect(transientCause(Object.assign(new Error("Validation failed: ENOSPC"), { status: 422 }))).toBeNull();
  });
  it("forgives a chain error entry recorded before this spec", () => {
    const ledger = { ...ledgerOf(initialChainState(13)), chainErrors: 1, history: ["chain error in implement: ENOSPC: no space left on device, mkdir '/x'"] };
    const r = forgiveTransientChainErrors(ledger);
    expect(r.forgiven).toBe(1);
    expect(r.ledger.chainErrors).toBe(0);
  });
});

describe("failureCause (spec 093 AC-3)", () => {
  it("returns the transient label, else the first line cut to 60 code points", () => {
    expect(failureCause("result: invalid", null)).toBe("result: invalid");
    expect(failureCause("outage past ceiling: API Error: Can't reach the API server (EAI_AGAIN)", "EAI_AGAIN")).toBe("EAI_AGAIN");
    const long = "standing input: /records/0 must have required property 'where'; /records/1 ...";
    expect(failureCause(long, null)).toBe(Array.from(long).slice(0, 60).join("").trim());
    expect(failureCause("exit 1\nstack ...", null)).toBe("exit 1");
    expect(failureCause("", null)).toBe("unknown error");
    expect(failureCause("  \n", null)).toBe("unknown error");
    expect(failureCause("boom", "")).toBe("boom");
  });
  it("does not split an astral character at the cut", () => {
    const text = `${"a".repeat(59)}😀${"b".repeat(10)}`;
    const out = failureCause(text, null);
    expect(Array.from(out)).toHaveLength(60);
    expect(Array.from(out).at(-1)).toBe("😀");
  });
});

describe("outageAgeMs (spec 100 AC-8)", () => {
  it("is the age less the downtime, never negative", async () => {
    const { outageAgeMs } = await import("../src/chain/transient.ts");
    expect(outageAgeMs("2026-11-01T00:00:00Z", Date.parse("2026-11-02T06:00:00Z"), 29 * 3600_000)).toBe(3600_000);
    expect(outageAgeMs("2026-11-01T00:00:00Z", Date.parse("2026-11-01T01:00:00Z"), 5 * 3600_000)).toBe(0);
  });
});

describe("a run whose harness login failed (spec 118 AC-2)", () => {
  const failed = (apiErrorStatus: number | null, over: object = {}) => ({ outcome: "failed" as const, reason: "no", apiErrorStatus, finalText: null, ...over });
  it("is transient with HARNESS_AUTH for the recorded stream and for a 401", async () => {
    const records = (await readJsonlFile(join(import.meta.dirname, "fixtures", "streams", "claude-auth-failed.jsonl"))).records;
    expect(HARNESS_AUTH).toBe("HARNESS_AUTH");
    expect(transientRun(claudeAdapter.judge(records, 1, false))).toBe(HARNESS_AUTH);
    expect(transientRun(failed(401, { authFailed: true }))).toBe(HARNESS_AUTH);
  });
  it("leaves every other 4xx genuine", () => {
    expect(transientRun(failed(400))).toBeNull();
    expect(transientRun(failed(429))).toBeNull();
    expect(transientRun(failed(401))).toBeNull();
  });
  it("is a transient cause by the error's code only, never by a message or stderr that holds the word", () => {
    expect(transientCause(errno(HARNESS_AUTH, "run x could not authenticate the harness: y"))).toBe(HARNESS_AUTH);
    expect(transientCause(new Error("the label HARNESS_AUTH in a message"))).toBeNull();
    expect(transientCause(Object.assign(new Error("x"), { stderr: "HARNESS_AUTH" }))).toBeNull();
  });
});

describe("HARNESS_START (spec 344 AC-6)", () => {
  it("is read from the error's code only, never from its message", () => {
    expect(transientCause(Object.assign(new Error("run r did not start: spawn: spawn E2BIG"), { code: "HARNESS_START" }))).toBe("HARNESS_START");
    expect(transientCause(new Error("HARNESS_START"))).toBeNull();
    expect(transientCause(new Error("run r did not start: spawn: spawn E2BIG"))).toBeNull();
  });
});
