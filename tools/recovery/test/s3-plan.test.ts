import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { run, type Env } from "../src/s3-plan.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const GB = 2 ** 30;
const inputs = {
  format: "panelator-recovery-s3-inputs", version: 1, basis: "measured", region: "us-east-2", protection: "versioned", lock_days: null, copy: "none",
  repository_bytes: 10 * GB, objects_now: 1000, added_bytes_per_day: GB, objects_per_run: 5, runs_per_day: 24, spread: { low: 0.5, high: 2 }, horizon_months: 2,
  drills: { sample_per_month: 0, sample_bytes: 0, sample_objects: 0, full_per_year: 0 }, alarms: 0, cap_usd: 100, committed_usd: 0,
};
const files: Record<string, string> = {
  "/in.json": JSON.stringify(inputs), "/in.yaml": stringify({ ...inputs, region: "nowhere" }),
  "/prices": readFileSync(join(pkg, "s3-prices.yaml"), "utf8"), "/options": readFileSync(join(pkg, "s3-options.yaml"), "utf8"), "/bad": ": : [",
};
const env: Env = { read: (p) => { const t = files[p]; if (t === undefined) throw new Error(`secret path ${p}`); return t; }, now: () => new Date("2026-12-26T00:00:00Z"), pricesPath: "/prices", optionsPath: "/options" };
afterEach(() => cleanTemp());

describe("spec 456 AC-17: the command, in process", () => {
  it("prints the estimate as JSON with money rounded up to the cent", () => {
    const r = run(["--emit", "estimate", "--inputs", "/in.json"], env);
    expect(r.status).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.format).toBe("panelator-recovery-s3-estimate");
    for (const m of j.months) for (const x of [m.low, m.expected, m.high, ...m.lines.map((l: any) => l.usd)]) expect(Math.round(x * 100) / 100).toBe(x);
    expect(j.statement.expected_monthly_usd).toBe(j.months.at(-1).high);
  });
  it("exits 0 also when the estimate does not fit", () => {
    const small = { ...inputs, cap_usd: 1 };
    const r = run(["--emit", "estimate", "--inputs", "/s"], { ...env, read: (p) => (p === "/s" ? JSON.stringify(small) : env.read(p)) });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).fits).toBe(false);
  });
  it("uses --now, --prices and --options", () => {
    const r = run(["--emit", "estimate", "--inputs", "/in.json", "--now", "2027-12-01"], env);
    expect(JSON.parse(r.stdout).reasons).toContain("prices-stale");
    const o = run(["--emit", "options", "--options", "/o2"], { ...env, read: (p) => (p === "/o2" ? files["/options"]!.replace("[30, 90, 365]", "[30, 90, 365]") : env.read(p)) });
    expect(o.status).toBe(0);
  });
  it("prints the options", () => {
    const j = JSON.parse(run(["--emit", "options"], env).stdout);
    expect(Object.keys(j)).toEqual(["regions", "protection", "copy", "noncurrent_expiry"]);
  });
  it("prints every checklist item open, and last the line authorizes: nothing", () => {
    const r = run(["--emit", "checklist"], env);
    expect(r.status).toBe(0);
    expect(r.stdout.trimEnd().split("\n").at(-1)).toBe("authorizes: nothing");
    const items = JSON.parse(r.stdout.slice(0, r.stdout.lastIndexOf("authorizes:"))).items;
    expect(items).toHaveLength(14);
    for (const i of items) expect(i.state).toBe("open");
    const again = run(["--emit", "checklist", "--now", "2030-01-01"], { ...env, read: (p) => env.read(p) });
    expect(JSON.parse(again.stdout.slice(0, again.stdout.lastIndexOf("authorizes:"))).items.every((i: any) => i.state === "open")).toBe(true);
  });
  it("exits 2 with codes only for a bad argument, an unreadable file and problems", () => {
    const cases: string[][] = [
      [], ["--emit"], ["--emit", "other"], ["--emit", "estimate"], ["--emit", "estimate", "--inputs", "/in.json", "--extra", "x"], ["--emit", "options", "--emit", "options"],
      ["--emit", "estimate", "--inputs", "/missing"], ["--emit", "estimate", "--inputs", "/in.json", "--prices", "/missing"], ["--emit", "options", "--options", "/missing"],
      ["--emit", "estimate", "--inputs", "/in.yaml"], ["--emit", "estimate", "--inputs", "/bad"], ["--emit", "estimate", "--inputs", "/in.json", "--prices", "/bad"],
      ["--emit", "options", "--options", "/bad"], ["--emit", "checklist", "--now", "tomorrow"],
    ];
    for (const c of cases) {
      const r = run(c, env);
      expect(r.status, c.join(" ")).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stderr).toMatch(/^[a-z0-9-]+(\n[a-z0-9-]+)*\n$/);
      for (const leak of ["/missing", "/in.", "secret", "/bad"]) expect(r.stderr).not.toContain(leak);
    }
    expect(run(["--emit", "estimate", "--inputs", "/in.yaml"], env).stderr).toBe("region-no-prices\n");
  });
});

describe("spec 456 AC-17: the command, as a process", () => {
  const cmd = (args: string[]) => spawnSync(process.execPath, [join(pkg, "src", "s3-plan.ts"), ...args], { encoding: "utf8", timeout: 60_000 });
  it("runs on synthetic files for each emit and each exit status", () => {
    const d = tempDir();
    writeFileSync(join(d, "in.json"), files["/in.json"]!);
    writeFileSync(join(d, "bad.json"), "{}");
    const e = cmd(["--emit", "estimate", "--inputs", join(d, "in.json"), "--now", "2026-12-26"]);
    expect(e.status).toBe(0);
    expect(JSON.parse(e.stdout).months).toHaveLength(2);
    expect(cmd(["--emit", "options"]).status).toBe(0);
    const c = cmd(["--emit", "checklist"]);
    expect(c.status).toBe(0);
    expect(c.stdout.trimEnd().split("\n").at(-1)).toBe("authorizes: nothing");
    const b = cmd(["--emit", "estimate", "--inputs", join(d, "bad.json")]);
    expect(b.status).toBe(2);
    expect(b.stderr).toBe("inputs-keys\n");
    expect(b.stderr).not.toContain(d);
    expect(cmd(["--emit", "estimate", "--inputs", join(d, "none.json")]).status).toBe(2);
    expect(cmd([]).status).toBe(2);
    expect(readdirSync(d).sort()).toEqual(["bad.json", "in.json"]);
  }, 120_000);
});

describe("spec 456 AC-17: what the sources do not import", () => {
  const src = join(pkg, "src");
  const added = ["s3-mirror.ts", "s3-versions.ts", "s3-options.ts", "s3-cost.ts", "s3-plan.ts"];
  it("imports readFileSync from node:fs in s3-plan.ts alone, and no process, file promise or network module anywhere", () => {
    for (const f of added) {
      const t = readFileSync(join(src, f), "utf8");
      const fsImports = [...t.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']node:fs["']/g)].flatMap((m) => m[1]!.split(",").map((s) => s.trim()));
      expect(fsImports, f).toEqual(f === "s3-plan.ts" ? ["readFileSync"] : []);
      expect(/["']node:(child_process|fs\/promises|net|tls|dgram|http|https|http2|worker_threads)["']/.test(t), f).toBe(false);
      expect(t.includes("fetch("), f).toBe(false);
      expect(t.includes("process" + ".env"), f).toBe(false);
      expect(/writeFile|appendFile|mkdirSync|rmSync|unlinkSync/.test(t), f).toBe(false);
    }
  });
  it("keeps the other four free of the process object's arguments", () => {
    for (const f of added.filter((x) => x !== "s3-plan.ts")) expect(readFileSync(join(src, f), "utf8").includes("process.")).toBe(false);
  });
});
