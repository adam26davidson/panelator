// RESTORE.txt (spec 458 AC-9): ASCII, commands on lines that begin with "$ ", needs only git, sha256sum and a POSIX shell.
import type { GitRef } from "./git-refs.ts";

const enc = (s: string): string => Buffer.from(s, "utf8").reduce((a, b) => a + (b > 0x20 && b < 0x7f && b !== 0x25 ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`), "");
const q = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;

export interface RestoreTextInput { git_version: string; object_format: string; sha256: string; bundle: string; refs: GitRef[]; head_branch: string | null; checkout: { oid: string; ref: string } | null }

export function restoreText(i: RestoreTextInput): string {
  const t: string[] = [];
  t.push("RESTORE: a panelator Git archive", "", "This directory holds four files:",
    "  archive.json      the archive document: format, bundle digest, archived refs, sanitized remotes and unsupported objects",
    `  ${i.bundle}  one complete Git bundle of the archived refs`,
    "  work.json         counts of the work the bundle does not hold",
    "  RESTORE.txt       this text", "",
    `Restoring needs git (version ${i.git_version} wrote the bundle), sha256sum and a POSIX shell.`,
    "It needs no network, no account and none of the tooling of the repository that was archived.", "",
    "The work that work.json counts is not in the archive: uncommitted changes, untracked files, stashes,",
    "commits on refs outside the allow list, and anything that was unpushed and not archived.", "",
    "Archived refs, each with its object:");
  for (const r of i.refs) t.push(`  ${r.object} ${enc(r.name)}`);
  t.push("", "Run these commands, in order, in the directory that holds this file. Lines that begin with a dollar sign are the commands.", "");
  t.push(`$ printf '%s  %s\\n' ${i.sha256} ${i.bundle} | sha256sum -c -`);
  t.push(`$ mkdir -p restored && git init --bare --quiet --object-format=${i.object_format}${i.head_branch !== null ? ` --initial-branch=${q(i.head_branch)}` : ""} restored/repository.git`);
  t.push(`$ git -C restored/repository.git bundle unbundle ../../${i.bundle} > restored/heads.txt`);
  t.push(`$ while read oid ref; do git -C restored/repository.git update-ref "$ref" "$oid" || exit 1; done < restored/heads.txt`);
  t.push("$ git -C restored/repository.git fsck --full");
  if (i.checkout !== null) {
    t.push(`$ mkdir -p restored/work && git --git-dir=restored/repository.git --work-tree=restored/work checkout ${i.checkout.oid} -- .`);
    t.push("", `The work tree restored/work is the commit to which ${enc(i.checkout.ref)} peels.`);
  } else {
    t.push("", "This archive has no commit to check out: every archived ref names a tree or a blob.", "The verified bare repository restored/repository.git is the whole restore, and no work tree is made.");
  }
  return t.join("\n") + "\n";
}
