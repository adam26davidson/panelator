import { lstatSync, readdirSync, realpathSync, type Stats } from "node:fs";
import { dirname, join, posix, sep } from "node:path";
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

const PATH_TOKEN = /[\p{L}\p{N}_@./-]+/gu;
const NUMBER = String.raw`\d{3}(?![\p{L}\p{N}])`;
const SPEC_LIST = new RegExp(String.raw`(?<![\p{L}\p{N}])specs?\s+${NUMBER}(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)${NUMBER})*`, "giu");
const CITED_LIMIT = 40;

interface Citation { at: number; path: string; lines?: string }

/** Spec 307 AC-1: the spec.md of the one directory with this number; undefined when there is none or more than one. */
function specFile(number: string, worktree: string): string | undefined {
  try {
    const dirs = readdirSync(join(worktree, "specs"), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith(`${number}-`));
    return dirs.length === 1 ? `specs/${dirs[0].name}/spec.md` : undefined;
  } catch {
    return undefined;
  }
}

/** Spec 307 AC-1: the citations of one text, path tokens and spec numbers in the order they stand. */
function citations(text: string, worktree: string): Citation[] {
  const found: Citation[] = [];
  for (const m of text.matchAll(PATH_TOKEN)) {
    const path = m[0].replace(/\.+$/, "");
    if (!path.includes("/") && !/\.[\p{L}\p{N}]{1,5}$/u.test(path)) continue;
    if (path.startsWith("/") || path.split("/").includes("..")) continue;
    const lines = path === m[0] ? /^:(\d+(?:-\d+)?)/.exec(text.slice(m.index + m[0].length))?.[1] : undefined;
    found.push({ at: m.index, path, lines });
  }
  for (const list of text.matchAll(SPEC_LIST)) {
    for (const n of list[0].matchAll(/\d{3}/g)) {
      const path = specFile(n[0], worktree);
      if (path) found.push({ at: list.index + n.index, path });
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

/** The note's start for a regular file or a directory that is reached without leaving the worktree; no file is opened. */
function citedNote(path: string, worktree: string): { file: boolean; note: string } | undefined {
  try {
    const full = join(worktree, path.replace(/\/+$/, ""));
    const st = lstatSync(full);
    // lstat follows a symlink among the parents, so the parent's real path must lie in the worktree too.
    const rootPath = realpathSync(worktree);
    const parent = realpathSync(dirname(full));
    if (parent !== rootPath && !parent.startsWith(rootPath + sep)) return undefined;
    if (st.isDirectory()) return { file: false, note: "directory" };
    return st.isFile() && !path.endsWith("/") ? { file: true, note: `file, ${st.size} bytes` } : undefined;
  } catch {
    return undefined;
  }
}

/** Spec 307 AC-1, AC-3: the paths and specs the issue's title and body cite that exist; undefined when there is none. */
export function citedPathsText(title: string, body: string, worktree: string): string | undefined {
  const entries = new Map<string, { path: string; file: boolean; note: string; lines: Set<string> }>();
  for (const c of [title, body].flatMap((text) => citations(text, worktree))) {
    const key = posix.normalize(c.path).replace(/\/+$/, "");
    if (key === ".") continue;
    let entry = entries.get(key);
    if (!entry) {
      const found = citedNote(c.path, worktree);
      if (!found) continue;
      entry = { path: c.path, ...found, lines: new Set() };
      entries.set(key, entry);
    }
    if (c.lines && entry.file) entry.lines.add(c.lines);
  }
  const lines = [...entries.values()].slice(0, CITED_LIMIT).map((e) =>
    `- \`${e.path}\` (${e.note}${e.lines.size ? `, cited at ${[...e.lines].join(", ")}` : ""})`);
  return lines.length ? lines.join("\n") : undefined;
}
