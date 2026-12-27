import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeAdapter } from "../src/adapters/fake.ts";
import { createAppClient } from "../src/github/auth.ts";
import { runStage, type RunnerContext, type StageRequest } from "../src/runner/run.ts";
import { stageEnv } from "../src/runner/credentials.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import type { StageDefinition } from "../src/types.ts";
import { appRoute, mockGitHub, type Route } from "./helpers/mock-github.ts";
import { generateKeyPairSync } from "node:crypto";

const testKey = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "pkcs1", format: "pem" } }).privateKey;

const binDir = join(import.meta.dirname, "..", "bin");
const script = join(import.meta.dirname, "fixtures", "stage-script.ts");
const def: StageDefinition = {
  name: "plan", kind: "agent", harness: "claude", model: "claude-fable-5-2", tier: "strong",
  bounds: { timeout_min: 1, max_turns: 10, max_cost_usd: 1 }, permission: "no-prompt", worktree: "issue", profile: "none",
  input: "stage-input", output: "plan-result", prompt: "Plan {{issue}}\n{{spec}}\nWrite {{result_path}}",
};
// a token per repository, so a stage that read the other lane's file would show it
const scopedTokenRoute: Route = {
  method: "POST", path: /^\/app\/installations\/(\d+)\/access_tokens$/,
  reply: (_m, body) => ({ status: 201, body: { token: `ghs_${(body as { repositories?: string[] } | null)?.repositories?.join("+") ?? "UNSCOPED"}`, expires_at: "2099-01-01T00:00:00Z", permissions: {}, repository_selection: "selected" } }),
};

describe("spec 550 AC-4: a stage of each lane sees the token minted for its one repository", () => {
  it("runs one stage per lane through the runner; shim and credential helper read the lane's file", async () => {
    const root = mkdtempSync(join(tmpdir(), "lane-token-"));
    const paths = statePaths(root);
    await ensureStateDirs(paths);
    const gh = mockGitHub([scopedTokenRoute, appRoute]);
    const app = createAppClient({ id: 123, installation_id: 456, private_key_path: "/x", bot_login: "b" }, testKey, gh.fetch);
    await app.refreshTokenFile(paths, "o/panelator");
    await app.refreshLaneToken(paths, "o/panelator-security");
    expect(gh.calls.filter((c) => c.url.endsWith("/access_tokens")).map((c) => c.body)).toEqual([{ repositories: ["panelator"] }, { repositories: ["panelator-security"] }]);

    const fakeBin = join(root, "fakebin");
    mkdirSync(fakeBin);
    writeFileSync(join(fakeBin, "gh"), '#!/bin/sh\necho "$GH_TOKEN"\n');
    chmodSync(join(fakeBin, "gh"), 0o755);
    const probe = join(root, "probe.mjs");
    writeFileSync(probe, `import { spawnSync } from "node:child_process";import { writeFileSync } from "node:fs";
const g = spawnSync("gh", [], { encoding: "utf8" }).stdout.trim();
const h = spawnSync(process.execPath, [${JSON.stringify(join(binDir, "git-credential-panelator.ts"))}, "get"], { input: "protocol=https\\nhost=github.com\\n\\n", encoding: "utf8" }).stdout;
writeFileSync(process.env.PROBE_OUT, JSON.stringify({ gh: g, helper: h, file: process.env.PANELATOR_TOKEN_FILE }));
`);
    const savedPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${savedPath}`;
    const out: Record<string, { gh: string; helper: string; file: string }> = {};
    try {
      for (const [lane, tokenFile] of [["public", paths.token], ["private", paths.privateLaneToken]] as const) {
        const wt = join(root, `wt-${lane}`);
        mkdirSync(wt);
        const adapter = fakeAdapter({ events: [], scriptPath: script });
        const base = adapter.buildCommand.bind(adapter);
        adapter.buildCommand = (run) => {
          base(run);
          return { argv: [process.execPath, probe], env: { PROBE_OUT: join(root, `out-${lane}.json`) } };
        };
        const ctx: RunnerContext = { paths, adapter, systemdScope: false, binDir, tokenFile, now: () => new Date("2026-12-27T00:00:00Z"), sessionId: () => `s-${lane}` };
        const req: StageRequest = { def, input: { issue: { number: 7, title: "t", body: "b" }, spec: "# s", result_path: "", profile_instructions: "", mention_accounts: "`@m`" }, issue: 7, attempt: 1, worktree: wt, profile: null };
        await runStage(ctx, req);
        out[lane] = JSON.parse(readFileSync(join(root, `out-${lane}.json`), "utf8"));
      }
    } finally {
      process.env.PATH = savedPath;
    }
    expect(out.public!.gh).toBe("ghs_panelator");
    expect(out.public!.helper).toContain("password=ghs_panelator\n");
    expect(out.private!.gh).toBe("ghs_panelator-security");
    expect(out.private!.helper).toContain("password=ghs_panelator-security\n");
    expect(out.public!.file).toBe(paths.token);
    expect(out.private!.file).toBe(paths.privateLaneToken);
    expect(JSON.stringify(out.public)).not.toContain("lanes/private");
    expect(JSON.stringify(out.private)).not.toContain(paths.token);
  });

  it("stageEnv names the token file, token.json of the state directory by default", () => {
    expect(stageEnv("/b", "/s").PANELATOR_TOKEN_FILE).toBe("/s/token.json");
    expect(stageEnv("/b", "/s", undefined, undefined, null, "/s/lanes/private/token.json").PANELATOR_TOKEN_FILE).toBe("/s/lanes/private/token.json");
  });

  it("the shim and the helper read token.json only when PANELATOR_TOKEN_FILE is unset, and fail closed on a file without a token", () => {
    const root = mkdtempSync(join(tmpdir(), "lane-shim-"));
    writeFileSync(join(root, "token.json"), JSON.stringify({ token: "STATE", expires_at: "x" }));
    writeFileSync(join(root, "other.json"), JSON.stringify({ token: "OTHER", expires_at: "x" }));
    writeFileSync(join(root, "empty.json"), "{}");
    const env = (f?: string) => { const e: Record<string, string | undefined> = { ...process.env, PANELATOR_STATE_DIR: root }; delete e.PANELATOR_TOKEN_FILE; if (f) e.PANELATOR_TOKEN_FILE = f; return e; };
    const helper = (f?: string) => spawnSync(process.execPath, [join(binDir, "git-credential-panelator.ts"), "get"], { env: env(f), input: "protocol=https\nhost=github.com\n\n", encoding: "utf8" }).stdout;
    expect(helper()).toContain("password=STATE");
    expect(helper(join(root, "other.json"))).toContain("password=OTHER");
    expect(helper(join(root, "empty.json"))).toBe("");
    const sh = spawnSync(join(binDir, "gh"), [], { env: env(join(root, "empty.json")), encoding: "utf8" });
    expect(sh.status).toBe(1);
    expect(sh.stderr).toContain("no token in");
  });
});
