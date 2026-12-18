// The portal driver and the adapter probe (spec 280 AC-4 d, e, AC-5, AC-7): connections on the rig's portal interface made
// through nmcli, each with a name of its own, bound to the interface, with no route and no DNS, and always taken down,
// deleted and its password file removed. Every command is an argument array handed to the process, never a shell string,
// and no password is ever an element: it is in a mode 0600 file in a mode 0700 directory.
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProbeOutcome } from "./lines.ts";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

export interface RunResult { code: number | null; stdout: string; stderr: string }
export type Run = (cmd: string, args: string[], options?: { timeoutMs?: number; env?: Record<string, string> }) => Promise<RunResult>;

/** No shell, including for network names supplied by the rig or the board. */
export const realRun: Run = (cmd, args, options = {}) => new Promise((done) => {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...options.env } });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
  child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
  const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 60_000);
  child.on("error", (e) => { clearTimeout(timer); done({ code: null, stdout, stderr: stderr + e.message }); });
  child.on("close", (code) => { clearTimeout(timer); done({ code, stdout, stderr }); });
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
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Serial evidence boundary at activation completion, before cleanup or kernel-log commands can wait. */
  activationEnded?: () => Promise<void>;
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

/** Makes one connection, waits for its activation, and always takes it down, deletes it and removes the password file.
 * Returns what could not be removed, as well as the failure of the join, if any. */
export async function connectOnce(deps: Deps, spec: ConnectionSpec): Promise<{ error: StepError | null; left: string[] }> {
  const { run, iface } = deps;
  // The name is unguessable and owned by this attempt, never a pre-existing profile with a fixed shared name.
  const name = `${spec.name}-${randomUUID()}`;
  const left: string[] = [];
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
      dir = (deps.tmp ?? (() => mkdtempSync(join(tmpdir(), "hil-portal-"))))();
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
  } finally {
    if (attempted) {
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
  }
  return { error, left };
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
