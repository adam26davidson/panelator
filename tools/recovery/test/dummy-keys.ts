// Test-only dummy key store and runner (spec 447 AC-7). Keys are generated at run time and live only in files under the
// test run's temporary directory. Nothing under src/ imports this file.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { basename, dirname, join, resolve, sep } from "node:path";
import { checkBinding, type KeyBinding, type KeyedResult, type KeyedRunOptions, type KeyedRunner } from "../src/key-binding.ts";

/** The directory of the fixture tool and the binding that names it: the command is the file's own name. */
export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
export const BINDING = { command: "dummy-repo.ts", env: "DUMMY_REPO_KEY" };
export const KEY_PREFIX = "DUMMY-KEY-";
export const generateDummyKey = (): string => KEY_PREFIX + randomBytes(32).toString("base64url");

/** The real path of `p`, which may not exist yet: its nearest existing ancestor resolved, the rest appended. */
function realish(p: string): string {
  let cur = resolve(p);
  const rest: string[] = [];
  while (!existsSync(cur)) { rest.unshift(basename(cur)); cur = dirname(cur); }
  return join(realpathSync(cur), ...rest);
}
export function insideTemp(dir: string): boolean {
  const root = realpathSync(tmpdir());
  const d = realish(dir);
  return d !== root && d.startsWith(root + sep);
}

const KEY_FILE = "key";
/** The key file of a holding directory or a store directory. */
export const keyFileOf = (dir: string): string => join(dir, KEY_FILE);

export class DummyKeyStore {
  readonly dir: string;
  constructor(dir: string) {
    if (!insideTemp(dir)) throw new Error("dummy store: directory outside the temporary directory");
    this.dir = realish(dir);
    mkdirSync(this.dir, { recursive: true });
  }
  set(key: string): void {
    if (!key.startsWith(KEY_PREFIX)) throw new Error("dummy store: not a dummy key");
    writeFileSync(keyFileOf(this.dir), key, { mode: 0o600 });
  }
  /** For the runner only. */
  current(): string | null {
    const f = keyFileOf(this.dir);
    return existsSync(f) ? readFileSync(f, "utf8") : null;
  }
  /** Sets the current key from a holding directory (which holds a key file). */
  copyFrom(holding: string): void {
    const src = keyFileOf(holding);
    if (!existsSync(src)) throw new Error("dummy store: holding has no key");
    const key = readFileSync(src, "utf8");
    if (!key.startsWith(KEY_PREFIX)) throw new Error("dummy store: not a dummy key");
    this.set(key);
  }
  clear(): void { rmSync(keyFileOf(this.dir), { force: true }); }
}

/** Places a key in a holding directory (a copy of another store's or holding's key file). */
export function holdingFrom(storeOrHolding: string, holding: string): void {
  if (!insideTemp(holding)) throw new Error("dummy store: directory outside the temporary directory");
  mkdirSync(holding, { recursive: true });
  copyFileSync(keyFileOf(storeOrHolding), keyFileOf(holding));
}

export interface DummyRunnerInit { store: DummyKeyStore; binding: KeyBinding; name: string; commandDir: string }

export class DummyRunner implements KeyedRunner {
  private readonly init: DummyRunnerInit;
  constructor(init: DummyRunnerInit) {
    this.init = init;
    if (checkBinding(init.binding) !== null) throw new Error("dummy runner: binding refused");
  }
  run(args: string[], options: KeyedRunOptions = {}): KeyedResult {
    const { store, binding, name, commandDir } = this.init;
    const key = store.current();
    if (key === null) return { code: 1, stdout: "", stderr: `cred-exec: cannot read credential ${name}\n` };
    const file = join(commandDir, binding.command);
    if (!existsSync(file) || lstatSync(file).isDirectory()) throw new Error("dummy runner: command not in its directory");
    // A command whose name ends `.ts` goes through Node; any other is started directly, as the file in the command directory.
    const [exe, argv] = binding.command.endsWith(".ts") ? [process.execPath, [file, ...args]] as const : [file, args] as const;
    const r = spawnSync(exe, argv, { env: { [binding.env]: key }, encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
    return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  }
}
