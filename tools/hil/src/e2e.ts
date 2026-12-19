// What provision-claim-push reaches outside the board (spec 309 AC-5): the rig's CA, the backend, the form's POST and the
// reference host, as one interface the tests replace with a fake.
import { mkdirSync, mkdtempSync, rmSync, readFileSync, existsSync, chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBackend, type Backend } from "./backend-runner.ts";
import type { Frame } from "./frame.ts";
import { hostFrame } from "./host-frame.ts";
import { encodePng } from "./png.ts";
import { portalSubmit, realRun, type RequestTarget, type Run, type SubmitOutcome } from "./portal.ts";
import { checkRigCa, COMMITTED_CA, issueServerCert, rigCaDir } from "./rig-ca.ts";
import type { Scene } from "./screen-scene.ts";

export interface Artifacts {
  backend: string;
  testHost: string;
  modules: string;
}

export interface EndToEnd {
  /** The key's public point is the committed certificate's; the error names the command. */
  checkRigCa(): Promise<void>;
  /** Issues the server certificate for the rig's host and starts Postgres and the backend. */
  startBackend(rig: { host: string; port: number }, listenSeconds: number, register: (secret: string) => void): Promise<Backend>;
  submit(target: RequestTarget, fields: { ssid: string; pass: string; backend: string }): Promise<SubmitOutcome>;
  /** Tick 0's frame of the scene from the test host with the artifact's modules. */
  hostFrame(scene: Scene): Promise<Frame>;
  /** Keeps both frames of a difference, replacing those kept before; publishes neither. */
  keepFrames(board: Frame, host: Frame): void;
  /** Removes the certificate directory; returns what could not be removed. */
  cleanup(): string[];
}

const REPO = new URL("../../../", import.meta.url).pathname;

export function realEndToEnd(artifacts: Artifacts, o: { env: Record<string, string | undefined>; cache: string; run?: Run }): EndToEnd {
  const run = o.run ?? realRun;
  let certDir: string | null = null;
  return {
    checkRigCa: () => checkRigCa(run, rigCaDir(o.env)),
    async startBackend(rig, listenSeconds, register) {
      certDir = mkdtempSync(join(tmpdir(), "hil-e2e-cert-")); // mode 0700
      const certs = await issueServerCert(run, rigCaDir(o.env), certDir, rig.host);
      return startBackend(
        run,
        {
          binary: artifacts.backend, composeFile: join(REPO, "backend", "compose.yaml"), manifests: join(REPO, "widgets"),
          host: rig.host, port: rig.port, cert: certs.cert, key: certs.key, ca: readFileSync(COMMITTED_CA, "utf8"), listenSeconds,
        },
        { register },
      );
    },
    submit: portalSubmit,
    hostFrame: (scene) => hostFrame(run, artifacts.testHost, artifacts.modules, scene),
    keepFrames(board, host) {
      const dir = join(o.cache, "e2e-frames");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(dir, 0o700);
      writeFileSync(join(dir, "board-frame.png"), encodePng(board), { mode: 0o600 });
      writeFileSync(join(dir, "host-frame.png"), encodePng(host), { mode: 0o600 });
    },
    cleanup() {
      if (certDir === null) return [];
      try {
        rmSync(certDir, { recursive: true, force: true });
        return existsSync(certDir) ? ["the certificate directory"] : [];
      } catch {
        return ["the certificate directory"];
      }
    },
  };
}
