import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { defaultConfigPath, loadConfig, repoRoot } from "../src/config.ts";

describe("loadConfig", () => {
  it("reads watched_checks, the empty list when absent, and refuses a non-list or a required name (spec 220 AC-5)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\nrequired_checks: [test]\n";
    writeFileSync(p, base);
    expect(loadConfig(p).watched_checks).toEqual([]);
    writeFileSync(p, base + "watched_checks: [yanked]\n");
    expect(loadConfig(p).watched_checks).toEqual(["yanked"]);
    for (const block of ["watched_checks: yanked", "watched_checks: {a: 1}", "watched_checks: [1]", "watched_checks: [test]"]) {
      writeFileSync(p, base + block + "\n");
      expect(() => loadConfig(p), block).toThrow(/watched_checks/);
    }
  });
  it('defaults Telegram and rejects unknown keys and invalid timeouts',()=>{
    const dir=mkdtempSync(join(tmpdir(),'cfg-'));const p=join(dir,'s.yaml');const base='repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n';
    writeFileSync(p,base);expect(loadConfig(p).telegram?.long_poll_timeout_s).toBe(50);expect(loadConfig(p).telegram?.credentials_path).not.toContain('~');
    for(const block of ['telegram: {extra: 1}','telegram: {long_poll_timeout_s: 0}','telegram: {long_poll_timeout_s: nope}','telegram: []']){writeFileSync(p,base+block);expect(()=>loadConfig(p)).toThrow(/telegram/);}
  });
  it("reads reflection_max_issues with a default of 8 and rejects 0 (spec 028 AC-7)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).reflection_max_issues).toBe(8);
    writeFileSync(p, base + "reflection_max_issues: 0\n");
    expect(() => loadConfig(p)).toThrow(/reflection_max_issues/);
  });
  it("reads reflection_ranking with defaults and refuses bad values (spec 240 AC-2)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    const all = ["bottleneck", "charter", "automate_contact", "metric_change", "agent_change", "other"];
    const defaults = {
      hold_days: 7,
      agents: {
        "delivery-reflection": { label: "bottleneck", kinds: ["bottleneck"], max_open: 3 },
        "meta-reflection": { label: "ranked:meta", kinds: all, max_open: 3 },
        "charter-reflection": { label: "ranked:charter", kinds: all, max_open: 3 },
      },
    };
    writeFileSync(p, base);
    expect(loadConfig(p).reflection_ranking).toEqual(defaults);
    writeFileSync(p, base + "reflection_ranking: {}\n");
    expect(loadConfig(p).reflection_ranking).toEqual(defaults);
    writeFileSync(p, base + "reflection_ranking: {hold_days: 3, agents: {a: {label: x, kinds: [other], max_open: 5}, b: {label: y, kinds: [charter]}}}\n");
    expect(loadConfig(p).reflection_ranking).toEqual({ hold_days: 3, agents: { a: { label: "x", kinds: ["other"], max_open: 5 }, b: { label: "y", kinds: ["charter"], max_open: 3 } } });
    const refuse = (yaml: string, re: RegExp) => { writeFileSync(p, base + yaml); expect(() => loadConfig(p), yaml).toThrow(re); };
    for (const bad of ["-1", "1.5", "nope"]) refuse(`reflection_ranking: {hold_days: ${bad}}\n`, /reflection_ranking\.hold_days/);
    for (const bad of ["-1", "1.5", "nope"]) refuse(`reflection_ranking: {agents: {a: {label: x, kinds: [other], max_open: ${bad}}}}\n`, /reflection_ranking\.agents\.a\.max_open/);
    refuse("reflection_ranking: {agents: {a: {kinds: [other]}}}\n", /agents\.a\.label/);
    refuse("reflection_ranking: {agents: {a: {label: '', kinds: [other]}}}\n", /agents\.a\.label/);
    for (const bad of ["[]", "[nope]", "other", "[1]"]) refuse(`reflection_ranking: {agents: {a: {label: x, kinds: ${bad}}}}\n`, /agents\.a\.kinds/);
    refuse("reflection_ranking: {agents: {a: {label: x, kinds: [other]}, b: {label: x, kinds: [other]}}}\n", /agents\.b\.label/);
    refuse("reflection_ranking: {agents: {a: {label: priority, kinds: [other]}}}\n", /agents\.a\.label/);
    refuse("labels: {stops_pipeline: halt}\nreflection_ranking: {agents: {a: {label: halt, kinds: [other]}}}\n", /agents\.a\.label/);
    refuse("reflection_bottleneck: {max_open: 3}\n", /reflection_ranking replaces/);
    refuse("labels: {bottleneck: bottleneck}\n", /reflection_ranking replaces/);
    expect(loadConfig(defaultConfigPath).reflection_ranking).toEqual(defaults);
  });
  it("reads the aws block with defaults and rejects bad ones (spec 022 AC-1)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).aws).toBeUndefined();
    writeFileSync(p, base + "aws: {account_id: '123456789012'}\n");
    expect(loadConfig(p).aws).toEqual({ profile: "panelator-delivery", account_id: "123456789012", region: "us-east-2", pull_interval_h: 24 });
    for (const block of ["aws: {}", "aws: {account_id: '1234'}", "aws: {account_id: '123456789012', extra: 1}", "aws: {account_id: '123456789012', pull_interval_h: 5}", "aws: []"]) {
      writeFileSync(p, base + block + "\n");
      expect(() => loadConfig(p), block).toThrow(/aws/);
    }
  });
  it("reads the hardware_reminders block with defaults and rejects bad ones (spec 428 AC-15)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).hardware_reminders).toBeUndefined();
    expect("hardware_reminders" in loadConfig(p)).toBe(false);
    writeFileSync(p, base + "hardware_reminders: {register_dir: /srv/reg}\n");
    expect(loadConfig(p).hardware_reminders).toEqual({ register_dir: "/srv/reg", zone: "UTC", hour: 9 });
    writeFileSync(p, base + "hardware_reminders: {register_dir: ~/reg, zone: Europe/Berlin, hour: 0}\n");
    expect(loadConfig(p).hardware_reminders).toEqual({ register_dir: join(homedir(), "reg"), zone: "Europe/Berlin", hour: 0 });
    for (const block of [
      "hardware_reminders: []", "hardware_reminders: x", "hardware_reminders: {}", "hardware_reminders: {register_dir: ''}", "hardware_reminders: {register_dir: 5}",
      "hardware_reminders: {register_dir: /a, extra: 1}", "hardware_reminders: {register_dir: /a, zone: Nowhere/Secret}", "hardware_reminders: {register_dir: /a, zone: 5}",
      "hardware_reminders: {register_dir: /a, hour: 24}", "hardware_reminders: {register_dir: /a, hour: -1}", "hardware_reminders: {register_dir: /a, hour: 9.5}", "hardware_reminders: {register_dir: /a, hour: '9'}",
    ]) {
      writeFileSync(p, base + block + "\n");
      let msg = "";
      try {
        loadConfig(p);
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg, block).toMatch(/hardware_reminders/);
      expect(msg, block).not.toMatch(/Secret|\/a\b|24|9\.5/);
    }
  });
  it("holds the committed hardware_reminders block (spec 428 AC-15)", () => {
    expect(loadConfig(defaultConfigPath).hardware_reminders).toEqual({ register_dir: join(homedir(), ".local/share/panelator-hardware"), zone: "UTC", hour: 9 });
  });
  it("reads the console block with defaults and rejects bad ones (spec 051 AC-1)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).console).toBeUndefined();
    writeFileSync(p, base + "console: {url: 'https://x.example/', github_client_id: abc}\n");
    const c = loadConfig(p).console!;
    expect(c).toMatchObject({ url: "https://x.example", github_client_id: "abc", push_min_s: 30, long_poll_s: 25 });
    expect(c.credentials_path.endsWith("/.config/panelator/console.json")).toBe(true);
    for (const block of ["console: {}", "console: {url: u, extra: 1}", "console: {url: u, push_min_s: 4}", "console: {url: u, long_poll_s: 0}", "console: {url: u, long_poll_s: 29}", "console: []"]) {
      writeFileSync(p, base + block + "\n");
      expect(() => loadConfig(p), block).toThrow(/console/);
    }
  });
  it("reads the hardware block and refuses bad ones (spec 426 AC-13)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).hardware).toBeUndefined();
    writeFileSync(p, base + "hardware: {rig_host: true}\n");
    expect(loadConfig(p).hardware).toEqual({ rig_host: true });
    for (const block of ["hardware: []", "hardware: 3", "hardware: {other: true}", "hardware: {rig_host: 'yes'}", "hardware: {rig_host: 1}"]) {
      writeFileSync(p, base + block + "\n");
      expect(() => loadConfig(p), block).toThrow(/hardware/);
    }
    expect(loadConfig(defaultConfigPath).hardware?.rig_host).toBe(true);
  });
  it("reads the firmware block with defaults, off when absent, and rejects bad ones (spec 070 AC-1)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).firmware).toBeUndefined();
    expect(loadConfig(p).bounds.board_bricks).toBe(2);
    expect(loadConfig(p).bounds.rig_reruns).toBe(3);
    writeFileSync(p, base + "bounds: {rig_reruns: 5}\n");
    expect(loadConfig(p).bounds.rig_reruns).toBe(5);
    for (const bad of ["0", "1.5", "'3'"]) {
      writeFileSync(p, base + `bounds: {rig_reruns: ${bad}}\n`);
      expect(() => loadConfig(p), bad).toThrow(/rig_reruns/);
    }
    writeFileSync(p, base);
    writeFileSync(p, base + "firmware: {}\n");
    expect(loadConfig(p).firmware).toEqual({ paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" });
    for (const block of ["firmware: {extra: 1}", "firmware: {paths: []}", "firmware: {hil_check: ''}", "firmware: {hil_workflow: ''}", "firmware: {release_tag_prefix: ''}", "firmware: []", "bounds: {board_bricks: 0}"]) {
      writeFileSync(p, base + block + "\n");
      expect(() => loadConfig(p), block).toThrow(/firmware|board_bricks/);
    }
    expect(loadConfig(defaultConfigPath).firmware?.hil_check).toBe("hil");
    expect(loadConfig(defaultConfigPath).bounds.rig_reruns).toBe(3);
  });
  it("loads the committed agents/scheduler.yaml with defaults", () => {
    const c = loadConfig(defaultConfigPath);
    expect(c.repo).toBe("adam26davidson/panelator");
    expect(c.slots).toBe(1);
    expect(c.poll_interval_s).toBe(45);
    expect(c.liveness_hours).toBe(2);
    expect(c.state_dir.startsWith("/")).toBe(true);
    expect(c.required_checks).toEqual(["test"]);
    expect(c.watched_checks).toEqual(["yanked"]);
    expect(c.rescue_model).toBe("claude-fable-5-2");
    expect(c.labels.stops_pipeline).toBe("stops-pipeline");
    // Spec 129 AC-7: the console block, the rest at its defaults.
    expect(c.console).toMatchObject({ url: "https://d23ypwyb4ornjx.cloudfront.net", github_client_id: "Ov23liJmgHXwCbEffisp", push_min_s: 30, long_poll_s: 25 });
  });
  it("defaults labels.stops_pipeline when absent and reads it when set (spec 063 AC-4)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).labels.stops_pipeline).toBe("stops-pipeline");
    writeFileSync(p, base + "labels: {stops_pipeline: halts}\n");
    expect(loadConfig(p).labels.stops_pipeline).toBe("halts");
  });
  it("reads bounds.design_revisions, default 2, a positive integer (spec 029 AC-4)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    expect(loadConfig(defaultConfigPath).bounds.design_revisions).toBe(2);
    writeFileSync(p, base);
    expect(loadConfig(p).bounds.design_revisions).toBe(2);
    writeFileSync(p, base + "bounds: {design_revisions: 5}\n");
    expect(loadConfig(p).bounds.design_revisions).toBe(5);
    for (const bad of ["0", "1.5", "nope", "-1"]) {
      writeFileSync(p, base + `bounds: {design_revisions: ${bad}}\n`);
      expect(() => loadConfig(p), bad).toThrow(/design_revisions/);
    }
  });
  it("defaults rescue_model when the key is absent", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    writeFileSync(p, "repo: a/b\nmaintainer: a\napp: {id: 1, installation_id: 1, private_key_path: /k, bot_login: \"x[bot]\"}\n");
    expect(loadConfig(p).rescue_model).toBe("claude-fable-5-2");
  });
  it("rejects slots below 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    writeFileSync(p, "repo: a/b\nmaintainer: a\napp: {id: 1, installation_id: 1, private_key_path: /k, bot_login: \"x[bot]\"}\nslots: 0\n");
    expect(() => loadConfig(p)).toThrow(/slots/);
  });
  it("expands ~ in paths", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    writeFileSync(p, "repo: a/b\nmaintainer: a\napp: {id: 1, installation_id: 1, private_key_path: ~/k.pem, bot_login: \"x[bot]\"}\nstate_dir: ~/st\n");
    const c = loadConfig(p);
    expect(c.state_dir).not.toContain("~");
    expect(c.app.private_key_path).not.toContain("~");
  });
  it("reads notify_repeat_hours with a default of 24 and leaves notify_rate_limit_hours at 4 (spec 102 AC-5)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    const base = "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n";
    writeFileSync(p, base);
    expect(loadConfig(p).notify_repeat_hours).toBe(24);
    expect(loadConfig(p).notify_rate_limit_hours).toBe(4);
    writeFileSync(p, base + "notify_repeat_hours: 12\n");
    expect(loadConfig(p).notify_repeat_hours).toBe(12);
    expect(loadConfig(p).notify_rate_limit_hours).toBe(4);
  });
});

// Spec 291 AC-2: firmware.paths equals the HIL workflow's path filter.
export function compareHilPaths(configPaths: string[], workflow: unknown): string[] {
  const out: string[] = [];
  const on = (workflow as { on?: Record<string, unknown> } | null)?.on;
  const cfg = new Set(configPaths);
  for (const trig of ["pull_request", "push"]) {
    const t = on?.[trig] as { paths?: unknown } | null | undefined;
    if (t === undefined || t === null || typeof t !== "object") { out.push(`the workflow has no ${trig} trigger`); continue; }
    if (!Array.isArray(t.paths)) { out.push(`the workflow's on.${trig} has no paths list`); continue; }
    const wf = new Set(t.paths as string[]);
    for (const g of wf) if (!cfg.has(g)) out.push(`${g} is missing from firmware.paths of agents/scheduler.yaml (in on.${trig}.paths)`);
    for (const g of cfg) if (!wf.has(g)) out.push(`${g} is missing from the workflow's on.${trig}.paths (in firmware.paths)`);
  }
  return out;
}

describe("firmware.paths equals the HIL workflow's filter (spec 291 AC-2)", () => {
  const wfOf = (pr?: string[], push?: string[]) => ({
    on: { ...(pr ? { pull_request: { paths: pr } } : {}), ...(push ? { push: { paths: push } } : {}) },
  });
  const wfFile = (name: string) => parse(readFileSync(join(repoRoot, ".github", "workflows", name), "utf8"));
  it("holds for the files on disk", () => {
    const fw = loadConfig(defaultConfigPath).firmware!;
    expect(compareHilPaths(fw.paths, wfFile(fw.hil_workflow))).toEqual([]);
  });
  it("names the glob and the list that lacks it", () => {
    expect(compareHilPaths(["a/**"], wfOf(["a/**", "b/**"], ["a/**"]))).toEqual([
      "b/** is missing from firmware.paths of agents/scheduler.yaml (in on.pull_request.paths)",
    ]);
    expect(compareHilPaths(["a/**", "c/**"], wfOf(["a/**"], ["a/**", "c/**"]))).toEqual([
      "c/** is missing from the workflow's on.pull_request.paths (in firmware.paths)",
    ]);
  });
  it("ignores order and duplicates", () => {
    expect(compareHilPaths(["a", "b"], wfOf(["b", "a", "a"], ["a", "b"]))).toEqual([]);
  });
  it("fails without a trigger or without paths", () => {
    expect(compareHilPaths(["a"], wfOf(undefined, ["a"]))).toHaveLength(1);
    expect(compareHilPaths(["a"], wfOf(["a"]))).toHaveLength(1);
    expect(compareHilPaths(["a"], { on: { pull_request: {}, push: { paths: ["a"] } } })).toHaveLength(1);
    expect(compareHilPaths(["a"], wfOf(["a"], ["a", "b"]))).toHaveLength(1);
  });
  it("compares the loader's default when the block has no paths", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const p = join(dir, "s.yaml");
    writeFileSync(p, "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\nfirmware: {}\n");
    const fw = loadConfig(p).firmware!;
    const msgs = compareHilPaths(fw.paths, wfFile("hil.yml")).join("\n");
    for (const g of ["tools/hil/src/**", ".github/workflows/hil.yml", "backend/crates/relay/**", "backend/Cargo.lock"]) expect(msgs).toContain(g);
  });
});

describe("spec 550 AC-1: private_lane", () => {
  const load = (extra: string) => {
    const p = join(mkdtempSync(join(tmpdir(), "cfg-")), "s.yaml");
    writeFileSync(p, "repo: a/b\nmaintainer: a\napp: {bot_login: bot}\n" + extra);
    return loadConfig(p);
  };
  it("is undefined without the block, takes the defaults and the overrides", () => {
    expect(load("").private_lane).toBeUndefined();
    expect(load("private_lane: { repo: a/c }\n").private_lane).toEqual({ repo: "a/c", actions_minutes: 2000, usd_per_minute: 0.008, funds_request_usd: 25 });
    expect(load("private_lane: { repo: a/c, actions_minutes: 3000, usd_per_minute: 0.01, funds_request_usd: 10 }\n").private_lane).toEqual({ repo: "a/c", actions_minutes: 3000, usd_per_minute: 0.01, funds_request_usd: 10 });
  });
  it("throws for a repo that is not owner/name, not the maintainer's, or the public one in any case", () => {
    expect(() => load("private_lane: { repo: c }\n")).toThrow();
    expect(() => load("private_lane: { repo: x/c }\n")).toThrow();
    expect(() => load("private_lane: { repo: a/B }\n")).toThrow();
  });
  it("the committed configuration sets the repository alone", () => {
    const raw = parse(readFileSync(defaultConfigPath, "utf8")) as { private_lane: unknown };
    expect(raw.private_lane).toEqual({ repo: "adam26davidson/panelator-security" });
  });
});
