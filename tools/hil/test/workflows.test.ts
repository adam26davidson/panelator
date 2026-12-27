// Static facts about the workflows and the image file (spec 106 AC-1, AC-7, AC-8).
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = resolve(import.meta.dirname, "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const yaml = (p: string) => parse(read(p)) as any;

const leakPrefixes = ["ci-origin-", "ci-work-", "ci-out-", "hil-env-", "extra-ca-"];
const tmpNames = (prefixes: string[]) => readdirSync(tmpdir()).filter((n) => prefixes.some((p) => n.startsWith(p))).sort();
const tmpNamesAtLoad = tmpNames(leakPrefixes);

describe("the image file and the one build script (AC-1)", () => {
  it("holds one line: tag and digest", () => {
    const text = read("firmware/idf-image.txt");
    expect(text).toMatch(/^espressif\/idf:v5\.5\.6@sha256:[0-9a-f]{64}\n$/);
  });
  it("is named by no workflow and no other script", () => {
    const files = [
      ...readdirSync(join(root, ".github/workflows")).map((f) => `.github/workflows/${f}`),
      // every script, those of firmware/scripts/wasm/ (spec 130 AC-6) included
      ...readdirSync(join(root, "firmware/scripts"), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => relative(root, join(e.parentPath, e.name))),
    ];
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) expect(read(f), f).not.toContain("espressif/idf");
  });
  it("is run by build.sh with idf.py, as the calling user, from the image file", () => {
    const sh = read("firmware/scripts/build.sh");
    expect(sh).toContain("idf-image.txt");
    expect(sh).toContain("idf.py");
    expect(sh).toContain("id -u");
    expect(sh).toContain("PANELATOR_COMMIT");
    // spec 128 AC-12: the widgets, the fixtures and in aot the modules are built before the container.
    const container = sh.indexOf("exec docker run");
    for (const step of ["sdk/rust/build-widgets.sh", "panelator-assemble-fixtures", "build-wamrc.sh", "compile-aot.sh"]) {
      expect(sh.indexOf(step), step).toBeGreaterThan(-1);
      expect(sh.indexOf(step), step).toBeLessThan(container);
    }
  });
});

describe("ci.yml (AC-7; spec 244 AC-2 to AC-10; spec 250)", () => {
  const ci = yaml(".github/workflows/ci.yml");
  const ids = ["changes", "docs", "node-e2e", "node-rest", "sdk-rust", "backend", "firmware-host", "firmware-build", "test"];
  const jobSteps = (id: string): any[] => ci.jobs[id].steps;
  const steps: any[] = jobSteps("node-e2e");
  const label = (s: any) => s.run ?? s.uses;
  const needs = ids.slice(0, -1);
  const six = ids.slice(2, -1);

  it("has the nine jobs in order, on ubuntu-24.04, unnamed, with no permissions block, and the conditions of spec 250 AC-2", () => {
    expect(Object.keys(ci.jobs)).toEqual(ids);
    expect(Object.keys(ci).sort()).toEqual(["jobs", "name", "on"]);
    expect(ci.name).toBe("ci");
    expect(ci.on).toEqual({ pull_request: null, push: { branches: ["main"] } });
    expect(ci.permissions).toBeUndefined();
    for (const id of ids) {
      expect(ci.jobs[id]["runs-on"], id).toBe("ubuntu-24.04");
      expect(ci.jobs[id].name, id).toBeUndefined();
      expect(ci.jobs[id].permissions, id).toBeUndefined();
      expect(ci.jobs[id]["continue-on-error"], id).toBeUndefined();
      for (const st of jobSteps(id)) expect(st["continue-on-error"], id).toBeUndefined();
    }
    expect(ci.jobs.changes.needs).toBeUndefined();
    expect(ci.jobs.changes.if).toBeUndefined();
    expect(ci.jobs.docs.needs).toBe("changes");
    expect(ci.jobs.docs.if).toBe("needs.changes.outputs.docs_only == 'true'");
    for (const id of six) {
      expect(ci.jobs[id].needs, id).toBe("changes");
      expect(ci.jobs[id].if, id).toBe("needs.changes.outputs.docs_only == 'false'");
    }
    expect(read("agents/scheduler.yaml")).toMatch(/required_checks:\s*\n?\s*-?\s*\[?\s*"?test"?\s*\]?/);
  });

  it("has the changes job's two steps and output (spec 250 AC-3)", () => {
    const j = ci.jobs.changes;
    expect(j.outputs).toEqual({ docs_only: "${{ steps.docs_only.outputs.docs_only }}" });
    expect(j.steps).toHaveLength(2);
    expect(j.steps[0]).toEqual({ uses: "actions/checkout@v4" });
    expect(j.steps[1].name).toBe("Is the change documentation only?");
    expect(j.steps[1].id).toBe("docs_only");
    expect(j.steps[1].env).toEqual({ BASE_SHA: "${{ github.event.pull_request.base.sha }}" });
    expect(j.steps[1].run).not.toContain("${{");
  });

  it("has the docs job's five steps (spec 250 AC-4)", () => {
    expect(jobSteps("docs")).toEqual([
      { uses: "actions/checkout@v4" },
      { uses: "pnpm/action-setup@v4" },
      { uses: "actions/setup-node@v4", with: { "node-version": 26, cache: "pnpm" } },
      { run: "pnpm install --frozen-lockfile" },
      { run: "pnpm test:docs" },
    ]);
  });

  it("uses only the actions it used on main, pinned as before (spec 244 AC-1)", () => {
    const uses = new Set(ids.flatMap((id) => jobSteps(id)).filter((s) => s.uses).map((s) => s.uses));
    expect([...uses].sort()).toEqual([
      "actions/cache@0400d5f644dc74513175e3cd8d07132dd4860809",
      "actions/checkout@v4",
      "actions/setup-node@v4",
      "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02",
      "pnpm/action-setup@v4",
    ]);
    expect(ci.jobs["node-rest"].strategy).toEqual({ "fail-fast": false, matrix: { shard: [1, 2] } });
  });

  it("starts each Node job with the seven setup steps and runs the ten of spec 115 AC-18 in node-e2e (spec 244 AC-2; spec 299; spec 488)", () => {
    for (const id of ["node-e2e", "node-rest"]) {
      const st = jobSteps(id);
      expect(st.slice(0, 6).map(label), id).toEqual([
        "actions/checkout@v4",
        "pnpm/action-setup@v4",
        "actions/setup-node@v4",
        "pnpm install --frozen-lockfile",
        "pnpm -F @panelator/design-stage exec playwright-core install --with-deps chromium",
        "rustup toolchain install",
      ]);
      expect(st[1].with, id).toBeUndefined();
      expect(st[2].with, id).toEqual({ "node-version": 26, cache: "pnpm" });
      // spec 115 AC-18: the Cargo cache that restores target/ comes before pnpm test, which builds the modules
      expect(String(label(st[6])), id).toMatch(/^actions\/cache@/);
      expect(JSON.stringify(st[6].with.path), id).toContain("target");
      expect(JSON.stringify(st.filter((x) => x.uses?.startsWith("actions/cache")).map((x) => x.with.path)), id).not.toContain("ms-playwright");
    }
    const runs = steps.map(label);
    expect(runs.slice(7)).toEqual([
      "pnpm test",
      "pnpm -F @panelator/scheduler typecheck",
      "pnpm -F @panelator/design-stage lint",
      "pnpm -F @panelator/design-stage typecheck",
      "pnpm -F @panelator/hil typecheck",
      "pnpm -F @panelator/hardware-check typecheck",
      "pnpm -F @panelator/recovery typecheck",
      "pnpm -F @panelator/schema-types typecheck",
      "pnpm -F @panelator/test-affected typecheck",
    ]);
    expect(steps[7].env).toEqual({ PANELATOR_TEST_PART: "e2e-chains" });
    for (const st of steps.slice(8)) expect(Object.keys(st)).toEqual(["run"]);
    const rest = jobSteps("node-rest");
    expect(rest).toHaveLength(8);
    expect(rest[7].run).toBe('pnpm test --shard="$SHARD/2"');
    expect(rest[7].env).toEqual({ PANELATOR_TEST_PART: "rest", SHARD: "${{ matrix.shard }}" });
    const matrix: number[] = ci.jobs["node-rest"].strategy.matrix.shard;
    expect(matrix).toEqual(matrix.map((_, i) => i + 1));
    expect(rest[7].run).toContain(`/${matrix.length}"`);
    for (const id of ids) for (const st of jobSteps(id)) expect(st.run ?? "", id).not.toContain("${{");
    const all = ids.flatMap(jobSteps);
    for (const run of ["pnpm -F @panelator/scheduler typecheck", "pnpm -F @panelator/design-stage lint", "pnpm -F @panelator/design-stage typecheck", "pnpm -F @panelator/hil typecheck", "pnpm -F @panelator/hardware-check typecheck", "pnpm -F @panelator/recovery typecheck", "pnpm -F @panelator/schema-types typecheck", "pnpm -F @panelator/test-affected typecheck"]) {
      expect(all.filter((s) => s.run === run), run).toHaveLength(1);
    }
  });

  const cargoCache = (id: string) => jobSteps(id).find((s) => s.uses?.startsWith("actions/cache") && String(s.with?.path).includes("target"));
  const toolsCache = (id: string) => jobSteps(id).find((s) => s.id === "cargo-tools");

  it("has the Rust SDK job's steps (spec 244 AC-5)", () => {
    const st = jobSteps("sdk-rust");
    expect(st.map((s) => s.run ?? s.id ?? s.uses.split("@")[0] + (s.with?.name ? `:${s.with.name}` : ""))).toEqual([
      "actions/checkout", "rustup toolchain install", "actions/cache", "cargo-tools", st[4].run, "sdk/rust/check.sh", "actions/upload-artifact:spike-widgets",
    ]);
    expect(st[4].if).toBe("steps.cargo-tools.outputs.cache-hit != 'true'");
    expect(st[4].run).toContain("cargo install --locked --version 0.9.152 cargo-nextest");
    expect(st[6].with).toEqual({
      name: "spike-widgets",
      path: "target/widgets/spike-clock.wasm\ntarget/widgets/spike-scroll.wasm\ntarget/widgets/spike-image.wasm\n",
      "if-no-files-found": "error",
    });
  });

  it("has the backend job's steps (spec 244 AC-6)", () => {
    const st = jobSteps("backend");
    expect(st.map((s) => s.run ?? s.id ?? s.uses.split("@")[0] + (s.with?.name ? `:${s.with.name}` : ""))).toEqual([
      "actions/checkout", "rustup toolchain install", "actions/cache", "cargo-tools", st[4].run, "backend/check.sh", "actions/upload-artifact:relay-stub", "backend/compose-smoke.sh",
    ]);
    expect(st[4].if).toBe("steps.cargo-tools.outputs.cache-hit != 'true'");
    expect(st[6].with).toEqual({ name: "relay-stub", path: "backend/target/release/panelator-relay-stub", "if-no-files-found": "error" });
    expect(read(".github/workflows/ci.yml")).toContain("# sqlx-cli for backend/check.sh's migrations");
    expect(toolsCache("backend").with).toEqual(toolsCache("sdk-rust").with);
  });

  it("installs the clang tools and runs the host checks always, in firmware-host (spec 244 AC-7)", () => {
    const st = jobSteps("firmware-host");
    expect(st.map((s) => s.name ?? label(s))).toEqual([
      "actions/checkout@v4", "rustup toolchain install", st[2].uses, "Install the clang tools when missing", "Firmware host checks",
    ]);
    const host = st.find((s) => s.run === "firmware/scripts/check-host.sh");
    expect(host.name).toBe("Firmware host checks");
    expect(host.if).toBeUndefined();
  });

  it("installs the pinned clang-format ahead of any preinstalled one (spec 318 AC-3)", () => {
    const st = jobSteps("firmware-host");
    const setup = st.find((s) => s.name === "Install the clang tools when missing");
    expect(setup.if).toBeUndefined();
    expect(setup.run).not.toContain("${{");
    const lines: string[] = setup.run.trim().split("\n").map((l: string) => l.trim()).filter((l: string) => !l.startsWith("#"));
    // clang-tidy, and the venv support when missing, come from apt inside the condition; the formatter never does.
    const end = lines.indexOf("fi");
    expect(lines.slice(0, end + 1)).toEqual([
      "if ! command -v clang-tidy-18 >/dev/null || ! python3 -c 'import ensurepip' 2>/dev/null; then",
      "sudo apt-get update",
      "sudo apt-get install -y clang-tidy-18 python3-venv",
      "fi",
    ]);
    // Unconditional, from the shared pin, exactly, and ahead of the system directories for the next step.
    expect(lines.slice(end + 1)).toEqual([
      'python3 -m venv "$RUNNER_TEMP/clang-format"',
      '"$RUNNER_TEMP/clang-format/bin/python" -m pip install "clang-format==$(cat firmware/clang-format-version.txt)"',
      'echo "$RUNNER_TEMP/clang-format/bin" >> "$GITHUB_PATH"',
    ]);
    expect(st.indexOf(setup)).toBeLessThan(st.findIndex((s) => s.run === "firmware/scripts/check-host.sh"));
  });

  it("builds only when firmware or workflows changed, in firmware-build (spec 244 AC-8)", () => {
    const st = jobSteps("firmware-build");
    expect(st.map((s) => s.name ?? label(s).replace(/@.*/, ""))).toEqual([
      "actions/checkout", "Does the change touch the firmware or the workflows?", "rustup toolchain install", "actions/cache", "actions/cache", "Firmware build in the pinned container",
    ]);
    const cond = "steps.firmware_changes.outputs.build == 'true'";
    expect(st[0].if).toBeUndefined();
    expect(st[1].if).toBeUndefined();
    for (const x of st.slice(2)) expect(x.if).toBe(cond);
    // Both modes, two runs of build.sh in one step (spec 128 AC-13).
    const build = st[5];
    expect(build.run.trim().split("\n").map((l: string) => l.trim())).toEqual([
      "PANELATOR_WASM_MODE=interp firmware/scripts/build.sh",
      "PANELATOR_WASM_MODE=aot firmware/scripts/build.sh",
    ]);
    const cache = st[4];
    expect(cache.uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/);
    expect(cache.with.path).toBe("~/.cache/panelator-wamrc");
    expect(cache.with.key).toContain("hashFiles('firmware/wamr-commit.txt', 'firmware/scripts/build-wamrc.sh')");
    expect(build.if).toContain("steps.firmware_changes.outputs.build == 'true'");
    expect(build.env.PANELATOR_COMMIT).toContain("github.event.pull_request.head.sha");
    const detect = st.find((s) => s.id === "firmware_changes");
    expect(detect.env).toEqual({ BASE_SHA: "${{ github.event.pull_request.base.sha }}" });
    expect(detect.run).toContain("push");
    expect(detect.run).toContain("firmware/");
    expect(detect.run).toContain(".github/workflows/");
  });

  it("has one Cargo cache per job, keyed by its group (spec 244 AC-9)", () => {
    const hash = "${{ runner.os }}-${{ hashFiles('Cargo.lock', 'backend/Cargo.lock', 'rust-toolchain.toml') }}";
    for (const id of six) {
      const group = id.startsWith("node-") ? "node" : id;
      const c = cargoCache(id);
      expect(c.with.path, id).toBe("~/.cargo/registry/index\n~/.cargo/registry/cache\n~/.cargo/git/db\ntarget\nbackend/target\n");
      expect(c.with.key, id).toBe(`cargo-${group}-${hash}`);
      expect(c.with["restore-keys"], id).toBe(`cargo-${group}-\${{ runner.os }}-`);
      expect(jobSteps(id).filter((s) => String(s.with?.path).includes("target") && s.uses?.startsWith("actions/cache")), id).toHaveLength(1);
    }
  });

  // The 23 steps of the one job `test` on main, each with the jobs it now belongs to (spec 244 AC-10).
  const ALL = six;
  const NODE = ["node-e2e", "node-rest"];
  const FORMER: { what: string; match: (s: any) => boolean; jobs: string[] }[] = [
    { what: "checkout", match: (s) => s.uses === "actions/checkout@v4", jobs: ALL },
    { what: "pnpm/action-setup", match: (s) => s.uses === "pnpm/action-setup@v4", jobs: NODE },
    { what: "setup-node", match: (s) => s.uses === "actions/setup-node@v4", jobs: NODE },
    { what: "frozen install", match: (s) => s.run === "pnpm install --frozen-lockfile", jobs: NODE },
    { what: "chromium", match: (s) => s.run === "pnpm -F @panelator/design-stage exec playwright-core install --with-deps chromium", jobs: NODE },
    { what: "rustup", match: (s) => s.run === "rustup toolchain install", jobs: ALL },
    { what: "cargo cache", match: (s) => s.uses?.startsWith("actions/cache@0400d5f") && String(s.with.path).includes("target"), jobs: ALL },
    { what: "pnpm test", match: (s) => s.run?.startsWith("pnpm test"), jobs: NODE },
    { what: "scheduler typecheck", match: (s) => s.run === "pnpm -F @panelator/scheduler typecheck", jobs: ["node-e2e"] },
    { what: "design-stage lint", match: (s) => s.run === "pnpm -F @panelator/design-stage lint", jobs: ["node-e2e"] },
    { what: "design-stage typecheck", match: (s) => s.run === "pnpm -F @panelator/design-stage typecheck", jobs: ["node-e2e"] },
    { what: "cargo-tools cache", match: (s) => s.id === "cargo-tools", jobs: ["sdk-rust", "backend"] },
    { what: "cargo install", match: (s) => s.run?.includes("cargo install --locked --version 0.9.1 sqlx-cli"), jobs: ["sdk-rust", "backend"] },
    { what: "sdk/rust/check.sh", match: (s) => s.run === "sdk/rust/check.sh", jobs: ["sdk-rust"] },
    { what: "spike-widgets upload", match: (s) => s.uses?.startsWith("actions/upload-artifact@") && s.with.name === "spike-widgets", jobs: ["sdk-rust"] },
    { what: "backend/check.sh", match: (s) => s.run === "backend/check.sh", jobs: ["backend"] },
    { what: "relay-stub upload", match: (s) => s.uses?.startsWith("actions/upload-artifact@") && s.with.name === "relay-stub", jobs: ["backend"] },
    { what: "compose-smoke", match: (s) => s.run === "backend/compose-smoke.sh", jobs: ["backend"] },
    { what: "clang tools", match: (s) => s.name === "Install the clang tools when missing", jobs: ["firmware-host"] },
    { what: "firmware host checks", match: (s) => s.name === "Firmware host checks", jobs: ["firmware-host"] },
    { what: "firmware change detection", match: (s) => s.id === "firmware_changes", jobs: ["firmware-build"] },
    { what: "wamrc cache", match: (s) => s.uses?.startsWith("actions/cache@") && s.with.path === "~/.cache/panelator-wamrc", jobs: ["firmware-build"] },
    { what: "firmware build", match: (s) => s.name === "Firmware build in the pinned container", jobs: ["firmware-build"] },
  ];

  it("keeps all 23 former steps in the job or jobs each belongs to (spec 244 AC-10)", () => {
    expect(FORMER).toHaveLength(23);
    for (const f of FORMER) {
      for (const id of six) {
        const n = jobSteps(id).filter(f.match).length;
        expect(n, `${f.what} in ${id}`).toBe(f.jobs.includes(id) ? 1 : 0);
      }
    }
  });

  it("gates on every other job, with the two good patterns only (spec 250 AC-5)", () => {
    const t = ci.jobs.test;
    expect(t.needs).toEqual(needs);
    expect(t.if).toBe("always()");
    expect(t.steps).toHaveLength(1);
    expect(t.steps[0].name).toBe("Every job succeeded");
    expect(Object.keys(t.steps[0].env)).toEqual(["DOCS_ONLY", "RESULTS"]);
    expect(t.steps[0].env.DOCS_ONLY).toBe("${{ needs.changes.outputs.docs_only }}");
    expect(t.steps[0].env.RESULTS).toBe(needs.map((id) => `${id}=\${{ needs.${id}.result }}`).join(" "));
  });

  it("gives every job its time limit and no step one (spec 265 AC-3, AC-4)", () => {
    const limits = Object.fromEntries(ids.map((id) => [id, ci.jobs[id]["timeout-minutes"]]));
    expect(limits).toEqual({
      changes: 10, docs: 10, "node-e2e": 45, "node-rest": 45, "sdk-rust": 45, backend: 45,
      "firmware-host": 45, "firmware-build": 120, test: 10,
    });
    expect(ci["timeout-minutes"]).toBeUndefined();
    expect(ci.defaults).toBeUndefined();
    for (const id of ids) for (const s of jobSteps(id)) expect(s["timeout-minutes"], id).toBeUndefined();
  });

  it("bounds a backend test in nextest's default profile (spec 265 AC-1, AC-4)", () => {
    const lines = read("backend/.config/nextest.toml")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("#"))
      .map((l) => l.replace(/\s+/g, ""));
    expect(lines).toEqual(["[profile.default]", 'slow-timeout={period="60s",terminate-after=5,grace-period="10s"}']);
  });

  describe("the gate's script (spec 250 AC-6)", () => {
    const run: string = ci.jobs.test.steps[0].run;
    const gate = (docsOnly: string, results: string) =>
      spawnSync("bash", ["-c", run], { env: { ...process.env, DOCS_ONLY: docsOnly, RESULTS: results }, encoding: "utf8" });
    const good = (docsOnly: boolean): Record<string, string> =>
      Object.fromEntries(needs.map((id) => [id, id === "changes" ? "success" : id === "docs" ? (docsOnly ? "success" : "skipped") : docsOnly ? "skipped" : "success"]));
    const results = (r: Record<string, string>, leave?: string) =>
      needs.filter((id) => id !== leave).map((id) => `${id}=${r[id]}`).join(" ");
    for (const docsOnly of [true, false]) {
      const flag = String(docsOnly);
      it(`passes the good pattern for DOCS_ONLY=${flag}`, () => {
        const r = gate(flag, results(good(docsOnly)));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain(`DOCS_ONLY=${flag}`);
        for (const id of needs) expect(r.stdout).toContain(`${id}=${good(docsOnly)[id]}`);
      });
      for (const id of needs) {
        for (const value of ["failure", "cancelled", good(docsOnly)[id] === "success" ? "skipped" : "success"]) {
          it(`fails when ${id} is ${value} and DOCS_ONLY=${flag}`, () => {
            const r = gate(flag, results({ ...good(docsOnly), [id]: value }));
            expect(r.status).not.toBe(0);
            expect(r.stdout).toContain(`${id}=${value}`);
          });
        }
        it(`fails when the pair of ${id} is left out and DOCS_ONLY=${flag}`, () => {
          expect(gate(flag, results(good(docsOnly), id)).status).not.toBe(0);
        });
      }
    }
    for (const bad of ["", "yes"]) {
      it(`fails when DOCS_ONLY is '${bad}'`, () => {
        expect(gate(bad, results(good(true))).status).not.toBe(0);
        expect(gate(bad, results(good(false))).status).not.toBe(0);
      });
    }
    it("fails when there are no results", () => {
      expect(gate("true", "").status).not.toBe(0);
      expect(gate("false", "").status).not.toBe(0);
    });
  });

  describe("the decision step's script (spec 250 AC-10)", () => {
    const run: string = ci.jobs.changes.steps[1].run;
    const git = (cwd: string, ...args: string[]) => {
      const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    const put = (dir: string, file: string, text: string) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    };
    /** Runs the step with the base holding `base` and the head applying `change`; returns the output file and status. */
    function decide(base: string[], change: (dir: string) => void, event = "pull_request", baseSha?: string) {
      const made: string[] = [];
      try {
        const origin = mkdtempSync(join(tmpdir(), "ci-origin-"));
        made.push(origin);
        const work = mkdtempSync(join(tmpdir(), "ci-work-"));
        made.push(work);
        git(origin, "init", "-q");
        for (const f of base) put(origin, f, "base\n");
        put(origin, "keep.txt", "keep\n");
        git(origin, "add", "-A");
        git(origin, "commit", "-q", "-m", "base");
        const sha = git(origin, "rev-parse", "HEAD");
        git(work, "init", "-q");
        git(work, "remote", "add", "origin", `file://${origin}`);
        git(work, "fetch", "-q", "--no-tags", "origin", sha);
        git(work, "checkout", "-q", "--detach", sha);
        change(work);
        git(work, "add", "-A");
        git(work, "commit", "-q", "--allow-empty", "-m", "head");
        const out = join(tmpdir(), `ci-out-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        made.push(out);
        writeFileSync(out, "");
        const r = spawnSync("bash", ["-e", "-c", run], {
          cwd: work,
          env: { ...process.env, GITHUB_EVENT_NAME: event, BASE_SHA: baseSha ?? sha, GITHUB_OUTPUT: out },
          encoding: "utf8",
        });
        return { status: r.status, output: readFileSync(out, "utf8").trim() };
      } finally {
        for (const p of made) rmSync(p, { recursive: true, force: true });
      }
    }
    const edit = (...files: string[]) => (dir: string) => {
      for (const f of files) put(dir, f, "changed\n");
    };
    const docsBase = [
      "specs/001-x/spec.md", "specs/README.md", "specs/001-x/design/flow.md", "docs/designs/a.md", "docs/decisions/0001-a.md",
      "docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md",
    ];
    const docsFiles = [...docsBase, "specs/002-y/spec.md"];

    it("is true for documentation added, edited and deleted, alone or together", () => {
      for (const f of docsFiles) {
        expect(decide([], edit(f)).output, `add ${f}`).toBe("docs_only=true");
        expect(decide(docsBase, edit(f)).output, `edit ${f}`).toBe("docs_only=true");
      }
      for (const f of docsBase) {
        expect(decide(docsBase, (d) => rmSync(join(d, f))).output, `delete ${f}`).toBe("docs_only=true");
      }
      expect(decide(docsBase, edit(...docsFiles)).output).toBe("docs_only=true");
    }, 120_000);

    const other = [
      "AGENTS.md", "README.md", "package.json", ".github/workflows/ci.yml", "docs/charter.md", "docs/widget-abi.md",
      "docs/designs/x.mdx", "specs/001-x/design/a.png", "specs/001-x/design/a.stories.mdx", "specs/001-x/design/a.stories.tsx",
      "tools/scheduler/test/design-tree.test.ts", "specs/001-x/é.md",
    ];
    it("is false when a file outside the set changes, alone or beside documentation", () => {
      for (const f of other) {
        expect(decide([], edit(f)).output, f).toBe("docs_only=false");
        expect(decide(docsBase, edit(f, "specs/001-x/spec.md")).output, `beside ${f}`).toBe("docs_only=false");
      }
    }, 120_000);

    it("is false for a rename into the set, an empty change and a push", () => {
      const rename = (d: string) => {
        mkdirSync(join(d, "specs"), { recursive: true });
        renameSync(join(d, "tools/x.ts"), join(d, "specs/x.md"));
      };
      expect(decide(["tools/x.ts"], rename).output).toBe("docs_only=false");
      expect(decide(docsBase, () => {}).output).toBe("docs_only=false");
      expect(decide(docsBase, edit("specs/001-x/spec.md"), "push").output).toBe("docs_only=false");
    });

    it("fails, writing no output, when the base commit is not in origin", () => {
      const r = decide(docsBase, edit("specs/001-x/spec.md"), "pull_request", "0123456789012345678901234567890123456789");
      expect(r.status).not.toBe(0);
      expect(r.output).toBe("");
    });

    it("leaves no repository and no output file behind, whatever the call does (spec 560 AC-1)", () => {
      const ci = ["ci-origin-", "ci-work-", "ci-out-"];
      const before = tmpNames(ci);
      expect(decide(docsBase, edit("specs/001-x/spec.md")).output).toBe("docs_only=true");
      expect(tmpNames(ci)).toEqual(before);
      expect(() => decide(docsBase, () => { throw new Error("spec 560 change failed"); })).toThrow("spec 560 change failed");
      expect(tmpNames(ci)).toEqual(before);
      expect(decide(docsBase, edit("specs/001-x/spec.md"), "pull_request", "0123456789abcdef0123456789abcdef01234567").status).not.toBe(0);
      expect(tmpNames(ci)).toEqual(before);
    });
  });

  describe("the suite's parts (spec 244 AC-3, AC-4)", () => {
    const list = (part?: string) => {
      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.PANELATOR_TEST_PART;
      if (part !== undefined) env.PANELATOR_TEST_PART = part;
      const r = spawnSync("pnpm exec vitest list --filesOnly", { shell: true, cwd: root, env, encoding: "utf8", timeout: 120_000 });
      const files = new Set(r.stdout.split("\n").map((l) => /(\S+\.test\.ts)\s*$/.exec(l)?.[1]).filter((f): f is string => Boolean(f)));
      return { status: r.status, files };
    };
    it("e2e-chains and rest are disjoint, together the whole suite; a bogus part fails", () => {
      const all = list();
      const e2e = list("e2e-chains");
      const rest = list("rest");
      expect([all.status, e2e.status, rest.status]).toEqual([0, 0, 0]);
      expect(all.files.size).toBeGreaterThan(20);
      expect([...e2e.files].filter((f) => rest.files.has(f))).toEqual([]);
      expect([...new Set([...e2e.files, ...rest.files])].sort()).toEqual([...all.files].sort());
      const names = readFileSync(join(root, "tools/scheduler/test/helpers/e2e-files.ts"), "utf8").match(/"e2e-[^"]+"/g)!.map((n) => n.slice(1, -1));
      expect([...e2e.files].sort()).toEqual([...names.map((n) => `tools/scheduler/test/${n}.test.ts`), "tools/scheduler/test/e2e-event-kinds.test.ts"].sort());
      const bogus = spawnSync("pnpm exec vitest list --filesOnly", { shell: true, cwd: root, env: { ...process.env, PANELATOR_TEST_PART: "bogus" }, encoding: "utf8", timeout: 120_000 });
      expect(bogus.status).not.toBe(0);
    }, 420_000);
  });
});

describe("hil.yml (AC-8)", () => {
  const wf = yaml(".github/workflows/hil.yml");
  const board = wf.jobs.board;
  it("has the four triggers with their paths", () => {
    const paths = ["firmware/**", "tools/hil/src/**", "tools/hil/screens/**", "tools/hil/board.json", "tools/hil/package.json", "tools/hil/rig-ca.pem", "tools/hil/tsconfig.json", ".github/workflows/hil.yml", "backend/crates/relay/**", "backend/Cargo.lock", "backend/crates/wire/**", "backend/Cargo.toml", "backend/build-relay-stub.sh", "sdk/rust/build-widgets.sh", "sdk/rust/panelator-widget/**", "sdk/conformance/**", "widgets/**", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ".cargo/config.toml"];
    expect(wf.on.pull_request.paths).toEqual(paths);
    expect(wf.on.push.paths).toEqual(paths);
    expect(wf.on.push.branches).toEqual(["main"]);
    expect(wf.on.schedule).toEqual([{ cron: "17 */6 * * *" }]);
    expect(wf.on.workflow_dispatch.inputs.soak).toMatchObject({ type: "boolean", default: false });
  });
  it("takes the mode on a dispatch only, and an aot run writes hil-aot, never hil (spec 128 AC-13)", () => {
    expect(wf.on.workflow_dispatch.inputs.mode).toMatchObject({ type: "choice", options: ["interp", "aot"], default: "interp" });
    const b = wf.jobs.build;
    expect(b.env.PANELATOR_WASM_MODE).toBe("${{ inputs.mode || 'interp' }}");
    const runs = b.steps.map((s: any) => s.run ?? s.uses);
    expect(runs.indexOf("rustup toolchain install")).toBeGreaterThan(0);
    const cache = b.steps.find((s: any) => s.uses?.startsWith("actions/cache@"));
    expect(cache.with.path).toBe("~/.cache/panelator-wamrc");
    expect(runs.indexOf(cache.uses)).toBeLessThan(runs.indexOf("firmware/scripts/build.sh"));
    expect(board.env.MODE).toBe("${{ inputs.mode || 'interp' }}");
    const naming = board.steps.find((s: any) => s.name === "Name the check");
    expect(naming.run).toContain('echo "CHECK_NAME=$name" >>"$GITHUB_ENV"');
    const harness = board.steps.filter((s: any) => s.run?.includes("cli.ts"));
    expect(harness).toHaveLength(3);
    for (const step of harness) expect(step.run).toContain('--check-name "$CHECK_NAME"');
    expect(harness[1].run).toContain('--mode "$MODE"');
  });
  it("publishes one per-call budget: board.json's runtime.budget_us is the Kconfig default, no longer a draft (spec 191 AC-12)", () => {
    const kconfig = readFileSync(join(root, "firmware/main/Kconfig.projbuild"), "utf8");
    const option = /config PANELATOR_WIDGET_BUDGET_US\n\s*int "([^"]*)"\n\s*default (\d+)/.exec(kconfig);
    expect(option).not.toBeNull();
    expect(option![1]).not.toMatch(/draft/);
    const budget = Number(option![2]);
    expect(budget % 500).toBe(0);
    expect(budget).toBeGreaterThanOrEqual(1000);
    expect(JSON.parse(read("tools/hil/board.json")).expected.runtime.budget_us).toBe(budget);
  });

  it("takes the scene and the budget through env only, validates them and names the check (spec 191 AC-5)", () => {
    const inputs = wf.on.workflow_dispatch.inputs;
    expect(inputs.scene).toMatchObject({ type: "string", default: "spike" });
    expect(inputs.budget_us).toMatchObject({ type: "string", default: "" });
    expect(wf.jobs.build.env.PANELATOR_LIVE_SCENE).toBe("${{ inputs.scene }}");
    expect(wf.jobs.build.env.PANELATOR_WIDGET_BUDGET_US).toBe("${{ inputs.budget_us }}");
    // The rig keeps milestone 1's load while the default image sends no filler (spec 224 AC-18).
    expect(String(wf.jobs.build.env.PANELATOR_RELAY_UP_RATE)).toBe("5");
    // The test image prints a frame on request and the portal's diagnostic lines (spec 280 AC-10), and trusts the rig's CA (spec 309 AC-5).
    expect(String(wf.jobs.build.env.PANELATOR_FRAME_DUMP)).toBe("1");
    expect(String(wf.jobs.build.env.PANELATOR_PORTAL_DIAG)).toBe("1");
    expect(wf.jobs.build.env.PANELATOR_EXTRA_CA_FILE).toBe("tools/hil/rig-ca.pem");
    expect(JSON.parse(readFileSync(join(root, "tools/hil/board.json"), "utf8")).expected.relay.up_rate).toBe(5);
    // No input is written into a run: line.
    for (const job of Object.values<any>(wf.jobs)) for (const step of job.steps) expect(step.run ?? "").not.toMatch(/\$\{\{\s*inputs\./);
    // The default mode of the workflow is the Kconfig default.
    const kconfig = readFileSync(join(root, "firmware/main/Kconfig.projbuild"), "utf8");
    const aotDefault = /choice PANELATOR_WASM_MODE[\s\S]*?default PANELATOR_WASM_MODE_(INTERP|AOT)/.exec(kconfig)?.[1]?.toLowerCase();
    expect(inputs.mode.default).toBe(aotDefault === "aot" ? "aot" : "interp");
    expect(wf.jobs.build.env.PANELATOR_WASM_MODE).toBe(`\${{ inputs.mode || '${inputs.mode.default}' }}`);
    expect(board.env.MODE).toBe(`\${{ inputs.mode || '${inputs.mode.default}' }}`);
    // Run the naming step's script for the cases of the spec.
    const script = board.steps.find((s: any) => s.name === "Name the check").run as string;
    const name = (env: Record<string, string>) => {
      const dir = mkdtempSync(join(tmpdir(), "hil-env-"));
      try {
        const file = join(dir, "env");
        writeFileSync(file, "");
        const r = spawnSync("bash", ["-c", script], {
          env: { PATH: process.env.PATH, GITHUB_ENV: file, EVENT: "workflow_dispatch", SOAK: "false", MODE: inputs.mode.default, SCENE: "spike", BUDGET_US: "", ...env },
          encoding: "utf8",
        });
        return r.status === 0 ? readFileSync(file, "utf8").trim() : `failed: ${r.stderr}`;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const other = inputs.mode.default === "interp" ? "aot" : "interp";
    expect(name({})).toBe("CHECK_NAME=hil");
    expect(name({ EVENT: "pull_request" })).toBe("CHECK_NAME=hil");
    expect(name({ MODE: other })).toBe(`CHECK_NAME=hil-${other}`);
    expect(name({ SCENE: "spike-plus5" })).toBe(`CHECK_NAME=hil-${inputs.mode.default}-spike-plus5`);
    expect(name({ BUDGET_US: "16000" })).toBe(`CHECK_NAME=hil-${inputs.mode.default}-b16000`);
    expect(name({ MODE: "interp", SCENE: "spike-plus5", BUDGET_US: "16000" })).toBe("CHECK_NAME=hil-interp-spike-plus5-b16000");
    expect(name({ SOAK: "true", MODE: other, SCENE: "spike-plus5", BUDGET_US: "16000" })).toBe("CHECK_NAME=hil");
    expect(name({ SCENE: "x\nFOO=1" })).toMatch(/^failed/);
    expect(name({ BUDGET_US: "12ab" })).toMatch(/^failed/);
    const harness = board.steps.find((s: any) => s.name === "Run the harness").run as string;
    expect(harness).toContain('--scene "$SCENE"');
    expect(harness).toContain('--budget-us "$BUDGET_US"');
  });
  it("has the concurrency group per pull request or commit, and per run for a dispatch, never cancelling", () => {
    expect(wf.concurrency).toEqual({
      group:
        "hil-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}${{ github.event_name == 'workflow_dispatch' && format('-{0}', github.run_id) || '' }}",
      "cancel-in-progress": false,
    });
  });
  it("has three jobs, none named as a HIL check (spec 513 AC-3)", () => {
    expect(Object.keys(wf.jobs)).toEqual(["build", "board", "close-check"]);
    for (const [id, job] of Object.entries<any>(wf.jobs)) {
      const name = String(job.name ?? id);
      expect(name === "hil" || name.startsWith("hil-"), id).toBe(false);
    }
  });
  it("completes an abandoned check run in close-check, off the self-hosted runner (spec 513 AC-3)", () => {
    const j = wf.jobs["close-check"];
    expect(j.needs).toBe("board");
    expect(j["runs-on"]).toBe("ubuntu-24.04");
    expect(j["timeout-minutes"]).toBe(10);
    expect(j.permissions).toEqual({ checks: "write", contents: "read" });
    expect(j.if).toBe("${{ always() && needs.board.result != 'success' && needs.board.result != 'skipped' && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) }}");
    expect(j.env).toEqual({
      SHA: "${{ github.event.pull_request.head.sha || github.sha }}",
      GITHUB_TOKEN: "${{ github.token }}",
      BOARD_RESULT: "${{ needs.board.result }}",
      SOAK: "${{ inputs.soak }}",
    });
    expect(j.steps).toHaveLength(5);
    expect(j.steps[0].uses).toBe("actions/checkout@v4");
    expect(j.steps[0].with.ref).toBe("${{ github.event.pull_request.head.sha || github.sha }}");
    expect(j.steps[1].uses).toBe("pnpm/action-setup@v4");
    expect(j.steps[2].uses).toBe("actions/setup-node@v4");
    expect(j.steps[2].with["node-version"]).toBe(26);
    expect(j.steps[3].run).toBe("pnpm install --frozen-lockfile --filter @panelator/hil");
    expect(j.steps[4].name).toBe("Complete a check run the board job left in progress");
    expect(j.steps[4].run).toContain('node tools/hil/src/cli.ts complete-abandoned "${args[@]}"');
    expect(j.steps[4].run).toContain('--sha "$SHA" --board-result "$BOARD_RESULT"');
    expect(j.steps[4].run).toContain('if [ "$SOAK" = true ]; then args+=(--soak); fi');
    expect(JSON.stringify(j)).not.toContain("secrets.");
  });
  it("builds on ubuntu-24.04, not for a soak run, with build.sh and the head commit, and uploads firmware-<sha>", () => {
    const b = wf.jobs.build;
    expect(b["runs-on"]).toBe("ubuntu-24.04");
    expect(b.if).toContain("schedule");
    expect(b.if).toContain("inputs.soak");
    expect(b.env.PANELATOR_COMMIT).toBe("${{ github.event.pull_request.head.sha || github.sha }}");
    expect(b.steps[0].with.ref).toBe("${{ github.event.pull_request.head.sha || github.sha }}");
    expect(b.steps.some((s: any) => s.run === "firmware/scripts/build.sh")).toBe(true);
    const up = b.steps.find((s: any) => s.with?.name?.startsWith("firmware-"));
    expect(up.with.name).toBe("firmware-${{ github.event.pull_request.head.sha || github.sha }}");
    expect(up.with.path).toContain("firmware/build/flasher_args.json");
    expect(up.with.path).toContain("firmware/build/panelator.bin");
  });
  it("builds the relay stub after the firmware, with its cache, and hands it to the board job (spec 182 AC-18)", () => {
    const steps: any[] = wf.jobs.build.steps;
    const firmware = steps.findIndex((s) => s.run === "firmware/scripts/build.sh");
    const cache = steps.findIndex((s) => s.with?.path === "backend/target");
    const stub = steps.findIndex((s) => s.run === "backend/build-relay-stub.sh");
    expect(firmware).toBeLessThan(cache);
    expect(cache).toBeLessThan(stub);
    const wamrc = steps.find((s) => s.with?.path === "~/.cache/panelator-wamrc");
    expect(steps[cache].uses).toBe(wamrc.uses);
    expect(steps[cache].with.key).toContain("hashFiles('backend/Cargo.lock', 'rust-toolchain.toml')");
    const name = "relay-stub-${{ github.event.pull_request.head.sha || github.sha }}";
    const up = steps.find((s) => s.with?.name === name);
    expect(up.with.path).toBe("backend/target/release/panelator-relay-stub");
    const down = board.steps.find((s: any) => s.with?.name === name);
    expect(down.uses).toBe("actions/download-artifact@v4");
    expect(down.if).toBe("${{ needs.build.result == 'success' }}");
    const run: string = board.steps.find((s: any) => s.run?.includes("cli.ts run")).run;
    expect(run).toContain("chmod +x relay-stub/panelator-relay-stub");
    expect(run).toContain("--relay-stub relay-stub/panelator-relay-stub");
    expect(run.indexOf("--relay-stub")).toBeGreaterThan(run.indexOf('if [ "$BUILD_RESULT" = success ]'));
    expect(JSON.stringify(wf)).not.toMatch(/secrets\.|rig-net|PANELATOR_HIL_NET/);
  });
  it("runs the board job on the labelled runner, after build, with the fork rule and its own permissions", () => {
    expect(board["runs-on"]).toEqual(["self-hosted", "panelator-hil"]);
    expect(board.needs).toBe("build");
    expect(board["timeout-minutes"]).toBe(20);
    expect(board.if).toContain("always()");
    expect(board.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(board.permissions).toEqual({ checks: "write", contents: "read", actions: "read" });
  });
  it("starts the check first, completes it on any failure, uploads hil-result, and never installs the whole workspace", () => {
    const steps: any[] = board.steps;
    const runs = steps.map((s) => s.run ?? "");
    const start = runs.findIndex((r) => r.includes("cli.ts start"));
    const run = runs.findIndex((r) => r.includes("cli.ts run"));
    const failed = steps.findIndex((s) => (s.run ?? "").includes("cli.ts complete-failed"));
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(run);
    expect(failed).toBeGreaterThan(run);
    expect(steps[failed].if).toBe("always()");
    expect(steps[failed].name).toBe("Complete the check unless the harness did");
    const install = runs.find((r) => r.includes("pnpm install"));
    expect(install).toContain("--filter @panelator/hil");
    const upload = steps.find((s) => s.uses?.startsWith("actions/upload-artifact"));
    expect(upload.with.name).toBe("hil-result");
    expect(upload.if).toBe("always()");
    expect(JSON.stringify(wf)).not.toContain("PANELATOR_HIL_PORT");
    expect(runs.join("\n")).toContain("--build-failed");
  });
  it("uploads the console evidence as a second artifact, clears it at the start and removes it at the end (spec 478 AC-5, AC-6)", () => {
    const steps: any[] = board.steps;
    const uploads = steps.filter((s) => s.uses?.startsWith("actions/upload-artifact"));
    expect(uploads).toHaveLength(2);
    expect(uploads[0].with).toEqual({ name: "hil-result", path: "hil-result.json", "if-no-files-found": "ignore" });
    expect(uploads[1].with).toEqual({ name: "hil-console", path: "hil-console.log", "if-no-files-found": "ignore" });
    for (const u of uploads) expect(u.if).toBe("always()");
    expect(uploads[1].with.path).not.toMatch(/[*\n/]/);
    const failed = steps.findIndex((s) => (s.run ?? "").includes("cli.ts complete-failed"));
    const at = (u: any) => steps.indexOf(u);
    expect(at(uploads[0])).toBeGreaterThan(failed);
    expect(at(uploads[1])).toBe(at(uploads[0]) + 1);
    // The clearing step: directly after the checkout, before the install and every cli.ts command.
    expect(steps[0].uses).toMatch(/^actions\/checkout@/);
    expect(steps[1].run).toContain("rm -f hil-console.log hil-console.log.tmp");
    const firstCli = steps.findIndex((s) => (s.run ?? "").includes("cli.ts"));
    const install = steps.findIndex((s) => (s.run ?? "").includes("pnpm install"));
    expect(1).toBeLessThan(install);
    expect(1).toBeLessThan(firstCli);
    expect(steps.findIndex((s) => s.uses?.startsWith("pnpm/action-setup"))).toBeGreaterThan(1);
    // The cleanup: always, after the console upload, and the prune stays last.
    const cleanup = steps[at(uploads[1]) + 1];
    expect(cleanup.if).toBe("always()");
    expect(cleanup.run).toContain("rm -f hil-console.log hil-console.log.tmp");
    expect(steps.at(-2)).toBe(cleanup);
    expect(steps.at(-1).run).toContain("git gc --prune=now");
    // The harness takes the default path: no flag moves the file.
    expect(steps.find((s) => (s.run ?? "").includes("cli.ts run")).run).not.toContain("--console-log");
  });
});

describe("the self-hosted runner's reused checkout", () => {
  // Every job on the laptop's runner reuses one checkout, whose fetches leave unreachable packs behind: each such
  // job ends by pruning them, always, and the prune can never fail the job.
  const jobs = readdirSync(join(root, ".github/workflows"))
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => Object.entries<any>(yaml(`.github/workflows/${f}`).jobs).map(([id, job]) => ({ name: `${f}:${id}`, job })))
    .filter(({ job }) => [job["runs-on"]].flat().includes("self-hosted"));
  it("is used by hil.yml's board job", () => {
    expect(jobs.map((j) => j.name)).toContain("hil.yml:board");
  });
  it("is pruned as the last step of every self-hosted job, always, without failing it", () => {
    for (const { name, job } of jobs) {
      const last = job.steps.at(-1);
      expect(last.run, name).toContain("git gc --prune=now");
      expect(last.run, name).toContain("reflog expire --expire=now --all");
      expect(last.run.trim(), name).toMatch(/\|\| true$/);
      expect(last.if, name).toBe("always()");
      expect(last["continue-on-error"], name).toBe(true);
    }
  });
});

describe("hil.yml's artifacts for the end-to-end test (spec 309 AC-5)", () => {
  const wf = yaml(".github/workflows/hil.yml");
  const name = "e2e-${{ github.event.pull_request.head.sha || github.sha }}";
  const steps: any[] = wf.jobs.build.steps;

  it("builds the backend and the test host locked and offline, and uploads them with the embedded clock module", () => {
    const build = steps.find((s) => s.name === "Build the backend and the test host");
    expect(build.run).toContain("cd backend && SQLX_OFFLINE=true cargo build --release --locked -p panelator-backend");
    expect(build.run).toContain("cargo build --release --locked -p panelator-test-host");
    expect(build.run).toContain("target/firmware/modules/clock.wasm e2e/");
    expect(steps.indexOf(build)).toBeGreaterThan(steps.findIndex((s) => s.run === "firmware/scripts/build.sh"));
    expect(steps.find((s) => s.with?.name === name).with.path).toBe("e2e/");
  });

  it("downloads it after a build that succeeded and gives the harness all three options", () => {
    const down = wf.jobs.board.steps.find((s: any) => s.with?.name === name);
    expect(down.uses).toBe("actions/download-artifact@v4");
    expect(down.if).toBe("${{ needs.build.result == 'success' }}");
    const run: string = wf.jobs.board.steps.find((s: any) => s.run?.includes("cli.ts run")).run;
    expect(run).toContain("chmod +x relay-stub/panelator-relay-stub e2e/panelator-backend e2e/panelator-test-host");
    expect(run).toContain("args+=(--backend e2e/panelator-backend --test-host e2e/panelator-test-host --modules e2e)");
  });

  it("keeps the board job's limit and permissions and names no secret and no rig file", () => {
    expect(wf.jobs.board["timeout-minutes"]).toBe(20);
    expect(wf.jobs.board.permissions).toEqual({ checks: "write", contents: "read", actions: "read" });
    const text = read(".github/workflows/hil.yml");
    expect(text).not.toMatch(/secrets\./);
    expect(text).not.toMatch(/PANELATOR_HIL_NET|net\.json/);
  });
});

describe("build.sh refuses a bad PANELATOR_EXTRA_CA_FILE before any build (spec 309 AC-1)", () => {
  const pem = read("tools/hil/rig-ca.pem");
  // A certificate that is no CA, made here (the committed server fixture is one), whose subject reads like the extension.
  const leafDir = mkdtempSync(join(tmpdir(), "extra-ca-leaf-"));
  let leaf: string;
  try {
    spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", join(leafDir, "key"), "-out", join(leafDir, "leaf.pem"), "-subj", "/CN=CA:TRUE", "-days", "1", "-addext", "basicConstraints=critical,CA:FALSE"]);
    leaf = readFileSync(join(leafDir, "leaf.pem"), "utf8");
  } finally {
    rmSync(leafDir, { recursive: true, force: true });
  }
  const attempt = (content: string | null) => {
    const dir = mkdtempSync(join(tmpdir(), "extra-ca-"));
    try {
      const file = join(dir, "ca.pem");
      if (content !== null) writeFileSync(file, content);
      // The script is stopped at its first build step, so an accepted value is seen to get that far.
      const bin = join(dir, "bin");
      mkdirSync(bin);
      for (const tool of ["docker", "cargo"]) writeFileSync(join(bin, tool), "#!/bin/sh\nexit 97\n", { mode: 0o755 });
      mkdirSync(join(dir, "firmware/scripts"), { recursive: true });
      mkdirSync(join(dir, "sdk/rust"), { recursive: true });
      copyFileSync(join(root, "firmware/scripts/build.sh"), join(dir, "firmware/scripts/build.sh"));
      writeFileSync(join(dir, "firmware/idf-image.txt"), "image\n");
      writeFileSync(join(dir, "sdk/rust/build-widgets.sh"), "#!/bin/sh\nexit 97\n", { mode: 0o755 });
      const r = spawnSync("bash", [join(dir, "firmware/scripts/build.sh")], { env: { PATH: `${bin}:${process.env.PATH}`, PANELATOR_EXTRA_CA_FILE: file }, encoding: "utf8" });
      const extra = join(dir, "firmware/build/sdkconfig.run");
      const out = { status: r.status, stderr: r.stderr, sdkconfig: existsSync(extra) ? readFileSync(extra, "utf8") : "" };
      return out;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it.each([
    ["no file", null, "name a file"],
    ["over 2048 bytes", pem + "#".repeat(2048), "at most 2048 bytes"],
    ["no certificate", "junk\n", "exactly one PEM certificate"],
    ["two certificates", pem + pem, "exactly one PEM certificate"],
    ["a certificate that is no CA, though its subject says CA:TRUE", leaf, "basicConstraints CA:TRUE"],
  ])("%s", (_name, content, why) => {
    const r = attempt(content);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("PANELATOR_EXTRA_CA_FILE");
    expect(r.stderr).toContain(why);
    expect(r.sdkconfig).toBe("");
  });

  it("gives ESP-IDF the rig's CA beside its common list", () => {
    const r = attempt(pem);
    expect(r.status).toBe(97);
    expect(r.sdkconfig).toContain("CONFIG_MBEDTLS_CUSTOM_CERTIFICATE_BUNDLE=y");
    expect(r.sdkconfig).toContain('CONFIG_MBEDTLS_CUSTOM_CERTIFICATE_BUNDLE_PATH="/work/firmware/build/extra-ca.pem"');
    expect(r.sdkconfig).not.toContain("CERTIFICATE_BUNDLE_DEFAULT");
  });
});

describe("the file leaves no temporary directory behind (spec 560 AC-3)", () => {
  it("holds no new ci-origin-, ci-work-, ci-out-, hil-env- or extra-ca- entry in tmpdir()", () => {
    const left = tmpNames(leakPrefixes).filter((n) => !tmpNamesAtLoad.includes(n));
    expect(left, `left in ${tmpdir()}: ${left.join(", ")}`).toEqual([]);
  });
});
