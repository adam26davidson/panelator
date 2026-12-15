// The end-to-end test of milestone 3 (spec 246 AC-5 to AC-9): from a factory reset through the portal, the claim and a
// pushed screen to the board's frame, compared with the reference host's.
import { readFileSync } from "node:fs";
import type { Backend } from "../backend-runner.ts";
import type { Board } from "../board.ts";
import { readFrame } from "../frame-reader.ts";
import { firstDifference, encodePng, type Frame } from "../png.ts";
import { IDENTITY_PATTERN, parseAuth, parseClaim, parseIdentity, parsePortal, parseReset, parseScreen, parseSetup, RESET_PATTERN, SETUP_PATTERN } from "../lines.ts";
import { readQr } from "../qr.ts";
import { sceneFor, type ScreenConfig } from "../screen-scene.ts";
import { drawSetupText, readSetupText } from "../setup-text.ts";
import { check, expectLine, expectRead, Failed, pass, statusWhere, test } from "./provisioning.ts";

const CROCKFORD = "[0-9A-HJKMNP-TV-Z]";
const CLOCK_SCREEN = new URL("../../screens/clock.json", import.meta.url);
const CLOCK_MANIFEST = new URL("../../../../widgets/clock/manifest.json", import.meta.url);

const hex = (frame: Frame, x: number, y: number): string => `#${[0, 1, 2].map((c) => frame.data[(y * frame.width + x) * 3 + c]!.toString(16).padStart(2, "0")).join("")}`;

const cookieOf = (headers: Record<string, string | string[] | undefined>): string => {
  const raw = headers["set-cookie"];
  const first = Array.isArray(raw) ? raw.find((c) => c.startsWith("panelator_session=")) : raw;
  const pair = first?.split(";")[0];
  check(pair !== undefined && pair.startsWith("panelator_session=") && pair.length > "panelator_session=".length, "the verify answer set no session cookie");
  return pair!;
};

const okStatus = (r: { status: number }, what: string): void => check(r.status >= 200 && r.status < 300, `${what} answered ${r.status}`);

/** The reason this run cannot do the test beyond the common ones, or null. */
async function skipReason(board: Board): Promise<string | null> {
  if (!board.provision) return "the run was given no backend, test host and modules (--backend, --test-host, --modules)";
  if (!(await board.provision.hasPortalInterface())) return `NetworkManager lists no WiFi device named ${board.provision.portalIf}`;
  return null;
}

export const provisionClaimPush = test(
  "provision-claim-push",
  "reset-button",
  true,
  async (board, relay) => {
    const kit = board.provision!;
    const { timeouts_s: t, expected } = board.config;
    const p = expected.provisioning;
    const panel = expected.panel;
    const times: string[] = [];
    let step = "start";
    let began = board.now();
    const at = (name: string): void => {
      times.push(`${step}=${board.now() - began} ms`);
      step = name;
      began = board.now();
    };
    let backend: Backend | undefined;
    const portal = kit.portal();
    try {
      try {
        // reset-button wrote the network configuration back and reset the board (spec 235 AC-19 b), and nothing has read
        // that boot yet. The BOOT hold must wait for it: held while the board boots it enters the ROM's download mode or
        // is seen for part of its time only. The relay task prints its net line after the button's reader has started.
        const booting = board.lines().length;
        at("portal interface");
        await portal.checkFree();
        at("rig CA");
        await kit.checkRigCa();
        at("boot");
        await expectLine(board, /^panelator net config=/, booting, t.reset, "net line of the boot after reset-button wrote the network configuration back");
        at("factory reset");
        const mark = board.lines().length;
        await board.holdBoot!(p.hold_long_s * 1000);
        const reset = await expectRead(board, RESET_PATTERN, parseReset, (r) => r.source === "button" && r.nvs === "ok" && r.storage === "ok", mark, t.reset, "reset source=button nvs=ok storage=ok line");
        const banner = await expectLine(board, /panelator boot /, reset.at + 1, t.reset, "boot banner");
        const identity = await expectRead(board, IDENTITY_PATTERN, parseIdentity, () => true, banner, t.reset, "identity line");
        check(identity.value.state === "created", `the identity after the reset is ${JSON.stringify(identity.value)}, not state=created`);
        const key = (identity.value as { key: string }).key;
        await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "boot" && s.state === "none", banner, t.reset, "screen source=boot state=none line");
        await expectRead(board, /panelator net config=missing/, (l) => l, () => true, banner, t.reset, "net config=missing line");
        const up = await expectRead(board, /panelator portal /, parsePortal, (q) => q.state === "up", banner, t.reset, "portal state=up line");
        const ssid = (up.value as { ssid: string }).ssid;

        at("portal screen");
        const portalDump = await readFrame(board, t.frame_dump);
        check(portalDump.header.setup === "portal", `the frame dump says setup=${portalDump.header.setup}, not portal`);
        const qr = readQr(portalDump.frame);
        check(qr !== null, "no QR code decodes from the portal frame");
        const wifi = new RegExp(`^WIFI:T:WPA;S:(.+);P:(${CROCKFORD}{8});;$`).exec(qr!);
        check(wifi !== null && wifi[1] === ssid, `the QR code is not WIFI:T:WPA;S:<the printed name>;P:<8 Crockford symbols>;;`);
        const password = wifi![2]!;

        // The stub of the earlier tests listens where the backend will.
        at("backend");
        await relay.stopAll();
        backend = await kit.startBackend();

        at("join");
        await portal.join(ssid, password);
        at("portal page");
        const page = await portal.get("/");
        check(page.status === 200, `GET / answered ${page.status}`);
        for (const field of ["ssid", "pass", "backend"]) check(new RegExp(`name="${field}"`).test(page.body), `the portal's form has no ${field} field`);
        const input = /<input[^>]*name="backend"[^>]*>/.exec(page.body)?.[0] ?? "";
        check(/\brequired\b/.test(input), "the backend field is not required");
        check(!(page.body.match(/<details[\s\S]*?<\/details>/g) ?? []).some((d) => d.includes('name="backend"')), "the backend field is inside <details>");
        const probe = await portal.get("/generate_204");
        check(probe.status === 302 && probe.headers.location === "http://192.168.4.1/", `GET /generate_204 answered ${probe.status} to ${probe.headers.location ?? "nowhere"}, not 302 to http://192.168.4.1/`);

        at("submit");
        const submitted = board.lines().length;
        const posted = await portal.post("/", { ssid: kit.wifi.ssid, pass: kit.wifi.psk, backend: `https://${kit.host}:${kit.port}` });
        check(posted.status === 200, `POST / answered ${posted.status}`);
        await expectRead(board, /panelator portal /, parsePortal, (q) => q.state === "done", submitted, t.portal, "portal state=done line");
        await expectLine(board, /^panelator net config=ok .*trust=bundle$/, submitted, t.portal, "net config=ok line ending trust=bundle");
        await portal.leave();

        at("connect");
        const auth = await expectRead(board, /panelator auth /, parseAuth, (a) => "key" in a, submitted, t.backend, "auth key line");
        check("key" in auth.value && auth.value.key === key, "the board's auth key is not the identity's of the boot");
        await expectRead(board, /panelator claim /, parseClaim, (c) => c === "code", submitted, t.backend, "claim state=code line");
        await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "code", submitted, t.backend, "setup screen=code line");

        at("claim code");
        const codeDump = await readFrame(board, t.frame_dump);
        check(codeDump.header.setup === "code", `the frame dump says setup=${codeDump.header.setup}, not code`);
        const code = readSetupText(codeDump.frame, 9);
        check(new RegExp(`^${CROCKFORD}{4}-${CROCKFORD}{4}$`).test(code), "the text on the panel is not XXXX-XXXX");
        const drawn = firstDifference(codeDump.frame, drawSetupText(code, panel.w, panel.h));
        check(drawn === null, `the code frame differs from the frame spec 235 AC-11 draws at ${drawn?.x},${drawn?.y}`);

        at("login");
        const requested = await backend.api("POST", "/api/v0/auth/email", { body: { email: p.account } });
        okStatus(requested, "POST /api/v0/auth/email");
        const token = await backend.loginToken(p.account, t.claim);
        const verified = await backend.api("POST", "/api/v0/auth/email/verify", { body: { token } });
        okStatus(verified, "POST /api/v0/auth/email/verify");
        const cookie = cookieOf(verified.headers);

        at("claim");
        const claimMark = board.lines().length;
        const claimed = await backend.api("POST", "/api/v0/boards/claim", { body: { code, name: p.claim_name }, cookie });
        okStatus(claimed, "POST /api/v0/boards/claim");
        const boardId = (claimed.body as { id?: string; name?: string }).id;
        check(typeof boardId === "string" && (claimed.body as { name?: string }).name === p.claim_name, "the claim's answer is not the claimed board");
        await expectRead(board, /panelator claim /, parseClaim, (c) => c === "claimed", claimMark, t.claim, "claim state=claimed line");
        await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "claimed", claimMark, t.claim, "setup screen=claimed line");
        const listed = await backend.api("GET", "/api/v0/boards", { cookie });
        okStatus(listed, "GET /api/v0/boards");
        const boards = (listed.body as { boards?: { name: string }[] }).boards ?? [];
        check(boards.length === 1 && boards[0]!.name === p.claim_name, `GET /api/v0/boards holds ${boards.length} boards, not one named ${p.claim_name}`);

        at("screen");
        const placements = (JSON.parse(readFileSync(CLOCK_SCREEN, "utf8")) as { placements: ScreenConfig["placements"] }).placements;
        const config: ScreenConfig = { panel: { width: panel.w, height: panel.h }, placements };
        const created = await backend.api("POST", `/api/v0/boards/${boardId}/screens`, { body: { name: "HIL clock", config }, cookie });
        okStatus(created, "POST .../screens");
        const screen = created.body as { id: string; revision: number };
        const applyMark = board.lines().length;
        const applied = await backend.api("POST", `/api/v0/boards/${boardId}/screens/${screen.id}/apply`, { body: { revision: screen.revision }, cookie });
        okStatus(applied, "POST .../apply");
        await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "push" && s.state === "applied", applyMark, t.screen_apply, "screen source=push state=applied line");
        const none = await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "none", applyMark, t.auth, "setup screen=none line");
        await statusWhere(board, none.at, (s) => s.setup === "none" && s.screen === "config", "setup=none screen=config");

        at("frame");
        await board.waitForLine(/^never$/, 2000);
        const dump = await readFrame(board, t.frame_dump);
        check(dump.header.setup === "none", `the frame dump says setup=${dump.header.setup}, not none`);
        const manifest = JSON.parse(readFileSync(CLOCK_MANIFEST, "utf8")) as { namespace: string; name: string; version: string };
        const scene = sceneFor(config, [{ ...manifest, module: expected.screens.module }], { unix_ms: dump.header.unix_ms, offset_s: dump.header.offset_s });
        const golden = await kit.runTestHost(scene);
        const diff = firstDifference(dump.frame, golden);
        if (diff) {
          const kept = [kit.keep("board-frame.png", encodePng(dump.frame)), kit.keep("host-frame.png", encodePng(golden))];
          throw new Failed(`the board's frame differs from the test host's at ${diff.x},${diff.y}: board ${hex(dump.frame, diff.x, diff.y)}, host ${hex(golden, diff.x, diff.y)} (frames kept in ${kept.map((k) => k.split("/").slice(-2).join("/")).join(", ")})`);
        }
        at("done");
        return pass(`the clock frame at unix_ms=${dump.header.unix_ms} offset_s=${dump.header.offset_s} equals the test host's; steps: ${times.slice(1).join(", ")}`);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const lines = backend ? backend.logLines().slice(-8).join(" | ") : "";
        // The portal driver names its own step (scan or join); the same name is not said twice.
        throw new Failed(`step ${message.startsWith(`${step}: `) ? message : `${step}: ${message}`}${lines ? `\nbackend lines: ${lines}` : ""}`);
      }
    } finally {
      await portal.leave();
      await backend?.stop();
      kit.cleanup();
    }
  },
  skipReason,
);
