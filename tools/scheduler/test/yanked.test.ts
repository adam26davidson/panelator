// Spec 220: a yanked crate warns in the required check, and a daily check on main fails for it.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot } from "../src/config.ts";

const script = join(repoRoot, "tools", "check-yanked.sh");
const ROOT_WS = "the root workspace (Cargo.lock)";
const BACKEND_WS = "backend/ (backend/Cargo.lock)";

const OK = "advisories ok";
const YANKED = "error[yanked]: detected yanked crate (try `cargo update -p serde`)\n  ┌─ Cargo.lock:1:1\nadvisories FAILED";
const VULN = "error[vulnerability]: something unsafe\nadvisories FAILED";
const NONE = "error: no such command: `deny`";

type Ws = { out: string; status: number };

/** A stub `cargo` first on PATH: prints a fixed output per workspace (told apart by its working directory) to stderr, records its cwd and arguments. */
function run(root: Ws, backend: Ws) {
  const dir = mkdtempSync(join(tmpdir(), "check-yanked-"));
  const log = join(dir, "calls.jsonl");
  for (const [name, ws] of [["root", root], ["backend", backend]] as const) writeFileSync(join(dir, `${name}.out`), ws.out + "\n");
  writeFileSync(
    join(dir, "cargo"),
    `#!/usr/bin/env bash
node -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify({cwd: process.cwd(), args: process.argv.slice(2)}) + "\\n")' ${JSON.stringify(log)} "$@"
if [[ "$PWD" == */backend ]]; then cat ${JSON.stringify(join(dir, "backend.out"))} >&2; exit ${backend.status}; fi
cat ${JSON.stringify(join(dir, "root.out"))} >&2; exit ${root.status}
`,
  );
  chmodSync(join(dir, "cargo"), 0o755);
  // Run from an unrelated directory: the script finds the repository from its own path.
  const r = spawnSync(script, [], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { cwd: string; args: string[] });
  return { status: r.status, out: r.stdout + r.stderr, calls };
}

describe("tools/check-yanked.sh (spec 220 AC-3)", () => {
  it("is committed executable", () => {
    expect(statSync(script).mode & 0o111).not.toBe(0);
    expect(readFileSync(script, "utf8")).toContain("set -euo pipefail");
  });
  it("runs the two commands of AC-1, the root workspace first and backend/ second", () => {
    const r = run({ out: OK, status: 0 }, { out: OK, status: 0 });
    expect(r.calls).toEqual([
      { cwd: repoRoot, args: ["deny", "check", "-D", "yanked", "advisories"] },
      { cwd: join(repoRoot, "backend"), args: ["deny", "--manifest-path", "Cargo.toml", "--locked", "--config", "../deny.toml", "check", "-D", "yanked", "advisories"] },
    ]);
  });
  it("exits 0 when both workspaces print advisories ok, with each output unchanged", () => {
    const r = run({ out: OK, status: 0 }, { out: OK, status: 0 });
    expect(r.status).toBe(0);
    expect(r.out.split("\n").filter((l) => l === OK)).toHaveLength(2);
    expect(r.out).not.toContain("yanked:");
  });
  it("exits 1 for a yank in the root workspace only, and backend/ still runs", () => {
    const r = run({ out: YANKED, status: 1 }, { out: OK, status: 0 });
    expect(r.status).toBe(1);
    expect(r.calls).toHaveLength(2);
    expect(r.out).toContain(YANKED);
    expect(r.out).toContain(`yanked: ${ROOT_WS} pins a crate version that was yanked upstream; update its lockfile (cargo update -p <crate>) on main`);
    expect(r.out).not.toContain(`yanked: ${BACKEND_WS}`);
  });
  it("exits 1 for a yank in backend/ only", () => {
    const r = run({ out: OK, status: 0 }, { out: YANKED, status: 1 });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`yanked: ${BACKEND_WS} pins a crate version that was yanked upstream; update its lockfile (cargo update -p <crate>) on main`);
    expect(r.out).not.toContain(`yanked: ${ROOT_WS}`);
  });
  it("exits 0 for another advisory, and says the test check reports it", () => {
    const r = run({ out: VULN, status: 1 }, { out: OK, status: 0 });
    expect(r.status).toBe(0);
    expect(r.out).toContain(`yanked: ${ROOT_WS} fails cargo deny for another advisory; the test check reports it`);
  });
  it("exits 2 when cargo deny reaches no verdict", () => {
    const r = run({ out: NONE, status: 127 }, { out: OK, status: 0 });
    expect(r.status).toBe(2);
    expect(r.out).toContain(`yanked: cargo deny reached no verdict for ${ROOT_WS}`);
    expect(r.calls).toHaveLength(2);
  });
  it("exits 1 for a yank in one workspace and no verdict in the other", () => {
    const r = run({ out: YANKED, status: 1 }, { out: NONE, status: 127 });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`yanked: ${ROOT_WS} pins a crate version`);
  });
});

describe("deny.toml (spec 220 AC-2)", () => {
  it("sets yanked = \"warn\" inside [advisories]", () => {
    const text = readFileSync(join(repoRoot, "deny.toml"), "utf8");
    const advisories = /^\[advisories\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
    expect(advisories.split("\n")).toContain('yanked = "warn"');
    expect(advisories).toContain("spec 220");
    expect(text.match(/^yanked\s*=/gm)).toHaveLength(1);
  });
});

describe(".github/workflows/yanked.yml (spec 220 AC-4)", () => {
  const text = readFileSync(join(repoRoot, ".github", "workflows", "yanked.yml"), "utf8");
  const wf = parse(text) as { name: string; on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { name?: string; "runs-on": string; steps: { run?: string; uses?: string }[] }> };
  it("runs on a daily schedule and by hand only", () => {
    expect(wf.name).toBe("yanked");
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    const schedule = wf.on.schedule as { cron: string }[];
    expect(schedule).toHaveLength(1);
    const [minute, hour, dom, month, dow] = schedule[0].cron.split(/\s+/);
    expect(Number(minute)).toBeGreaterThan(0);
    expect(hour).toMatch(/^\d+$/);
    expect([dom, month, dow]).toEqual(["*", "*", "*"]);
    expect(wf.permissions).toEqual({ contents: "read" });
  });
  it("has one job yanked with no name, which runs the script with ci.yml's cargo-deny", () => {
    expect(Object.keys(wf.jobs)).toEqual(["yanked"]);
    const job = wf.jobs.yanked;
    expect(job.name).toBeUndefined();
    expect(job["runs-on"]).toBe("ubuntu-24.04");
    expect(job.steps.some((s) => s.run?.trim() === "tools/check-yanked.sh")).toBe(true);
    const denyVersion = (t: string) => /--version (\S+) cargo-deny/.exec(t)?.[1];
    const ci = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
    expect(denyVersion(ci)).toBeTruthy();
    expect(denyVersion(job.steps.map((s) => s.run ?? "").join("\n"))).toBe(denyVersion(ci));
    // Third-party actions are pinned as ci.yml pins them.
    for (const s of job.steps) if (s.uses) expect(ci).toContain(s.uses);
  });
});

describe("agents/standing/infra-health.md (spec 220 AC-6)", () => {
  const text = readFileSync(join(repoRoot, "agents", "standing", "infra-health.md"), "utf8").replace(/\s+/g, " ");
  it("has the yanked limit after the main workflow limit, whose first words exclude it", () => {
    const main = text.indexOf("A failed `main` workflow (event `ci_failure_main`, any check but `yanked`)");
    const yanked = text.indexOf("A failed `yanked` check (event `ci_failure_main` whose `check` is `yanked`)");
    expect(main).toBeGreaterThan(-1);
    expect(yanked).toBeGreaterThan(main);
    for (const s of ["do not request `rerun_workflow`", "`.github/workflows/yanked.yml`", "spec 220 AC-1", "It is not `stops_pipeline`"]) expect(text).toContain(s);
  });
});
