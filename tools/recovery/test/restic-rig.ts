// Test-only: a Restic adapter over the dummy runner, in a command directory that holds a link to the pinned binary.
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DummyKeyStore, DummyRunner, generateDummyKey } from "./dummy-keys.ts";
import { tempDir } from "./helpers.ts";
import type { Repository } from "../src/repository.ts";
import { resticRepository } from "../src/restic-repository.ts";

const BINDING = { command: "restic", env: "RESTIC_PASSWORD" };

interface Rig { repo: Repository; key: string; store: DummyKeyStore; root: string; location: string }
export function rig(bin: string, over: { root?: string; location?: string; key?: string } = {}): Rig {
  const root = over.root ?? tempDir();
  const cmds = join(root, `bin-${Math.random().toString(36).slice(2)}`);
  mkdirSync(cmds, { recursive: true });
  symlinkSync(bin, join(cmds, "restic"));
  const store = new DummyKeyStore(join(root, `keys-${Math.random().toString(36).slice(2)}`));
  const key = over.key ?? generateDummyKey();
  store.set(key);
  const location = over.location ?? join(root, "repo");
  const repo = resticRepository(new DummyRunner({ store, binding: BINDING, name: "restic-repo", commandDir: cmds }), location);
  return { repo, key, store, root, location };
}
