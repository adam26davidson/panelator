import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const NEEDLE = ["tools", "recovery", "src"].join("/");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    if (n === "node_modules") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

describe("spec 431 AC-17: nothing calls the inventory", () => {
  it("is named in no file of the scheduler's sources, the HIL harness's sources, agents/ or the workflows", () => {
    const dirs = ["tools/scheduler/src", "tools/hil/src", "agents", ".github/workflows"];
    let seen = 0;
    for (const d of dirs) for (const f of files(join(repo, d))) {
      seen++;
      expect(readFileSync(f, "utf8").includes(NEEDLE), f).toBe(false);
    }
    expect(seen).toBeGreaterThan(20);
  });
  it("has a README entry with the command and the three statements", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    expect(at).toBeGreaterThan(0);
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    expect(entry).toContain("node tools/recovery/src/inventory.ts --root <kind>=<path>");
    expect(entry).toContain("reads directory listings and file metadata only");
    expect(entry).toContain("holds no file name, path or content");
    expect(entry).toMatch(/maintainer's separately authorized act \(design `data-protection-and-recovery`, section 2\), which no stage performs/);
  });
  it("has the headroom command in the README entry, before the sentence on CI's typecheck (spec 441 AC-15)", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const cmd = "node tools/recovery/src/headroom.ts --source <path> [--source …] --staging <path> --inventory <file> [--previous-inventory <file>] [--previous <file>] [--window-s <n>] [--max-scratch-bytes <n>] [--max-scratch-inodes <n>] [--host-label <label>]";
    expect(entry).toContain(cmd);
    expect(entry).toContain("deletes, writes and creates nothing");
    expect(entry).toContain("which no stage performs");
    expect(entry.indexOf(cmd)).toBeLessThan(entry.indexOf("CI's `node-e2e` job runs"));
  });
  it("has the plan command in the README entry, before the sentence on CI's typecheck (spec 442 AC-11)", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const cmd = "node tools/recovery/src/plan.ts --inventory <file> --root <kind>=<path>";
    expect(entry).toContain(cmd);
    expect(entry).toContain("the plan is private");
    expect(entry).toContain("a plan authorizes no copy");
    expect(entry).toContain("tools/recovery/policy.yaml");
    expect(entry.indexOf(cmd)).toBeLessThan(entry.indexOf("CI's `node-e2e` job runs"));
  });
  it("has the custody command in the README entry, before the sentence on CI's typecheck (spec 447 AC-12)", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const cmd = "node tools/recovery/src/custody.ts [--custody <file>] [--catalog <file>] [--emit summary|checklist]";
    expect(entry).toContain(cmd);
    expect(entry).toContain("records no arrangement");
    expect(entry).toContain("holds no key");
    expect(entry.indexOf(cmd)).toBeLessThan(entry.indexOf("CI's `node-e2e` job runs"));
  });
});

describe("spec 456 AC-18: the entry names the plan command and what it does not do", () => {
  it("has the command and the four phrases in the README entry, before the sentence on CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const cmd = "node tools/recovery/src/s3-plan.ts --emit <estimate|options|checklist> [--inputs <file>] [--prices <file>] [--options <file>] [--now <time>]";
    const ci = entry.indexOf("CI's `node-e2e` job runs");
    expect(ci).toBeGreaterThan(0);
    for (const phrase of [cmd, "is applied by nothing in the repository", "a simulated bucket", "reserves no spend and changes no cap", "authorizes nothing"]) {
      expect(entry, phrase).toContain(phrase);
      expect(entry.indexOf(phrase), phrase).toBeLessThan(ci);
    }
    expect(entry).toContain("tools/recovery/infra/");
  });
});

describe("spec 449 AC-21: nothing calls the engine, and the entry says what it is", () => {
  it("has the three phrases in the README entry, before the sentence on CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const ci = entry.indexOf("CI's `node-e2e` job runs");
    for (const phrase of ["has no command", "the only key runner is test-only", "restic 0.20.0"]) {
      expect(entry, phrase).toContain(phrase);
      expect(entry.indexOf(phrase), phrase).toBeLessThan(ci);
    }
    expect(entry).toContain("fetched by checksum for the tests alone");
    expect(entry).toContain("a plan and an allow list together name what a capture copies".replace("a plan", "A plan"));
    expect(entry).toContain("removes no recovery point");
    expect(entry).toContain("tools/recovery/examples/");
  });
  it("is imported by no source file of the package that this spec did not add", () => {
    const src = join(repo, "tools/recovery/src");
    const before = ["catalog.ts", "custody-register.ts", "custody.ts", "governance.ts", "headroom-assess.ts", "headroom.ts", "inventory.ts", "key-binding.ts", "plan-build.ts", "plan.ts", "policy.ts", "report.ts", "roots.ts", "s3-cost.ts", "s3-mirror.ts", "s3-options.ts", "s3-plan.ts", "s3-versions.ts", "scan.ts"];
    const added = readdirSync(src).filter((f) => !before.includes(f)).map((f) => f.replace(/\.ts$/, ""));
    expect(added.length).toBeGreaterThan(8);
    for (const f of before) {
      const text = readFileSync(join(src, f), "utf8");
      for (const a of added) expect(new RegExp(`from\\s+["']\\./${a}(\\.ts)?["']`).test(text), `${f} imports ${a}`).toBe(false);
    }
  });
});

describe("spec 457 AC-15: the entry says what the checkpoint, the method, the hold and the reconciliation are", () => {
  it("holds the three phrases, each before the sentence on CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const ci = entry.indexOf("CI's `node-e2e` job runs");
    expect(ci).toBeGreaterThan(0);
    for (const phrase of ["is called by nothing", "is held until an operator removes", "releases nothing"]) {
      const i = entry.indexOf(phrase, entry.indexOf("spec 457"));
      expect(i, phrase).toBeGreaterThan(0);
      expect(i, phrase).toBeLessThan(ci);
    }
    expect(entry).toContain("copies from such an export and never from the live files");
  });
});

describe("spec 458 AC-22: inactive archive and export", () => {
  it("puts the four required phrases before CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    for (const phrase of ["the only git runner and the only hosting transport are test-only", "only the refs an allow list names", "can express no write", "a partial export is never staged"]) {
      expect(entry).toContain(phrase);
      expect(entry.indexOf(phrase)).toBeLessThan(entry.indexOf("CI's `node-e2e` job runs"));
    }
  });
});

describe("spec 465 AC-21: nothing calls the drill, and the entry says what it is", () => {
  const src = join(repo, "tools/recovery/src");
  const DRILL = ["drill.ts", "drill-checks.ts", "drill-record.ts", "drill-readiness.ts"];
  it("is imported by no file of src/ other than the four drill files and health.ts, which may name the record and the readiness only (spec 472 AC-17)", () => {
    for (const n of readdirSync(src).filter((x) => x.endsWith(".ts") && !DRILL.includes(x))) {
      const text = readFileSync(join(src, n), "utf8");
      for (const d of DRILL) {
        const allowed = (n === "health.ts" && (d === "drill-record.ts" || d === "drill-readiness.ts")) || (n === "console-summary.ts" && d === "drill-record.ts");
        expect(text.includes(`./${d}`), `${n} imports ${d}`).toBe(allowed);
      }
    }
    expect(readFileSync(join(src, "health.ts"), "utf8")).toContain("./drill-readiness.ts");
    expect(readFileSync(join(src, "console-summary.ts"), "utf8")).toContain("./drill-record.ts");
  });
  it("has the three phrases in the README entry, before the sentence on CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("CI's `node-e2e` job runs `pnpm -F @panelator/recovery typecheck`");
    expect(at).toBeGreaterThan(0);
    for (const phrase of ["is a library that nothing runs", "it restores a recovery point into an empty work directory", "a synthetic drill is never a verification", "no drill is scheduled"]) {
      const i = text.toLowerCase().lastIndexOf(phrase, at);
      expect(i, phrase).toBeGreaterThan(text.indexOf("spec 465") - 1);
      expect(i, phrase).toBeLessThan(at);
    }
  });
  it("is named by no test file of this spec that imports a network module", () => {
    const mine = readdirSync(join(repo, "tools/recovery/test")).filter((n) => /^drill-.*\.ts$/.test(n));
    expect(mine.length).toBeGreaterThanOrEqual(8);
    for (const n of mine) {
      const text = readFileSync(join(repo, "tools/recovery/test", n), "utf8");
      expect(/from "node:(net|http|https|http2|dns|dgram|tls)"|from "(undici|octokit|node-fetch)"/.test(text), n).toBe(false);
      expect(/\bfetch\(/.test(text), n).toBe(false);
    }
  });
});

describe("spec 472 AC-16: no real message, no store, no caller", () => {
  const src = join(repo, "tools/recovery/src");
  const NET = /from "node:(net|http|https|http2|dns|dgram|tls)"|from "(undici|octokit|node-fetch)"/;
  it("has no network module and no fetch in the test files of this spec", () => {
    const mine = readdirSync(join(repo, "tools/recovery/test")).filter((n) => /^health-.*\.ts$/.test(n));
    expect(mine.length).toBeGreaterThanOrEqual(5);
    for (const n of mine) {
      const text = readFileSync(join(repo, "tools/recovery/test", n), "utf8");
      expect(NET.test(text), n).toBe(false);
      expect(/\bfetch\(/.test(text), n).toBe(false);
    }
  });
  it("has no network module in src/, and no file but the two new ones names either of them", () => {
    for (const n of readdirSync(src).filter((x) => x.endsWith(".ts"))) {
      const text = readFileSync(join(src, n), "utf8");
      expect(NET.test(text), n).toBe(false);
      const own = n === "health.ts" || n === "health-notice.ts";
      // spec 476 AC-21: console-summary.ts alone may import health.ts, and no file but the two health files imports health-notice.ts
      expect(/\.\/health\.ts/.test(text), `${n} imports health.ts`).toBe(own ? /\.\/health\.ts/.test(text) : n === "console-summary.ts");
      if (!own) expect(/\.\/health-notice\.ts/.test(text), `${n} imports health-notice.ts`).toBe(false);
    }
    expect(readFileSync(join(src, "console-summary.ts"), "utf8")).toContain("./health.ts");
    for (const n of ["health.ts", "health-notice.ts"]) {
      const text = readFileSync(join(src, n), "utf8");
      const mods = [...text.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      expect(mods.every((m) => m.startsWith("./")), `${n}: ${mods.join()}`).toBe(true);
      expect(/process\.argv|process\.env|\bfetch\(/.test(text), n).toBe(false);
    }
  });
});

describe("spec 472 AC-18: the entry says what the health model is, and what it cannot report", () => {
  it("has the five phrases after the first spec 472 and before the sentence on CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const from = entry.indexOf("spec 472");
    const ci = entry.indexOf("CI's `node-e2e` job runs `pnpm -F @panelator/recovery typecheck`");
    expect(from).toBeGreaterThan(0);
    expect(ci).toBeGreaterThan(from);
    for (const phrase of ["nothing calls the health model", "no notice is sent", "unknown is not healthy", "a host that is off reports nothing", "no off-host monitor exists"]) {
      const i = entry.indexOf(phrase, from);
      expect(i, phrase).toBeGreaterThan(from);
      expect(i, phrase).toBeLessThan(ci);
    }
  });
});
