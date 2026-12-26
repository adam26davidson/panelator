// The equipment of spec 309: the rig's CA, the text reader, the scene writer and PNG reading, the backend runner, and the
// form's POST (AC-2 to AC-4, AC-7, AC-9).
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BackendError, POSTGRES_LABEL, realApi, startBackend, type Backend, type BackendDeps, type BackendOptions, type Proc } from "../src/backend-runner.ts";
import { realEndToEnd } from "../src/e2e.ts";
import { hostFrame } from "../src/host-frame.ts";
import { decodePng, difference, encodePng } from "../src/png.ts";
import { portalSubmit, realRun, type Run } from "../src/portal.ts";
import { checkRigCa, ensureRigCa, issueServerCert, RIG_CA_COMMAND, rigCaDir } from "../src/rig-ca.ts";
import { sceneFor, type ScreenConfig } from "../src/screen-scene.ts";
import { drawSetupText, readSetupText, TextError } from "../src/setup-text.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const json = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const temp = () => mkdtempSync(join(tmpdir(), "hil-equipment-"));

describe("the rig's CA (AC-2)", () => {
  it("commits the certificate that exists on the runner's host", () => {
    const cert = new X509Certificate(readFileSync(join(ROOT, "tools/hil/rig-ca.pem"), "utf8"));
    expect(cert.ca).toBe(true);
    expect(cert.fingerprint256).toBe("11:2D:F0:2C:88:C5:7C:34:6D:AF:33:88:CB:ED:42:49:40:B9:9D:6D:C5:30:FD:BB:96:00:12:22:D7:7F:BC:88");
  });

  it("makes a key once, fails a missing or other key naming the command, and issues a certificate for the host only", async () => {
    const home = temp();
    const dir = rigCaDir({ HOME: home });
    const pem = await ensureRigCa(realRun, dir);
    expect(pem).toContain("BEGIN CERTIFICATE");
    expect(pem).not.toContain("PRIVATE");
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    const key = join(dir, "ca.key");
    expect(statSync(key).mode & 0o777).toBe(0o600);
    const first = readFileSync(key, "utf8");
    expect(await ensureRigCa(realRun, dir)).toBe(pem);
    rmSync(join(dir, "ca.pem"));
    await ensureRigCa(realRun, dir);
    expect(readFileSync(key, "utf8")).toBe(first);

    const committed = join(home, "committed.pem");
    writeFileSync(committed, readFileSync(join(dir, "ca.pem")));
    await checkRigCa(realRun, dir, committed);
    await expect(checkRigCa(realRun, join(home, "none"), committed)).rejects.toThrow(RIG_CA_COMMAND);
    await expect(checkRigCa(realRun, dir)).rejects.toThrow(RIG_CA_COMMAND);

    const out = join(home, "server");
    const files = await issueServerCert(realRun, dir, out, "127.0.0.1");
    expect(readdirSync(out)).toEqual(expect.arrayContaining(["server.key", "server.pem"]));
    for (const f of readdirSync(out)) expect(statSync(join(out, f)).mode & 0o777, f).toBe(0o600);
    const cert = new X509Certificate(readFileSync(files.cert));
    expect(cert.verify(new X509Certificate(readFileSync(committed)).publicKey)).toBe(true);
    expect(cert.checkIP("127.0.0.1")).toBe("127.0.0.1");
    expect(cert.checkIP("127.0.0.2")).toBeUndefined();
    const days = (Date.parse(cert.validTo) - Date.parse(cert.validFrom)) / 86_400_000;
    expect(days).toBe(1);

    // The API client trusts the rig's CA and nothing else (AC-4).
    const server = createHttps({ cert: readFileSync(files.cert), key: readFileSync(files.key) }, (_req, res) => res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}'));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const options = { host: "127.0.0.1", port: (server.address() as AddressInfo).port, ca: readFileSync(committed, "utf8") } as BackendOptions;
    expect(await realApi(options, { method: "GET", path: "/api/v0/boards" })).toMatchObject({ status: 200, body: { ok: true } });
    await expect(realApi({ ...options, ca: readFileSync(join(ROOT, "tools/hil/rig-ca.pem"), "utf8") }, { method: "GET", path: "/api/v0/boards" })).rejects.toThrow(/failed/);
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
});

describe("the rig's per-run certificate files (AC-2)", () => {
  it("are each 0600 from creation under umask 0022, after every command", async () => {
    const home = temp();
    const dir = rigCaDir({ HOME: home });
    const before = process.umask(0o022);
    try {
      await ensureRigCa(realRun, dir);
      const out = join(home, "server");
      const modes: [string, number][] = [];
      await issueServerCert(
        async (cmd, args, options) => {
          const result = await realRun(cmd, args, options);
          for (const f of readdirSync(out)) modes.push([f, statSync(join(out, f)).mode & 0o777]);
          return result;
        },
        dir, out, "127.0.0.1",
      );
      expect(readdirSync(out).sort()).toEqual(["server.csr", "server.ext", "server.key", "server.pem"]);
      expect(modes.filter(([, mode]) => mode !== 0o600)).toEqual([]);
    } finally {
      process.umask(before);
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("the certificate directory (AC-2, AC-11)", () => {
  it.each<[string, boolean, boolean]>([
    ["a start that succeeds", false, true],
    ["a server certificate that cannot be issued", true, true],
    ["a backend that fails to start", false, false],
  ])("is removed after %s", async (_name, certFails, listens) => {
    const home = temp();
    await ensureRigCa(realRun, rigCaDir({ HOME: home }));
    const binary = join(home, "backend");
    writeFileSync(binary, listens ? "#!/bin/sh\necho '{\"event\":\"listening\"}'\nexec sleep 30\n" : "#!/bin/sh\nexit 2\n", { mode: 0o700 });
    let dir = "";
    // openssl is the real one; docker is answered.
    const run: Run = async (cmd, args, options) => {
      if (cmd === "docker") return { code: 0, stderr: "", stdout: args[0] === "port" ? "127.0.0.1:49152\n" : args[0] === "run" ? "abc123\n" : "" };
      const out = args[args.indexOf("-out") + 1]!;
      if (out.endsWith("server.key")) dir = dirname(out);
      if (certFails && args[0] === "x509") return { code: 1, stdout: "", stderr: "" };
      return realRun(cmd, args, options);
    };
    const e2e = realEndToEnd({ backend: binary, testHost: "/h", modules: "/m" }, { env: { HOME: home }, cache: home, run });
    const started = e2e.startBackend({ host: "127.0.0.1", port: 8443 }, 30, () => {});
    let backend: Backend | undefined;
    if (certFails) await expect(started).rejects.toThrow("issue the server certificate");
    else if (!listens) await expect(started).rejects.toThrow("exited before");
    else backend = await started;
    expect(existsSync(join(dir, "server.key"))).toBe(true);
    expect(await backend?.stop()).toEqual(backend ? [] : undefined);
    expect(e2e.cleanup()).toEqual([]);
    expect(existsSync(dir)).toBe(false);
    rmSync(home, { recursive: true, force: true });
  });
});

describe("the text reader (AC-3)", () => {
  it("reads every Crockford symbol and the hyphen", () => {
    for (const text of ["0123-4567", "89AB-CDEF", "GHJK-MNPQ", "RSTV-WXYZ"]) expect(readSetupText(drawSetupText(text, 128, 64), 9)).toBe(text);
  });

  it("fails a wrong glyph and a lit pixel outside the text, never saying the text", () => {
    const wrong = drawSetupText("ABCD-2345", 128, 64);
    const inside = (24 * 128 + 28) * 3;
    wrong.data.fill(wrong.data[inside] === 0 ? 255 : 0, inside, inside + 3);
    const outside = drawSetupText("ABCD-2345", 128, 64);
    outside.data.fill(255, 0, 3);
    for (const [frame, why] of [[wrong, /cell 1 matches 0 glyphs/], [outside, /outside the text/]] as const) {
      expect(() => readSetupText(frame, 9)).toThrow(why);
      try {
        readSetupText(frame, 9);
      } catch (e) {
        expect(e).toBeInstanceOf(TextError);
        expect((e as Error).message).not.toMatch(/BCD|2345/);
      }
    }
  });
});

describe("the scene writer (AC-9), against spec 242's vectors", () => {
  const { cases } = json("sdk/conformance/screen-scene/vectors.json") as {
    cases: { name: string; screen: string; table: { namespace: string; name: string; version: string; module: string }[]; panel: unknown; placements: { config: string }[]; missing: string[] }[];
  };
  it.each(cases)("$name", (c) => {
    const config = json(`schemas/product/fixtures/screen-config-${c.screen}.json`) as ScreenConfig;
    const { scene, missing } = sceneFor(config, c.table, { unix_ms: 5, offset_s: 7 });
    expect(missing).toEqual(c.missing);
    expect(scene.panel).toEqual(c.panel);
    expect(scene.placements.map(({ seed: _, config: cfg, ...p }) => ({ ...p, config: cfg }))).toEqual(c.placements.map((p) => ({ ...p, config: JSON.parse(p.config) })));
  });

  it("writes the clock screen at a dump's time", () => {
    const config: ScreenConfig = { panel: { width: 128, height: 64 }, placements: json("tools/hil/screens/clock.json").placements };
    const manifest = json("widgets/clock/manifest.json");
    expect(sceneFor(config, [{ ...manifest, module: "clock" }], { unix_ms: 1798757998000, offset_s: 19800 }).scene).toEqual({
      abi: "0.1", panel: { width: 128, height: 64 }, start_unix_ms: 1798757998000, utc_offset_s: 19800, ticks: [0], assets: [],
      placements: [{ module: "clock", x: 0, y: 0, width: 64, height: 32, z: 0, opacity: 255, config: {}, seed: 1 }],
    });
  });
});

describe("the frames (AC-9)", () => {
  const golden = decodePng(readFileSync(join(ROOT, "sdk/conformance/golden/clock-default/tick-0.png")));

  it("reads a test host's PNG and writes one that reads back", () => {
    expect([golden.width, golden.height, golden.data.length]).toEqual([64, 32, 64 * 32 * 3]);
    expect(decodePng(encodePng(golden))).toEqual(golden);
    expect(() => decodePng(Buffer.from("junk"))).toThrow("not a PNG");
  });

  it("names the first differing pixel, both colours and the count", () => {
    const other = { ...golden, data: new Uint8Array(golden.data) };
    expect(difference(golden, other)).toBeNull();
    other.data.set([1, 2, 3], 65 * 3);
    other.data.set([4, 5, 6], 70 * 3);
    expect(difference(other, golden)).toMatchObject({ x: 1, y: 1, a: "#010203", count: 2 });
  });

  it("runs the test host by argument array and reads tick 0, removing what it wrote", async () => {
    const calls: string[][] = [];
    let dir = "";
    const run: Run = async (cmd, args) => {
      calls.push([cmd, ...args]);
      dir = args.at(-1)!;
      expect(JSON.parse(readFileSync(args[1]!, "utf8"))).toMatchObject({ ticks: [0] });
      spawnSync("mkdir", ["-p", dir]);
      writeFileSync(join(dir, "tick-0.png"), encodePng(golden));
      return { code: 0, stdout: "", stderr: "" };
    };
    const scene = sceneFor({ panel: { width: 64, height: 32 }, placements: [] }, [], { unix_ms: 0, offset_s: 0 }).scene;
    expect(await hostFrame(run, "/h", "/m", scene)).toEqual(golden);
    expect(calls[0]!.slice(0, 2)).toEqual(["/h", "run"]);
    expect(calls[0]!.slice(3, 5)).toEqual(["--modules", "/m"]);
    expect(existsSync(dir)).toBe(false);
    await expect(hostFrame(async () => ({ code: 2, stdout: "", stderr: "no module" }), "/h", "/m", scene)).rejects.toThrow(/exited 2: no module/);
  });
});

describe("the backend runner (AC-4)", () => {
  const PASSWORD = "0f9e8d7c6b5a";
  interface Fake {
    stale?: string;
    ready?: boolean;
    listening?: boolean;
    exits?: boolean;
    ignoresTerm?: boolean;
    rm?: { code: number; stderr: string };
  }
  function fake(o: Fake = {}) {
    let t = 0;
    const calls: { args: string[]; env?: Record<string, string> }[] = [];
    const spawned: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
    const signals: string[] = [];
    const registered: string[] = [];
    let stderr: (line: string) => void = () => {};
    const run: Run = async (cmd, args, options) => {
      calls.push({ args: [cmd, ...args], ...(options?.env ? { env: options.env } : {}) });
      const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
      if (args[0] === "ps") return ok(o.stale ?? "");
      if (args[0] === "exec") return o.ready === false ? { code: 1, stdout: "", stderr: "" } : ok();
      if (args[0] === "port") return ok("127.0.0.1:49152\n");
      if (args[0] === "rm") return { stdout: "", ...(o.rm ?? { code: 0, stderr: "" }) };
      return ok("abc123\n");
    };
    const deps: BackendDeps = {
      password: PASSWORD, name: "pg-test", readCompose: () => "services:\n  postgres:\n    image: postgres:17@sha256:ab\n",
      now: () => t, sleep: async (ms) => void (t += ms), register: (v) => registered.push(v),
      spawn: (cmd, args, env): Proc => {
        spawned.push({ cmd, args, env });
        let ended = o.exits === true;
        return {
          onStdout: (cb) => void (o.listening === false || cb('{"event":"listening","addr":"x"}')),
          onStderr: (cb) => void (stderr = cb),
          kill: (s) => {
            signals.push(s);
            if (s === "SIGKILL" || !o.ignoresTerm) ended = true;
          },
          exited: async () => ended,
        };
      },
    };
    const options: BackendOptions = { binary: "/b", composeFile: "c", manifests: "/repo/widgets", host: "10.0.0.2", port: 8443, cert: "/c.pem", key: "/k.pem", ca: "", listenSeconds: 120 };
    return { run, deps, options, calls, spawned, signals, registered, log: (line: string) => stderr(line), rmd: () => calls.filter((c) => c.args[1] === "rm").map((c) => c.args.at(-1)) };
  }

  it("starts both with the password in the environment only, and removes what an interrupted run left", async () => {
    const f = fake({ stale: "old1\n" });
    const backend = await startBackend(f.run, f.options, f.deps);
    expect(f.calls[0]!.args).toEqual(["docker", "ps", "-a", "-q", "--filter", `label=${POSTGRES_LABEL}`]);
    expect(f.rmd()).toEqual(["old1"]);
    const run = f.calls.find((c) => c.args[1] === "run")!;
    expect(run.args).toContain("postgres:17@sha256:ab");
    expect(run.args).toContain("127.0.0.1::5432");
    expect(run.env).toEqual({ POSTGRES_PASSWORD: PASSWORD });
    expect(f.spawned[0]!.args).toEqual(["serve", "--listen", "10.0.0.2:8443", "--tls-cert", "/c.pem", "--tls-key", "/k.pem", "--public-url", "https://10.0.0.2:8443", "--manifests", "/repo/widgets"]);
    expect(f.spawned[0]!.env).toEqual({ DATABASE_URL: `postgres://panelator:${PASSWORD}@127.0.0.1:49152/panelator` });
    expect([...f.calls.flatMap((c) => c.args), ...f.spawned[0]!.args].join(" ")).not.toContain(PASSWORD);
    expect(f.registered).toContain(PASSWORD);

    f.log("INFO ready");
    f.log("WARN login link for other@example.com: https://10.0.0.2:8443/login/email#token=OTHER");
    f.log("\u001b[33mWARN\u001b[0m login link for hil@example.com: https://10.0.0.2:8443/login/email#token=TOK_1");
    f.log(`ERROR postgres://panelator:${PASSWORD}@x`);
    f.log("INFO peer 10.0.0.9");
    f.log("INFO mail to hil@example.com");
    expect(await backend.loginToken("hil@example.com", 5)).toBe("TOK_1");
    expect(f.registered).toContain("TOK_1");
    expect(backend.logLines()).toEqual(["INFO ready"]);
    await expect(backend.loginToken("nobody@example.com", 5)).rejects.toThrow("no login link");

    expect(await backend.stop()).toEqual([]);
    expect(await backend.stop()).toEqual([]);
    expect(f.signals).toEqual(["SIGTERM"]);
    expect(f.rmd()).toEqual(["old1", "pg-test"]);
  });

  it("kills a backend that ignores the signal and names a container it could not remove", async () => {
    const f = fake({ ignoresTerm: true, rm: { code: 1, stderr: "device busy" } });
    const backend = await startBackend(f.run, f.options, f.deps);
    expect(await backend.stop()).toEqual(["the container abc123 (pg-test)"]);
    expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("says that the host was slow when `docker run` was stopped at its limit (spec 494 AC-7)", async () => {
    const f = fake();
    const stopped = async (stdout: string, stderr: string): Promise<BackendError | Error> => {
      const run: Run = async (cmd, args, options) => (args[0] === "run" ? { code: null, stdout, stderr, stopped: true } : f.run(cmd, args, options));
      return (await startBackend(run, f.options, f.deps).catch((e: unknown) => e)) as Error;
    };
    const limit = Math.ceil(f.options.listenSeconds);
    expect((await stopped("", "")).message).toBe(`docker could not start Postgres: host step slow: docker postgres did not finish within ${limit} s and was stopped; its container printed nothing`);
    expect((await stopped("", "pulling")).message).toBe(`docker could not start Postgres: host step slow: docker postgres did not finish within ${limit} s and was stopped; its container had printed output`);
  });

  it("keeps main's message when `docker run` failed on its own (spec 494 AC-7)", async () => {
    const f = fake();
    const run: Run = async (cmd, args, options) => (args[0] === "run" ? { code: 125, stdout: "", stderr: "pull failed" } : f.run(cmd, args, options));
    const error = (await startBackend(run, f.options, f.deps).catch((e: unknown) => e)) as Error;
    expect(error.message).toBe("docker could not start Postgres (exit 125): pull failed");
  });

  it("asks for the ID by the name when `docker run` was cut off", async () => {
    const f = fake({ rm: { code: 1, stderr: "device busy" } });
    const run: Run = async (cmd, args, options) => {
      if (args[0] === "run") throw new Error("timed out");
      if (args.includes("name=^pg-test$")) return { code: 0, stdout: "def456\n", stderr: "" };
      return f.run(cmd, args, options);
    };
    const error = (await startBackend(run, f.options, f.deps).catch((e: unknown) => e)) as BackendError;
    expect(error.left).toEqual(["the container def456 (pg-test)"]);
  });

  it("names each container an interrupted run left that it could not remove, having tried them all", async () => {
    const f = fake({ stale: "old1\nold2\n", rm: { code: 1, stderr: "device busy" } });
    const error = (await startBackend(f.run, f.options, f.deps).catch((e: unknown) => e)) as BackendError;
    expect(error).toBeInstanceOf(BackendError);
    expect(error.message).toContain("the container old1, the container old2");
    expect(error.left).toEqual(["the container old1", "the container old2"]);
    expect(f.rmd()).toEqual(["old1", "old2"]);
    expect(f.spawned).toEqual([]);
  });

  it("names a container an interrupted run left when its removal throws", async () => {
    const f = fake({ stale: "old1\nold2\n" });
    const run: Run = async (cmd, args, options) => {
      if (args[0] === "rm" && args.at(-1) === "old1") throw new Error("timed out");
      return f.run(cmd, args, options);
    };
    const error = (await startBackend(run, f.options, f.deps).catch((e: unknown) => e)) as BackendError;
    expect(error.left).toEqual(["the container old1"]);
    expect(f.rmd()).toEqual(["old2"]);
    expect(f.spawned).toEqual([]);
  });

  it("does not take a listening event that arrives after the bound, during the last sleep", async () => {
    const f = fake({ listening: false });
    let t = 0;
    let listen: (line: string) => void = () => {};
    const spawn = f.deps.spawn!;
    const error = (await startBackend(f.run, f.options, {
      ...f.deps,
      spawn: (cmd, args, env) => ({ ...spawn(cmd, args, env), onStdout: (cb) => void (listen = cb) }),
      now: () => t,
      sleep: async () => {
        t = 120_001;
        listen('{"event":"listening"}');
      },
    }).catch((e: unknown) => e)) as BackendError;
    expect(error).toBeInstanceOf(BackendError);
    expect(error.message).toMatch(/listening event within 120 s/);
    expect(f.signals).toEqual(["SIGTERM"]);
  });

  it.each<[string, number, boolean]>([["on the bound", 5000, true], ["after the bound", 5001, false]])("judges a login link logged %s by when it arrived", async (_name, at, taken) => {
    const f = fake();
    let t = 0;
    const backend = await startBackend(f.run, f.options, {
      ...f.deps,
      now: () => t,
      sleep: async () => {
        t = at;
        f.log("WARN login link for hil@example.com: https://10.0.0.2:8443/login/email#token=TOK_2");
      },
    });
    const token = backend.loginToken("hil@example.com", 5);
    if (taken) expect(await token).toBe("TOK_2");
    else await expect(token).rejects.toThrow("no login link within 5 s");
    await backend.stop();
  });

  it.each<[string, Fake, RegExp, string[]]>([
    ["Postgres never accepts connections", { ready: false }, /did not accept connections within 120 s/, []],
    ["listening never comes", { listening: false }, /listening event within 120 s/, ["SIGTERM"]],
    ["the backend exits", { listening: false, exits: true }, /exited before/, ["SIGTERM"]],
  ])("cleans up when %s", async (_name, o, why, signals) => {
    const f = fake(o);
    const error = await startBackend(f.run, f.options, f.deps).catch((e: unknown) => e as BackendError);
    expect(error).toBeInstanceOf(BackendError);
    expect((error as BackendError).message).toMatch(why);
    expect((error as BackendError).left).toEqual([]);
    expect(f.signals).toEqual(signals);
    expect(f.rmd()).toEqual(["pg-test"]);
  });
});

describe("the form's POST (AC-7)", () => {
  async function server(answer: (body: string) => { status: number; page: string } | null) {
    const seen: { method: string; url: string; type: string; body: string; from: string }[] = [];
    const s = createHttp((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        seen.push({ method: req.method!, url: req.url!, type: String(req.headers["content-type"]), body, from: req.socket.remoteAddress! });
        const a = answer(body);
        if (a) res.writeHead(a.status, { "content-type": "text/html" }).end(a.page);
      });
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const target = { host: "127.0.0.1", port: (s.address() as AddressInfo).port, localAddress: "127.0.0.1", seconds: 1 };
    return { s, seen, target, close: () => (s.closeAllConnections(), s.close()) };
  }
  const fields = { ssid: "net name", pass: "p&ss word", backend: "https://10.0.0.2:8443" };

  it("sends the three fields once, from the bound address, and knows the connected page", async () => {
    const x = await server(() => ({ status: 200, page: "<p role=\"alert\">The board is connected. Look at the panel.</p>" }));
    expect(await portalSubmit(x.target, fields)).toEqual({ status: 200, form: false, connected: true });
    expect(x.seen).toHaveLength(1);
    expect(x.seen[0]).toMatchObject({ method: "POST", url: "/", type: "application/x-www-form-urlencoded", from: "127.0.0.1" });
    expect(Object.fromEntries(new URLSearchParams(x.seen[0]!.body))).toEqual(fields);
    x.close();
  });

  it("does not take the form again with 200 as connected", async () => {
    const x = await server(() => ({ status: 200, page: "<p>The board is connected</p><form></form>" }));
    expect(await portalSubmit(x.target, fields)).toEqual({ status: 200, form: true, connected: false });
    x.close();
  });

  it("gives no status when no answer comes in time", async () => {
    const x = await server(() => null);
    expect(await portalSubmit(x.target, fields)).toEqual({ status: null, form: false, connected: false });
    x.close();
  });
});
