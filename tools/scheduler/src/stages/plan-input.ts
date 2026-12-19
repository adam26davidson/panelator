import { lstatSync, type Stats } from "node:fs";
import { join } from "node:path";
import { parseSpec } from "../spec/parse.ts";

/** Spec 305 AC-1: the note on one listed entry. A `..` segment is not looked up, so nothing outside the worktree is. */
function note(entry: string, worktree: string): string {
  if (entry.split("/").includes("..")) return "(not in the worktree)";
  let st: Stats;
  try {
    st = lstatSync(join(worktree, entry));
  } catch {
    return "(not in the worktree)";
  }
  if (st.isFile()) return `(file, ${st.size} bytes)`;
  return st.isDirectory() ? "(directory)" : "(not a file or directory)";
}

/** Spec 305 AC-1, AC-3: the paths the spec's section 4 lists, as the scope gate reads them; undefined when it lists none. */
export function listedPathsText(specText: string, worktree: string): string | undefined {
  const entries = [...new Set(parseSpec(specText).listedPaths)];
  return entries.length ? entries.map((e) => `- \`${e}\` ${note(e, worktree)}`).join("\n") : undefined;
}

/** Spec 305 AC-2: the sensitive globs in the file's order. */
export function sensitiveGlobsText(globs: string[]): string | undefined {
  return globs.length ? globs.map((g) => `- \`${g}\``).join("\n") : undefined;
}
