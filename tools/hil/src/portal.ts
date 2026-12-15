// The portal driver (spec 246 AC-4 e, AC-6, AC-7): joins the board's access point on the rig's portal interface through
// nmcli, makes HTTP requests to 192.168.4.1 through that interface only, and always leaves and removes what it made.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run, RunResult } from "./proc.ts";

export const PORTAL_ADDRESS = "192.168.4.1";
export const CONNECTION = "panelator-hil-portal";

export interface HttpRequest {
  method: "GET" | "POST";
  path: string;
  /** The interface's own address: the request leaves from it, so it leaves through the portal interface. */
  localAddress: string;
  form?: Record<string, string>;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}
export type Http = (request: HttpRequest) => Promise<HttpResponse>;

export interface Portal {
  /** Fails, naming the interface, when it holds an active connection. */
  checkFree(): Promise<void>;
  /** Fails when the interface has an active connection of someone else's; joins the network. */
  join(ssid: string, password: string): Promise<void>;
  get(path: string): Promise<HttpResponse>;
  post(path: string, form: Record<string, string>): Promise<HttpResponse>;
  /** Leaves the access point and removes the connection and the password file, whatever happened. Safe to call twice. */
  leave(): Promise<void>;
}

/** Whether NetworkManager lists a WiFi device of this name. */
export async function hasWifiDevice(run: Run, iface: string): Promise<boolean> {
  const r = await run("nmcli", ["-t", "-f", "DEVICE,TYPE", "device", "status"]);
  return r.code === 0 && r.stdout.split("\n").some((l) => l.trim() === `${iface}:wifi`);
}

/** The rig refuses a host inside the board's access point network. */
export function checkRigHost(host: string): void {
  if (/^192\.168\.4\.\d{1,3}$/.test(host)) throw new Error("the rig's host lies in 192.168.4.0/24, the board's access point network");
}

export interface PortalOptions {
  /** How long a scan may take to list the board's access point (`portal` of board.json). */
  scanSeconds: number;
  tmp?: () => string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const SCAN_PAUSE_MS = 2000;

export function portalDriver(run: Run, http: Http, iface: string, options: PortalOptions): Portal {
  const tmp = options.tmp ?? (() => mkdtempSync(join(tmpdir(), "hil-portal-")));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let dir: string | null = null;
  let created = false;
  let address = "";
  /** Why nmcli failed: its subcommand, exit code and error text. The password is on no command line, so neither holds it. */
  const why = (args: string[], r: RunResult): string => {
    const words = args.filter((a, i) => !a.startsWith("-") && args[i - 1] !== "-f" && args[i - 1] !== "--wait" && args[i - 1] !== "-g");
    const text = (r.stderr.trim() || r.stdout.trim()).replace(/\s*\n\s*/g, " ") || "no error text";
    return `nmcli ${words.slice(0, words[0] === "device" && words[1] === "wifi" ? 3 : 2).join(" ")} exited ${r.code ?? "without a code"}: ${text}`;
  };
  const nm = async (args: string[], step: "scan" | "join"): Promise<string> => {
    const r = await run("nmcli", args, { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`${step}: ${why(args, r)}`);
    return r.stdout;
  };
  /** Asks for a new scan until the list holds the access point, which is seconds old. */
  const scan = async (ssid: string): Promise<void> => {
    const deadline = now() + options.scanSeconds * 1000;
    let last = "";
    for (;;) {
      const rescan = ["device", "wifi", "rescan", "ifname", iface];
      const asked = await run("nmcli", rescan, { timeoutMs: 30_000 });
      // A scan NetworkManager refuses (one is running) may still be listed: kept for the message.
      if (asked.code !== 0) last = why(rescan, asked);
      const list = ["-t", "-f", "SSID", "device", "wifi", "list", "ifname", iface, "--rescan", "no"];
      const listed = await run("nmcli", list, { timeoutMs: 30_000 });
      if (listed.code !== 0) last = why(list, listed);
      else if (listed.stdout.split("\n").some((l) => l === ssid)) return;
      if (now() >= deadline) throw new Error(`scan: ${ssid} was not listed on ${iface} within ${options.scanSeconds} s${last ? `; ${last}` : ""}`);
      await sleep(SCAN_PAUSE_MS);
    }
  };
  /** What the radio saw, for a failed join: the access point's signal and channel, and the kernel's own lines about the
   * interface's authentication. Best effort, no address of a host and no secret: MAC addresses are masked. */
  const diagnose = async (ssid: string): Promise<string> => {
    try {
      const seen = await run("nmcli", ["-t", "-f", "SSID,SIGNAL,CHAN", "device", "wifi", "list", "ifname", iface, "--rescan", "no"], { timeoutMs: 15_000 });
      const row = seen.stdout.split("\n").find((l) => l.startsWith(`${ssid}:`));
      const log = await run("journalctl", ["-k", "--no-pager", "-o", "cat", "--since", "-2min"], { timeoutMs: 15_000 });
      const lines = log.stdout
        .split("\n")
        .filter((l) => l.startsWith(`${iface}:`) && /auth|assoc|deauth|timed out/.test(l))
        .map((l) => l.replace(/([0-9a-f]{2}:){5}[0-9a-f]{2}/gi, "<mac>"))
        .slice(-4);
      return ` [seen signal:chan=${row === undefined ? "not listed" : row.slice(ssid.length + 1)}; kernel: ${lines.join(" | ") || "no lines"}]`;
    } catch {
      return "";
    }
  };
  const checkFree = async (): Promise<void> => {
    const state = await nm(["-t", "-f", "DEVICE,STATE", "device", "status"], "join");
    const line = state.split("\n").find((l) => l.startsWith(`${iface}:`));
    if (line !== undefined && /:(connected|connecting)/.test(line)) throw new Error(`the portal interface ${iface} holds an active connection`);
  };
  return {
    checkFree,
    async join(ssid, password) {
      await checkFree();
      await scan(ssid);
      dir = tmp();
      chmodSync(dir, 0o700);
      const file = join(dir, "passwd");
      writeFileSync(file, `802-11-wireless-security.psk:${password}\n`, { mode: 0o600 });
      created = true;
      await nm(
        [
          "connection", "add", "type", "wifi", "ifname", iface, "con-name", CONNECTION, "ssid", ssid, "connection.interface-name", iface,
          "connection.autoconnect", "no", "ipv4.never-default", "yes", "ipv4.ignore-auto-dns", "yes", "ipv6.method", "disabled",
          "wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk-flags", "2",
        ],
        "join",
      );
      try {
        await nm(["--wait", "45", "connection", "up", "id", CONNECTION, "ifname", iface, "passwd-file", file], "join");
      } catch (e) {
        throw new Error(`${(e as Error).message}${await diagnose(ssid)}`);
      }
      const shown = await nm(["-g", "IP4.ADDRESS", "device", "show", iface], "join");
      const found = /(\d+\.\d+\.\d+\.\d+)\/\d+/.exec(shown);
      if (!found) throw new Error(`join: the portal interface ${iface} has no address`);
      address = found[1]!;
    },
    get: (path) => http({ method: "GET", path, localAddress: address }),
    post: (path, form) => http({ method: "POST", path, localAddress: address, form }),
    async leave() {
      if (created) {
        created = false;
        await run("nmcli", ["connection", "down", "id", CONNECTION]);
        await run("nmcli", ["connection", "delete", "id", CONNECTION]);
      }
      if (dir !== null) {
        rmSync(dir, { recursive: true, force: true });
        dir = null;
      }
    },
  };
}
