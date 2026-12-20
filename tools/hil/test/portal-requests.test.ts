// The portal driver's join that stays joined, the leftovers, the address and the two requests (spec 294 AC-4 b, AC-5, AC-6 a, AC-7).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { connectHeld, joinPortalHeld, portalAddress, portalRequests, removeLeftovers, type Deps } from "../src/portal.ts";
import { FakeClock, FakeNm, PORTAL_PASSWORD } from "./fakes.ts";

const PAGE =
  '<!doctype html><html><body><form method="post" action="/"><p><input name="ssid" required></p><p><input name="pass" type="password"></p>' +
  '<p><label>Backend <input name="backend" type="text" value="" required></label></p><details><summary>Advanced</summary><p>x</p></details></form></body></html>';

interface Seen { path: string; method: string; host: string; local: string | undefined; proxy: boolean }
let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = null;
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse, seen: Seen[]) => void): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    seen.push({ path: req.url ?? "", method: req.method ?? "", host: req.headers.host ?? "", local: req.socket.remoteAddress, proxy: "proxy-connection" in req.headers });
    handler(req, res, seen);
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return { port: (server!.address() as AddressInfo).port, seen };
}

const good = (req: IncomingMessage, res: ServerResponse): void => {
  if (req.url === "/") res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(PAGE);
  else res.writeHead(302, { Location: "http://192.168.4.1/" }).end();
};
// Another loopback address than the server's, which the kernel would not pick by itself: the server sees it only when bound.
const target = (port: number, seconds = 2) => ({ localAddress: "127.0.0.2", host: "127.0.0.1", port, seconds });

describe("the two requests (AC-5)", () => {
  it("makes exactly two GETs, to the literal host, and passes", async () => {
    const { port, seen } = await serve(good);
    const out = await portalRequests(target(port));
    expect(out).toEqual({ page: { status: 200, failed: [] }, redirect: { status: 302, failed: [] } });
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(["GET /", "GET /generate_204"]);
    expect(seen.every((s) => s.host === `127.0.0.1:${port}`)).toBe(true);
    expect(seen.map((s) => s.local)).toEqual(["127.0.0.2", "127.0.0.2"]);
  });

  it("does not read the environment's proxy variables", async () => {
    const { port, seen } = await serve(good);
    const saved = { ...process.env };
    process.env.HTTP_PROXY = process.env.http_proxy = "http://127.0.0.1:1";
    try {
      expect((await portalRequests(target(port))).page.failed).toEqual([]);
    } finally {
      process.env = saved;
    }
    expect(seen).toHaveLength(2);
  });

  it("names each failing check and nothing of the body", async () => {
    const page = (status: number, headers: Record<string, string>, body: string) => async () => {
      const { port } = await serve((req, res) => (req.url === "/" ? res.writeHead(status, headers).end(body) : good(req, res)));
      const out = await portalRequests(target(port));
      await new Promise<void>((done) => server!.close(() => done()));
      server = null;
      return out;
    };
    const ok = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
    expect((await page(404, ok, PAGE)()).page.failed).toEqual(["status"]);
    expect((await page(200, { ...ok, "Content-Type": "text/plain" }, PAGE)()).page.failed).toEqual(["content-type"]);
    expect((await page(200, { "Content-Type": ok["Content-Type"] }, PAGE)()).page.failed).toEqual(["cache-control"]);
    expect((await page(200, ok, PAGE + "x".repeat(9000))()).page.failed).toEqual(["body-size"]);
    expect((await page(200, ok, "<html>nothing</html>")()).page.failed).toEqual(expect.arrayContaining(["form", "field-ssid", "field-pass", "field-backend"]));
    expect((await page(200, ok, PAGE.replace('name="ssid"', 'name="x"'))()).page.failed).toEqual(["field-ssid"]);
    expect((await page(200, ok, PAGE.replace('name="pass"', 'name="x"'))()).page.failed).toEqual(["field-pass"]);
    expect((await page(200, ok, PAGE.replace('value="" required', 'value=""'))()).page.failed).toEqual(["backend-required"]);
    const inside = PAGE.replace("<details><summary>Advanced</summary><p>x</p></details>", "").replace("<p><label>Backend", "<details><summary>a</summary><p><label>Backend").replace("</label></p>", "</label></p></details>");
    expect((await page(200, ok, inside)()).page.failed).toEqual(["backend-in-details"]);
    const message = JSON.stringify(await page(200, ok, PAGE.replace('name="ssid"', 'name="x"'))());
    expect(message).not.toContain("<form");
  });

  it("fails the redirect on a wrong status or Location, and does not follow it", async () => {
    const { port, seen } = await serve((req, res) => (req.url === "/" ? good(req, res) : res.writeHead(301, { Location: "http://127.0.0.1:9/elsewhere" }).end()));
    const out = await portalRequests(target(port));
    expect(out.redirect).toEqual({ status: 301, failed: ["status", "location"] });
    expect(seen.map((s) => s.path)).toEqual(["/", "/generate_204"]);
  });

  it("asks for no redirect after a failed page when told to stop there, and for both otherwise", async () => {
    const { port, seen } = await serve((req, res) => (req.url === "/" ? res.writeHead(500).end() : good(req, res)));
    const stopped = await portalRequests({ ...target(port), stopAtPageFailure: true });
    expect(stopped.page.failed).toContain("status");
    expect(stopped.redirect).toEqual({ status: null, failed: [] });
    expect(seen.map((s) => s.path)).toEqual(["/"]);
    await portalRequests(target(port));
    expect(seen.map((s) => s.path)).toEqual(["/", "/", "/generate_204"]);
  });

  it("asks for no redirect after a page with no form when told to stop there", async () => {
    const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
    const { port, seen } = await serve((req, res) => (req.url === "/" ? res.writeHead(200, headers).end("<html>nothing</html>") : good(req, res)));
    let redirected = 0;
    const out = await portalRequests({ ...target(port), stopAtPageFailure: true, redirecting: () => redirected++ });
    expect(out.page.failed).toContain("form");
    expect(out.redirect).toEqual({ status: null, failed: [] });
    expect(seen.map((s) => s.path)).toEqual(["/"]);
    expect(redirected).toBe(0);
  });

  it("fails a body over the limit, a timeout and a refused connection", async () => {
    const big = await serve((req, res) => (req.url === "/" ? res.writeHead(200).end("x".repeat(20000)) : good(req, res)));
    expect((await portalRequests(target(big.port))).page).toEqual({ status: null, failed: ["body-limit"] });
    await new Promise<void>((done) => server!.close(() => done()));
    const slow = await serve(() => {});
    const out = await portalRequests(target(slow.port, 0.2));
    expect(out.page.failed).toEqual(["timeout"]);
    expect(out.redirect.failed).toEqual(["timeout"]);
    const dead = createServer();
    await new Promise<void>((done) => dead.listen(0, "127.0.0.1", done));
    const closedPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((done) => dead.close(() => done()));
    expect((await portalRequests(target(closedPort))).page.failed).toEqual(["error"]);
  });

  it("opens no socket for a host that is not an IPv4 literal", async () => {
    const { port, seen } = await serve(good);
    const out = await portalRequests({ ...target(port), host: "localhost" });
    expect(out.page.failed).toEqual(["address"]);
    expect(seen).toHaveLength(0);
  });
});

describe("the portal interface's address (AC-5)", () => {
  const d = (nm: FakeNm): Deps => ({ run: nm.run, iface: "wlan1", seconds: 5 });
  it("reads the address of the interface, and nothing outside 192.168.4.0/24", async () => {
    const nm = new FakeNm({ device: true });
    expect(await portalAddress(d(nm))).toBe("192.168.4.2");
    expect(nm.calls.at(-1)).toEqual(["nmcli", "-g", "IP4.ADDRESS", "device", "show", "wlan1"]);
    expect(await portalAddress(d(new FakeNm({ address: "10.0.0.5/24" })))).toBeNull();
    expect(await portalAddress(d(new FakeNm({ address: "192.168.40.5/24" })))).toBeNull();
    expect(await portalAddress(d(new FakeNm({ address: null })))).toBeNull();
  });
});

describe("a join that stays joined (AC-4 b)", () => {
  const clock = new FakeClock();
  const d = (nm: FakeNm, tmpRoot?: string): Deps => ({ run: nm.run, iface: "wlan1", seconds: 6, now: clock.now, sleep: clock.sleep, ...(tmpRoot ? { tmpRoot } : {}) });
  const root = (): string => mkdtempSync(join(tmpdir(), "hil-test-root-"));

  it("keeps the connection until leave, then removes it and its password file", async () => {
    const nm = new FakeNm({ device: true });
    const tmp = root();
    const out = await joinPortalHeld(d(nm, tmp), "panelator-a1b2", PORTAL_PASSWORD);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(nm.live.size).toBe(1);
    const dirs = readdirSync(tmp);
    expect(dirs).toHaveLength(1);
    expect(dirs[0]).toMatch(/^hil-portal-panelator-hil-portal-[0-9a-f-]{36}-/);
    expect(nm.calls.some((c) => c[2] === "down")).toBe(false);
    expect(await out.leave()).toEqual([]);
    expect(nm.live.size).toBe(0);
    expect(readdirSync(tmp)).toEqual([]);
    rmSync(tmp, { recursive: true });
  });

  it("cleans up after each failing step and reports what it could not remove", async () => {
    for (const nm of [new FakeNm({ device: true, portalError: "Error: Connection activation failed" }), new FakeNm({ device: true, portalError: "x", deleteFails: true })]) {
      const tmp = root();
      const out = await joinPortalHeld(d(nm, tmp), "panelator-a1b2", PORTAL_PASSWORD);
      expect(out.kind).toBe("failed");
      expect(readdirSync(tmp)).toEqual([]);
      if (out.kind === "failed") expect(out.left.length).toBe(nm.options.deleteFails ? 1 : 0);
      rmSync(tmp, { recursive: true });
    }
    const add = new FakeNm({ device: true });
    const run = add.run;
    add.run = async (cmd, args, o) => (args.includes("add") ? { code: 1, stdout: "", stderr: "boom" } : run(cmd, args, o));
    const tmp = root();
    const held = await connectHeld({ ...d(add, tmp), run: add.run }, { name: "panelator-hil-portal", ssid: "panelator-a1b2", psk: PORTAL_PASSWORD, probe: false });
    expect(held.error?.step).toBe("join");
    expect(readdirSync(tmp)).toEqual([]);
    rmSync(tmp, { recursive: true });
  });

  it("reports a password directory that cannot be removed", async () => {
    const nm = new FakeNm({ device: true });
    const tmp = root();
    const held = await connectHeld({ ...d(nm), tmp: () => join(tmp, "fixed") }, { name: "panelator-hil-portal", ssid: "panelator-a1b2", psk: PORTAL_PASSWORD, probe: false }).catch((e: unknown) => e);
    // The fixed directory does not exist: the chmod throws and the failure is a join failure with nothing left.
    expect(held).toMatchObject({ error: expect.anything(), left: [] });
    expect(existsSync(join(tmp, "fixed"))).toBe(false);
    rmSync(tmp, { recursive: true });
    mkdirSync(tmp);
    rmSync(tmp, { recursive: true });
  });
});

describe("the leftovers of an interrupted run (AC-6 a)", () => {
  it("removes connections of the harness's own names and their directories, and nothing else", async () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const mine = [`panelator-hil-portal-${uuid}`, `panelator-hil-probe-${uuid}`];
    const others = ["Wired connection 1", "panelator-hil-portal", "panelator-hil-portal-xyz", `home-${uuid}`, `panelator-hil-portal-${uuid}-extra`];
    const nm = new FakeNm({ existing: [...mine, ...others] });
    const tmp = mkdtempSync(join(tmpdir(), "hil-test-root-"));
    for (const dir of [`hil-portal-${mine[0]}-AbC123`, `hil-portal-${mine[1]}-ZZZ999`, "hil-portal-other-1", "unrelated"]) mkdirSync(join(tmp, dir));
    const out = await removeLeftovers({ run: nm.run, iface: "wlan1", seconds: 5, tmpRoot: tmp });
    expect(out).toEqual({ removed: mine, left: [] });
    expect(nm.deleted).toEqual(mine);
    expect(readdirSync(tmp).sort()).toEqual(["hil-portal-other-1", "unrelated"]);
    rmSync(tmp, { recursive: true });
  });

  it("reports a connection it could not delete", async () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const nm = new FakeNm({ existing: [`panelator-hil-portal-${uuid}`], deleteFails: true });
    const out = await removeLeftovers({ run: nm.run, iface: "wlan1", seconds: 5 });
    expect(out.removed).toEqual([]);
    expect(out.left).toHaveLength(1);
  });
});
