import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it, vi } from "vitest";
import { splitDesignOf, step } from "../src/chain/driver.ts";
import { ownChangedFiles } from "../src/chain/own-patch.ts";
import { initialChainState } from "../src/chain/machine.ts";
import * as machine from "../src/chain/machine.ts";
import type { ChainState, Stack } from "../src/chain/types.ts";
import { markBricked } from "../src/firmware/board.ts";
import { firmwareHold } from "../src/firmware/tick.ts";
import { GitHubClient } from "../src/github/client.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { approve, at, commitIn, ghRoutes, head, plan, setup, spec } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { mockGitHub } from "./helpers/mock-github.ts";
import { git, repoPair, withTopDesign } from "./helpers/repo-pair.ts";
import { holdStack, stackedRepo } from "./helpers/stacked-repo.ts";

const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md");
const firmwareHolder = { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
const still = { mode: "interp" as const, scene: "host-still" };

/** Spec 473 AC-14: the issue-7 worktree holds the stacked head H, with the claim's `stack` written by hand, and a HIL check served for it. */
async function world(holder: Record<string, string>, own: Record<string, string>, hil: ReturnType<typeof hilRun>[], results: Record<string, unknown[]> = {}) {
  let s!: ReturnType<typeof stackedRepo>;
  const runs = [...hil];
  const w = await setup(() => results, (sha) => [...hilRoutes(() => runs), ...ghRoutes(sha)], (_pair, wt) => {
    s = stackedRepo(wt, holder, own);
    git(wt, "push", "-q", "-u", "origin", "HEAD:refs/heads/issue-7");
  }, files);
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  await holdStack(w, s);
  const stack: Stack = { ...s.stack, head: w.sha };
  const verify = (patch: object = {}, scope = ["a.txt"]) => at(w.claim, {
    stage: "verify", pr: { number: 9, head_sha: w.sha }, stack, checkReruns: { head: w.sha, checks: ["hil"] },
    plan: { ...plan, tasks: [{ id: "T1", description: "d", files: scope }] } as never, ...patch,
  });
  const comments = () => w.gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/issues/9/comments").map((c) => (c.body as { body: string }).body);
  return { ...w, s, stack, verify, comments };
}

describe("verify and the board read the own patch for firmware (spec 473 AC-8)", () => {
  it.each(["queued", "in_progress", "completed"] as const)("does not wait for or count a %s HIL check on H when the own patch touches no firmware path", async (status) => {
    const check = { ...hilRun(11, "fail"), status, conclusion: status === "completed" ? "failure" : null };
    const w = await world(firmwareHolder, { "a.txt": "own\n" }, [check]);
    const r = await step(w.deps, w.verify());
    expect(r.claim.state.stage).toBe("review");
    expect(r.claim.state.pendingSince).toBeNull();
    expect(r.claim.state.pendingFixInput ?? "").toBe("");
    expect(w.gh.calls.some((c) => c.url.includes("check_name"))).toBe(false);
  }, 60_000);
  it("counts the failed HIL check on H when the own patch touches a firmware path", async () => {
    const w = await world(firmwareHolder, { "firmware/main/own.c": "own\n" }, [hilRun(11, "fail")]);
    const r = await step(w.deps, w.verify({}, ["firmware/main/own.c"]));
    // Spec 482 AC-4: a failed check takes a stacked claim off the path; the stack is undone and the check named in the history.
    expect(r.claim.state).toMatchObject({ stage: "verify", stack: null });
    expect(r.claim.state.history.join("\n")).toContain("hil");
  }, 60_000);
  it("waits for a pending HIL check only when the own patch touches a firmware path", async () => {
    const own = await world(firmwareHolder, { "firmware/main/own.c": "own\n" }, []);
    const waiting = await step(own.deps, own.verify({}, ["firmware/main/own.c"]));
    expect(waiting.claim.state.stage).toBe("verify");
    expect(waiting.claim.state.pendingSince).not.toBeNull();
    const other = await world(firmwareHolder, { "a.txt": "own\n" }, []);
    const passed = await step(other.deps, other.verify());
    expect(passed.claim.state.stage).not.toBe("verify");
  }, 60_000);

  it("refuses a requested board run when the own patch touches no firmware path (spec 406 AC-2)", async () => {
    const w = await world(firmwareHolder, { "a.txt": "own\n" }, [hilRun(11, "pass")]);
    const r = await step(w.deps, w.verify({ boardRequest: { head: w.sha, runs: [still] } }));
    expect(w.comments().join("\n")).toContain("touches no path of firmware.paths");
    expect(r.claim.state.boardRequest ?? null).toBeNull();
    expect(r.claim.state.boardWait ?? null).toBeNull();
  }, 60_000);
  it("does not refuse a requested board run when the own patch touches a firmware path", async () => {
    const w = await world(firmwareHolder, { "firmware/main/own.c": "own\n" }, [hilRun(11, "pass")]);
    await step(w.deps, w.verify({ boardRequest: { head: w.sha, runs: [still] } }, ["firmware/main/own.c"]));
    expect(w.comments().join("\n")).not.toContain("touches no path of firmware.paths");
    expect(w.comments().join("\n")).toContain("Waiting for board runs");
  }, 60_000);
});

describe("a stacked head's review reads the own patch (spec 473 AC-5, AC-9)", () => {
  const sensitiveOf = async (holder: Record<string, string>, own: Record<string, string>) => {
    const w = await world(holder, own, [], { review: [approve, approve] });
    const r = await step(w.deps, at(w.claim, { stage: "review", pr: { number: 9, head_sha: w.sha }, stack: w.stack, plan: plan as never }));
    return r.claim.state;
  };
  it("picks no security pass when only the holder touches a sensitive path", async () => {
    const st = await sensitiveOf({ "agents/holder.md": "h\n" }, { "a.txt": "own\n" });
    expect(st.securityPass).toBeFalsy();
  }, 60_000);
  it("picks the security pass when the own patch touches a sensitive path", async () => {
    const st = await sensitiveOf({ "docs/holder.md": "h\n" }, { "agents/own.md": "own\n" });
    expect(st.securityPass).toBe(true);
  }, 60_000);
  it("says sensitive in the checks event when the own patch touches a sensitive path", async () => {
    const w = await world({ "docs/holder.md": "h\n" }, { "agents/own.md": "own\n" }, []);
    const r = await step(w.deps, w.verify({ stack: { ...w.stack, judged_paths: ["agents/own.md"] } }));
    expect(r.claim.state.sensitive).toBe(true);
  }, 60_000);

  it("postpones the review when the worktree's HEAD is not the stacked head", async () => {
    const w = await world({ "holder.txt": "h\n" }, { "own.txt": "own\n" }, [], { review: [approve] });
    commitIn(w.claim.worktree, { "later.txt": "later\n" }, "a commit H does not hold");
    expect(head(w.claim.worktree)).not.toBe(w.sha);
    // A resumed session's worktree is not prepared again, so its HEAD can stand off the bound head.
    const session = { harness: "fake" as const, model: "m", session_id: "asking-session", worktree: w.claim.worktree };
    const transition = vi.spyOn(machine, "transition");
    try {
      const r = await step(w.deps, at(w.claim, { stage: "review", pr: { number: 9, head_sha: w.sha }, stack: w.stack, plan: plan as never, answer: "Question #1: done", resumeSession: session }));
      expect(transition).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        type: "stage_failed", stage: "review", postpone: true,
        reason: expect.stringMatching(/^pr diff: worktree HEAD .* is not the stacked head /),
      }), expect.anything());
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
      expect(w.adapter.ran).toHaveLength(0);
    } finally {
      transition.mockRestore();
    }
  }, 60_000);
});

describe("the split design of a stacked spec pull request is read against B (spec 473 AC-12)", () => {
  const kid = (slug: string) => `- planned: ${slug}\n  title: ${slug}\n  brief: Part ${slug}.\n`;
  const pad = "\n\n\n\n\n\n\n\n";
  const design = (top: string, ...kids: string[]) => `Parent: docs/delivery-system-design.md\n\n${top}${pad}## Children\n\n${kids.map(kid).join("")}`;
  const D = "docs/designs/split.md";
  const README = { "specs/011-split/README.md": "This spec was split: see docs/designs/split.md.\n" };
  const run = async (holder: string, own: string) => {
    const pair = repoPair({ "a.txt": "a\n", [D]: design("# Split", "a") });
    const wt = (await ensureWorktree(pair.repo, pair.worktrees, 7)).path;
    const s = stackedRepo(wt, { [D]: holder }, { ...README, [D]: own });
    const state: ChainState = { ...initialChainState(7), track: "spec", pr: { number: 9, head_sha: s.H }, stack: s.stack };
    const diff = await ownChangedFiles(wt, state);
    return { stacked: await splitDesignOf(wt, "specs/011-split/spec.md", diff, state), plain: await splitDesignOf(wt, "specs/011-split/spec.md", diff, { ...state, stack: undefined }) };
  };
  it("ignores a design changed only by the holder", async () => {
    const pair = repoPair({ "a.txt": "a\n", [D]: design("# Split", "a") });
    const wt = (await ensureWorktree(pair.repo, pair.worktrees, 7)).path;
    const s = stackedRepo(wt, { [D]: design("# Split", "a", "b", "c") }, README);
    const state: ChainState = { ...initialChainState(7), track: "spec", pr: { number: 9, head_sha: s.H }, stack: s.stack };
    const diff = await ownChangedFiles(wt, state);
    expect(diff).toEqual(Object.keys(README));
    expect(await splitDesignOf(wt, "specs/011-split/spec.md", diff, state)).toBeNull();
  }, 60_000);
  it("finds no split design when only the holder added the children, even if the own patch edits its title", async () => {
    const r = await run(design("# Split", "a", "b", "c"), design("# Split (own)", "a"));
    expect(r.stacked).toBeNull();
    expect(r.plain).toBe(D);
  }, 60_000);
  it("finds the design whose children the own patch added", async () => {
    const r = await run(design("# Split (holder)", "a"), design("# Split", "a", "d", "e"));
    expect(r.stacked).toBe(D);
  }, 60_000);
});

describe("the firmware hold reads a stacked pull request from git (spec 473 AC-7)", () => {
  const prs = [{ number: 9, user: { login: "app[bot]" }, head: { ref: "issue-7", repo: { id: 1 } }, base: { repo: { id: 1 } } }];
  const hold = async (own: Record<string, string>, stackedClaim: boolean) => {
    const pair = repoPair({ "a.txt": "a\n" });
    const paths = statePaths(join(pair.root, "state"));
    await ensureStateDirs(paths);
    await markBricked(paths, new Date("2026-12-01T00:00:00Z"), "x");
    const wt = (await ensureWorktree(pair.repo, pair.worktrees, 7)).path;
    const s = stackedRepo(wt, { "firmware/main/x.c": "x\n" }, own);
    const state: ChainState = { ...initialChainState(7), pr: { number: 9, head_sha: s.H }, stack: stackedClaim ? s.stack : null };
    const gh = mockGitHub([
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: prs }) },
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/9\/files$/, reply: () => ({ body: [{ filename: "firmware/main/x.c", status: "added" }, ...Object.keys(own).map((filename) => ({ filename, status: "added" }))] }) },
    ]);
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r");
    // The service supplies the scheduler clone, not the claim's worktree.
    git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
    git(pair.repo, "fetch", "-q", "origin");
    return firmwareHold(paths, c, ["firmware/**"], ["app[bot]"], { claims: [{ state }], repoDir: pair.repo });
  };
  it("does not hold for a pull request whose own patch touches no firmware path", async () => {
    expect([...(await hold({ "own.txt": "o\n" }, true))!.issues]).toEqual([]);
  });
  it("holds for it when GitHub's files say firmware and no claim binds it as stacked", async () => {
    expect([...(await hold({ "own.txt": "o\n" }, false))!.issues]).toEqual([7]);
  });
  it("holds for a stacked pull request whose own patch touches firmware", async () => {
    expect([...(await hold({ "firmware/main/own.c": "o\n" }, true))!.issues]).toEqual([7]);
  });
});
