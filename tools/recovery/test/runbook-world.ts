import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOptions, type Options } from "../src/s3-options.ts";
import type { Pin } from "../src/runbook.ts";

export const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
export function mainOptions(): Options {
  const r = loadOptions(readFileSync(join(pkg, "s3-options.yaml"), "utf8"));
  if (!r.ok) throw new Error("options invalid");
  return r.options;
}
export const mainPin = (): Pin => JSON.parse(readFileSync(join(pkg, "restic.json"), "utf8")) as Pin;
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
