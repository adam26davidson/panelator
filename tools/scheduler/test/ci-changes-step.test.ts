import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  id?: string;
  run?: string;
}
const ci = parse(
  readFileSync(join(import.meta.dirname, "..", "..", "..", ".github", "workflows", "ci.yml"), "utf8"),
) as { jobs: { changes: { steps: Step[] } } };
const run = ci.jobs.changes.steps.find((s) => s.id === "docs_only")?.run as string;

const git = (cwd: string, trim: boolean, ...args: string[]): string => {
  const r = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return trim ? r.stdout.trim() : r.stdout;
};
const put = (dir: string, file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};

/** Runs the step with the head adding `files`; returns status, output file, stdout and the test's own diff. */
function step(files: string[], event = "pull_request", pathDir?: string) {
  const origin = mkdtempSync(join(tmpdir(), "panelator-test-ci417-origin-"));
  const work = mkdtempSync(join(tmpdir(), "panelator-test-ci417-work-"));
  const out = join(tmpdir(), `panelator-test-ci417-out-${process.pid}-${Math.random().toString(36).slice(2)}`);
  try {
    git(origin, true, "init", "-q");
    put(origin, "keep.txt", "keep\n");
    git(origin, true, "add", "-A");
    git(origin, true, "commit", "-q", "-m", "base");
    const sha = git(origin, true, "rev-parse", "HEAD");
    git(work, true, "init", "-q");
    git(work, true, "remote", "add", "origin", `file://${origin}`);
    git(work, true, "fetch", "-q", "--no-tags", "origin", sha);
    git(work, true, "checkout", "-q", "--detach", sha);
    for (const f of files) put(work, f, "changed\n");
    git(work, true, "add", "-A");
    git(work, true, "commit", "-q", "--allow-empty", "-m", "head");
    const diff = git(work, false, "diff", "--no-renames", "--name-only", sha, "HEAD");
    writeFileSync(out, "");
    const r = spawnSync("bash", ["-e", "-c", run], {
      cwd: work,
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: event,
        BASE_SHA: sha,
        GITHUB_OUTPUT: out,
        ...(pathDir ? { PATH: `${pathDir}:${process.env.PATH}` } : {}),
      },
      encoding: "utf8",
    });
    return { status: r.status, output: readFileSync(out, "utf8").trim(), stdout: r.stdout, diff };
  } finally {
    rmSync(origin, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
    rmSync(out, { force: true });
  }
}

const T = 120_000;
const hostile = ["::warning::x", "::error::x", "##[warning]x", "  ::warning::x"];

describe("the changes step prints paths with commands stopped (spec 417 AC-3)", () => {
  it("(a) spec 417 a: a command-like file name is not documentation", { timeout: T }, () => {
    for (const name of hostile) {
      for (const files of [[name], [name, "specs/001-x/spec.md"]]) {
        const r = step(files);
        expect(r.status).toBe(0);
        expect(r.output).toBe("docs_only=false");
      }
    }
  });

  const parts = (stdout: string, diff: string) => {
    const lines = stdout.replace(/\n$/, "").split("\n");
    const token = lines[1].slice("::stop-commands::".length);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    return { lines, token, expected: (decision: string) => [
      "changed paths:",
      `::stop-commands::${token}`,
      ...diff.replace(/\n$/, "").split("\n"),
      `::${token}::`,
      `documentation only: ${decision}`,
    ] };
  };

  it("(b) spec 417 b: every path lies between the stop and resume lines", { timeout: T }, () => {
    const a = step([...hostile, "specs/001-x/spec.md"]);
    expect(a.output).toBe("docs_only=false");
    const pa = parts(a.stdout, a.diff);
    expect(pa.lines).toEqual(pa.expected("false"));

    const b = step(["specs/001-x/::warning::x.md", "specs/001-x/##[warning]x.md"]);
    expect(b.output).toBe("docs_only=true");
    const pb = parts(b.stdout, b.diff);
    expect(pb.lines).toEqual(pb.expected("true"));
    expect(pb.token).not.toBe(pa.token);
  });

  it("(c) spec 417 c: other events print the one line", { timeout: T }, () => {
    const r = step(["::warning::x"], "push");
    expect(r.stdout).toBe("not a pull request: the whole suite runs\n");
  });

  it("(d) spec 417 d: a failing or empty openssl ends the step", { timeout: T }, () => {
    for (const script of ["#!/bin/sh\nexit 1\n", "#!/bin/sh\necho\nexit 0\n"]) {
      const dir = mkdtempSync(join(tmpdir(), "panelator-test-ci417-bin-"));
      try {
        writeFileSync(join(dir, "openssl"), script);
        chmodSync(join(dir, "openssl"), 0o755);
        const r = step(["::warning::x"], "pull_request", dir);
        expect(r.status).not.toBe(0);
        expect(r.output).toBe("");
        expect(r.stdout).not.toContain("::warning::x");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
