// What the end-to-end test of spec 246 reaches outside the board, as one interface the tests replace with a fake.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBackend, type Backend } from "./backend-runner.ts";
import { realPortalHttp } from "./real-http.ts";
import { checkRigHost, hasWifiDevice, portalDriver, type Portal } from "./portal.ts";
import { decodePng, type Frame } from "./png.ts";
import { realRun, type Run } from "./proc.ts";
import { checkRigCa, issueServerCert, rigCaDir, COMMITTED_CA } from "./rig-ca.ts";
import type { Scene } from "./screen-scene.ts";

export interface ProvisionKit {
  /** The rig's WiFi, which the portal is given. */
  wifi: { ssid: string; psk: string };
  /** The rig's backend address (host and port of the rig file). */
  host: string;
  port: number;
  portalIf: string;
  /** Whether NetworkManager lists a WiFi device of that name. */
  hasPortalInterface(): Promise<boolean>;
  /** Checks the rig CA's key against the committed certificate; the error names the command. */
  checkRigCa(): Promise<void>;
  /** Issues the server certificate and starts Postgres and the backend. */
  startBackend(): Promise<Backend>;
  portal(): Portal;
  /** Runs the test host on the scene with the clock module; returns tick 0's frame. */
  runTestHost(scene: Scene): Promise<Frame>;
  /** Where the run keeps what it does not publish (both frames of a difference). */
  keep(name: string, data: Buffer): string;
  /** Removes what the run issued: the backend's key and certificate. */
  cleanup(): void;
}

export interface KitFiles {
  backend: string;
  testHost: string;
  modules: string;
}

const COMPOSE = new URL("../../../backend/compose.yaml", import.meta.url).pathname;

export function realKit(files: KitFiles, rig: { host: string; port: number; ssid: string; psk: string }, portalIf: string, listenSeconds: number, scanSeconds: number, env: Record<string, string | undefined>, run: Run = realRun): ProvisionKit {
  let dir: string | null = null;
  const workDir = (): string => (dir ??= mkdtempSync(join(tmpdir(), "hil-e2e-")));
  return {
    wifi: { ssid: rig.ssid, psk: rig.psk },
    host: rig.host,
    port: rig.port,
    portalIf,
    hasPortalInterface: () => hasWifiDevice(run, portalIf),
    checkRigCa: async () => {
      checkRigHost(rig.host);
      await checkRigCa(run, rigCaDir(env));
    },
    async startBackend() {
      const certs = await issueServerCert(run, rigCaDir(env), join(workDir(), "backend-cert"), rig.host);
      return startBackend(run, {
        binary: files.backend, composeFile: COMPOSE, host: rig.host, port: rig.port, cert: certs.cert, key: certs.key, ca: readFileSync(COMMITTED_CA, "utf8"), listenSeconds,
      });
    },
    portal: () => portalDriver(run, realPortalHttp, portalIf, { scanSeconds }),
    async runTestHost(scene) {
      const base = workDir();
      const file = join(base, "scene.json");
      const out = join(base, "host-out");
      writeFileSync(file, JSON.stringify(scene));
      const r = await run(files.testHost, ["run", file, "--modules", files.modules, "--out", out], { timeoutMs: 60_000 });
      if (r.code !== 0) throw new Error(`the test host failed: ${r.stderr.trim().split("\n").slice(-2).join(" ")}`);
      return decodePng(readFileSync(join(out, "tick-0.png")));
    },
    keep(name, data) {
      const base = workDir();
      mkdirSync(base, { recursive: true });
      const file = join(base, name);
      writeFileSync(file, data);
      return file;
    },
    cleanup() {
      // The certificate's key goes; the frames a failed run kept stay in the directory, which is not published.
      if (dir !== null) rmSync(join(dir, "backend-cert"), { recursive: true, force: true });
    },
  };
}
