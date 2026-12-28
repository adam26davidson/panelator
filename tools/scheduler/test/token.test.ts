import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { stageEnv } from "../src/runner/credentials.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { writeTokenTo } from "../src/lanes/token-file.ts";
import { writeToken } from "../src/state/token.ts";
import { fakeAdapter } from "../src/adapters/fake.ts";
import { createAppClient } from "../src/github/auth.ts";
import { runStage, type RunnerContext, type StageRequest } from "../src/runner/run.ts";
import type { StageDefinition } from "../src/types.ts";
import { testApp, testKey } from "./helpers/github-app.ts";
import { fakeGh } from "./helpers/fake-gh.ts";
import { appRoute, mockGitHub, tokenRoute } from "./helpers/mock-github.ts";

const binDir = join(import.meta.dirname, "..", "bin");

function tempRoot(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function stateWithToken() {
  const p = statePaths(tempRoot("tok-"));
  await ensureStateDirs(p);
  await writeToken(p, { token: "ghs_secret", expires_at: "2099-01-01T00:00:00Z" });
  return p;
}

describe("gh shim authentication and forwarding", () => {
  it("exports the file's GH_TOKEN, removes GITHUB_TOKEN and execs the next gh on PATH", async () => {
    const p = await stateWithToken();
    const down = fakeGh();
    // Set both ambient credentials after stageEnv so this checks the shim's authentication, not environment scrubbing.
    const env = { ...process.env, ...stageEnv(binDir, p.root), PATH: `${binDir}:${down.bin}:/usr/bin:/bin`, GH_TOKEN: "ambient-gh", GITHUB_TOKEN: "ambient-github" };
    const out = execFileSync("gh", ["pr", "list"], { env, encoding: "utf8", timeout: 5000 });
    expect(out).toBe("token=ghs_secret\n");
    expect(down.record()).toEqual({ argv: ["pr", "list"], ghToken: "ghs_secret", githubTokenPresent: false, stdin: "" });
  });
  it("removes its own directory from PATH even when the entry has a trailing slash", async () => {
    const p = await stateWithToken();
    const down = fakeGh();
    const env = { ...process.env, ...stageEnv(binDir, p.root), PATH: `${binDir}/:${down.bin}:/usr/bin:/bin` };
    const out = execFileSync("gh", ["pr", "list"], { env, encoding: "utf8", timeout: 5000 });
    expect(out).toBe("token=ghs_secret\n");
    expect(down.record().argv).toEqual(["pr", "list"]);
  });
  it.each(["missing default", "empty default", "missing selected lane", "empty selected lane"])("fails closed for %s despite ambient credentials, without downstream execution", async (kind) => {
    const p = await stateWithToken();
    const selectedLane = kind.includes("lane");
    const file = selectedLane ? p.privateLaneToken : p.token;
    if (kind.startsWith("empty")) await writeTokenTo(file, { token: "", expires_at: "2099-01-01T00:00:00Z" });
    else rmSync(file, { force: true });
    // Selected-lane failures must not fall back to the valid public/default file.
    if (selectedLane) expect(JSON.parse(readFileSync(p.token, "utf8")).token).toBe("ghs_secret");
    const down = fakeGh();
    const e = stageEnv(binDir, p.root, undefined, undefined, undefined, selectedLane ? file : undefined);
    const env = { ...process.env, ...e, PATH: `${binDir}:${down.bin}:/usr/bin:/bin`, GH_TOKEN: "ambient-gh", GITHUB_TOKEN: "ambient-github" };
    const r = spawnSync(join(binDir, "gh"), ["pr", "list"], { env, encoding: "utf8", timeout: 5000 });
    expect(r.error).toBeUndefined();
    expect(r.signal).toBeNull();
    expect(r.status).toBeGreaterThan(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain(`panelator gh shim: no token in ${file}`);
    expect(down.executed()).toBe(false);
  });
});

describe("git credential helper", () => {
  it("answers github.com over https with the token and stays silent for other hosts and plain http", async () => {
    const p = await stateWithToken();
    const env = { ...process.env, PANELATOR_STATE_DIR: p.root, PANELATOR_TOKEN_FILE: "" };
    const gh = execFileSync(process.execPath, [join(binDir, "git-credential-panelator.ts"), "get"], { env, input: "protocol=https\nhost=github.com\n\n", encoding: "utf8", timeout: 5000 });
    expect(gh).toBe("username=x-access-token\npassword=ghs_secret\n");
    const other = execFileSync(process.execPath, [join(binDir, "git-credential-panelator.ts"), "get"], { env, input: "protocol=https\nhost=gitlab.com\n\n", encoding: "utf8", timeout: 5000 });
    expect(other).toBe("");
    const http = execFileSync(process.execPath, [join(binDir, "git-credential-panelator.ts"), "get"], { env, input: "protocol=http\nhost=github.com\n\n", encoding: "utf8", timeout: 5000 });
    expect(http).toBe("");
  });
  it("takes precedence over a credential helper in the user's global git config", async () => {
    const p = await stateWithToken();
    const GIT_CONFIG_GLOBAL = join(p.root, "gitconfig");
    writeFileSync(GIT_CONFIG_GLOBAL, "[credential \"https://github.com\"]\n\thelper = \"!printf 'username=human\\\\npassword=gho_human\\\\n'\"\n");
    const env = { ...process.env, ...stageEnv(binDir, p.root), GIT_CONFIG_GLOBAL, GIT_TERMINAL_PROMPT: "0" };
    const out = execFileSync("git", ["credential", "fill"], { env, input: "protocol=https\nhost=github.com\n\n", encoding: "utf8", timeout: 5000 });
    expect(out).toContain("password=ghs_secret");
    expect(out).not.toContain("gho_human");
  });
  it("stageEnv resets inherited helpers, then wires ours through GIT_CONFIG_* and PATH", () => {
    const e = stageEnv("/b", "/s");
    expect(e.PATH.startsWith("/b:")).toBe(true);
    expect(e.PANELATOR_STATE_DIR).toBe("/s");
    expect(e.GIT_CONFIG_COUNT).toBe("2");
    expect(e.GIT_CONFIG_KEY_0).toBe("credential.helper");
    expect(e.GIT_CONFIG_VALUE_0).toBe("");
    expect(e.GIT_CONFIG_KEY_1).toBe("credential.helper");
    expect(e.GIT_CONFIG_VALUE_1).toBe("/b/git-credential-panelator.ts");
    expect(e.GIT_SSH_COMMAND).toBe("/bin/false");
    expect(e.SSH_AUTH_SOCK).toBe("");
    expect(e.GH_TOKEN).toBe("");
    expect(e.GITHUB_TOKEN).toBe("");
    expect(e.GIT_AUTHOR_NAME).toBeUndefined();
  });
  it("stageEnv pins the bot identity on stage commits when given one", () => {
    const repo = tempRoot("ident-");
    execFileSync("git", ["init", "-q", repo], { timeout: 5000 });
    writeFileSync(join(repo, "f.txt"), "f\n");
    execFileSync("git", ["add", "f.txt"], { cwd: repo, timeout: 5000 });
    const identity = { name: "panelator-pipeline[bot]", email: "panelator-pipeline[bot]@users.noreply.github.com" };
    execFileSync("git", ["commit", "-q", "-m", "f"], { cwd: repo, env: { ...process.env, ...stageEnv("/b", "/s", identity) }, timeout: 5000 });
    expect(execFileSync("git", ["log", "-1", "--format=%an <%ae>"], { cwd: repo, encoding: "utf8", timeout: 5000 }).trim())
      .toBe("panelator-pipeline[bot] <panelator-pipeline[bot]@users.noreply.github.com>");
    expect(execFileSync("git", ["log", "-1", "--format=%cn <%ce>"], { cwd: repo, encoding: "utf8", timeout: 5000 }).trim())
      .toBe("panelator-pipeline[bot] <panelator-pipeline[bot]@users.noreply.github.com>");
  });
});

describe("spec 550 AC-4: one token file per lane", () => {
  it("a stage of each lane sees only its own lane's token, through the shim and the credential helper", async () => {
    const p = await stateWithToken();
    await writeTokenTo(p.privateLaneToken, { token: "ghs_private", expires_at: "2099-01-01T00:00:00Z" });
    const down = fakeGh();
    const fakeBin = down.bin;
    for (const [file, want, other, otherFile] of [[p.token, "ghs_secret", "ghs_private", p.privateLaneToken], [p.privateLaneToken, "ghs_private", "ghs_secret", p.token]] as const) {
      const e = stageEnv(binDir, p.root, undefined, undefined, undefined, file);
      expect(e.PANELATOR_TOKEN_FILE).toBe(file);
      expect(Object.values(e)).not.toContain(otherFile);
      const env = { ...process.env, ...e, PATH: `${binDir}:${fakeBin}:/usr/bin:/bin` };
      const r = spawnSync("gh", ["pr", "list"], { env, encoding: "utf8", timeout: 5000 });
      expect(r.error).toBeUndefined();
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(`token=${want}\n`);
      expect(down.record()).toEqual({ argv: ["pr", "list"], ghToken: want, githubTokenPresent: false, stdin: "" });
      const out = execFileSync(process.execPath, [join(binDir, "git-credential-panelator.ts"), "get"], { env, input: "protocol=https\nhost=github.com\n\n", encoding: "utf8", timeout: 5000 });
      expect(out).toBe(`username=x-access-token\npassword=${want}\n`);
      expect(out + r.stdout).not.toContain(other);
    }
  });
  it("one stage of each lane through the runner reads only the token minted for its own repository", async () => {
    const gh = mockGitHub([tokenRoute, appRoute]);
    const app = createAppClient(testApp, testKey, gh.fetch);
    const root = tempRoot("lane-run-");
    const p = statePaths(root);
    await ensureStateDirs(p);
    await app.refreshTokenFile(p, "o/panelator");
    await app.refreshLaneToken(p, "o/panelator-security");
    expect(gh.calls.filter((c) => c.url.endsWith("/access_tokens")).map((c) => c.body)).toEqual([{ repositories: ["panelator"] }, { repositories: ["panelator-security"] }]);
    const fakeBin = fakeGh().bin;
    const def: StageDefinition = {
      name: "plan", kind: "agent", harness: "claude", model: "claude-fable-5-2", tier: "strong",
      bounds: { timeout_min: 1, max_turns: 10, max_cost_usd: 1 }, permission: "no-prompt", worktree: "issue", profile: "none",
      input: "stage-input", output: "plan-result", prompt: "Plan {{issue}}\n{{spec}}\nWrite {{result_path}}",
    };
    const eventsFile = join(root, "events.jsonl");
    writeFileSync(eventsFile, readFileSync(join(import.meta.dirname, "fixtures", "streams", "claude-success.jsonl")));
    const probes: Record<string, { gh: string; helper: string; tokenFile: string; env: string[] }> = {};
    for (const lane of ["public", "private"] as const) {
      const probe = join(root, `${lane}-probe.json`);
      const base = fakeAdapter({ events: [], result: { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.ts"] }], findings: [] }, exitCode: 0, scriptPath: join(import.meta.dirname, "fixtures", "stage-script.ts"), eventsFile });
      const adapter = { ...base, buildCommand: (run: Parameters<typeof base.buildCommand>[0]) => { const c = base.buildCommand(run); return { ...c, env: { ...c.env, LANE_PROBE_FILE: probe, LANE_PROBE_FAKE_BIN: fakeBin } }; } } as typeof base;
      const worktree = join(root, `wt-${lane}`);
      mkdirSync(worktree);
      const ctx: RunnerContext = { paths: p, adapter, systemdScope: false, binDir, now: () => new Date("2026-10-12T00:00:00Z"), sessionId: () => `s-${lane}`, ...(lane === "private" ? { tokenFile: p.privateLaneToken } : {}) };
      const req: StageRequest = { def, input: { issue: { number: 7, title: "t", body: "b" }, spec: "# s", result_path: "", profile_instructions: "", mention_accounts: "`@m`" }, issue: 7, attempt: 1, worktree, profile: null };
      expect((await runStage(ctx, req)).outcome).toBe("ok");
      probes[lane] = JSON.parse(readFileSync(probe, "utf8"));
    }
    const pub = probes.public!;
    const priv = probes.private!;
    expect(pub.gh).toBe("token=ghs_mock-panelator\n");
    expect(pub.helper).toBe("username=x-access-token\npassword=ghs_mock-panelator\n");
    expect(priv.gh).toBe("token=ghs_mock-panelator-security\n");
    expect(priv.helper).toBe("username=x-access-token\npassword=ghs_mock-panelator-security\n");
    expect(pub.tokenFile).toBe(p.token);
    expect(priv.tokenFile).toBe(p.privateLaneToken);
    expect(pub.env).not.toContain(p.privateLaneToken);
    expect(priv.env).not.toContain(p.token);
  }, 30000);
});
