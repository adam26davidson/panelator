import { createServer, type Server } from "node:net";

/**
 * The host-wide admission of one whole suite at a time (spec 460 AC-4): a bound Linux abstract Unix domain socket.
 * The kernel owns the binding and drops it when the process ends, so there is no lock file, PID, expiry or daemon.
 * A module that imports nothing of vitest, so that it can run before any test code loads.
 */

/** The only name production uses; no environment, cwd, user or CI setting changes it. */
export const GATE_NAME = "panelator-whole-suite-v1";
export const POLL_MS = 2_000;

export type GateResult =
  | { status: "admitted"; waitedMs: number }
  | { status: "cancelled"; signal: NodeJS.Signals }
  | { status: "error"; error: Error };

export interface GateOptions {
  /** A test-only name; production passes none and gets GATE_NAME. */
  name?: string;
  bind?: (path: string) => Promise<Server>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  write?: (line: string) => void;
  pollMs?: number;
}

const bindSocket = (path: string): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen({ path, exclusive: true }, () => {
      server.off("error", reject);
      server.on("error", () => {});
      resolve(server);
    });
  });

/** Kept so the bound server is never collected; never closed, so the binding lasts until the process exits. */
let held: Server | undefined;

/**
 * Binds the socket, waiting while another live process holds it. Once admitted the server is unreferenced, so a
 * finished process can exit, and stays bound until then.
 */
export async function acquireGate(o: GateOptions = {}): Promise<GateResult> {
  const path = `\0${o.name ?? GATE_NAME}`;
  const bind = o.bind ?? bindSocket;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const write = o.write ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const pollMs = o.pollMs ?? POLL_MS;
  const start = now();
  let cancel!: (s: NodeJS.Signals) => void;
  const cancelled = new Promise<NodeJS.Signals>((r) => (cancel = r));
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
  const handlers = signals.map((s) => {
    const h = () => cancel(s);
    process.on(s, h);
    return h;
  });
  try {
    let announced = false;
    for (;;) {
      try {
        const server = await bind(path);
        server.unref();
        held = server;
        const waitedMs = now() - start;
        if (announced) write(`whole-suite gate: admitted after waiting ${(waitedMs / 1000).toFixed(1)} s`);
        return { status: "admitted", waitedMs };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") {
          const error = e instanceof Error ? e : new Error(String(e));
          write(`whole-suite gate: cannot bind the gate socket (${error.message}); not running the suite`);
          return { status: "error", error };
        }
      }
      if (!announced) {
        announced = true;
        write("whole-suite gate: another whole-suite run holds the host; waiting for it to finish");
      }
      const winner = await Promise.race([cancelled, sleep(pollMs).then(() => undefined)]);
      if (winner) return { status: "cancelled", signal: winner };
    }
  } finally {
    signals.forEach((s, i) => process.off(s, handlers[i]));
  }
}
