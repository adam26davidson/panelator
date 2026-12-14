// The portal driver (spec 246 AC-4 e, AC-6, AC-7): joins the board's access point on the rig's portal interface through
// nmcli, makes HTTP requests to 192.168.4.1 through that interface only, and always leaves and removes what it made.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run } from "./proc.ts";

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

export function portalDriver(run: Run, http: Http, iface: string, tmp: () => string = () => mkdtempSync(join(tmpdir(), "hil-portal-"))): Portal {
  let dir: string | null = null;
  let created = false;
  let address = "";
  const nm = async (args: string[], what: string): Promise<string> => {
    const r = await run("nmcli", args, { timeoutMs: 60_000 });
    // The output of nmcli can quote the connection's secrets: it is not passed on.
    if (r.code !== 0) throw new Error(`nmcli failed to ${what}`);
    return r.stdout;
  };
  return {
    async join(ssid, password) {
      const state = await nm(["-t", "-f", "DEVICE,STATE", "device", "status"], "read the device states");
      const line = state.split("\n").find((l) => l.startsWith(`${iface}:`));
      if (line !== undefined && /:(connected|connecting)/.test(line)) throw new Error(`the portal interface ${iface} holds an active connection`);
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
        "add the portal connection",
      );
      await nm(["--wait", "45", "connection", "up", "id", CONNECTION, "ifname", iface, "passwd-file", file], "join the portal's access point");
      const shown = await nm(["-g", "IP4.ADDRESS", "device", "show", iface], "read the portal interface's address");
      const found = /(\d+\.\d+\.\d+\.\d+)\/\d+/.exec(shown);
      if (!found) throw new Error(`the portal interface ${iface} has no address`);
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
