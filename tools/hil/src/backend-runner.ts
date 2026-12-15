// The backend runner (spec 246 AC-4 f): Postgres in Docker on a free loopback port, with a random password and its data in
// a tmpfs, and `panelator-backend serve` against it in local mail mode. Whatever the outcome, both are stopped and the
// container removed. The database password and the login link appear in no published output.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { createInterface } from "node:readline";
import type { Run } from "./proc.ts";

export interface BackendOptions {
  /** The panelator-backend binary, and the compose file that names the Postgres image. */
  binary: string;
  composeFile: string;
  host: string;
  port: number;
  cert: string;
  key: string;
  /** The rig CA's certificate, which the API client trusts. */
  ca: string;
  listenSeconds: number;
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
  /** The backend's log lines that hold neither a token nor an address nor a URL. */
  logLines(): string[];
  /** Stops the backend and removes the database; safe to call twice. */
  stop(): Promise<void>;
}

/** What the runner needs of a process it starts. */
export interface Proc {
  onStdout(cb: (line: string) => void): void;
  onStderr(cb: (line: string) => void): void;
  kill(signal: "SIGTERM" | "SIGKILL"): void;
  exited(timeoutMs: number): Promise<boolean>;
}
export type Spawn = (cmd: string, args: string[]) => Proc;
export type ApiCall = (options: BackendOptions, method: string, path: string, body: unknown, cookie: string | undefined) => Promise<ApiResponse>;

export const postgresImage = (compose: string): string | null => /^ *image: *(postgres:\S+) *$/m.exec(compose)?.[1] ?? null;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const SENSITIVE = /token|login link|\b\d{1,3}(\.\d{1,3}){3}\b|postgres:\/\/|https?:\/\//i;

export const realSpawn: Spawn = (cmd, args) => {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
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

export const realApi: ApiCall = (options, method, path, body, cookie) =>
  new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpsRequest(
      {
        host: options.host, port: options.port, method, path, ca: options.ca, timeout: 20_000,
        headers: { ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }), ...(cookie ? { cookie } : {}) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed: unknown = text;
          try {
            parsed = text === "" ? null : JSON.parse(text);
          } catch {
            // not JSON: the text stays
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: parsed });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("the backend did not answer within 20 s")));
    req.on("error", (e) => reject(new Error(`the request to the backend failed: ${e.message.replace(/\d{1,3}(\.\d{1,3}){3}(:\d+)?/g, "<address>")}`)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Starts Postgres and the backend; on any failure everything started is stopped before the error is thrown. */
export async function startBackend(
  run: Run,
  options: BackendOptions,
  deps: { spawn?: Spawn; api?: ApiCall; name?: string; password?: string; readCompose?: (path: string) => string; wait?: (ms: number) => Promise<void> } = {},
): Promise<Backend> {
  const spawnProc = deps.spawn ?? realSpawn;
  const api = deps.api ?? realApi;
  const wait = deps.wait ?? sleep;
  const name = deps.name ?? `panelator-hil-pg-${process.pid}-${Date.now()}`;
  const password = deps.password ?? randomBytes(18).toString("hex");
  const image = postgresImage((deps.readCompose ?? ((p) => readFileSync(p, "utf8")))(options.composeFile));
  if (image === null) throw new Error(`no postgres image in ${options.composeFile}`);

  const stderr: string[] = [];
  let backend: Proc | undefined;
  let container = "";
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    if (backend) {
      backend.kill("SIGTERM");
      if (!(await backend.exited(5000))) {
        backend.kill("SIGKILL");
        await backend.exited(5000);
      }
    }
    // Its own container, by the id docker gave: never any other.
    if (container) await run("docker", ["rm", "-f", "-v", container]);
  };
  const scrub = (text: string): string => text.split(password).join("<db-password>");

  try {
    const started = await run(
      "docker",
      [
        "run", "-d", "--rm", "--name", name, "--tmpfs", "/var/lib/postgresql:rw", "-e", "POSTGRES_USER=panelator", "-e", "POSTGRES_DB=panelator",
        "-e", "POSTGRES_PASSWORD", "-p", "127.0.0.1::5432", image,
      ],
      // The first run on a host pulls the image.
      { env: { POSTGRES_PASSWORD: password }, timeoutMs: 300_000 },
    );
    if (started.code !== 0) throw new Error(`docker could not start Postgres: ${scrub(started.stderr.trim()).split("\n").slice(-1)[0]}`);
    container = started.stdout.trim().split("\n").slice(-1)[0]!;
    if (container === "") throw new Error("docker gave no id for the Postgres container");
    let port = "";
    for (let tries = 0; tries < 120 && port === ""; tries++) {
      const ready = await run("docker", ["exec", name, "pg_isready", "-q", "-h", "127.0.0.1", "-U", "panelator", "-d", "panelator"]);
      if (ready.code === 0) {
        const mapped = await run("docker", ["port", name, "5432/tcp"]);
        port = /127\.0\.0\.1:(\d+)/.exec(mapped.stdout)?.[1] ?? "";
      }
      if (port === "") await wait(500);
    }
    if (port === "") throw new Error("Postgres did not accept connections within 60 s");
    backend = spawnProc(options.binary, [
      "serve", "--database-url", `postgres://panelator:${password}@127.0.0.1:${port}/panelator`, "--listen", `${options.host}:${options.port}`,
      "--tls-cert", options.cert, "--tls-key", options.key, "--public-url", `https://${options.host}:${options.port}`,
    ]);
    let listening = false;
    const wake: (() => void)[] = [];
    backend.onStdout((line) => {
      if (/"event":\s*"listening"/.test(line)) listening = true;
      wake.splice(0).forEach((w) => w());
    });
    backend.onStderr((line) => {
      stderr.push(scrub(line.replace(ANSI, "")));
      wake.splice(0).forEach((w) => w());
    });
    const until = async (done: () => boolean, seconds: number): Promise<boolean> => {
      const deadline = Date.now() + seconds * 1000;
      while (!done()) {
        const left = deadline - Date.now();
        if (left <= 0) return false;
        await new Promise<void>((r) => {
          const t = setTimeout(r, Math.min(left, 200));
          wake.push(() => {
            clearTimeout(t);
            r();
          });
        });
      }
      return true;
    };
    if (!(await until(() => listening, options.listenSeconds))) throw new Error(`the backend did not print its listening event within ${options.listenSeconds} s`);
    return {
      api: (method, path, o = {}) => api(options, method, path, o.body, o.cookie),
      async loginToken(address, seconds) {
        let token: string | null = null;
        const find = (): boolean => {
          for (const line of stderr) {
            const m = line.includes(`login link for ${address}`) ? /#token=([A-Za-z0-9_-]+)/.exec(line) : null;
            if (m) token = m[1]!;
          }
          return token !== null;
        };
        if (!(await until(find, seconds))) throw new Error(`the backend logged no login link within ${seconds} s`);
        return token!;
      },
      logLines: () => stderr.filter((l) => !SENSITIVE.test(l)),
      stop,
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
