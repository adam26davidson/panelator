// A fake of what provision-claim-push reaches outside the board (spec 309), with the board's lines each call brings about.
import { BackendError, type Backend, type ApiResponse } from "../src/backend-runner.ts";
import type { EndToEnd } from "../src/e2e.ts";
import type { Frame } from "../src/frame.ts";
import type { SubmitOutcome } from "../src/portal.ts";
import type { Scene } from "../src/screen-scene.ts";
import { drawSetupText } from "../src/setup-text.ts";
import { CLAIM_CODE, KEY2, NET, netStatus, SHA, type FakeSerial } from "./fakes.ts";

export const TOKEN = "login-token-Qx7f";
export const COOKIE_VALUE = "session-value-9KdP";
export const DB_PASSWORD = "db-password-7Hq2";

export const clockFrame = (): Frame => ({ width: 128, height: 64, data: new Uint8Array(128 * 64 * 3).map((_, i) => (i % 97 === 0 ? 200 : 0)) });

export interface E2eFakeOptions {
  rigCa?: string;
  backendFails?: boolean;
  /** The runner's own failure, with the backend's lines and what it could not remove. */
  backendError?: { lines: string[]; left: string[] };
  submit?: SubmitOutcome;
  submitLines?: string[];
  connectLines?: string[];
  codeFrame?: Frame;
  codeSetup?: string;
  verify?: Partial<ApiResponse>;
  claim?: Partial<ApiResponse>;
  claimLines?: string[];
  boards?: { name: string }[];
  applyLines?: string[];
  golden?: Frame;
  stopLeft?: string[];
  /** What the backend logs while it is stopped. */
  stopLines?: string[];
  cleanupLeft?: string[];
}

export const savedLine = (rate = 0) => `panelator net config=ok host=${NET.host} port=${NET.port} path=/relay up_rate=${rate} up_size=64 max_down=16384 trust=bundle`;
export const SUBMIT_LINES = ["panelator portal state=done", savedLine()];
export const CONNECT_LINES = [`panelator auth key=${KEY2} bytes=65`, "panelator claim state=code", "panelator setup screen=code"];
export const CLAIM_LINES = ["panelator claim state=claimed", "panelator setup screen=claimed"];
export const appliedLines = (tx = 0) => [
  "panelator screen source=push state=applied placements=1 bytes=190 stored=1", "panelator setup screen=none",
  netStatus(SHA, 60, { screen: "config", pushes: 1, setup: "none", tx }),
];

export class FakeE2e implements EndToEnd {
  log: string[] = [];
  submitted: { ssid: string; pass: string; backend: string }[] = [];
  requests: { method: string; path: string; body?: unknown; cookie?: string }[] = [];
  scenes: Scene[] = [];
  kept: { board: Frame; host: Frame }[] = [];
  private serial: FakeSerial;
  private o: E2eFakeOptions;
  constructor(serial: FakeSerial, o: E2eFakeOptions = {}) {
    this.serial = serial;
    this.o = o;
  }
  private shows(frame: Frame, setup: string): void {
    this.serial.frame = frame;
    this.serial.frameSetup = setup;
  }
  async checkRigCa(): Promise<void> {
    this.log.push("rig-ca");
    if (this.o.rigCa) throw new Error(this.o.rigCa);
  }
  async startBackend(_rig: { host: string; port: number }, _seconds: number, register: (s: string) => void): Promise<Backend> {
    this.log.push("start");
    register(DB_PASSWORD);
    if (this.o.backendError) throw new BackendError("could not remove what an interrupted run left", this.o.backendError.lines, this.o.backendError.left);
    if (this.o.backendFails) throw new Error("the backend exited before its listening event");
    return {
      api: async (method, path, options = {}) => this.answer(method, path, options),
      loginToken: async () => TOKEN,
      logLines: () => ["INFO backend ready", ...(this.log.includes("stop") ? (this.o.stopLines ?? []) : [])],
      stop: async () => {
        this.log.push("stop");
        return this.o.stopLeft ?? [];
      },
    };
  }
  private answer(method: string, path: string, options: { body?: unknown; cookie?: string }): ApiResponse {
    this.requests.push({ method, path, ...options });
    const ok = (body: unknown = null, status = 200): ApiResponse => ({ status, headers: {}, body });
    if (path === "/api/v0/auth/email") return ok(null, 202);
    if (path === "/api/v0/auth/email/verify") return { status: 200, headers: { "set-cookie": [`panelator_session=${COOKIE_VALUE}; HttpOnly; Path=/`] }, body: null, ...this.o.verify };
    if (path === "/api/v0/boards/claim") {
      this.serial.inject(...(this.o.claimLines ?? CLAIM_LINES));
      return { ...ok({ id: "b1", name: (options.body as { name: string }).name }, 201), ...this.o.claim };
    }
    if (path === "/api/v0/boards") return ok({ boards: this.o.boards ?? [{ name: "HIL board" }] });
    if (path.endsWith("/screens")) return ok({ id: "s1", revision: 3 }, 201);
    this.shows(clockFrame(), "none");
    this.serial.inject(...(this.o.applyLines ?? appliedLines()));
    return ok({});
  }
  async submit(_target: unknown, fields: { ssid: string; pass: string; backend: string }): Promise<SubmitOutcome> {
    this.log.push("submit");
    this.submitted.push(fields);
    this.shows(this.o.codeFrame ?? drawSetupText(CLAIM_CODE, 128, 64), this.o.codeSetup ?? "code");
    this.serial.inject(...(this.o.submitLines ?? SUBMIT_LINES), ...(this.o.connectLines ?? CONNECT_LINES));
    return this.o.submit ?? { status: 200, form: false, connected: true };
  }
  async hostFrame(scene: Scene): Promise<Frame> {
    this.scenes.push(scene);
    return this.o.golden ?? clockFrame();
  }
  keepFrames(board: Frame, host: Frame): void {
    this.kept.push({ board, host });
  }
  cleanup(): string[] {
    this.log.push("cleanup");
    return this.o.cleanupLeft ?? [];
  }
}
