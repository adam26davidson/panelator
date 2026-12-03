import { matchesAny } from "../glob.ts";
import { parseSpec } from "../spec/parse.ts";

/** Spec 070: a firmware PR's files include a path matching one of `firmware.paths`. */
export const isFirmwarePr = (files: string[], globs: string[]): boolean => files.some((f) => matchesAny(f, globs));

/** Spec 070 AC-5: whether a spec's interfaces section names a path under a `firmware.paths` prefix (the glob up to its first wildcard). */
export function specNamesFirmware(specText: string, globs: string[]): boolean {
  const prefixes = globs.map((g) => g.split(/[*?]/)[0]!).filter(Boolean);
  return parseSpec(specText).listedPaths.some((p) => matchesAny(p, globs) || prefixes.some((x) => p.startsWith(x)));
}
