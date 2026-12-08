import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { checkCredentialNames } from "../src/credentials/catalogue.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { agentsDir, repoRoot } from "../src/config.ts";
import { isSensitive } from "../src/gates/index.ts";
import { criteriaCitation, implementationProfiles, listProfiles, readSensitiveGlobs, resolveProfile } from "../src/profiles/resolve.ts";

describe("profiles", () => {
  it("lists the committed v0 profiles", () => {
    expect(listProfiles(agentsDir)).toEqual(["backend", "design", "firmware", "security", "spec", "web-ui", "widget"]);
  });
  it("lists backend, firmware, web-ui and widget as implementation profiles (spec 077 AC-4, spec 109 AC-4)", () => {
    expect(implementationProfiles(agentsDir)).toEqual(["backend", "firmware", "web-ui", "widget"]);
  });
  it("resolves backend with its skills dir, instructions and tools", () => {
    const p = resolveProfile(agentsDir, "backend");
    expect(p.skillsDir.endsWith("agents/profiles/backend/skills")).toBe(true);
    expect(p.instructions.length).toBeGreaterThan(10);
    expect(p.tools).toContain("Bash");
  });
  it("resolves web-ui with the UI review criteria (spec 098 AC-3)", () => {
    const p = resolveProfile(agentsDir, "web-ui");
    expect(p.tools).toEqual(resolveProfile(agentsDir, "backend").tools);
    expect(p.credentials).toEqual([]);
    for (const s of ["390x844", "820x1180", "1440x900", "44 CSS pixels", "14 CSS pixels", "WCAG AA", "tokens.html", "flow.md", "catalog:"]) {
      expect(p.reviewCriteria).toContain(s);
    }
    for (const s of ["design/", "flow.md", "catalog:", "pnpm test"]) {
      expect(p.instructions).toContain(s);
    }
  });
  it("resolves firmware with the firmware review criteria (spec 109 AC-3)", () => {
    const p = resolveProfile(agentsDir, "firmware");
    expect(p.tools).toEqual(resolveProfile(agentsDir, "backend").tools);
    expect(p.credentials).toEqual([]);
    for (const s of ["firmware/scripts/build.sh", "firmware/idf-image.txt", "firmware/test/host/", "esp_err_t", "eFuse", "USB-safe brightness", "hil.yml", "declined_to_judge"]) {
      expect(p.reviewCriteria).toContain(s);
    }
    for (const s of ["firmware/scripts/build.sh", "firmware/scripts/check-host.sh", "hil", "eFuse", "pnpm test"]) {
      expect(p.instructions).toContain(s);
    }
  });
  it("resolves widget with the widget review criteria (spec 109 AC-3)", () => {
    const p = resolveProfile(agentsDir, "widget");
    expect(p.tools).toEqual(resolveProfile(agentsDir, "backend").tools);
    expect(p.credentials).toEqual([]);
    for (const s of ["docs/widget-abi.md", "sdk/conformance/golden/", "frames.json", "PANELATOR_BLESS", "no_std", "SAFETY:", "deny.toml", "OSI-approved", "declined_to_judge"]) {
      expect(p.reviewCriteria).toContain(s);
    }
    for (const s of ["docs/widget-abi.md", "rust-toolchain.toml", "sdk/rust/check.sh", "PANELATOR_BLESS=1", "pnpm test"]) {
      expect(p.instructions).toContain(s);
    }
  });
  it("rejects credential_hook and a name outside the catalogue (spec 099 AC-1)", () => {
    const root = mkdtempSync(join(tmpdir(), "prof-"));
    mkdirSync(join(root, "profiles", "x"), { recursive: true });
    writeFileSync(join(root, "profiles", "x", "profile.yaml"), "name: x\ntools: [Read]\ncredential_hook: null\n");
    expect(() => resolveProfile(root, "x")).toThrow(/credential_hook/);
    expect(() => checkCredentialNames({}, { profiles: { x: ["nope"] }, agents: {} })).toThrow(/profile x.*nope/);
    expect(() => checkCredentialNames({}, { profiles: {}, agents: { a: ["nope"] } })).toThrow(/agent a.*nope/);
    for (const n of listProfiles(agentsDir)) expect(resolveProfile(agentsDir, n).credentials).toEqual([]);
  });
  it("puts the criteria path and citation form before each criteria file's text (spec 176 AC-1)", () => {
    const withCriteria: string[] = [];
    for (const name of listProfiles(agentsDir)) {
      const dir = join(agentsDir, "profiles", name);
      const file = (parse(readFileSync(join(dir, "profile.yaml"), "utf8")) as { review_criteria?: unknown }).review_criteria;
      const got = resolveProfile(agentsDir, name).reviewCriteria;
      if (typeof file !== "string") {
        expect(got, name).toBeUndefined();
        continue;
      }
      withCriteria.push(name);
      const path = `agents/profiles/${name}/${file}`;
      const paragraph = `Review criteria: \`${path}\`. A finding that rests on one of the numbered criteria below cites it as \`rule:${path} criterion N\`, with N its number (for example \`rule:${path} criterion 2\`); a bare \`criterion N\` does not validate.`;
      expect(criteriaCitation(name, file), name).toBe(paragraph);
      expect(got, name).toBe(`${paragraph}\n\n${readFileSync(join(dir, file), "utf8")}`);
    }
    expect(withCriteria).toEqual(["design", "firmware", "security", "spec", "web-ui", "widget"]);
    expect(resolveProfile(agentsDir, "spec").reviewCriteria).toContain("rule:agents/profiles/spec/review-criteria.md criterion N");
    expect(resolveProfile(agentsDir, "backend").reviewCriteria).toBeUndefined();
  });
  it("names the repository path in the citation whatever agentsDir is (spec 176 AC-1)", () => {
    const root = mkdtempSync(join(tmpdir(), "prof-"));
    mkdirSync(join(root, "profiles", "x"), { recursive: true });
    writeFileSync(join(root, "profiles", "x", "profile.yaml"), "name: x\ntools: [Read]\ncredentials: []\nreview_criteria: c.md\n");
    writeFileSync(join(root, "profiles", "x", "c.md"), "1. one\n");
    expect(resolveProfile(root, "x").reviewCriteria).toBe(`${criteriaCitation("x", "c.md")}\n\n1. one\n`);
    expect(resolveProfile(root, "x").reviewCriteria).not.toContain(root);
  });
  it("resolves security with review criteria", () => {
    const p = resolveProfile(agentsDir, "security");
    expect(p.reviewCriteria).toMatch(/sensitive/i);
  });
  it("resolves spec with its review criteria (AC-21)", () => {
    const p = resolveProfile(agentsDir, "spec");
    expect(p.reviewCriteria?.length).toBeGreaterThan(0);
    expect(p.reviewCriteria).toMatch(/maintainer answer, question #/);
  });
  it("resolves design with the visual review criteria (spec 029 AC-3)", () => {
    const p = resolveProfile(agentsDir, "design");
    const c = p.reviewCriteria ?? "";
    for (const need of ["390x844", "820x1180", "1440x900", "44 CSS pixels", "14 CSS pixels", "WCAG AA", "direction A", "panelator-render"]) expect(c).toContain(need);
    expect(p.instructions).toContain("pnpm -F @panelator/design-stage render");
    expect(p.instructions).toContain("specs/NNN-<slug>/design/");
  });
  it("gives every profile a committed skills directory, so the skills link never dangles (final review T-minor 6)", () => {
    for (const name of listProfiles(agentsDir)) {
      const dir = resolveProfile(agentsDir, name).skillsDir;
      expect(existsSync(dir) && statSync(dir).isDirectory(), name).toBe(true);
      // git keeps no empty directory: the .gitkeep is what makes it committed.
      expect(existsSync(join(dir, ".gitkeep")), name).toBe(true);
    }
  });
  it("no profile tells a stage to run the suite without the shell condition (spec 017 AC-3)", () => {
    for (const name of listProfiles(agentsDir)) {
      const text = resolveProfile(agentsDir, name).instructions.replace(/\s+/g, " ");
      for (const sentence of text.split(/\.(?: |$)/)) {
        if (sentence.includes("pnpm test")) expect(sentence, name).toContain("shell");
      }
    }
  });
  const agentsMdSentences = () =>
    readFileSync(join(repoRoot, "AGENTS.md"), "utf8").replace(/\s+/g, " ").split(/\.(?: |$)/);
  it("AGENTS.md tells only a session with a shell to run the suite (spec 046 AC-2)", () => {
    const instructions = agentsMdSentences().filter((s) => /run `pnpm test`/i.test(s));
    expect(instructions.length).toBeGreaterThanOrEqual(1);
    for (const sentence of instructions) expect(sentence).toContain("shell");
  });
  it("AGENTS.md names every session without a shell (spec 046 AC-3)", () => {
    const sentence = agentsMdSentences().find((s) => s.includes("without a shell"));
    expect(sentence).toBeDefined();
    for (const phrase of ["plan", "review", "question-check", "conversation turn", "standing agent"]) expect(sentence).toContain(phrase);
  });
  it("throws on an unknown profile", () => {
    expect(() => resolveProfile(agentsDir, "nope")).toThrow(/unknown profile/);
  });
  it("reads the sensitive path globs", () => {
    const g = readSensitiveGlobs(agentsDir);
    expect(g).toContain("tools/scheduler/");
    expect(g).toContain("agents/");
    expect(g).toContain(".github/");
  });
});

describe("the charter and the maintainer's recorded decisions are protected (AC-10)", () => {
  const PROTECTED = ["docs/charter.md", "docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md"];
  const criteria = readFileSync(join(agentsDir, "profiles", "security", "review-criteria.md"), "utf8");
  it("lists the charter, both top designs and the design tree as sensitive", () => {
    const g = readSensitiveGlobs(agentsDir);
    for (const p of PROTECTED) expect(g).toContain(p);
    expect(isSensitive(PROTECTED, g)).toEqual(PROTECTED);
  });
  it("makes any charter change a finding whose fix is a revert", () => {
    expect(criteria).toMatch(/docs\/charter\.md/);
    expect(criteria).toMatch(/revert/);
  });
  it("protects recorded decisions except the author's calls, the tracking sections and Children, unless a verified answer is cited", () => {
    for (const p of PROTECTED.slice(1)) expect(criteria).toContain(`\`${p}\``);
    for (const re of [/author's call/, /section 11/, /section 12/, /Children/, /maintainer answer, question #/, /verified/]) expect(criteria).toMatch(re);
  });
  it("holds automation changes to the gates, bounds and label rules of specs 001 and 006, except as a merged spec states", () => {
    expect(criteria).toMatch(/do not weaken a gate, a bound, or a label rule of specs 001 and 006,\s+except as a merged spec states\./);
  });
  it("never lets a merged spec's exception weaken what enforces criteria 6 to 9 without a verified answer (final review C1a)", () => {
    const c5 = criteria.slice(criteria.indexOf("\n5. "), criteria.indexOf("\n6. "));
    expect(c5).toMatch(/That exception never covers what enforces criteria 6 to 9/);
    expect(c5.replace(/\s+/g, " ")).toContain("whatever decides that a sensitive diff gets the security review, that both reviews must approve before a merge, and that a sensitive path must be listed in the spec");
    for (const name of [
      "isSensitive", "pickProfile", "securityPass", "CHARTER_REVERT_LINE", "tools/scheduler/src/gates/spec-scope.ts", "tools/scheduler/src/gates/sensitive.ts",
      "tools/scheduler/src/gates/scope.ts", "tools/scheduler/src/chain/machine.ts", "agents/profiles/security/instructions.md", "agents/sensitive-paths.txt",
    ]) {
      expect(c5).toContain(`\`${name}\``);
    }
    expect(c5).toMatch(/verified\s+maintainer answer/);
  });
  it("makes removing the sensitive entries or weakening these criteria a finding", () => {
    expect(criteria).toMatch(/^\d+\. .*`agents\/sensitive-paths\.txt`.*finding/m);
  });
  it("protects specs 001 and 006 and the enforcing code under criterion 9 (final review C1b)", () => {
    const c9 = criteria.slice(criteria.indexOf("\n9. "));
    for (const p of ["specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md"]) expect(c9).toContain(`\`${p}\``);
    expect(c9.replace(/\s+/g, " ")).toContain("whatever decides that a sensitive diff gets the security review, that both reviews must approve, and that a sensitive path must be listed in the spec");
    const g = readSensitiveGlobs(agentsDir);
    expect(isSensitive(["specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md", "specs/002-x/spec.md"], g)).toEqual(["specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md"]);
  });
  it("makes the repository's test wiring sensitive, so the recorded chain tests cannot be dropped unreviewed (final review C11)", () => {
    const g = readSensitiveGlobs(agentsDir);
    const wiring = ["AGENTS.md", "package.json", "pnpm-workspace.yaml", "vitest.config.ts", "tools/scheduler/vitest.config.mts"];
    expect(isSensitive(wiring, g)).toEqual(wiring);
    expect(isSensitive(["web/package.json", "docs/AGENTS.md.bak"], g)).toEqual([]);
  });
  it("has the spec review refuse a spec that plans to change the charter, a protected decision or their enforcement (final review C1c)", () => {
    const spec = resolveProfile(agentsDir, "spec").reviewCriteria!;
    expect(spec).toMatch(/plans no change to `docs\/charter\.md`, to a protected maintainer decision without a\s+verified maintainer answer, or to how either is enforced/);
    expect(spec.replace(/\s+/g, " ")).toContain("whatever decides that a sensitive diff gets the security review, that both reviews must approve, and that a sensitive path must be listed in the spec");
  });
  it("sends a finding back to the fix loop rather than to the maintainer", () => {
    const p = resolveProfile(agentsDir, "security");
    expect(p.instructions).not.toMatch(/until the maintainer looks/);
    expect(p.instructions).toMatch(/fix loop/);
  });
});
