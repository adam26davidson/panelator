// Spec 186 AC-3 to AC-5: a credential listed by a profile or a standing definition reaches the run's shim directory and the wrapped child, or the run is refused.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type { Adapter } from "../src/adapters/types.ts";
import { step } from "../src/chain/driver.ts";
import { agentsDir, defaultConfigPath } from "../src/config.ts";
import { loadCatalogue } from "../src/credentials/catalogue.ts";
import { CredentialStore } from "../src/credentials/store.ts";
import { readClaim } from "../src/state/claims.ts";
import { readAgentState } from "../src/standing/state.ts";
import { runStandingAgent } from "../src/standing/run.ts";
import { at, impl, plan, setup } from "./helpers/driver-harness.ts";
import { standingWorld } from "./helpers/e2e-routes.ts";

const here = import.meta.dirname;
const helpers = join(here, "helpers");
const fakeCreds = join(helpers, "fake-systemd-creds");
const cataloguePath = join(here, "fixtures", "test-catalogue.yaml");
const binDir = join(here, "..", "bin");
const SECRET = "S3CRET-credentialed-run-value";

const saved = { creds: process.env.PANELATOR_SYSTEMD_CREDS, path: process.env.PATH };
beforeEach(() => { process.env.PANELATOR_SYSTEMD_CREDS = fakeCreds; process.env.PATH = `${saved.path}:${helpers}`; });
afterEach(() => {
  if (saved.creds === undefined) delete process.env.PANELATOR_SYSTEMD_CREDS; else process.env.PANELATOR_SYSTEMD_CREDS = saved.creds;
  process.env.PATH = saved.path;
});

const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);

/** A configuration whose credential store holds fake-token, the catalogue of the fixture, and a probe file outside every run. */
async function credentialEnv() {
  const root = mkdtempSync(join(tmpdir(), "credrun-"));
  await new CredentialStore({ dir: join(root, "store"), systemdCreds: fakeCreds }).writeSecret("fake-token", SECRET, "maintainer");
  const configPath = join(root, "scheduler.yaml");
  writeFileSync(configPath, readFileSync(defaultConfigPath, "utf8") + `\ncredentials:\n  dir: ${join(root, "store")}\n`);
  const catalogue = loadCatalogue(cataloguePath, { profiles: ["backend"], agents: [] });
  return { root, configPath, catalogue, probeFile: join(root, "probe.json") };
}
const probeOf = (f: string) => JSON.parse(readFileSync(f, "utf8")) as { path: string; own_secret: string; wrapped: string };

/** A copy of agents/ whose backend profile lists `credentials`. */
function agentsWith(root: string, credentials: string[]): string {
  const dir = join(root, "agents");
  cpSync(agentsDir, dir, { recursive: true });
  const file = join(dir, "profiles", "backend", "profile.yaml");
  writeFileSync(file, stringify({ ...parse(readFileSync(file, "utf8")), credentials }));
  return dir;
}

function withProbe<A extends Adapter>(a: A, probeFile: string): A {
  return { ...a, buildCommand: (run) => { const c = a.buildCommand(run); return { ...c, env: { ...c.env, SHIM_PROBE_FILE: probeFile } }; } };
}

async function chainRun(credentials: string[], opts: { configPath?: boolean } = {}) {
  const t = await setup((sha) => ({ implement: [impl(sha)] }));
  const e = await credentialEnv();
  const deps = t.deps;
  deps.agentsDir = agentsWith(e.root, credentials);
  deps.catalogue = e.catalogue;
  deps.cataloguePath = cataloguePath;
  deps.binDir = binDir;
  if (opts.configPath !== false) deps.configPath = e.configPath;
  deps.adapterFor = () => withProbe(t.adapter, e.probeFile);
  const claim = at(t.claim, { stage: "implement", plan: plan as never });
  return { t, e, deps, claim };
}

describe("a chain stage with a credentialed profile (spec 186 AC-3)", () => {
  it("writes the shim, puts it first on PATH and gives only the wrapped child the secret", async () => {
    const { t, e, deps, claim } = await chainRun(["fake-token"]);
    await step(deps, claim);
    const runs = readdirSync(t.paths.runs).filter((d) => d.startsWith("7-implement"));
    expect(runs).toHaveLength(1);
    const runDir = join(t.paths.runs, runs[0]!);
    const shim = join(runDir, "bin", "fakecmd");
    expect(statSync(shim).mode & 0o111).not.toBe(0);
    const text = readFileSync(shim, "utf8");
    expect(text).toContain(`--config '${e.configPath}'`);
    expect(text).toContain(`--catalogue '${cataloguePath}'`);
    const probe = probeOf(e.probeFile);
    expect(probe.path.startsWith(`${join(runDir, "bin")}:${binDir}:`)).toBe(true);
    expect(probe.wrapped).toBe("FAKE_SECRET=set");
    expect(probe.own_secret).toBe("unset");
    for (const f of [...walk(runDir), ...walk(t.paths.root)]) expect(readFileSync(f, "utf8")).not.toContain(SECRET);
  }, 60000);
  it("writes no shim directory and starts PATH at the bin directory when the profile lists none", async () => {
    const { t, e, deps, claim } = await chainRun([]);
    await step(deps, claim);
    const runDir = join(t.paths.runs, readdirSync(t.paths.runs).find((d) => d.startsWith("7-implement"))!);
    expect(existsSync(join(runDir, "bin"))).toBe(false);
    const probe = probeOf(e.probeFile);
    expect(probe.path.startsWith(`${binDir}:`)).toBe(true);
    expect(probe.wrapped).toBe("FAKE_SECRET=unset");
  }, 60000);
});

describe("a standing run with a credentialed definition (spec 186 AC-4)", () => {
  async function standingRun(opts: { configPath?: boolean } = {}) {
    const w = await standingWorld({ "action-audit": [{ summary: "all well" }] });
    const e = await credentialEnv();
    const errors: Record<string, unknown>[] = [];
    const base = w.adapter;
    const deps = { ...w.deps, parameters: w.parameters, catalogue: e.catalogue, cataloguePath, binDir, adapterFor: () => withProbe(base, e.probeFile), log: (r: Record<string, unknown>) => { errors.push(r); } } as Record<string, unknown>;
    if (opts.configPath !== false) deps.configPath = e.configPath;
    const def = { ...w.registry["action-audit"]!, credentials: ["fake-token"] };
    await runStandingAgent(deps as never, def, (await readAgentState(w.paths, "action-audit"))!);
    return { w, e, errors };
  }
  it("holds items 1 to 4 of AC-3 for the standing run", async () => {
    const { w, e } = await standingRun();
    const runDir = join(w.paths.runs, readdirSync(w.paths.runs).find((d) => d.includes("action-audit"))!);
    const text = readFileSync(join(runDir, "bin", "fakecmd"), "utf8");
    expect(statSync(join(runDir, "bin", "fakecmd")).mode & 0o111).not.toBe(0);
    expect(text).toContain(`--config '${e.configPath}'`);
    expect(text).toContain(`--catalogue '${cataloguePath}'`);
    const probe = probeOf(e.probeFile);
    expect(probe.path.startsWith(`${join(runDir, "bin")}:${binDir}:`)).toBe(true);
    expect(probe.wrapped).toBe("FAKE_SECRET=set");
    expect(probe.own_secret).toBe("unset");
    for (const f of [...walk(runDir), ...walk(w.paths.root)]) expect(readFileSync(f, "utf8")).not.toContain(SECRET);
  }, 60000);
  it("logs one standing-error naming the credential and configPath, and makes no run directory, when configPath is missing (AC-5)", async () => {
    const { w, e, errors } = await standingRun({ configPath: false });
    const errs = errors.filter((r) => r.kind === "standing-error");
    expect(errs).toHaveLength(1);
    expect(String(errs[0]!.error)).toMatch(/fake-token.*configPath/);
    expect(readdirSync(w.paths.runs).filter((d) => d.includes("action-audit"))).toEqual([]);
    expect(existsSync(e.probeFile)).toBe(false);
  }, 60000);
});

describe("a chain step without configPath (spec 186 AC-5)", () => {
  it("throws naming the credential and configPath, clears the claim's run_id and spawns nothing", async () => {
    const { t, e, deps, claim } = await chainRun(["fake-token"], { configPath: false });
    await expect(step(deps, claim)).rejects.toThrow(/fake-token.*configPath/);
    expect((await readClaim(t.paths, 7))!.run_id).toBeNull();
    expect(readdirSync(t.paths.runs).filter((d) => d.startsWith("7-implement"))).toEqual([]);
    expect(existsSync(e.probeFile)).toBe(false);
  }, 60000);
});
