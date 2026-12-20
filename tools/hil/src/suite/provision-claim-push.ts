// The end-to-end test of milestone 3 (spec 309 AC-6 to AC-9): from a factory reset through the portal's form, the claim and
// a pushed screen to the board's composed frame, compared with the reference host's. No panel is judged: the frame is the
// one the frame dump reads over USB.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BackendError, type Backend } from "../backend-runner.ts";
import type { Board } from "../board.ts";
import type { EndToEnd } from "../e2e.ts";
import { readFrame } from "../frame.ts";
import { parseAuth, parseClaim, parseDiagClient, parsePortal, parseScreen, parseSetup, parseStatus, SETUP_PATTERN, STATUS_PATTERN, type Status } from "../lines.ts";
import { maskMacs } from "../portal.ts";
import { difference } from "../png.ts";
import { sceneFor, type ScreenConfig } from "../screen-scene.ts";
import { drawSetupText, readSetupText } from "../setup-text.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { recordOutcome } from "./network.ts";
import { joinSteps, portalPages, StepError, type Facts } from "./portal-join.ts";
import { checkSecrets, noDump, publishable, Secret, StepFailed } from "./portal-screen.ts";
import { check, expectRead, results } from "./provisioning.ts";

const NAME = "provision-claim-push";
const QUOTED_LINES = 24;
const BACKEND_LINES = 8;
const CODE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const NET_SAVED = /^panelator net config=ok .*\bup_rate=0 .*\btrust=bundle$/;
const CLOCK_SCREEN = new URL("../../screens/clock.json", import.meta.url);
const CLOCK_MANIFEST = new URL("../../../../widgets/clock/manifest.json", import.meta.url);

/** What the test learns as it goes: the secrets it must keep out of what it publishes, and what it has to remove. */
interface Run_ {
  step: string;
  began: number;
  times: Map<string, number>;
  /** The board's lines each step was judged by, kept as the steps run: the console's cut cannot take them (AC-12). */
  evidence: [step: string, text: string][];
  /** The compared frame's metadata, once the comparison is done: a later failure keeps it. */
  frame?: string;
  facts: Facts;
  code?: string;
  token?: string;
  backend?: Backend;
  /** The backend's lines when it failed to start. */
  startLines: string[];
  left: string[];
  leave?: () => Promise<string[]>;
}

const enter = (board: Board, t: Run_, step: string): void => {
  t.times.set(t.step, (t.times.get(t.step) ?? 0) + board.now() - t.began);
  t.step = step;
  t.began = board.now();
};
const note = (t: Run_, step: string, text: string): void => {
  t.evidence.push([step, text]);
};
/** One line for each step entered, saying `none` where it read nothing of the board's. */
const evidenceOf = (t: Run_, safe: (text: string) => boolean): string[] =>
  [...t.times.keys()].filter((s) => s !== "").map((step) => `step ${step}: ${t.evidence.filter(([s, text]) => s === step && safe(text)).map(([, text]) => publishable(text)).join(" | ") || "none"}`);
const took = (t: Run_): string => [...t.times].filter(([name]) => name !== "").map(([name, ms]) => `${name}=${ms} ms`).join(" ");

/** The first line from `from` on that `read` accepts, by a deadline in board.now() time. */
async function lineBy<T>(board: Board, pattern: RegExp, read: (line: string) => T | null, ok: (value: T) => boolean, from: number, deadline: number, what: string): Promise<number> {
  const seconds = Math.max(0, deadline - board.now()) / 1000;
  return (await expectRead(board, pattern, read, ok, from, seconds, what)).at;
}

/** The first status line from `from` on that `ok` accepts, among those that arrive by a deadline in board.now() time. */
async function statusBy(board: Board, from: number, ok: (s: Status) => boolean, deadline: number, what: string): Promise<number> {
  for (let next = from; ; ) {
    const at = await lineIndex(board, STATUS_PATTERN, next, deadline);
    check(at >= 0 && board.arrivedAt(at) <= deadline, `no status line says ${what}`);
    const status = parseStatus(board.lines()[at]!);
    check(status !== null, `unparsable status line: ${board.lines()[at]}`);
    if (ok(status!)) return at;
    next = at + 1;
  }
}

const success = (status: number, what: string): void => check(status >= 200 && status < 300, `${what} answered ${status}`);

function sessionCookie(headers: Record<string, string | string[] | undefined>): string {
  const raw = headers["set-cookie"];
  const found = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((c) => c.split(";")[0]!).find((c) => /^panelator_session=.+/.test(c));
  check(found !== undefined, "the verify answer set no session cookie");
  return found!;
}

/** AC-7: the form sent on the connection that is up, the connected page, then the board's two lines. */
async function submit(board: Board, e2e: EndToEnd, address: string, t: Run_): Promise<number> {
  const rig = board.relay!;
  const seconds = board.config.timeouts_s.portal;
  const from = board.lines().length;
  const answer = await e2e.submit({ localAddress: address, seconds }, { ssid: rig.wifi!.ssid, pass: rig.wifi!.psk, backend: `https://${rig.host}:${rig.port}` });
  const deadline = board.now() + seconds * 1000;
  const done = await lineIndex(board, /^panelator portal state=done/, from, deadline);
  const saved = answer.connected && done >= 0 ? await lineIndex(board, NET_SAVED, done, deadline) : -1;
  for (const at of [done, saved]) if (at >= 0) note(t, "submit", board.lines()[at]!);
  if (answer.connected && done >= 0 && saved >= 0) return done;
  const since = board.lines().slice(from, done < 0 ? undefined : done);
  const states = board.lines().slice(from).filter((l) => parsePortal(l) !== null);
  const facts = [`answer=${answer.status ?? "none"}`];
  if (answer.status !== null) facts.push(`form=${answer.form ? "yes" : "no"}`);
  else facts.push(`done=${done < 0 ? "no" : "yes"}`, `client=left x${since.map(parseDiagClient).filter((c) => c?.client === "left").length}`);
  facts.push(`portal lines: ${states.join(" | ") || "none"}`);
  const why = !answer.connected ? "the answer is not the connected page" : done < 0 ? `no portal state=done line within ${seconds} s` : `no net config=ok line with up_rate=0 ending trust=bundle within ${seconds} s`;
  throw new Error(`${why}; ${facts.join(" ")}`);
}

async function body(board: Board, e2e: EndToEnd, start: number, t: Run_): Promise<void> {
  const relay = board.relay!;
  const { timeouts_s, expected } = board.config;
  const { provisioning: p, panel } = expected;

  enter(board, t, "rig-ca");
  await e2e.checkRigCa();

  enter(board, t, "backend");
  await relay.stopAll();
  t.backend = await e2e.startBackend({ host: relay.host, port: relay.port }, timeouts_s.backend, (s) => board.registerSecret(s));
  const backend = t.backend;

  // portal-join's steps, its two requests included.
  const step = (name: string): void => enter(board, t, name);
  const joined = await joinSteps(board, start, t.facts, step, (at, text) => note(t, at, text), true);
  t.leave = joined.held.leave;
  const { reached, deps } = joined;
  await board.drain();
  const client = board.lines().slice(joined.joinFrom).find((l) => parseDiagClient(l)?.client === "joined");
  if (client !== undefined) note(t, "join", client);
  const address = await portalPages(board, deps, t.facts, step, true);

  enter(board, t, "submit");
  const done = await submit(board, e2e, address, t);
  const doneAt = board.arrivedAt(done);
  t.left.push(...(await t.leave()));
  t.leave = undefined;

  enter(board, t, "connect");
  const by = doneAt + timeouts_s.backend * 1000;
  // A code line of before this boot's authentication does not count. The board prints the two code lines from different
  // tasks, so in either order.
  const seen = async (found: Promise<number>): Promise<number> => {
    const at = await found;
    note(t, t.step, board.lines()[at]!);
    return at;
  };
  const auth = await seen(lineBy(board, /panelator auth /, parseAuth, (a) => "key" in a && a.key === reached.key, done, by, "auth key line with this boot's identity key"));
  await seen(lineBy(board, /panelator claim /, parseClaim, (c) => c === "code", auth + 1, by, "claim state=code line"));
  await seen(lineBy(board, SETUP_PATTERN, parseSetup, (s) => s === "code", auth + 1, by, "setup screen=code line"));

  enter(board, t, "code");
  let dump = await readFrame(board, timeouts_s.frame_dump);
  for (let again = 0; again < 2 && dump.header.setup !== "code"; again++) dump = await readFrame(board, timeouts_s.frame_dump);
  check(dump.header.setup === "code", `the frame dump says setup=${dump.header.setup}, not code`);
  const code = readSetupText(dump.frame, 9);
  t.code = code;
  board.registerSecret(code);
  note(t, "code", `frame dump setup=code ${dump.frame.width}x${dump.frame.height} (payload not kept)`);
  check(CODE.test(code), "the text on the frame is not XXXX-XXXX of the Crockford alphabet");
  check(difference(dump.frame, drawSetupText(code, dump.frame.width, dump.frame.height)) === null, "the code frame is not the frame drawn for its text");

  enter(board, t, "login");
  success((await backend.api("POST", "/api/v0/auth/email", { body: { email: p.account } })).status, "POST /api/v0/auth/email");
  const token = await backend.loginToken(p.account, timeouts_s.claim);
  t.token = token;
  board.registerSecret(token);
  const verified = await backend.api("POST", "/api/v0/auth/email/verify", { body: { token } });
  success(verified.status, "POST /api/v0/auth/email/verify");
  const cookie = sessionCookie(verified.headers);
  board.registerSecret(cookie.slice(cookie.indexOf("=") + 1));

  enter(board, t, "claim");
  const claimFrom = board.lines().length;
  const claimBy = board.now() + timeouts_s.claim * 1000;
  const claimed = await backend.api("POST", "/api/v0/boards/claim", { body: { code, name: p.claimed_name }, cookie });
  success(claimed.status, "POST /api/v0/boards/claim");
  const answer = claimed.body as { id?: unknown; name?: unknown } | null;
  check(typeof answer?.id === "string" && answer.name === p.claimed_name, "the claim's answer is not the claimed board with that name");
  const id = encodeURIComponent(answer!.id as string);
  await seen(lineBy(board, /panelator claim /, parseClaim, (c) => c === "claimed", claimFrom, claimBy, "claim state=claimed line"));
  await seen(lineBy(board, SETUP_PATTERN, parseSetup, (s) => s === "claimed", claimFrom, claimBy, "setup screen=claimed line"));
  const listed = await backend.api("GET", "/api/v0/boards", { cookie });
  success(listed.status, "GET /api/v0/boards");
  const boards = (listed.body as { boards?: { name?: unknown }[] } | null)?.boards ?? [];
  check(boards.length === 1 && boards[0]!.name === p.claimed_name, `GET /api/v0/boards holds ${boards.length} boards, not one with that name`);

  enter(board, t, "screen");
  const placements = (JSON.parse(readFileSync(CLOCK_SCREEN, "utf8")) as { placements: ScreenConfig["placements"] }).placements;
  const config: ScreenConfig = { panel: { width: panel.w, height: panel.h }, placements };
  const created = await backend.api("POST", `/api/v0/boards/${id}/screens`, { body: { name: "HIL clock", config }, cookie });
  success(created.status, "POST /api/v0/boards/{board}/screens");
  const screen = created.body as { id: string; revision: number };
  const applyFrom = board.lines().length;
  const applyBy = board.now() + timeouts_s.screen_apply * 1000;
  success((await backend.api("POST", `/api/v0/boards/${id}/screens/${encodeURIComponent(screen.id)}/apply`, { body: { revision: screen.revision }, cookie })).status, "POST .../apply");
  const applied = await seen(lineBy(board, /panelator screen /, parseScreen, (s) => s.source === "push" && s.state === "applied", applyFrom, applyBy, "screen source=push state=applied line"));
  const none = await seen(lineBy(board, SETUP_PATTERN, parseSetup, (s) => s === "none", applyFrom, applyBy, "setup screen=none line"));
  // The board prints the two lines in either order; the status line must come after both.
  const after = Math.max(applied, none);
  const status = await statusBy(board, after, (s) => s.setup === "none" && s.screen === "config" && s.tx === 0, applyBy, `setup=none screen=config tx=0 within ${timeouts_s.screen_apply} s`);
  note(t, "screen", board.lines()[status]!);

  enter(board, t, "frame");
  await board.waitForLine(/^never$/, 2000);
  const shown = await readFrame(board, timeouts_s.frame_dump);
  const { header } = shown;
  check(header.setup === "none", `the frame dump says setup=${header.setup}, not none`);
  check(header.width === panel.w && header.height === panel.h, `the frame dump is ${header.width}x${header.height}, not the panel's ${panel.w}x${panel.h}`);
  const manifest = JSON.parse(readFileSync(CLOCK_MANIFEST, "utf8")) as { namespace: string; name: string; version: string };
  const { scene, missing } = sceneFor(config, [{ ...manifest, module: expected.screens.module }], { unix_ms: header.unix_ms, offset_s: header.offset_s });
  check(missing.length === 0, `no module for the placement(s) ${missing.join(", ")}`);
  note(t, "frame", `frame dump setup=none ${header.width}x${header.height} (payload not kept)`);
  const golden = await e2e.hostFrame(scene);
  const diff = difference(shown.frame, golden);
  if (diff !== null) {
    e2e.keepFrames(shown.frame, golden);
    throw new Error(`the board's frame differs from the test host's: first at ${diff.x},${diff.y} board ${diff.a} host ${diff.b}; ${diff.count} pixel(s) differ; unix_ms=${header.unix_ms} offset_s=${header.offset_s}`);
  }
  t.frame = `size=${header.width}x${header.height} unix_ms=${header.unix_ms} offset_s=${header.offset_s} frame sha256 ${createHash("sha256").update(shown.frame.data).digest("hex")} frame=equal`;

  enter(board, t, "secret");
  // Whatever the board printed while the host drew its frame is read before the lines are judged.
  await board.drain();
  checkSecrets(board, start, reached.password);
  if (noDump(board.lines().slice(start)).some((l) => l.includes(code))) throw new Secret("a line the board printed holds the claim code");
}

/** What no message holds: each value the test knows, every address but the access point's, and MAC addresses. */
function clean(board: Board, t: Run_, text: string): string {
  const rig = board.relay!;
  const secrets = [t.facts.password, t.code, t.token, rig.wifi?.psk, rig.wifi?.ssid, rig.host, board.config.expected.provisioning.account];
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("<withheld>");
  return maskMacs(out).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, (a) => (a === "192.168.4.1" ? a : "<ip>"));
}

export const provisionClaimPush: HilTest = {
  name: NAME,
  async run(board) {
    const done = results.get(board);
    if (done?.get("portal-join") !== "pass") return { status: "skip", message: "portal-join did not pass" };
    if (!board.relay) return { status: "skip", message: "the run has no relay rig" };
    const e2e = board.e2e;
    if (!e2e) return { status: "skip", message: "the run was given no --backend, --test-host and --modules" };
    const start = board.lines().length;
    const t: Run_ = { step: "", began: board.now(), times: new Map(), evidence: [], facts: { from: start, left: [] }, startLines: [], left: [] };
    let failure: { step: string; text: string; secret: boolean } | null = null;
    try {
      await body(board, e2e, start, t);
    } catch (e) {
      if (e instanceof BackendError) {
        t.startLines = e.lines;
        t.left.push(...e.left);
      }
      const step = e instanceof Secret ? "secret" : e instanceof StepError || e instanceof StepFailed ? e.step : t.step;
      failure = { step, text: e instanceof Error ? e.message : String(e), secret: e instanceof Secret };
      // What the board printed while the harness awaited something else, which often explains the failure.
      try {
        await board.drain();
      } catch (drain) {
        // The lines read so far are reported, and the clean-up goes on.
        failure.text += `\nthe board's pending lines could not be read: ${drain instanceof Error ? drain.message : String(drain)}`;
      }
    }
    enter(board, t, "cleanup");
    // Each is done also when one before it failed.
    const attempt = async (what: string, remove: () => Promise<string[]> | string[]): Promise<void> => {
      try {
        t.left.push(...(await remove()));
      } catch {
        t.left.push(what);
      }
    };
    if (t.leave) await attempt("the connection to the access point", t.leave);
    if (t.backend) await attempt("the backend and its database", t.backend.stop);
    // Read after the stop, whose own lines may explain its failure.
    const lines = t.backend?.logLines() ?? t.startLines;
    await attempt("the certificate directory", () => e2e.cleanup());
    t.left.push(...t.facts.left);
    const name = `ssid=${t.facts.name ?? "unknown (not learned)"}`;
    const kept = t.left.length > 0 ? `the harness could not remove what it created: ${t.left.join(", ")}` : "";
    if (failure === null && kept !== "") failure = { step: "cleanup", text: kept, secret: false };
    else if (failure !== null && kept !== "") failure.text += `\n${kept}`;
    // Taken before the write-back, whose reset starts another boot's lines.
    // A failure about a secret quotes only the lines that hold none.
    const held = [t.facts.password, t.code, t.token, board.relay.wifi?.psk, board.relay.wifi?.ssid].filter((s): s is string => !!s);
    const safe = failure?.secret ? (l: string): boolean => !held.some((s) => l.includes(s)) : (): boolean => true;
    const boardLines = noDump(board.lines().slice(start)).filter(safe).map(publishable).slice(-QUOTED_LINES).join(" | ") || "none";
    if (board.writeNetwork) {
      try {
        await board.writeNetwork();
      } catch (e) {
        const text = `the network configuration was not written back, the board is left unprovisioned: ${e instanceof Error ? e.message : String(e)}`;
        if (failure === null) failure = { step: "cleanup", text, secret: false };
        else failure.text += `\n${text}`;
      }
    }
    // The write-back is part of the clean-up, and of its time.
    enter(board, t, "");
    const parts = [`${name}${t.frame === undefined ? "" : `; ${t.frame}`}`, `times: ${took(t)}`, ...evidenceOf(t, safe)];
    if (failure !== null) {
      parts.unshift(`${failure.step}: ${failure.text}`);
      // A failed join's own evidence (spec 294 AC-6), as portal-join reports it.
      if (t.facts.join?.startsWith("join=") && t.facts.join !== "join=ok") parts.push(t.facts.join, ...(t.facts.extra ? [t.facts.extra] : []));
      parts.push(`lines: ${boardLines}`, `backend lines: ${lines.slice(-BACKEND_LINES).join(" | ") || "none"}`);
    }
    const outcome: TestOutcome = { status: failure === null ? "pass" : "fail", message: clean(board, t, parts.join("\n")) };
    done.set(NAME, outcome.status);
    recordOutcome(board, NAME, outcome.status);
    return outcome;
  },
};

export const provisionClaimPushTests: HilTest[] = [provisionClaimPush];
