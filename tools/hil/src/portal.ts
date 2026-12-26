// The portal driver and the adapter probe (spec 280 AC-4 d, e, AC-5, AC-7): connections on the rig's portal interface made
// through nmcli, each with a name of its own, bound to the interface, with no route and no DNS, and always taken down,
// deleted and its password file removed. Every command is an argument array handed to the process, never a shell string,
// and no password is ever an element: it is in a mode 0600 file in a mode 0700 directory.
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { Agent, request as httpRequest } from "node:http";
import { isIPv4 } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProbeOutcome } from "./lines.ts";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

export interface RunResult { code: number | null; stdout: string; stderr: string; /** Set when the command was stopped at its time limit (spec 494). */ stopped?: boolean }
export type Run = (cmd: string, args: string[], options?: { timeoutMs?: number; env?: Record<string, string> }) => Promise<RunResult>;

/** No shell, including for network names supplied by the rig or the board. */
export const realRun: Run = (cmd, args, options = {}) => new Promise((done) => {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...options.env } });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
  child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
  let stopped = false;
  const timer = setTimeout(() => { stopped = true; child.kill("SIGKILL"); }, options.timeoutMs ?? 60_000);
  child.on("error", (e) => { clearTimeout(timer); done({ code: null, stdout, stderr: stderr + e.message }); });
  child.on("close", (code) => { clearTimeout(timer); done(stopped ? { code, stdout, stderr, stopped } : { code, stdout, stderr }); });
});

export const PORTAL_CONNECTION = "panelator-hil-portal";
export const PROBE_CONNECTION = "panelator-hil-probe";
const BOARD_NAME = /^panelator-[0-9a-f]{4}$/;
const MAC = /([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/gi;
const SCAN_PAUSE_MS = 2000;

/** Every MAC address replaced. */
export const maskMacs = (text: string): string => text.replace(MAC, "<mac>");

/** A failure of a scan or of a join, naming its step. */
export class StepError extends Error {
  readonly step: "scan" | "join";
  constructor(step: "scan" | "join", text: string) {
    super(`${step}: ${text}`);
    this.step = step;
  }
}

/** A successful scan that did not list the requested band; not an adapter failure. */
export class Unlisted extends StepError {}

export interface Deps {
  run: Run;
  iface: string;
  /** Seconds a scan and an activation may take (`portal` of board.json). */
  seconds: number;
  tmp?: () => string;
  /** Where the password directories are made and looked for (default: the temporary directory). */
  tmpRoot?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Serial evidence boundary at activation completion, before cleanup or kernel-log commands can wait. */
  activationEnded?: () => Promise<void>;
  /** Told when `joinPortalHeld` has found the network and begins to activate it. */
  scanned?: () => void;
}

/** Why a join is not tried (spec 280 AC-7 a), or null. */
export async function notTried(run: Run, iface: string, host: string): Promise<"no-device" | "in-use" | "rig-host" | null> {
  const r = await run("nmcli", ["-t", "-f", "DEVICE,TYPE,STATE", "device", "status"], { timeoutMs: 30_000 });
  const line = r.code === 0 ? r.stdout.split("\n").find((l) => l.startsWith(`${iface}:`)) : undefined;
  if (line === undefined || line.split(":")[1] !== "wifi") return "no-device";
  if (/:(connected|connecting)/.test(line.slice(iface.length))) return "in-use";
  if (/^192\.168\.4\.\d{1,3}$/.test(host)) return "rig-host";
  return null;
}

/** The board's name as it was printed: checked before it is used in any command. */
export const checkBoardName = (name: string): boolean => BOARD_NAME.test(name);

/** nmcli's terse fields, split at colons that are not escaped. */
function fields(line: string): string[] {
  return line.split(/(?<!\\):/).map((f) => f.replace(/\\:/g, ":").replace(/\\\\/g, "\\"));
}

export interface Seen {
  freq: number;
  chan: number;
  signal: number;
}

/** The nmcli subcommand and exit code and error text of a failed command; never a password, which is on no command line. */
function why(args: string[], r: RunResult): string {
  const words = args.filter((a, i) => !a.startsWith("-") && args[i - 1] !== "-f" && args[i - 1] !== "--wait" && args[i - 1] !== "-g");
  const text = (r.stderr.trim() || r.stdout.trim()).replace(/\s*\n\s*/g, " ") || "no error text";
  return maskMacs(`nmcli ${words.slice(0, words[0] === "device" && words[1] === "wifi" ? 3 : 2).join(" ")} exited ${r.code ?? "without a code"}: ${text}`).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>");
}

/** Asks the interface for a new scan until the list holds the network (or, with `below`, holds it on a lower frequency), for up to the deadline. */
export async function scanFor(deps: Deps, ssid: string, below = Infinity): Promise<Seen | StepError> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + deps.seconds * 1000;
  let lastFailure: StepError | null = null;
  for (;;) {
    const rescan = ["device", "wifi", "rescan", "ifname", deps.iface];
    const asked = await deps.run("nmcli", rescan, { timeoutMs: Math.max(1, Math.min(30_000, deadline - now())) });
    // A rescan may be refused because NetworkManager is already scanning: still inspect its list.
    lastFailure = asked.code !== 0 ? new StepError("scan", why(rescan, asked)) : null;
    const list = ["-t", "-f", "SSID,FREQ,CHAN,SIGNAL", "device", "wifi", "list", "ifname", deps.iface, "--rescan", "no"];
    if (now() >= deadline) return lastFailure ?? new Unlisted("scan", `the network was not listed on ${deps.iface} within ${deps.seconds} s`);
    const listed = await deps.run("nmcli", list, { timeoutMs: Math.max(1, Math.min(30_000, deadline - now())) });
    if (listed.code !== 0) lastFailure = new StepError("scan", why(list, listed));
    else {
      for (const l of listed.stdout.split("\n")) {
        const [name, freq, chan, signal] = fields(l);
        if (name !== ssid || freq === undefined) continue;
        const seen = { freq: parseInt(freq, 10), chan: Number(chan), signal: Number(signal) };
        if (seen.freq < below) return seen;
      }
    }
    if (now() >= deadline) return lastFailure ?? new Unlisted("scan", `the network was not listed on ${deps.iface} within ${deps.seconds} s`);
    await sleep(Math.min(SCAN_PAUSE_MS, Math.max(0, deadline - now())));
  }
}

export interface ConnectionSpec {
  name: string;
  ssid: string;
  /** Empty: no security setting. */
  psk: string;
  /** The adapter probe: 2.4 GHz only and no address. */
  probe: boolean;
}

/** Takes a connection down, deletes it and removes its password directory; returns what could not be removed. */
async function cleanUp(run: Run, name: string | null, dir: string | null): Promise<string[]> {
  const left: string[] = [];
  if (name !== null) {
    // A refused/throwing down must not prevent deletion or removal of the password file.
    try { await run("nmcli", ["connection", "down", "id", name], { timeoutMs: 30_000 }); } catch { /* deletion still removes it */ }
    try {
      const del = await run("nmcli", ["connection", "delete", "id", name], { timeoutMs: 30_000 });
      // nmcli code 10 means the named connection does not exist (e.g. add was refused).
      if (del.code !== 0 && del.code !== 10) left.push(`the connection ${name} (${why(["connection", "delete"], del)})`);
    } catch {
      left.push(`the connection ${name} (deletion threw)`);
    }
  }
  if (dir !== null) {
    try {
      rmSync(dir, { recursive: true, force: true });
      if (existsSync(dir)) left.push(`the password directory ${dir}`);
    } catch {
      left.push(`the password directory ${dir}`);
    }
  }
  return left;
}

export interface Held {
  error: StepError | null;
  /** What a failed attempt could not remove (it has already cleaned up). */
  left: string[];
  /** Takes the connection down, deletes it and removes the password file; returns what could not be removed. Nothing to do after a failure. */
  leave: () => Promise<string[]>;
}

/** Makes one connection and waits for its activation. A failure is cleaned up before this returns; a success stays up until `leave`. */
export async function connectHeld(deps: Deps, spec: ConnectionSpec): Promise<Held> {
  const { run, iface } = deps;
  // The name is unguessable and owned by this attempt, never a pre-existing profile with a fixed shared name.
  const name = `${spec.name}-${randomUUID()}`;
  let dir: string | null = null;
  let attempted = false;
  let error: StepError | null = null;
  try {
    const args = [
      "connection", "add", "type", "wifi", "ifname", iface, "con-name", name, "ssid", spec.ssid, "connection.interface-name", iface,
      "connection.autoconnect", "no", "ipv4.never-default", "yes", "ipv4.ignore-auto-dns", "yes", "ipv6.method", "disabled",
    ];
    if (spec.probe) args.push("802-11-wireless.band", "bg", "ipv4.method", "disabled");
    let file: string | null = null;
    if (spec.psk !== "") {
      // The directory's name carries the connection's name, so an interrupted run's leftover can be found by it.
      dir = (deps.tmp ?? (() => mkdtempSync(join(deps.tmpRoot ?? tmpdir(), `hil-portal-${name}-`))))();
      chmodSync(dir, 0o700);
      file = join(dir, "passwd");
      writeFileSync(file, `802-11-wireless-security.psk:${spec.psk}\n`, { mode: 0o600 });
      args.push("wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk-flags", "2");
    }
    attempted = true;
    const add = await run("nmcli", args, { timeoutMs: 60_000 });
    if (add.code !== 0) throw new StepError("join", why(args, add));
    const up = ["--wait", String(deps.seconds), "connection", "up", "id", name, "ifname", iface, ...(file === null ? [] : ["passwd-file", file])];
    let r: RunResult;
    try {
      r = await run("nmcli", up, { timeoutMs: (deps.seconds + 15) * 1000 });
    } finally {
      await deps.activationEnded?.();
    }
    if (r.code !== 0) throw new StepError("join", why(up, r));
  } catch (e) {
    error = e instanceof StepError ? e : new StepError("join", e instanceof Error ? e.message : String(e));
  }
  const leave = (): Promise<string[]> => cleanUp(run, attempted ? name : null, dir);
  if (error === null) return { error, left: [], leave };
  return { error, left: await leave(), leave: async () => [] };
}

/** Makes one connection, waits for its activation, and always takes it down, deletes it and removes the password file.
 * Returns what could not be removed, as well as the failure of the join, if any. */
export async function connectOnce(deps: Deps, spec: ConnectionSpec): Promise<{ error: StepError | null; left: string[] }> {
  const held = await connectHeld(deps, spec);
  return { error: held.error, left: held.error === null ? await held.leave() : held.left };
}

const LEFTOVER = /^panelator-hil-(portal|probe)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Removes the connections of the forms the harness names its own (and their password directories) that an interrupted run left
 * behind; touches nothing else (spec 294 AC-6 a). */
export async function removeLeftovers(deps: Deps): Promise<{ removed: string[]; left: string[] }> {
  const listed = await deps.run("nmcli", ["-t", "-f", "NAME", "connection", "show"], { timeoutMs: 30_000 });
  const removed: string[] = [];
  const left: string[] = [];
  if (listed.code !== 0) return { removed, left };
  const root = deps.tmpRoot ?? tmpdir();
  for (const name of listed.stdout.split("\n").map((l) => l.trim()).filter((l) => LEFTOVER.test(l))) {
    let dirs: string[] = [];
    try { dirs = readdirSync(root).filter((d) => d.startsWith(`hil-portal-${name}-`)).map((d) => join(root, d)); } catch { /* no directory to look in */ }
    const failed = await cleanUp(deps.run, name, null);
    for (const dir of dirs) failed.push(...(await cleanUp(deps.run, null, dir)));
    (failed.length === 0 ? removed : left).push(...(failed.length === 0 ? [name] : failed));
  }
  return { removed, left };
}

const PORTAL_NET = /^192\.168\.4\.(\d{1,3})$/;

/** The IPv4 address the portal interface holds, without its prefix length; null when missing or outside 192.168.4.0/24. */
export async function portalAddress(deps: Deps): Promise<string | null> {
  const r = await deps.run("nmcli", ["-g", "IP4.ADDRESS", "device", "show", deps.iface], { timeoutMs: 30_000 });
  if (r.code !== 0) return null;
  for (const part of r.stdout.split(/[\n|]/).map((x) => x.trim())) {
    const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?:\/\d{1,2})?$/.exec(part);
    if (m === null || !isIPv4(m[1]!)) continue;
    const net = PORTAL_NET.exec(m[1]!);
    return net !== null && Number(net[1]) <= 255 ? m[1]! : null;
  }
  return null;
}

export const PORTAL_HOST = "192.168.4.1";
const BODY_LIMIT = 16384;
const PAGE_LIMIT = 8192;

export interface RequestOutcome {
  /** The status, or null when no response came. */
  status: number | null;
  /** The names of AC-5's checks that failed; never any of the body. */
  failed: string[];
}

export interface PortalRequests {
  page: RequestOutcome;
  redirect: RequestOutcome;
}

export interface RequestTarget {
  /** The portal interface's address, which the sockets are bound to. */
  localAddress: string;
  seconds: number;
  host?: string;
  port?: number;
  /** Told when the page's request has ended and the redirect's begins, so a caller can time the two apart. */
  redirecting?: () => void;
  /** Whether a failed GET / is the last request, so no redirect is asked for (spec 309 AC-6); spec 294 AC-5 makes both. */
  stopAtPageFailure?: boolean;
}

/** A target with its host and port filled in. */
type Endpoint = Required<Omit<RequestTarget, "redirecting" | "stopAtPageFailure">>;

type Answer = { status: number; headers: Record<string, string | string[] | undefined>; body: string } | { error: string };

/** One GET, or with `form` one urlencoded POST, on a new connection: the response's status and headers and at most
 * BODY_LIMIT bytes of its body. No proxy, no redirect followed, no retry. */
function get(target: Endpoint, path: string, form?: string): Promise<Answer> {
  return new Promise((done) => {
    // An agent of its own with no keep-alive, and no proxy: the environment's variables are never read.
    const agent = new Agent({ keepAlive: false });
    let finished = false;
    const finish = (value: Answer): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      agent.destroy();
      done(value);
    };
    const req = httpRequest({ host: target.host, port: target.port, path, method: form === undefined ? "GET" : "POST", localAddress: target.localAddress, agent, setHost: true,
      headers: { Connection: "close", ...(form === undefined ? {} : { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(form) }) } }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > BODY_LIMIT) {
          finish({ error: "body-limit" });
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      res.on("end", () => finish({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", () => finish({ error: "error" }));
    });
    const timer = setTimeout(() => {
      finish({ error: "timeout" });
      req.destroy();
    }, target.seconds * 1000);
    req.on("error", () => finish({ error: "error" }));
    req.end(form);
  });
}

const header = (h: Record<string, string | string[] | undefined>, name: string): string => {
  const v = h[name];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** Whether `<input name="backend" ...>` is required and lies outside every `<details>` of the page. */
function backendChecks(body: string): string[] {
  const tag = /<input\b[^>]*\bname="backend"[^>]*>/.exec(body);
  if (tag === null) return ["field-backend"];
  const failed: string[] = [];
  if (!/\srequired(\s|>|=|\/)/.test(tag[0])) failed.push("backend-required");
  const before = body.slice(0, tag.index);
  if ((before.match(/<details\b/g) ?? []).length > (before.match(/<\/details>/g) ?? []).length) failed.push("backend-in-details");
  return failed;
}

/** The two requests of spec 294 AC-5, made through the portal interface's address to the literal address of the board's access
 * point: GET / (the form) and GET /generate_204 (the redirect). No POST, no other request, no redirect followed. */
export async function portalRequests(target: RequestTarget): Promise<PortalRequests> {
  const full: Endpoint = { host: PORTAL_HOST, port: 80, ...target };
  if (!isIPv4(full.host) || !isIPv4(full.localAddress)) {
    const refused = { status: null, failed: ["address"] };
    return { page: refused, redirect: { ...refused, failed: ["address"] } };
  }
  const page = await get(full, "/");
  const pageOut: RequestOutcome = "error" in page ? { status: null, failed: [page.error] } : { status: page.status, failed: [] };
  if (!("error" in page)) {
    const f = pageOut.failed;
    if (page.status !== 200) f.push("status");
    if (header(page.headers, "content-type").toLowerCase() !== "text/html; charset=utf-8") f.push("content-type");
    if (header(page.headers, "cache-control").toLowerCase() !== "no-store") f.push("cache-control");
    if (Buffer.byteLength(page.body) > PAGE_LIMIT) f.push("body-size");
    if (!/<form\b/i.test(page.body)) f.push("form");
    for (const field of ["ssid", "pass"]) if (!new RegExp(`<input\\b[^>]*\\bname="${field}"`).test(page.body)) f.push(`field-${field}`);
    f.push(...backendChecks(page.body));
  }
  if (target.stopAtPageFailure && pageOut.failed.length > 0) return { page: pageOut, redirect: { status: null, failed: [] } };
  target.redirecting?.();
  const redirect = await get(full, "/generate_204");
  const redirectOut: RequestOutcome = "error" in redirect ? { status: null, failed: [redirect.error] } : { status: redirect.status, failed: [] };
  if (!("error" in redirect)) {
    if (redirect.status !== 302) redirectOut.failed.push("status");
    if (header(redirect.headers, "location") !== `http://${PORTAL_HOST}/`) redirectOut.failed.push("location");
  }
  return { page: pageOut, redirect: redirectOut };
}

export interface SubmitOutcome {
  /** The status, or null when no response came. */
  status: number | null;
  /** Whether the answered page held a form; false when none came. */
  form: boolean;
  /** 200 with the connected page of spec 235 AC-8: it says the board is connected and holds no form. */
  connected: boolean;
}

/** The submission of spec 309 AC-7: one POST / of the form to the board's access point. Nothing of the page or of what was
 * sent is returned. */
export async function portalSubmit(target: RequestTarget, fields: { ssid: string; pass: string; backend: string }): Promise<SubmitOutcome> {
  const full: Endpoint = { host: PORTAL_HOST, port: 80, ...target };
  if (!isIPv4(full.host) || !isIPv4(full.localAddress)) return { status: null, form: false, connected: false };
  const answer = await get(full, "/", new URLSearchParams({ ssid: fields.ssid, pass: fields.pass, backend: fields.backend }).toString());
  if ("error" in answer) return { status: null, form: false, connected: false };
  const form = /<form\b/i.test(answer.body);
  return { status: answer.status, form, connected: answer.status === 200 && !form && answer.body.includes("The board is connected") };
}

/** The adapter probe (spec 280 AC-7 b): joins the rig's own network on 2.4 GHz, with no address, and leaves. The rig's
 * network is never named in the text it returns. */
export async function probeAdapter(deps: Deps, rig: { ssid: string; psk: string }): Promise<{ outcome: ProbeOutcome; left: string[] }> {
  const scrub = (t: string): string => maskMacs(t.split(rig.ssid).join("the rig's network"));
  const seen = await scanFor(deps, rig.ssid, 2500);
  if (seen instanceof Unlisted) return { outcome: { kind: "unlisted" }, left: [] };
  if (seen instanceof StepError) return { outcome: { kind: "failed", text: scrub(seen.message) }, left: [] };
  const { error, left } = await connectOnce(deps, { name: PROBE_CONNECTION, ssid: rig.ssid, psk: rig.psk, probe: true });
  if (error) return { outcome: { kind: "failed", text: scrub(error.message) }, left };
  return { outcome: { kind: "joined", chan: seen.chan }, left };
}

export type JoinOutcome =
  | { kind: "ok"; left: string[] }
  | { kind: "failed"; step: "scan" | "join"; text: string; seen: string; kernel: string[]; left: string[] };

/** The kernel's recent lines about the interface's authentication and association, MAC addresses masked; empty when the laptop refuses. */
async function kernelLines(run: Run, iface: string, sinceMs: number): Promise<string[]> {
  const since = `@${(sinceMs / 1000).toFixed(3)}`;
  const keep = (l: string): boolean => l.includes(`${iface}:`) && /auth|assoc|deauth|timed out/i.test(l);
  const tail = (lines: string[]): string[] => lines.filter(keep).map(maskMacs).slice(-4);
  const r = await run("journalctl", ["-k", "--no-pager", "-o", "cat", "--since", since], { timeoutMs: 15_000 });
  if (r.code === 0) return tail(r.stdout.split("\n").map((l) => l.replace(/^\[[^\]]*\]\s*/, "")));
  // dmesg is not bounded in time by itself: ask for ISO timestamps and drop every line from before the join began or without one.
  const d = await run("dmesg", ["--time-format", "iso"], { timeoutMs: 15_000 });
  if (d.code !== 0) return [];
  const after = d.stdout.split("\n").flatMap((l) => {
    const m = /^(\S+)\s+(.*)$/.exec(l);
    const at = m === null ? NaN : Date.parse(m[1]!.replace(",", "."));
    return Number.isNaN(at) || at < sinceMs ? [] : [m![2]!];
  });
  return tail(after);
}

/** The portal join (spec 280 AC-7 c): the board's access point, with an address from its DHCP server, once. Makes no request and leaves. */
export async function joinPortal(deps: Deps, name: string, password: string): Promise<JoinOutcome> {
  if (!checkBoardName(name)) return { kind: "failed", step: "scan", text: "scan: the board's name is not the printed form, so no command was made", seen: "", kernel: [], left: [] };
  const now = deps.now ?? Date.now;
  const began = now();
  const seen = await scanFor(deps, name);
  if (seen instanceof StepError) return { kind: "failed", step: "scan", text: seen.message, seen: "not listed", kernel: [], left: [] };
  const { error, left } = await connectOnce(deps, { name: PORTAL_CONNECTION, ssid: name, psk: password, probe: false });
  if (!error) return { kind: "ok", left };
  const kernel = await kernelLines(deps.run, deps.iface, began);
  return { kind: "failed", step: "join", text: maskMacs(error.message), seen: `signal=${seen.signal} chan=${seen.chan}`, kernel, left };
}


export type HeldJoin =
  | { kind: "ok"; left: string[]; leave: () => Promise<string[]> }
  | { kind: "failed"; step: "scan" | "join"; text: string; seen: string; kernel: string[]; left: string[] };

/** `joinPortal`'s rules, but the connection stays up until the caller leaves (spec 294 AC-4 b). */
export async function joinPortalHeld(deps: Deps, name: string, password: string): Promise<HeldJoin> {
  if (!checkBoardName(name)) return { kind: "failed", step: "scan", text: "scan: the board's name is not the printed form, so no command was made", seen: "", kernel: [], left: [] };
  const now = deps.now ?? Date.now;
  const began = now();
  const seen = await scanFor(deps, name);
  if (seen instanceof StepError) return { kind: "failed", step: "scan", text: seen.message, seen: "not listed", kernel: [], left: [] };
  deps.scanned?.();
  const held = await connectHeld(deps, { name: PORTAL_CONNECTION, ssid: name, psk: password, probe: false });
  if (held.error === null) return { kind: "ok", left: [], leave: held.leave };
  const kernel = await kernelLines(deps.run, deps.iface, began);
  return { kind: "failed", step: "join", text: maskMacs(held.error.message), seen: `signal=${seen.signal} chan=${seen.chan}`, kernel, left: held.left };
}
