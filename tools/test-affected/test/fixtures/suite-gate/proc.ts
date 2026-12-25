// Test helper: spawn a fixture with piped stdio, read its lines, and always kill it afterwards.
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

export const fixture = (name: string) => fileURLToPath(new URL(name, import.meta.url));
export const uniqueName = () => `panelator-test-gate-${process.pid}-${Math.random().toString(36).slice(2)}`;

export class Proc {
  readonly child: ChildProcess;
  out = "";
  err = "";
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  private waiters: (() => void)[] = [];
  constructor(file: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
    this.child = spawn(process.execPath, [fixture(file), ...args], {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout!.setEncoding("utf8").on("data", (d: string) => this.add(() => (this.out += d)));
    this.child.stderr!.setEncoding("utf8").on("data", (d: string) => this.add(() => (this.err += d)));
    this.child.stdin!.on("error", () => {});
    this.exited = new Promise((res) =>
      this.child.on("close", (code, signal) => {
        this.waiters.forEach((w) => w());
        res({ code, signal });
      }),
    );
    all.add(this);
  }
  private add(f: () => void) {
    f();
    this.waiters.forEach((w) => w());
  }
  /** Resolves when `pattern` is in stdout (or stderr with `which`), rejects if the process ends first. */
  async seen(pattern: RegExp, which: "out" | "err" = "out"): Promise<RegExpMatchArray> {
    for (;;) {
      const m = this[which].match(pattern);
      if (m) return m;
      if (this.child.exitCode !== null || this.child.signalCode !== null) throw new Error(`ended before ${pattern}: ${this.out} ${this.err}`);
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }
  release() {
    this.child.stdin!.write("release\n");
  }
}
const all = new Set<Proc>();
export function killAll() {
  for (const p of all) p.child.kill("SIGKILL");
  all.clear();
}
