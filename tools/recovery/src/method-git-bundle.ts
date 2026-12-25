// The `git-bundle` method (spec 458 AC-3 to AC-9): allowlisted refs in one complete bundle.
import { createHash } from "node:crypto";
import { basename, dirname } from "node:path";
import { DatasetError, emptyOutput, finish, guard, type Method, type MethodContext, type MethodOutput } from "./method.ts";
import { runGit, type GitRunner, type GitResult } from "./git-run.ts";
import { byteOrder, selectRefs, type GitRef } from "./git-refs.ts";
import { GIT_UNSUPPORTED, ARCHIVE_FORMAT, readBundle, isOid } from "./git-bundle-format.ts";
import { workReport } from "./git-work.ts";
import { restoreText } from "./git-restore-text.ts";
export { GIT_UNSUPPORTED };

export interface GitBinding { runner: GitRunner; path: string; allow: string[] }
const invalid = (): never => { throw new DatasetError("snapshot-invalid"); };

export function sanitizeRemote(value: string): { url: string | null; redacted: boolean } {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/.exec(value);
  if (m) { const auth = m[2]!; const at = auth.lastIndexOf("@"); return { url: `${m[1]}://${at >= 0 ? auth.slice(at + 1) : auth}${m[3]}`, redacted: at >= 0 }; }
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^/\s][^\s]*$/.test(value) && !value.includes("://")) return { url: value, redacted: false };
  return { url: null, redacted: false };
}

export function gitBundle(binding: GitBinding): Method {
  const form = selectRefs(binding.allow, []);
  if (form.status === "refused" && form.code !== "allow-unmatched") throw new Error(form.code);
  return {
    consistency: "bundle",
    incomplete_tail: "none",
    run(ctx: MethodContext): MethodOutput {
      if (ctx.sources.length !== 1) return invalid();
      const source = ctx.sources[0]!;
      const top = guard(() => ctx.fs.lstat(source));
      if (top.kind !== "dir") return invalid();
      guard(() => ctx.fs.readdir(source));
      const sh = (args: string[], cwd = source, out: string | null = null): GitResult => {
        const r = runGit(binding.runner, "source", { args, cwd, path: binding.path, stdout_path: out });
        if (!r.started) return invalid();
        return r;
      };
      const must = (args: string[], cwd = source): string => { const r = sh(args, cwd); return r.status === 0 ? r.stdout : invalid(); };
      const vm = /(\d+(?:\.\d+)+\S*)/.exec(must(["version"]));
      if (vm === null) return invalid();
      const gitVersion = vm[1]!;
      const gd = sh(["rev-parse", "--git-dir"]);
      if (gd.status !== 0 || (gd.stdout.trim() !== "." && gd.stdout.trim() !== ".git")) return invalid();
      const bare = must(["rev-parse", "--is-bare-repository"]).trim() === "true";
      if (must(["rev-parse", "--is-shallow-repository"]).trim() === "true") return invalid();
      if (sh(["config", "--get-regexp", "^(extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$"]).status === 0) return invalid();
      const workCwd = !bare && gd.stdout.trim() === "." && basename(source) === ".git" ? dirname(source) : source;
      const listRefs = (): GitRef[] => must(["for-each-ref", "--format=%(objectname) %(refname)"]).split("\n").filter((l) => l !== "").map((l) => ({ name: l.slice(l.indexOf(" ") + 1), object: l.slice(0, l.indexOf(" ")) })).sort((a, b) => byteOrder(a.name, b.name));
      const co = must(["count-objects", "-v"]);
      const num = (k: string): number => Number(new RegExp(`^${k}: (\\d+)$`, "m").exec(co)?.[1] ?? 0);
      const reserved = Math.ceil((num("size") + num("size-pack")) * 1024 * 1.1);

      let kept: { tmp: string; bytes: number; sha256: string; first: string; object_format: string; all: GitRef[]; sel: Extract<ReturnType<typeof selectRefs>, { status: "selected" }> } | null = null;
      for (let attempt = 0; attempt < ctx.limits.file_attempts && kept === null; attempt++) {
        const all = listRefs();
        const sel = selectRefs(binding.allow, all);
        if (sel.status === "refused" || sel.refs.length === 0) return invalid();
        ctx.stage.reserve(reserved);
        let tmp: string;
        try { tmp = ctx.stage.createTmp(); } catch (e) { ctx.stage.release(reserved); throw e; }
        let keep = false;
        try {
          const r = sh(["bundle", "create", "-", ...sel.refs.map((x) => x.name)], source, tmp);
          if (r.status !== 0) return invalid();
          if (ctx.fs.lstat(tmp).size > reserved) return invalid();
          const info = readBundle(ctx.fs, tmp);
          if (info === null || info.header.prerequisites.length > 0) return invalid();
          const heads = [...info.header.heads].sort((a, b) => byteOrder(a.name, b.name));
          if (heads.length === sel.refs.length && heads.every((h, i) => h.name === sel.refs[i]!.name && h.object === sel.refs[i]!.object)) {
            kept = { tmp, bytes: info.bytes, sha256: info.sha256, first: info.header.first, object_format: info.header.object_format, all, sel };
            keep = true;
          }
        } finally { if (!keep) ctx.stage.dropTmp(tmp, reserved); }
      }
      if (kept === null) throw new DatasetError("source-changed");
      const { sel, all } = kept;
      const archived = new Set(sel.refs.map((r) => r.name));
      const headOut = sh(["symbolic-ref", "-q", "HEAD"]);
      const headRef = headOut.status === 0 ? headOut.stdout.trim() : null;

      const remotes: Array<{ name: string; url: string | null; redacted: boolean }> = [];
      const cfg = sh(["config", "--get-regexp", "^remote\\..*\\.url$"]);
      if (cfg.status === 0) for (const l of cfg.stdout.split("\n")) {
        const m = /^remote\.(.+)\.url (.*)$/.exec(l);
        if (m) remotes.push({ name: m[1]!, ...sanitizeRemote(m[2]!) });
      }
      remotes.sort((a, b) => byteOrder(a.name, b.name) || byteOrder(a.url ?? "", b.url ?? ""));

      const work = workReport({ git: (args, cwd) => sh(args, cwd ?? source), bare, workCwd, refs: all, archived, head: headRef, not_archived: sel.not_archived });
      // Submodules and large-file attributes in the trees of the archived branch tips.
      const tips = sel.refs.filter((r) => r.name.startsWith("refs/heads/"));
      let submodules = 0; let lfs = 0;
      if (tips.length > 0) {
        const trees = must(["rev-parse", ...tips.map((t) => `${t.name}^{tree}`)]).split("\n").filter((l) => l !== "");
        for (const tree of new Set(trees)) submodules += must(["ls-tree", "-r", tree]).split("\n").filter((l) => l.startsWith("160000 ")).length;
        for (const tree of trees) {
          const e = /^\d+ blob ([0-9a-f]+)\t/.exec(sh(["ls-tree", tree, ".gitattributes"]).stdout);
          if (e && /(^|\s)filter=lfs(\s|$)/m.test(must(["show", e[1]!]))) lfs++;
        }
      }
      const codes = new Set<string>(work.codes);
      if (remotes.some((r) => r.redacted)) codes.add("remote-credentials-redacted");
      if (submodules > 0) codes.add("submodules-not-archived");
      if (lfs > 0) codes.add("lfs-objects-not-archived");
      const headArchived = headRef !== null && archived.has(headRef);
      if (headRef !== null && !headArchived) codes.add("head-not-archived");

      const peels = (ref: string): string | null => { const r = sh(["rev-parse", "--verify", "-q", `${ref}^{commit}`]); const o = r.stdout.trim(); return r.status === 0 && isOid(o) ? o : null; };
      let checkout: { oid: string; ref: string } | null = null;
      for (const ref of [...(headArchived ? [headRef!] : []), ...sel.refs.map((r) => r.name)]) { const oid = peels(ref); if (oid !== null) { checkout = { oid, ref }; break; } }
      const headBranch = headRef !== null && headArchived && /^refs\/heads\/[A-Za-z0-9._\/-]+$/.test(headRef) ? headRef.slice("refs/heads/".length) : null;

      const base = `data/${ctx.id}`;
      const out = emptyOutput();
      const bundleRel = `${base}/0/repository.bundle`;
      ctx.stage.adopt(kept.tmp, bundleRel, reserved);
      out.files.push({ path: bundleRel, bytes: kept.bytes, sha256: kept.sha256 }); out.counts.files++; out.counts.bytes += kept.bytes;
      const put = (name: string, text: string): void => {
        const buf = Buffer.from(text, "utf8");
        const f = ctx.stage.openFile(`${base}/${name}`); f.write(buf, buf.length); f.close();
        out.files.push({ path: `${base}/${name}`, bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") }); out.counts.files++; out.counts.bytes += buf.length;
      };
      const sortedCodes = [...codes].sort(byteOrder);
      put("archive.json", JSON.stringify({
        format: ARCHIVE_FORMAT, version: 1, git_version: gitVersion, object_format: kept.object_format,
        bundle: { path: "0/repository.bundle", bytes: kept.bytes, sha256: kept.sha256, header: kept.first },
        allow: [...binding.allow].sort(byteOrder), refs: sel.refs, head: { ref: headRef, archived: headArchived },
        remotes, unsupported: GIT_UNSUPPORTED, found: { submodules, lfs_attributes: lfs }, codes: sortedCodes,
      }, null, 2) + "\n");
      put("work.json", JSON.stringify({ ...work.doc, not_archived: sel.not_archived, codes: work.codes }, null, 2) + "\n");
      put("RESTORE.txt", restoreText({ git_version: gitVersion, object_format: kept.object_format, sha256: kept.sha256, bundle: "0/repository.bundle", refs: sel.refs, head_branch: headBranch, checkout }));
      return finish(out);
    },
  };
}
