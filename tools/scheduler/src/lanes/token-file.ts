import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { TokenFile } from "../state/token.ts";

/** Atomic, owner-only write of a token file (spec 550 AC-4: the private lane's file lives under `lanes/private/`). */
export async function writeTokenTo(file: string, t: TokenFile): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  await writeFile(tmp, JSON.stringify(t), { mode: 0o600 });
  await rename(tmp, file);
}
