// The backend runner (spec 309 AC-4): Postgres in Docker on a free loopback port, with a random password and its data in
// a tmpfs, and `panelator-backend serve` against it in local mail mode. Whatever the outcome, the backend is stopped and
// the container removed. The database password reaches both through their environment and is on no command line.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { createInterface } from "node:readline";
import { hostNote } from "./host-note.ts";
import type { Run } from "./portal.ts";

/** The label of the harness's own containers: what carries it, and nothing else, is removed. */
export const POSTGRES_LABEL = "panelator-hil=e2e-postgres";
export const REQUEST_TIMEOUT_MS = 20_000;
const STOP_WAIT_MS = 5000;
const POLL_MS = 500;

export interface BackendOptions {
  /** The panelator-backend binary, the compose file that names the Postgres image and the catalogue's directory. */
  binary: string;
  composeFile: string;
  manifests: string;
  host: string;
  port: number;
  cert: string;
  key: string;
  /** The rig CA's certificate (PEM), which the API client trusts and nothing else. */
  ca: string;
  listenSeconds: number;
}

export interface ApiRequest {
  method: string;
  path: string;
  body?: unknown;
  cookie?: string;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface Backend {
  api(method: string, path: string, options?: { body?: unknown; cookie?: string }): Promise<ApiResponse>;
  /** The token of the login link the backend logged for `address`, waiting up to `seconds`. */
  loginToken(address: string, seconds: number): Promise<string>;
  /** The backend's log lines that hold no token, address, link or database URL. */
  logLines(): string[];
  /** Stops the backend and removes the database; safe to call twice. Returns what could not be removed. */
  stop(): Promise<string[]>;
}

/** A start that failed: the lines the runner may give, and what it could not remove. */
export class BackendError extends Error {
  readonly lines: string[];
  readonly left: string[];
  constructor(message: string, lines: string[], left: string[]) {
    super(message);
    this.lines = lines;
    this.left = left;
  }
}

/** What the runner needs of a process it starts. */
export interface Proc {
  onStdout(cb: (line: string) => void): void;
  onStderr(cb: (line: string) => void): void;
  kill(signal: "SIGTERM" | "SIGKILL"): void;
  /** Whether it has ended, waiting up to `timeoutMs`. */
  exited(timeoutMs: number): Promise<boolean>;
}
export type Spawn = (cmd: string, args: string[], env: Record<string, string>) => Proc;
export type ApiCall = (options: BackendOptions, request: ApiRequest) => Promise<ApiResponse>;

export interface BackendDeps {
  spawn?: Spawn;
  api?: ApiCall;
  password?: string;
  name?: string;
  readCompose?: (path: string) => string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Registers a secret with the run's publication redactor as soon as it is known. */
  register?: (value: string) => void;
}

export const postgresImage = (compose: string): string | null => /^ *image: *(postgres:\S+) *$/m.exec(compose)?.[1] ?? null;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const SENSITIVE = /token|login link|@|\b\d{1,3}(\.\d{1,3}){3}\b|\b[0-9a-f]{0,4}(:[0-9a-f]{0,4}){4,}|[a-z]+:\/\//i;

export const realSpawn: Spawn = (cmd, args, env) => {
  // Only what is given: no PANELATOR_* or database setting of the runner's host reaches the backend.
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env } });
  let ended = false;
  const waiters = new Set<() => void>();
  const end = (): void => {
    ended = true;
    for (const w of waiters) w();
  };
  child.on("close", end);
  child.on("error", end);
  return {
    onStdout: (cb) => void createInterface({ input: child.stdout }).on("line", cb),
    onStderr: (cb) => void createInterface({ input: child.stderr }).on("line", cb),
    kill: (signal) => void child.kill(signal),
    exited: (timeoutMs) =>
      new Promise((resolve) => {
        if (ended) return resolve(true);
        const done = (value: boolean): void => {
          clearTimeout(timer);
          waiters.delete(ok);
          resolve(value);
        };
        const ok = (): void => done(true);
        const timer = setTimeout(() => done(false), timeoutMs);
        waiters.add(ok);
      }),
  };
};

export const realApi: ApiCall = (options, { method, path, body, cookie }) =>
  new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const fail = (why: string): void => {
      clearTimeout(timer);
      reject(new Error(`the request ${method} ${path.split("/").slice(0, 4).join("/")} to the backend failed: ${why}`));
    };
    const req = httpsRequest(
      {
        host: options.host, port: options.port, method, path, ca: options.ca, agent: false,
        headers: { ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }), ...(cookie ? { cookie } : {}) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("error", () => fail("the answer broke off"));
        res.on("end", () => {
          clearTimeout(timer);
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: unknown = null;
          try {
            parsed = text === "" ? null : JSON.parse(text);
          } catch {
            // not JSON: nothing of it is used
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: parsed });
        });
      },
    );
    // A bound on the whole request, not on a silence within it.
    const timer = setTimeout(() => req.destroy(new Error(`no answer within ${REQUEST_TIMEOUT_MS / 1000} s`)), REQUEST_TIMEOUT_MS);
    req.on("error", (e) => fail(e.message.replace(/\d{1,3}(\.\d{1,3}){3}(:\d+)?/g, "<address>")));
    if (payload !== undefined) req.write(payload);
    req.end();
  });

/** Starts Postgres and the backend; on any failure everything started is stopped before the error is thrown. */
export async function startBackend(run: Run, options: BackendOptions, deps: BackendDeps = {}): Promise<Backend> {
  const spawnProc = deps.spawn ?? realSpawn;
  const api = deps.api ?? realApi;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const register = deps.register ?? (() => {});
  const name = deps.name ?? `panelator-hil-pg-${process.pid}-${Date.now()}`;
  const password = deps.password ?? randomBytes(18).toString("hex");
  register(password);
  const image = postgresImage((deps.readCompose ?? ((p) => readFileSync(p, "utf8")))(options.composeFile));
  if (image === null) throw new BackendError(`no postgres image in ${options.composeFile}`, [], []);

  const stderr: string[] = [];
  /** When each line of stderr arrived. */
  const arrived: number[] = [];
  const logLines = (): string[] => stderr.filter((l) => !SENSITIVE.test(l) && !l.includes(password));
  let backend: Proc | undefined;
  let created = false;
  /** The ID `docker run -d` printed; a container that stays is named by it. */
  let containerId = "";
  const idOf = (stdout: string): string => stdout.split("\n").map((l) => l.trim()).findLast((l) => /^[0-9a-f]+$/.test(l)) ?? "";
  const own = async (): Promise<string> => {
    // A `docker run` that was cut off printed none: it is asked for by the name.
    if (containerId === "") {
      try {
        containerId = idOf((await run("docker", ["ps", "-a", "-q", "--no-trunc", "--filter", `name=^${name}$`], { timeoutMs: 60_000 })).stdout);
      } catch {
        // The name is all there is to report.
      }
    }
    return containerId === "" ? `the container ${name}` : `the container ${containerId} (${name})`;
  };
  let stopping: Promise<string[]> | undefined;
  const tearDown = async (): Promise<string[]> => {
    const left: string[] = [];
    if (backend) {
      try {
        backend.kill("SIGTERM");
        if (!(await backend.exited(STOP_WAIT_MS))) {
          backend.kill("SIGKILL");
          if (!(await backend.exited(STOP_WAIT_MS))) left.push("the backend process");
        }
      } catch {
        left.push("the backend process");
      }
    }
    // By its own name, so that a `docker run` that was cut off and created it all the same is covered.
    if (created) {
      try {
        const r = await run("docker", ["rm", "-f", "-v", name], { timeoutMs: 60_000 });
        if (r.code !== 0 && !/no such container/i.test(r.stderr)) left.push(await own());
      } catch {
        left.push(await own());
      }
    }
    return left;
  };
  const stop = (): Promise<string[]> => (stopping ??= tearDown());
  /** The containers of interrupted runs that would not go. */
  const staleLeft: string[] = [];

  try {
    const stale = await run("docker", ["ps", "-a", "-q", "--filter", `label=${POSTGRES_LABEL}`], { timeoutMs: 60_000 });
    if (stale.code !== 0) throw new Error("docker could not list the containers");
    for (const id of stale.stdout.split("\n").map((l) => l.trim()).filter((l) => l !== "")) {
      try {
        const removed = await run("docker", ["rm", "-f", "-v", id], { timeoutMs: 60_000 });
        if (removed.code !== 0 && !/no such container/i.test(removed.stderr)) staleLeft.push(`the container ${id}`);
      } catch {
        staleLeft.push(`the container ${id}`);
      }
    }
    if (staleLeft.length > 0) throw new Error(`could not remove what an interrupted run left: ${staleLeft.join(", ")}`);

    const deadline = now() + options.listenSeconds * 1000;
    const remaining = (): number => Math.max(1, deadline - now());
    const late = (what: string): Error => new Error(`${what} within ${options.listenSeconds} s`);
    created = true;
    const startLimit = remaining();
    const started = await run(
      "docker",
      [
        "run", "-d", "--rm", "--name", name, "--label", POSTGRES_LABEL, "--tmpfs", "/var/lib/postgresql:rw", "-e", "POSTGRES_USER=panelator",
        "-e", "POSTGRES_DB=panelator", "-e", "POSTGRES_PASSWORD", "-p", "127.0.0.1::5432", image,
      ],
      { env: { POSTGRES_PASSWORD: password }, timeoutMs: startLimit },
    );
    containerId = idOf(started.stdout);
    if (started.stopped) throw new Error(`docker could not start Postgres: ${hostNote("postgres", startLimit / 1000, `${started.stdout}${started.stderr}`)}`);
    if (started.code !== 0) throw new Error(`docker could not start Postgres (exit ${started.code ?? "none"}): ${started.stderr.split(password).join("<db-password>").trim().split("\n").at(-1)}`);
    let port = "";
    while (port === "") {
      if (now() >= deadline) throw late("Postgres did not accept connections");
      const ready = await run("docker", ["exec", name, "pg_isready", "-q", "-h", "127.0.0.1", "-U", "panelator", "-d", "panelator"], { timeoutMs: remaining() });
      if (ready.code === 0) {
        const mapped = await run("docker", ["port", name, "5432/tcp"], { timeoutMs: remaining() });
        port = /127\.0\.0\.1:(\d+)/.exec(mapped.stdout)?.[1] ?? "";
      }
      if (port === "") await sleep(POLL_MS);
    }

    backend = spawnProc(
      options.binary,
      [
        "serve", "--listen", `${options.host}:${options.port}`, "--tls-cert", options.cert, "--tls-key", options.key,
        "--public-url", `https://${options.host}:${options.port}`, "--manifests", options.manifests,
      ],
      { DATABASE_URL: `postgres://panelator:${password}@127.0.0.1:${port}/panelator` },
    );
    let listeningAt: number | undefined;
    backend.onStdout((line) => {
      if (/"event":\s*"listening"/.test(line)) listeningAt ??= now();
    });
    backend.onStderr((line) => {
      const clean = line.replace(ANSI, "");
      // A login link and its token are secrets from the moment they are read.
      const link = /login link for [^\s:]+: (\S+)/.exec(clean);
      if (link) {
        register(link[1]!);
        const token = /[#?&]token=([A-Za-z0-9_-]+)/.exec(link[1]!)?.[1];
        if (token) register(token);
      }
      stderr.push(clean);
      arrived.push(now());
    });
    while (listeningAt === undefined) {
      if (await backend.exited(0)) throw new Error("the backend exited before its listening event");
      if (now() >= deadline) throw late("the backend did not print its listening event");
      await sleep(POLL_MS / 5);
    }
    // The last sleep may have ended past the deadline, with an event that arrived after it.
    if (listeningAt > deadline) throw late("the backend did not print its listening event");
    return {
      api: (method, path, o = {}) => api(options, { method, path, ...o }),
      async loginToken(address, seconds) {
        const until = now() + seconds * 1000;
        for (;;) {
          for (let i = stderr.length - 1; i >= 0; i--) {
            const line = stderr[i]!;
            // A link logged after the bound does not count, however late this looks.
            if (arrived[i]! > until) continue;
            const m = line.includes(`login link for ${address}: `) ? /[#?&]token=([A-Za-z0-9_-]+)/.exec(line) : null;
            if (m) return m[1]!;
          }
          if (now() >= until) throw new Error(`the backend logged no login link within ${seconds} s`);
          await sleep(POLL_MS / 5);
        }
      },
      logLines,
      stop,
    };
  } catch (e) {
    const left = [...staleLeft, ...(await stop())];
    throw new BackendError(e instanceof Error ? e.message : String(e), logLines(), left);
  }
}
