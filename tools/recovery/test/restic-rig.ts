// Test-only: a Restic adapter over the dummy runner, in a command directory that holds a link to the pinned binary.
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DummyKeyStore, DummyRunner, generateDummyKey } from "./dummy-keys.ts";
import { tempDir } from "./helpers.ts";
import type { Repository } from "../src/repository.ts";
import { resticRepository } from "../src/restic-repository.ts";

const BINDING = { command: "restic", env: "RESTIC_PASSWORD" };

interface Rig { repo: Repository; key: string; store: DummyKeyStore; root: string; location: string }
export function rig(bin: string, over: { root?: string; location?: string; key?: string; wrapper?: boolean } = {}): Rig {
  const root = over.root ?? tempDir();
  const cmds = join(root, `bin-${Math.random().toString(36).slice(2)}`);
  mkdirSync(cmds, { recursive: true });
  if (over.wrapper) { writeFileSync(join(cmds, "restic"), killWrapper(bin), { mode: 0o755 }); chmodSync(join(cmds, "restic"), 0o755); } else symlinkSync(bin, join(cmds, "restic"));
  const store = new DummyKeyStore(join(root, `keys-${Math.random().toString(36).slice(2)}`));
  const key = over.key ?? generateDummyKey();
  store.set(key);
  const location = over.location ?? join(root, "repo");
  const repo = resticRepository(new DummyRunner({ store, binding: BINDING, name: "restic-repo", commandDir: cmds }), location);
  return { repo, key, store, root, location };
}

/**
 * A command that starts the pinned binary with its own upload limit, and for `backup` kills it with SIGKILL once its lock
 * is in the repository (the limit, not a sleep, makes the kill land mid-write), then ends itself by the same signal so
 * the runner sees no exit status. Every other command passes through. The keyed child has no search path, so the
 * interpreter is absolute.
 */
function killWrapper(bin: string): string {
  return `#!${process.execPath}
const { spawn, spawnSync } = require("node:child_process");
const { existsSync, readdirSync } = require("node:fs");
const args = process.argv.slice(2);
const bin = ${JSON.stringify(bin)};
const repo = args[args.indexOf("--repo") + 1];
if (!args.includes("backup")) { const r = spawnSync(bin, args, { stdio: "inherit" }); process.exit(r.status === null ? 99 : r.status); }
const child = spawn(bin, ["--limit-upload", "8", ...args], { stdio: "ignore" });
const started = Date.now();
let killing = false;
const timer = setInterval(() => {
  const writing = existsSync(repo + "/locks") && readdirSync(repo + "/locks").length > 0 && existsSync(repo + "/data") && readdirSync(repo + "/data").length > 0;
  if (writing || Date.now() - started > 30000) { clearInterval(timer); killing = true; child.kill("SIGKILL"); }
}, 50);
child.on("close", (code) => { clearInterval(timer); if (killing) process.kill(process.pid, "SIGKILL"); else process.exit(code === null ? 99 : code); });
`;
}
