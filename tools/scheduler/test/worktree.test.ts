import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linkProfileSkills } from "../src/runner/skills.ts";
import { checkoutBranch, commitsPatch, deleteLocalBranch, onlyRebased, diffFilesAgainstBase, discardUncommitted, ensureWorktree, keptOn, mergeNoResolve, rebaseOntoMain, removeWorktree, resetToBase, resolveChildrenAppends, syncToRemote, uncommittedPatch } from "../src/runner/worktree.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";
import { PROBE } from "./helpers/probe-file.ts";

describe("worktrees (AC-16)", () => {
  it("creates a worktree on branch issue-N and reuses it", async () => {
    const { repo, worktrees } = repoPair();
    const w1 = await ensureWorktree(repo, worktrees, 7);
    expect(w1.created).toBe(true);
    expect(w1.branch).toBe("issue-7");
    expect(git(w1.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("issue-7");
    const w2 = await ensureWorktree(repo, worktrees, 7);
    expect(w2.created).toBe(false);
    expect(w2.path).toBe(w1.path);
  });
  it("rebases onto a moved main and reports conflicts", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    writeFileSync(join(w.path, "b.txt"), "b\n");
    git(w.path, "add", "b.txt");
    git(w.path, "commit", "-q", "-m", "b");
    writeFileSync(join(repo, "c.txt"), "c\n");
    git(repo, "add", "c.txt");
    git(repo, "commit", "-q", "-m", "c");
    git(repo, "push", "-q", "origin", "main");
    git(w.path, "fetch", "-q", "origin");
    // The identity is what makes this pass on a CI runner with no git config; the committer must be the bot.
    const bot = { name: "panelator-pipeline[bot]", email: "panelator-pipeline[bot]@users.noreply.github.com" };
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true });
    expect(existsSync(join(w.path, "c.txt"))).toBe(true);
    expect(git(w.path, "log", "-1", "--format=%an|%cn <%ce>").trim()).toBe("t|panelator-pipeline[bot] <panelator-pipeline[bot]@users.noreply.github.com>");
    writeFileSync(join(repo, "b.txt"), "other\n");
    git(repo, "add", "b.txt");
    git(repo, "commit", "-q", "-m", "conflict");
    git(repo, "push", "-q", "origin", "main");
    git(w.path, "fetch", "-q", "origin");
    const r = await rebaseOntoMain(w.path, "origin/main", bot);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.conflict).toMatch(/CONFLICT/);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });
  it("mergeNoResolve: a clean merge has the head then the other as parents; a conflict aborts, a Children append included (spec 486 AC-2)", async () => {
    const { repo, worktrees } = repoPair();
    const bot = { name: "panelator-pipeline[bot]", email: "panelator-pipeline[bot]@users.noreply.github.com" };
    const w = await ensureWorktree(repo, worktrees, 7);
    mkdirSync(join(w.path, "docs/designs"), { recursive: true });
    writeFileSync(join(w.path, "docs/designs/x.md"), "# x\n\n## Children\n\n- one\n");
    git(w.path, "add", "."); git(w.path, "commit", "-q", "-m", "base design");
    git(w.path, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
    const mk = (name: string, file: string, text: string) => {
      git(repo, "fetch", "-q", "origin");
      git(repo, "checkout", "-q", "-B", name, "origin/issue-7");
      writeFileSync(join(repo, file), text); git(repo, "add", "."); git(repo, "commit", "-q", "-m", name);
      return git(repo, "rev-parse", "HEAD").trim();
    };
    const mine = mk("mine", "docs/designs/x.md", "# x\n\n## Children\n\n- one\n- mine\n");
    const theirsAppend = mk("theirs", "docs/designs/x.md", "# x\n\n## Children\n\n- one\n- theirs\n");
    git(repo, "push", "-q", "origin", "HEAD:refs/heads/theirs");
    git(w.path, "fetch", "-q", "origin");
    git(w.path, "checkout", "-q", "--detach", "origin/issue-7");
    writeFileSync(join(w.path, "docs/designs/x.md"), "# x\n\n## Children\n\n- one\n- mine\n");
    git(w.path, "commit", "-qam", "mine");
    const head = git(w.path, "rev-parse", "HEAD").trim();
    const r = await mergeNoResolve(w.path, theirsAppend, bot);
    expect(r.ok).toBe(false);
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(head);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
    const other = mk("other", "other.txt", "o\n");
    expect(await mergeNoResolve(w.path, other, bot)).toEqual({ ok: true, moved: true });
    expect(git(w.path, "rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ").slice(1)).toEqual([head, other]);
  });
  it("lists committed and uncommitted files against base and builds a patch of uncommitted work", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 8);
    writeFileSync(join(w.path, "d.txt"), "d\n");
    git(w.path, "add", "d.txt");
    git(w.path, "commit", "-q", "-m", "d");
    writeFileSync(join(w.path, "e.txt"), "e\n");
    expect((await diffFilesAgainstBase(w.path)).sort()).toEqual(["d.txt", "e.txt"]);
    const patch = await uncommittedPatch(w.path);
    expect(patch.includes("e.txt")).toBe(true);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("?? e.txt");
  });
  it("builds a patch that git apply accepts with a binary file among the changes", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 12);
    const bytes = Buffer.from([0x00, 0xff, 0x10, 0x80]);
    writeFileSync(join(w.path, "blob.bin"), bytes);
    writeFileSync(join(w.path, "notes.txt"), "n\n");
    const patch = await uncommittedPatch(w.path);
    const fresh = await ensureWorktree(repo, worktrees, 13);
    const patchFile = join(worktrees, "release.patch");
    writeFileSync(patchFile, patch);
    git(fresh.path, "apply", patchFile);
    expect(readFileSync(join(fresh.path, "blob.bin")).equals(bytes)).toBe(true);
    expect(readFileSync(join(fresh.path, "notes.txt"), "utf8")).toBe("n\n");
  });
  it("removes a worktree", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 9);
    await removeWorktree(repo, w.path);
    expect(existsSync(w.path)).toBe(false);
  });
  it("refuses to delete the main worktree or a directory that is not a worktree", async () => {
    const { root, repo } = repoPair();
    await expect(removeWorktree(repo, repo)).rejects.toThrow();
    expect(existsSync(join(repo, "a.txt"))).toBe(true);
    const plain = join(root, "not-a-worktree");
    mkdirSync(plain);
    writeFileSync(join(plain, "keep.txt"), "k\n");
    await expect(removeWorktree(repo, plain)).rejects.toThrow();
    expect(existsSync(join(plain, "keep.txt"))).toBe(true);
  });
  it("lists and patches paths with spaces, quotes and non-ASCII characters unquoted", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 11);
    writeFileSync(join(w.path, 'q"uote.txt'), "q\n");
    git(w.path, "add", 'q"uote.txt');
    git(w.path, "commit", "-q", "-m", "q");
    writeFileSync(join(w.path, "sp ace.txt"), "s\n");
    writeFileSync(join(w.path, "café.txt"), "c\n");
    expect(await diffFilesAgainstBase(w.path)).toEqual(['café.txt', 'q"uote.txt', "sp ace.txt"].sort());
    const before = git(w.path, "status", "--porcelain", "-z");
    const patch = await uncommittedPatch(w.path);
    expect(patch.includes("café.txt")).toBe(true);
    expect(patch.includes("sp ace.txt")).toBe(true);
    expect(git(w.path, "status", "--porcelain", "-z")).toBe(before);
  });
  it("rethrows a non-conflict rebase failure and leaves the tree untouched", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 12);
    writeFileSync(join(repo, "c.txt"), "c\n");
    git(repo, "add", "c.txt");
    git(repo, "commit", "-q", "-m", "c");
    git(repo, "push", "-q", "origin", "main");
    git(w.path, "fetch", "-q", "origin");
    writeFileSync(join(w.path, "a.txt"), "changed\n");
    await expect(rebaseOntoMain(w.path)).rejects.toThrow(/unstaged changes/);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("M a.txt");
    expect(readFileSync(join(w.path, "a.txt"), "utf8")).toBe("changed\n");
  });
  it("discards modified and untracked files and leaves HEAD unchanged", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 15);
    const head = git(w.path, "rev-parse", "HEAD").trim();
    writeFileSync(join(w.path, "a.txt"), "changed\n");
    mkdirSync(join(w.path, "newdir"));
    writeFileSync(join(w.path, "newdir", "u.txt"), "u\n");
    writeFileSync(join(w.path, "top.txt"), "t\n");
    writeFileSync(join(w.path, "staged.txt"), "s\n");
    git(w.path, "add", "a.txt", "staged.txt");
    await discardUncommitted(w.path);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
    expect(existsSync(join(w.path, "staged.txt"))).toBe(false);
    expect(git(w.path, "status", "--porcelain", "--untracked-files=all").trim()).toBe("");
    expect(readFileSync(join(w.path, "a.txt"), "utf8")).toBe("a\n");
    expect(existsSync(join(w.path, "newdir"))).toBe(false);
    expect(existsSync(join(w.path, "top.txt"))).toBe(false);
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(head);
  });
});

describe("syncToRemote (R1)", () => {
  it("fast-forwards to a remote that moved ahead, keeps local commits that build on it, and prefers the remote when diverged", async () => {
    const { repo, worktrees, root, origin } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    // No remote branch yet: untouched.
    expect(await syncToRemote(w.path, "origin/issue-7")).toEqual({ moved: false, dropped: null });
    git(w.path, "push", "-q", "-u", "origin", "issue-7");
    const other = join(root, "other");
    git(root, "clone", "-q", "-b", "issue-7", origin, other);
    writeFileSync(join(other, "r.txt"), "remote\n");
    git(other, "add", "r.txt");
    git(other, "commit", "-q", "-m", "remote");
    git(other, "push", "-q", "origin", "issue-7");
    const remote = git(other, "rev-parse", "HEAD").trim();
    git(w.path, "fetch", "-q", "origin");
    // Remote ahead: fast-forward, nothing dropped.
    expect(await syncToRemote(w.path, "origin/issue-7")).toEqual({ moved: true, dropped: null });
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(remote);
    // Local ahead (unpushed work on top of the remote): kept.
    writeFileSync(join(w.path, "l.txt"), "local\n");
    git(w.path, "add", "l.txt");
    git(w.path, "commit", "-q", "-m", "local");
    const local = git(w.path, "rev-parse", "HEAD").trim();
    expect(await syncToRemote(w.path, "origin/issue-7")).toEqual({ moved: false, dropped: null });
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(local);
    // Diverged: the remote wins and the old local head is reported.
    writeFileSync(join(other, "r.txt"), "remote 2\n");
    git(other, "commit", "-q", "-am", "remote 2");
    git(other, "push", "-q", "origin", "issue-7");
    const remote2 = git(other, "rev-parse", "HEAD").trim();
    git(w.path, "fetch", "-q", "origin");
    expect(await syncToRemote(w.path, "origin/issue-7")).toEqual({ moved: true, dropped: local });
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(remote2);
    expect(existsSync(join(w.path, "l.txt"))).toBe(false);
  });
});

describe("keptOn (spec 355)", () => {
  it("names the remote head only when HEAD is a strict descendant of it, and moves nothing", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    const headOf = () => git(w.path, "rev-parse", "HEAD").trim();
    const commit = (file: string) => {
      writeFileSync(join(w.path, file), `${file}\n`);
      git(w.path, "add", file);
      git(w.path, "commit", "-q", "-m", file);
      return headOf();
    };
    // No remote counterpart.
    expect(await keptOn(w.path, "origin/issue-7")).toBeNull();
    git(w.path, "push", "-q", "-u", "origin", "issue-7");
    const base = headOf();
    // Level.
    expect(await keptOn(w.path, "origin/issue-7")).toBeNull();
    // Ahead.
    const local = commit("l.txt");
    expect(await keptOn(w.path, "origin/issue-7")).toBe(base);
    expect(headOf()).toBe(local);
    // Remote ahead.
    git(w.path, "push", "-q", "origin", "issue-7");
    git(w.path, "reset", "-q", "--hard", base);
    expect(await keptOn(w.path, "origin/issue-7")).toBeNull();
    // Diverged.
    commit("d.txt");
    expect(await keptOn(w.path, "origin/issue-7")).toBeNull();
  });
});

describe("resetToBase (C1)", () => {
  it("moves the worktree branch to origin/main, dropping a stray commit", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    writeFileSync(join(w.path, "stray.txt"), "stray\n");
    git(w.path, "add", "stray.txt");
    git(w.path, "commit", "-q", "-m", "stray");
    writeFileSync(join(repo, "c.txt"), "c\n");
    git(repo, "add", "c.txt");
    git(repo, "commit", "-q", "-m", "c");
    git(repo, "push", "-q", "origin", "main");
    git(w.path, "fetch", "-q", "origin");
    await resetToBase(w.path);
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(git(w.path, "rev-parse", "origin/main").trim());
    expect(git(w.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("issue-7");
    expect(existsSync(join(w.path, "stray.txt"))).toBe(false);
    expect(existsSync(join(w.path, "c.txt"))).toBe(true);
  });
});

describe("commitsPatch (spec 005)", () => {
  it("returns a patch of the commits past the base that git am applies onto it, and an empty Buffer when there are none", async () => {
    const { repo, worktrees, root } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    expect((await commitsPatch(w.path, "origin/main")).length).toBe(0);
    writeFileSync(join(w.path, "k.txt"), "kept\n");
    git(w.path, "add", "k.txt");
    git(w.path, "commit", "-q", "-m", "keep me");
    const patch = await commitsPatch(w.path, "origin/main");
    expect(patch.subarray(0, 5).toString()).toBe("From ");
    expect(patch.includes("keep me")).toBe(true);
    expect(patch.includes("k.txt")).toBe(true);
    const file = join(root, "k.patch");
    writeFileSync(file, patch);
    git(repo, "am", file);
    expect(readFileSync(join(repo, "k.txt"), "utf8")).toBe("kept\n");
    expect(git(repo, "log", "-1", "--format=%s").trim()).toBe("keep me");
  });
  it("takes only the commits reachable from an explicit head and not from the base", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    writeFileSync(join(w.path, "one.txt"), "1\n");
    git(w.path, "add", "one.txt");
    git(w.path, "commit", "-q", "-m", "first");
    const first = git(w.path, "rev-parse", "HEAD").trim();
    writeFileSync(join(w.path, "two.txt"), "2\n");
    git(w.path, "add", "two.txt");
    git(w.path, "commit", "-q", "-m", "second");
    const patch = await commitsPatch(w.path, "origin/main", first);
    expect(patch.includes("one.txt")).toBe(true);
    expect(patch.includes("two.txt")).toBe(false);
    expect((await commitsPatch(w.path, first, first)).length).toBe(0);
  });
});

describe("patch bytes (spec 415)", () => {
  it("commitsPatch returns git's bytes, which git am restores (AC-1)", async () => {
    const { repo, worktrees, root } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    writeFileSync(join(w.path, "probe.dat"), PROBE);
    git(w.path, "add", "probe.dat");
    git(w.path, "commit", "-q", "-m", "probe");
    const patch = await commitsPatch(w.path, "origin/main");
    expect(Buffer.isBuffer(patch)).toBe(true);
    expect(patch.includes("GIT binary patch")).toBe(false);
    const file = join(root, "p.patch");
    writeFileSync(file, patch);
    git(repo, "am", file);
    expect(readFileSync(join(repo, "probe.dat")).equals(PROBE)).toBe(true);
  });
  it("a saved patch of CRLF work gives back the commits' bytes when applied with git am --keep-cr (spec 554 AC-1)", async () => {
    const { repo, worktrees, root } = repoPair();
    const g = (cwd: string, ...a: string[]) => git(cwd, "-c", "core.autocrlf=false", ...a);
    const baseBytes = Buffer.from("a\r\nb\r\nc\r\n");
    writeFileSync(join(repo, "crlf.csv"), baseBytes);
    g(repo, "add", "crlf.csv");
    g(repo, "commit", "-q", "-m", "crlf base");
    g(repo, "push", "-q", "origin", "main");
    const w = await ensureWorktree(repo, worktrees, 7);
    const changed = Buffer.from("a\r\nB\r\nc\r\n");
    const added = Buffer.from("crlf\r\nline\r\n");
    writeFileSync(join(w.path, "crlf.csv"), changed);
    writeFileSync(join(w.path, "new.csv"), added);
    g(w.path, "add", "crlf.csv", "new.csv");
    g(w.path, "commit", "-q", "-m", "crlf work");
    const patch = await commitsPatch(w.path, "origin/main");
    expect(patch.includes("\r\n")).toBe(true);
    const file = join(root, "crlf.patch");
    writeFileSync(file, patch);
    const second = join(root, "second");
    git(root, "clone", "-q", repo, second);
    g(second, "checkout", "-q", "--detach", "origin/main");
    g(second, "am", "--keep-cr", file);
    expect(readFileSync(join(second, "crlf.csv")).equals(changed)).toBe(true);
    expect(readFileSync(join(second, "new.csv")).equals(added)).toBe(true);
  });
  it("uncommittedPatch returns git's bytes, which git apply restores (AC-2)", async () => {
    const { repo, worktrees, root } = repoPair();
    writeFileSync(join(repo, "tracked.dat"), PROBE);
    git(repo, "add", "tracked.dat");
    git(repo, "commit", "-q", "-m", "tracked");
    git(repo, "push", "-q", "origin", "main");
    const w1 = await ensureWorktree(repo, worktrees, 7);
    const w2 = await ensureWorktree(repo, worktrees, 8);
    const changed = Buffer.from(PROBE);
    changed[6] = 0xfd;
    writeFileSync(join(w1.path, "tracked.dat"), changed);
    writeFileSync(join(w1.path, "new.dat"), PROBE);
    const patch = await uncommittedPatch(w1.path);
    expect(Buffer.isBuffer(patch)).toBe(true);
    const file = join(root, "u.patch");
    writeFileSync(file, patch);
    git(w2.path, "apply", file);
    expect(readFileSync(join(w2.path, "tracked.dat")).equals(changed)).toBe(true);
    expect(readFileSync(join(w2.path, "new.dat")).equals(PROBE)).toBe(true);
  });
});

describe("linkProfileSkills (AC-26)", () => {
  it("links the skills dir per harness and excludes it from git", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 10);
    const profile = { name: "backend", dir: "/p", skillsDir: join(repo, "agents-skills"), instructions: "", tools: [] };
    const link = await linkProfileSkills(w.path, "claude", profile);
    expect(link).toBe(join(w.path, ".claude", "skills"));
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(await linkProfileSkills(w.path, "pi", profile)).toBe(join(w.path, ".agents", "skills"));
    const exclude = readFileSync(join(repo, ".git", "info", "exclude"), "utf8");
    expect(exclude).toContain(".claude/skills");
    expect(exclude).toContain(".agents/skills");
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });
  it("replaces its own symlink but refuses to delete a real directory at the link path", async () => {
    const { repo, worktrees } = repoPair();
    const profile = { name: "backend", dir: "/p", skillsDir: join(repo, "agents-skills"), instructions: "", tools: [] };
    const w = await ensureWorktree(repo, worktrees, 13);
    await linkProfileSkills(w.path, "claude", profile);
    const link = await linkProfileSkills(w.path, "claude", profile);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const w2 = await ensureWorktree(repo, worktrees, 14);
    const real = join(w2.path, ".claude", "skills");
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, "SKILL.md"), "tracked\n");
    await expect(linkProfileSkills(w2.path, "claude", profile)).rejects.toThrow(real);
    expect(readFileSync(join(real, "SKILL.md"), "utf8")).toBe("tracked\n");
  });
});

describe("branch helpers (spec 006)", () => {
  it("checkoutBranch resets issue-N to the base and deleteLocalBranch force-deletes an unmerged branch", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    git(w.path, "checkout", "-q", "-b", "spec-7");
    writeFileSync(join(w.path, "s.txt"), "s\n");
    git(w.path, "add", "s.txt");
    git(w.path, "commit", "-q", "-m", "spec");
    await checkoutBranch(w.path, "issue-7", "origin/main");
    expect(git(w.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("issue-7");
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(git(w.path, "rev-parse", "origin/main").trim());
    await deleteLocalBranch(w.path, "spec-7");
    expect(git(w.path, "branch", "--list", "spec-7").trim()).toBe("");
    await deleteLocalBranch(w.path, "spec-7");
  });
  it("a branch from checkoutBranch tracks nothing, and the spec prompt's `git push -u origin HEAD` publishes it under its own name", async () => {
    const { repo, worktrees, origin } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    await checkoutBranch(w.path, "spec-7", "origin/main");
    expect(() => git(w.path, "rev-parse", "--abbrev-ref", "spec-7@{upstream}")).toThrow();
    writeFileSync(join(w.path, "s.txt"), "s\n");
    git(w.path, "add", "s.txt");
    git(w.path, "commit", "-q", "-m", "spec");
    git(w.path, "push", "-q", "-u", "origin", "HEAD");
    expect(git(origin, "rev-parse", "refs/heads/spec-7").trim()).toBe(git(w.path, "rev-parse", "HEAD").trim());
    expect(git(origin, "rev-parse", "refs/heads/main").trim()).toBe(git(repo, "rev-parse", "main").trim());
    expect(git(w.path, "rev-parse", "--abbrev-ref", "spec-7@{upstream}").trim()).toBe("origin/spec-7");
  });
});

describe("onlyRebased (spec 015 AC-3)", () => {
  // A CI runner has no git identity: the rebase needs one, as in the service.
  const BOT_IDENTITY = { name: "panelator-pipeline[bot]", email: "panelator-pipeline[bot]@users.noreply.github.com" };
  const commit = (cwd: string, file: string, text: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-q", "-m", file);
    return git(cwd, "rev-parse", "HEAD").trim();
  };
  const moveMain = (repo: string, wt: string, file: string) => {
    commit(repo, file, `${file}\n`);
    git(repo, "push", "-q", "origin", "main");
    git(wt, "fetch", "-q", "origin");
  };

  it("is true for the remote head rebased onto a moved main, and stays true after main moves again", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    commit(w.path, "b.txt", "b\n");
    commit(w.path, "b2.txt", "b2\n");
    git(w.path, "push", "-q", "origin", "issue-7");
    git(w.path, "fetch", "-q", "origin");
    moveMain(repo, w.path, "m1.txt");
    expect(await rebaseOntoMain(w.path, "origin/main", BOT_IDENTITY)).toEqual({ ok: true, moved: true });
    const rebased = git(w.path, "rev-parse", "HEAD").trim();
    expect(await onlyRebased(w.path, rebased, "origin/issue-7", "origin/main")).toBe(true);
    moveMain(repo, w.path, "m2.txt");
    expect(await onlyRebased(w.path, rebased, "origin/issue-7", "origin/main")).toBe(true);
  });

  it("is false when the dropped head carries a change the remote head lacks, rebased or not", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    commit(w.path, "b.txt", "b\n");
    git(w.path, "push", "-q", "origin", "issue-7");
    git(w.path, "fetch", "-q", "origin");
    moveMain(repo, w.path, "m1.txt");
    await rebaseOntoMain(w.path, "origin/main", BOT_IDENTITY);
    const extra = commit(w.path, "local.txt", "local\n");
    expect(await onlyRebased(w.path, extra, "origin/issue-7", "origin/main")).toBe(false);
    // A local amend of the remote's commit (a different change, same message) is not a rebase either.
    git(w.path, "reset", "-q", "--hard", "origin/issue-7");
    writeFileSync(join(w.path, "b.txt"), "b changed\n");
    git(w.path, "commit", "-q", "-a", "--amend", "--no-edit");
    expect(await onlyRebased(w.path, git(w.path, "rev-parse", "HEAD").trim(), "origin/issue-7", "origin/main")).toBe(false);
  });
});

describe("rebaseOntoMain with main merged into the branch (spec 024)", () => {
  const bot = { name: "panelator-pipeline[bot]", email: "panelator-pipeline[bot]@users.noreply.github.com" };
  function moveMain(repo: string, w: string, file: string, text: string): void {
    writeFileSync(join(repo, file), text);
    git(repo, "add", file);
    git(repo, "commit", "-q", "-m", `main: ${file}`);
    git(repo, "push", "-q", "origin", "main");
    git(w, "fetch", "-q", "origin");
  }
  /** A branch commit and a main commit that conflict in a.txt, resolved by merging main into the branch (PR #77's shape). */
  async function mergedMain(issue: number) {
    const pair = repoPair();
    const w = await ensureWorktree(pair.repo, pair.worktrees, issue);
    writeFileSync(join(w.path, "a.txt"), "branch\n");
    git(w.path, "commit", "-q", "-am", "branch change");
    moveMain(pair.repo, w.path, "a.txt", "main\n");
    expect(() => git(w.path, "merge", "-q", "--no-edit", "origin/main")).toThrow();
    writeFileSync(join(w.path, "a.txt"), "resolved\n");
    git(w.path, "add", "a.txt");
    git(w.path, "commit", "-q", "--no-edit");
    return { ...pair, w };
  }

  it("skips the rebase when origin/main is an ancestor of HEAD: the merge stays and no conflict is raised (AC-1)", async () => {
    const { w } = await mergedMain(30);
    const before = git(w.path, "rev-parse", "HEAD").trim();
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: false });
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(before);
    expect(git(w.path, "rev-list", "--merges", "--count", "origin/main..HEAD").trim()).toBe("1");
    expect(readFileSync(join(w.path, "a.txt"), "utf8")).toBe("resolved\n");
  });

  it("does not linearise a merge when main moved on and merges cleanly: the branch stays where it is (AC-2)", async () => {
    const { repo, w } = await mergedMain(31);
    moveMain(repo, w.path, "other.txt", "other\n");
    const before = git(w.path, "rev-parse", "HEAD").trim();
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: false });
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(before);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });

  it("reports a real conflict when main moved on against a branch holding a merge, and leaves the tree as it was (AC-2)", async () => {
    const { repo, w } = await mergedMain(32);
    moveMain(repo, w.path, "a.txt", "main again\n");
    const before = git(w.path, "rev-parse", "HEAD").trim();
    const r = await rebaseOntoMain(w.path, "origin/main", bot);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.conflict).toMatch(/CONFLICT.*a\.txt/);
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(before);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
    expect(readFileSync(join(w.path, "a.txt"), "utf8")).toBe("resolved\n");
  });

  it("a merge on main's own side is not a merge on the branch: a linear branch still rebases (AC-2)", async () => {
    const { repo, worktrees } = repoPair();
    git(repo, "checkout", "-q", "-b", "side");
    writeFileSync(join(repo, "side.txt"), "s\n");
    git(repo, "add", "side.txt");
    git(repo, "commit", "-q", "-m", "side");
    git(repo, "checkout", "-q", "main");
    const w = await ensureWorktree(repo, worktrees, 33);
    writeFileSync(join(w.path, "b.txt"), "b\n");
    git(w.path, "add", "b.txt");
    git(w.path, "commit", "-q", "-m", "b");
    git(repo, "merge", "-q", "--no-ff", "--no-edit", "side");
    git(repo, "push", "-q", "origin", "main");
    git(w.path, "fetch", "-q", "origin");
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true });
    expect(git(w.path, "rev-list", "--merges", "--count", "origin/main..HEAD").trim()).toBe("0");
  });
});

describe("rebaseOntoMain resolves Children appends (spec 201)", () => {
  const bot = { name: "panelator-pipeline[bot]", email: "panelator-pipeline[bot]@users.noreply.github.com" };
  const DESIGN = "docs/delivery-system-design.md";
  const design = (children: string) => `# Delivery\n\n## 1. Intro\n\nProse.\n\n## Children\n\n${children}\n## Notes\n\nMore prose.\n`;
  const ORIGINAL = "- [spec 100](specs/100/spec.md)\n";
  const commitFiles = (cwd: string, files: Record<string, string>, msg: string, author?: string) => {
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(join(cwd, p, ".."), { recursive: true });
      writeFileSync(join(cwd, p), c);
    }
    git(cwd, "add", "-A");
    git(cwd, "commit", "-q", ...(author ? ["--author", author] : []), "-m", msg);
  };
  const pushMain = (repo: string, w: string) => {
    git(repo, "push", "-q", "origin", "main");
    git(w, "fetch", "-q", "origin");
  };
  const markerFree = (text: string) => !/^(<{7}|\|{7}|={7}|>{7})/m.test(text);
  /** A repo whose main holds `files`, a worktree for issue `n`, the branch commit `branch` and main's commit `main`. */
  async function pair(n: number, files: Record<string, string>, branch: Record<string, string>, main: Record<string, string>) {
    const p = repoPair(files);
    const w = await ensureWorktree(p.repo, p.worktrees, n);
    commitFiles(w.path, branch, "spec 102 bullet", "Spec Author <author@example.com>");
    commitFiles(p.repo, main, "spec 101 bullet");
    pushMain(p.repo, w.path);
    return { ...p, w };
  }
  const state = (w: string) => ({ head: git(w, "rev-parse", "HEAD").trim(), status: git(w, "status", "--porcelain").trim(), tree: git(w, "rev-parse", "HEAD^{tree}").trim() });

  it("(a) keeps main's bullet then the branch's when both append at the end of the section (AC-1)", async () => {
    const { w } = await pair(40, { [DESIGN]: design(ORIGINAL) }, { [DESIGN]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`) }, { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) });
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true, resolved: [DESIGN] });
    const text = readFileSync(join(w.path, DESIGN), "utf8");
    expect(text).toBe(design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n- [spec 102](specs/102/spec.md)\n`));
    expect(markerFree(text)).toBe(true);
    expect(git(w.path, "log", "-1", "--format=%s|%an <%ae>|%cn").trim()).toBe("spec 102 bullet|Spec Author <author@example.com>|panelator-pipeline[bot]");
    expect(git(w.path, "rev-parse", "HEAD^").trim()).toBe(git(w.path, "rev-parse", "origin/main").trim());
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });

  it("(b) resolves a planned child with indented keys in a docs/designs file (AC-1)", async () => {
    const path = "docs/designs/widgets.md";
    const planned = "- planned: widget-cache\n  title: Widget cache\n  brief: >-\n    Cache widget renders.\n";
    const { w } = await pair(41, { [path]: design(ORIGINAL) }, { [path]: design(`${ORIGINAL}${planned}`) }, { [path]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) });
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true, resolved: [path] });
    expect(readFileSync(join(w.path, path), "utf8")).toBe(design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n${planned}`));
  });

  it("(c) resolves a conflict on the second of two branch commits (AC-1)", async () => {
    const p = repoPair({ [DESIGN]: design(ORIGINAL) });
    const w = await ensureWorktree(p.repo, p.worktrees, 42);
    commitFiles(w.path, { "specs/102/spec.md": "# 102\n" }, "spec text");
    commitFiles(w.path, { [DESIGN]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`) }, "spec 102 bullet");
    commitFiles(p.repo, { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) }, "spec 101 bullet");
    pushMain(p.repo, w.path);
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true, resolved: [DESIGN] });
    expect(git(w.path, "log", "--format=%s", "origin/main..HEAD").trim().split("\n")).toEqual(["spec 102 bullet", "spec text"]);
    expect(readFileSync(join(w.path, DESIGN), "utf8")).toBe(design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n- [spec 102](specs/102/spec.md)\n`));
  });

  it("(d) reports a stop that also conflicts in another file, naming both paths, and leaves HEAD and the tree (AC-2)", async () => {
    const { w } = await pair(43, { [DESIGN]: design(ORIGINAL), "a.txt": "a\n" },
      { [DESIGN]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`), "a.txt": "branch\n" },
      { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`), "a.txt": "main\n" });
    const before = state(w.path);
    const r = await rebaseOntoMain(w.path, "origin/main", bot);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.conflict).toContain(DESIGN);
      expect(r.conflict).toContain("a.txt");
    }
    expect(state(w.path)).toEqual(before);
  });

  it("(e) reports a conflict in a design's prose outside ## Children (AC-2)", async () => {
    const prose = (t: string) => `# Delivery\n\n## 1. Intro\n\nProse.\n${t}\n## Children\n\n${ORIGINAL}`;
    const { w } = await pair(44, { [DESIGN]: prose("") }, { [DESIGN]: prose("- branch point\n") }, { [DESIGN]: prose("- main point\n") });
    const before = state(w.path);
    expect((await rebaseOntoMain(w.path, "origin/main", bot)).ok).toBe(false);
    expect(state(w.path)).toEqual(before);
  });

  it("(f) reports a Children hunk where one side edits an existing bullet (AC-2)", async () => {
    const { w } = await pair(45, { [DESIGN]: design(ORIGINAL) },
      { [DESIGN]: design(`- [spec 100](specs/100/spec.md) (amended)\n- [spec 102](specs/102/spec.md)\n`) },
      { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) });
    expect((await rebaseOntoMain(w.path, "origin/main", bot)).ok).toBe(false);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });

  it("(g) reports a Children-only conflict in a spec, which is not a design path (AC-2)", async () => {
    const path = "specs/050-x/spec.md";
    const { w } = await pair(46, { [path]: design(ORIGINAL) }, { [path]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`) }, { [path]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) });
    expect((await rebaseOntoMain(w.path, "origin/main", bot)).ok).toBe(false);
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });

  it("(h) merges origin/main into a branch holding a merge and resolves the Children appends (AC-3)", async () => {
    const p = repoPair({ [DESIGN]: design(ORIGINAL), "a.txt": "a\n" });
    const w = await ensureWorktree(p.repo, p.worktrees, 47);
    commitFiles(w.path, { "a.txt": "branch\n" }, "branch change");
    commitFiles(p.repo, { "a.txt": "main\n" }, "main change");
    pushMain(p.repo, w.path);
    expect(() => git(w.path, "merge", "-q", "--no-edit", "origin/main")).toThrow();
    writeFileSync(join(w.path, "a.txt"), "resolved\n");
    git(w.path, "add", "a.txt");
    git(w.path, "commit", "-q", "--no-edit");
    commitFiles(w.path, { [DESIGN]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`) }, "spec 102 bullet");
    commitFiles(p.repo, { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) }, "spec 101 bullet");
    pushMain(p.repo, w.path);
    const before = git(w.path, "rev-parse", "HEAD").trim();
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true, resolved: [DESIGN] });
    expect(git(w.path, "rev-parse", "HEAD^1").trim()).toBe(before);
    expect(git(w.path, "rev-parse", "HEAD^2").trim()).toBe(git(w.path, "rev-parse", "origin/main").trim());
    expect(git(w.path, "log", "-1", "--format=%s|%cn").trim()).toBe("Merge remote-tracking branch 'origin/main' into issue-47|panelator-pipeline[bot]");
    expect(readFileSync(join(w.path, DESIGN), "utf8")).toBe(design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n- [spec 102](specs/102/spec.md)\n`));
    expect(readFileSync(join(w.path, "a.txt"), "utf8")).toBe("resolved\n");
    expect(git(w.path, "status", "--porcelain").trim()).toBe("");
  });

  it("(i) aborts the whole rebase when a stop after a resolved one cannot be resolved (AC-2)", async () => {
    const p = repoPair({ [DESIGN]: design(ORIGINAL), "a.txt": "a\n" });
    const w = await ensureWorktree(p.repo, p.worktrees, 48);
    commitFiles(w.path, { [DESIGN]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`) }, "spec 102 bullet");
    commitFiles(w.path, { "a.txt": "branch\n" }, "code");
    commitFiles(p.repo, { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`), "a.txt": "main\n" }, "main");
    pushMain(p.repo, w.path);
    const before = state(w.path);
    const r = await rebaseOntoMain(w.path, "origin/main", bot);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.conflict).toContain(DESIGN);
      expect(r.conflict).toContain("a.txt");
    }
    expect(state(w.path)).toEqual(before);
  });

  it("(j) resolves with merge.conflictStyle=merge in the repository's config (AC-1)", async () => {
    const { repo, w } = await pair(49, { [DESIGN]: design(ORIGINAL) }, { [DESIGN]: design(`${ORIGINAL}- [spec 102](specs/102/spec.md)\n`) }, { [DESIGN]: design(`${ORIGINAL}- [spec 101](specs/101/spec.md)\n`) });
    git(repo, "config", "merge.conflictStyle", "merge");
    expect(await rebaseOntoMain(w.path, "origin/main", bot)).toEqual({ ok: true, moved: true, resolved: [DESIGN] });
  });

  it("resolveChildrenAppends takes main's side as named and refuses a hunk without a diff3 base part", () => {
    const hunk = (base: boolean) => `## Children\n\n- a\n<<<<<<< HEAD\n- ours\n${base ? "||||||| base\n" : ""}=======\n- theirs\n>>>>>>> x\n`;
    expect(resolveChildrenAppends(hunk(true), "ours")).toBe("## Children\n\n- a\n- ours\n- theirs\n");
    expect(resolveChildrenAppends(hunk(true), "theirs")).toBe("## Children\n\n- a\n- theirs\n- ours\n");
    expect(resolveChildrenAppends(hunk(false), "ours")).toBeNull();
    expect(resolveChildrenAppends("## Children\n\n- a\n", "ours")).toBeNull();
    expect(resolveChildrenAppends(hunk(true).replace("- theirs", "- theirs\n\n- more"), "ours")).toBeNull();
    expect(resolveChildrenAppends(hunk(true).replace("## Children", "## Children list"), "ours")).toBeNull();
  });
});

describe("a chain's branch never tracks origin/main (spec 523)", () => {
  const upstream = (cwd: string, b: string) => git(cwd, "rev-parse", "--abbrev-ref", `${b}@{upstream}`).trim();
  const cfg = (cwd: string, key: string) => { try { return git(cwd, "config", "--get", key).trim(); } catch { return null; } };
  const noUpstream = (cwd: string, b: string) => {
    expect(() => upstream(cwd, b)).toThrow();
    expect(cfg(cwd, `branch.${b}.remote`)).toBeNull();
    expect(cfg(cwd, `branch.${b}.merge`)).toBeNull();
  };
  const commitFile = (cwd: string, name: string) => {
    writeFileSync(join(cwd, name), `${name}\n`);
    git(cwd, "add", name);
    git(cwd, "commit", "-q", "-m", name);
  };

  it("AC-1: a new issue worktree's branch is at origin/main and has no upstream", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    expect(w.created).toBe(true);
    expect(w.branch).toBe("issue-7");
    expect(git(w.path, "rev-parse", "issue-7").trim()).toBe(git(repo, "rev-parse", "origin/main").trim());
    noUpstream(w.path, "issue-7");
  });
  it("AC-1: a surviving branch that tracks origin/main loses its upstream when its worktree is made again", async () => {
    const { repo, worktrees } = repoPair();
    const first = await ensureWorktree(repo, worktrees, 7);
    git(repo, "worktree", "remove", "--force", first.path);
    git(repo, "worktree", "prune");
    git(repo, "branch", "--set-upstream-to=origin/main", "issue-7");
    expect(upstream(repo, "issue-7")).toBe("origin/main");
    const w = await ensureWorktree(repo, worktrees, 7);
    expect(w.created).toBe(true);
    expect(git(w.path, "rev-parse", "issue-7").trim()).toBe(git(repo, "rev-parse", "origin/main").trim());
    noUpstream(w.path, "issue-7");
  });
  it("AC-2: checkoutBranch removes an upstream, from the branch itself and from another branch", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    const track = () => { git(w.path, "branch", "--set-upstream-to=origin/main", "issue-7"); expect(upstream(w.path, "issue-7")).toBe("origin/main"); };
    track();
    await checkoutBranch(w.path, "issue-7", "origin/main");
    expect(git(w.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("issue-7");
    noUpstream(w.path, "issue-7");
    track();
    git(w.path, "checkout", "-q", "-b", "other");
    await checkoutBranch(w.path, "issue-7", "origin/main");
    expect(git(w.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("issue-7");
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(git(w.path, "rev-parse", "origin/main").trim());
    noUpstream(w.path, "issue-7");
  });
  it("AC-2: a branch with no upstream stays without one", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 7);
    noUpstream(w.path, "issue-7");
    await checkoutBranch(w.path, "issue-7", "origin/main");
    noUpstream(w.path, "issue-7");
  });
  for (const stale of [true, false]) {
    it(`AC-3: git push origin HEAD reaches issue-7 and not main (${stale ? "upstream origin/main" : "no upstream"})`, async () => {
      const { repo, worktrees, origin } = repoPair();
      const w = await ensureWorktree(repo, worktrees, 7);
      if (stale) git(w.path, "branch", "--set-upstream-to=origin/main", "issue-7");
      else noUpstream(w.path, "issue-7");
      const mainBefore = git(origin, "rev-parse", "refs/heads/main").trim();
      commitFile(w.path, "x.txt");
      git(w.path, "push", "-q", "origin", "HEAD");
      expect(git(origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(git(w.path, "rev-parse", "HEAD").trim());
      expect(git(origin, "rev-parse", "refs/heads/main").trim()).toBe(mainBefore);
    });
  }
});
