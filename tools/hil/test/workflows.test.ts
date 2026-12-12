// Static facts about the workflows and the image file (spec 106 AC-1, AC-7, AC-8).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = resolve(import.meta.dirname, "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const yaml = (p: string) => parse(read(p)) as any;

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

describe("ci.yml (AC-7)", () => {
  const ci = yaml(".github/workflows/ci.yml");
  const steps: any[] = ci.jobs.test.steps;
  it("keeps the job, its name and its existing steps in order, on ubuntu-24.04, with no permissions block", () => {
    expect(Object.keys(ci.jobs)).toEqual(["test"]);
    expect(ci.jobs.test["runs-on"]).toBe("ubuntu-24.04");
    expect(ci.jobs.test.permissions).toBeUndefined();
    expect(ci.permissions).toBeUndefined();
    const runs = steps.map((s) => s.run ?? s.uses);
    expect(runs.slice(0, 6)).toEqual([
      "actions/checkout@v4",
      "pnpm/action-setup@v4",
      "actions/setup-node@v4",
      "pnpm install --frozen-lockfile",
      "pnpm -F @panelator/design-stage exec playwright-core install --with-deps chromium",
      "rustup toolchain install",
    ]);
    // spec 115 AC-18: the Cargo cache that restores target/ comes before pnpm test, which builds the modules
    expect(String(runs[6])).toMatch(/^actions\/cache@/);
    expect(JSON.stringify(steps[6].with.path)).toContain("target");
    expect(runs.slice(7, 10)).toEqual([
      "pnpm test",
      "pnpm -F @panelator/scheduler typecheck",
      "pnpm -F @panelator/design-stage lint",
    ]);
    expect(read("agents/scheduler.yaml")).toMatch(/required_checks:\s*\n?\s*-?\s*\[?\s*"?test"?\s*\]?/);
  });
  it("installs the clang tools, runs the host checks always, and builds only when firmware or workflows changed", () => {
    const text = JSON.stringify(steps);
    expect(text).toContain("clang-format-18");
    expect(text).toContain("clang-tidy-18");
    const host = steps.find((s) => s.run === "firmware/scripts/check-host.sh");
    expect(host).toBeDefined();
    expect(host.if).toBeUndefined();
    // Both modes, two runs of build.sh in one step (spec 128 AC-13).
    const build = steps.find((s) => s.run?.includes("firmware/scripts/build.sh"));
    expect(build.run.trim().split("\n").map((l: string) => l.trim())).toEqual([
      "PANELATOR_WASM_MODE=interp firmware/scripts/build.sh",
      "PANELATOR_WASM_MODE=aot firmware/scripts/build.sh",
    ]);
    const cache = steps[steps.indexOf(build) - 1];
    expect(cache.uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/);
    expect(cache.with.path).toBe("~/.cache/panelator-wamrc");
    expect(cache.with.key).toContain("hashFiles('firmware/wamr-commit.txt', 'firmware/scripts/build-wamrc.sh')");
    expect(build.if).toContain("steps.firmware_changes.outputs.build == 'true'");
    expect(build.env.PANELATOR_COMMIT).toContain("github.event.pull_request.head.sha");
    const detect = steps.find((s) => s.id === "firmware_changes");
    expect(detect.run).toContain("push");
    expect(detect.run).toContain("firmware/");
    expect(detect.run).toContain(".github/workflows/");
  });
});

describe("hil.yml (AC-8)", () => {
  const wf = yaml(".github/workflows/hil.yml");
  const board = wf.jobs.board;
  it("has the four triggers with their paths", () => {
    const paths = ["firmware/**", "tools/hil/**", ".github/workflows/hil.yml", "backend/crates/relay/**", "backend/Cargo.lock"];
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
      const file = join(mkdtempSync(join(tmpdir(), "hil-env-")), "env");
      writeFileSync(file, "");
      const r = spawnSync("bash", ["-c", script], {
        env: { PATH: process.env.PATH, GITHUB_ENV: file, EVENT: "workflow_dispatch", SOAK: "false", MODE: inputs.mode.default, SCENE: "spike", BUDGET_US: "", ...env },
        encoding: "utf8",
      });
      return r.status === 0 ? readFileSync(file, "utf8").trim() : `failed: ${r.stderr}`;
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
  it("has the concurrency group per pull request or commit, never cancelling", () => {
    expect(wf.concurrency).toEqual({
      group: "hil-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}",
      "cancel-in-progress": false,
    });
  });
  it("has two jobs, neither named hil", () => {
    expect(Object.keys(wf.jobs)).toEqual(["build", "board"]);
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
    const install = runs.find((r) => r.includes("pnpm install"));
    expect(install).toContain("--filter @panelator/hil");
    const upload = steps.find((s) => s.uses?.startsWith("actions/upload-artifact"));
    expect(upload.with.name).toBe("hil-result");
    expect(upload.if).toBe("always()");
    expect(JSON.stringify(wf)).not.toContain("PANELATOR_HIL_PORT");
    expect(runs.join("\n")).toContain("--build-failed");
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
