import { checkDesignTree } from "../src/gates/design-tree.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  authorityGate, fixBound, fixLoopGate, MAX_BOARD_WAITS, MAX_CONFLICT_ROUNDS, MAX_FIXES, REPLAN_FIXES, RESCUE_FIXES, SPEC_REVISION_FIXES, isSensitive, latestLabelActor, livenessGate,
  readyGate, scopeGate, specPresentGate, specScopeGate, designScopeGate, uiDesignGate, validatedGate,
} from "../src/gates/index.ts";
import { parseSpec } from "../src/spec/parse.ts";
import type { IssueData, LabelEvent, NonWaitingPlanResult as PlanResult } from "../src/types.ts";

const BOT = "panelator-pipeline[bot]";
const ME = "adam26davidson";
const fx = (n: string) => readFileSync(join(import.meta.dirname, "fixtures", "specs", n), "utf8");

function issue(over: Partial<IssueData> = {}): IssueData {
  return {
    number: 5, title: "t", author: BOT, body: "Spec: specs/010-thing/spec.md", labels: ["validated"],
    labelEvents: [{ label: "validated", actor: BOT, action: "labeled", at: "2026-10-01T00:00:00Z" }],
    createdAt: "2026-10-01T00:00:00Z", ...over,
  };
}
const ev = (label: string, actor: string, action: LabelEvent["action"], at: string): LabelEvent => ({ label, actor, action, at });

describe("latestLabelActor", () => {
  it("returns the actor of the most recent add, ignoring an earlier add that was removed (review focus 3)", () => {
    const events = [ev("validated", ME, "labeled", "1"), ev("validated", ME, "unlabeled", "2"), ev("validated", BOT, "labeled", "3")];
    expect(latestLabelActor(events, "validated")).toBe(BOT);
  });
  it("returns null when the label was removed last", () => {
    expect(latestLabelActor([ev("validated", ME, "labeled", "1"), ev("validated", ME, "unlabeled", "2")], "validated")).toBeNull();
  });
});

describe("authorityGate (AC-6, section 4.3)", () => {
  it("passes a bot-authored issue", () => {
    expect(authorityGate(issue(), BOT, ME, "validated")).toEqual({ ok: true });
  });
  it("passes a maintainer-authored issue when the maintainer added validated", () => {
    const i = issue({ author: ME, labelEvents: [ev("validated", ME, "labeled", "1")] });
    expect(authorityGate(i, BOT, ME, "validated").ok).toBe(true);
  });
  it("ignores a community issue even with validated added by someone else", () => {
    const i = issue({ author: "stranger", labelEvents: [ev("validated", "stranger", "labeled", "1")] });
    const r = authorityGate(i, BOT, ME, "validated");
    expect(r).toEqual({ ok: false, action: "ignore", reason: expect.stringMatching(/authority/) });
  });
});

describe("validatedGate (AC-6)", () => {
  it("ignores without the label and never labels", () => {
    expect(validatedGate(issue({ labels: [] }), "validated")).toEqual({ ok: false, action: "ignore", reason: expect.any(String) });
  });
  it("passes with it", () => {
    expect(validatedGate(issue(), "validated").ok).toBe(true);
  });
});

describe("specPresentGate (AC-7, AC-23)", () => {
  const top = "# Top\n\n## Children\n\n- `specs/010-thing/spec.md`\n";
  const read = (files: Record<string, string>) => (p: string) => files[p] ?? null;
  const withTop = read({ "docs/top.md": top });
  it("fails without a label when the body has no link: the spec stage takes it (spec 006 AC-19)", () => {
    const r = specPresentGate(issue({ body: "hi" }), null, withTop);
    expect(r).toEqual({ ok: false, action: "ignore", reason: expect.stringMatching(/no `Spec:/) });
  });
  it("names the missing file when it is absent on main, with no label (AC-19)", () => {
    const r = specPresentGate(issue(), null, withTop);
    expect(r).toEqual({ ok: false, action: "ignore", reason: expect.stringMatching(/not found on main/) });
  });
  it("names open decisions, with no label (AC-19)", () => {
    const r = specPresentGate(issue(), fx("open-decisions.md"), withTop);
    expect(r).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/Open decisions/) });
  });
  it("fails a spec without a Parent line", () => {
    const r = specPresentGate(issue(), fx("good-backend.md").replace(/^Parent:.*\n/m, ""), withTop);
    expect(r).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/Parent/) });
  });
  it("fails a spec whose parent does not exist on main", () => {
    const r = specPresentGate(issue(), fx("good-backend.md"), read({}));
    expect(r).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/Parent docs\/top\.md/) });
  });
  it("fails a spec whose parent's Children omit it", () => {
    const r = specPresentGate(issue(), fx("good-backend.md"), read({ "docs/top.md": "# Top\n\n## Children\n\n- `specs/011-other/spec.md`\n" }));
    expect(r).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/Parent docs\/top\.md.*Children/) });
  });
  it("passes a complete spec whose parent lists it", () => {
    expect(specPresentGate(issue(), fx("good-backend.md"), withTop)).toEqual({ ok: true });
  });
});

describe("uiDesignGate (AC-8)", () => {
  const web = parseSpec(fx("good-webui.md"));
  it("passes a non-UI domain with no design dir", () => {
    expect(uiDesignGate(parseSpec(fx("good-backend.md")), [])).toEqual({ ok: true });
  });
  const all = ["editor-empty.png", "editor-empty.mobile.png", "editor-empty.tablet.png", "editor-populated.png", "editor-populated.mobile.png", "editor-populated.tablet.png"];
  it("fails with an ignore result, not a label, on an empty design dir (spec 029 AC-1, AC-7)", () => {
    const r = uiDesignGate(web, []);
    expect(r).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/editor-empty\.mobile\.png.*editor-populated\.tablet\.png/) });
    expect(JSON.stringify(r)).not.toMatch(/needs-design-stage|spec E/);
  });
  it("fails the old rule of one desktop PNG per screen and names each missing size", () => {
    const r = uiDesignGate(web, ["editor.stories.tsx", "editor-empty.png", "editor-populated.png"]);
    expect(r).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/editor-empty\.mobile\.png/) });
    expect(r).toMatchObject({ reason: expect.stringMatching(/editor-populated\.tablet\.png/) });
  });
  it("fails when one size is missing", () => {
    const files = ["editor.stories.tsx", ...all.filter((f) => f !== "editor-populated.tablet.png")];
    expect(uiDesignGate(web, files)).toMatchObject({ ok: false, reason: expect.stringMatching(/missing editor-populated\.tablet\.png$/) });
  });
  it("requires a story or token prototype", () => {
    expect(uiDesignGate(web, all)).toMatchObject({ ok: false, reason: expect.stringMatching(/story or token prototype/) });
    expect(uiDesignGate(web, ["tokens.html", ...all])).toEqual({ ok: true });
  });
  it("passes a story and all three sizes per screen", () => {
    expect(uiDesignGate(web, ["editor.stories.tsx", ...all])).toEqual({ ok: true });
  });
  it("asks nothing of design/ for a spec that declares no screens (spec 273 AC-3)", () => {
    const none = parseSpec(fx("no-screens-webui.md"));
    expect(uiDesignGate(none, [])).toEqual({ ok: true });
    expect(uiDesignGate(none, ["editor-empty.png", "notes.md"])).toEqual({ ok: true });
  });
});

describe("readyGate (AC-9)", () => {
  it("ignores spec_gap without a label, with the questions in the reason (spec 006 AC-19)", () => {
    const r = readyGate({ verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Which port?", "Which db?"] });
    expect(r).toEqual({ ok: false, action: "ignore", reason: "The plan stage found gaps in the spec:\n1. Which port?\n2. Which db?" });
  });
  it("passes ready", () => {
    expect(readyGate({ verdict: "ready", domain: "backend", tasks: [] })).toEqual({ ok: true });
  });
});

describe("scopeGate (AC-10) and isSensitive (AC-11)", () => {
  const plan: PlanResult = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["backend/a.rs", "backend/auth/x.rs"] }] };
  const spec = parseSpec(fx("good-backend.md"));
  const globs = ["backend/**/auth/**", "tools/scheduler/"];
  it("passes a diff inside the plan plus lockfiles and schemas", () => {
    expect(scopeGate(["backend/a.rs", "pnpm-lock.yaml", "Cargo.lock", "schemas/x.json"], plan, spec, globs)).toEqual({ ok: true });
  });
  it("passes the ESP-IDF component lock outside the plan, and only under its exact name (spec 001)", () => {
    expect(scopeGate(["firmware/dependencies.lock"], plan, spec, globs)).toEqual({ ok: true });
    const lookalikes = ["firmware/dependencies.lock.bak", "firmware/old-dependencies.lock", "firmware/dependencies-lock"];
    expect(scopeGate(lookalikes, plan, spec, globs)).toEqual({ ok: false, violations: lookalikes.map((f) => `${f}: outside plan file scope`) });
    expect(scopeGate(["backend/auth/dependencies.lock"], plan, spec, globs)).toEqual({
      ok: false,
      violations: ["backend/auth/dependencies.lock: sensitive path not listed in the spec"],
    });
  });
  it("lists files outside scope", () => {
    expect(scopeGate(["backend/a.rs", "web/x.ts"], plan, spec, globs)).toEqual({ ok: false, violations: ["web/x.ts: outside plan file scope"] });
  });
  it("fails a sensitive file not listed in the spec even when it is in the plan (review focus 4)", () => {
    expect(scopeGate(["backend/auth/x.rs"], plan, spec, globs)).toEqual({ ok: false, violations: ["backend/auth/x.rs: sensitive path not listed in the spec"] });
  });
  it("allows a sensitive file the spec lists", () => {
    const s = parseSpec(fx("good-backend.md").replace("- `schemas/thing.json`", "- `backend/auth/`"));
    expect(scopeGate(["backend/auth/x.rs"], plan, s, globs)).toEqual({ ok: true });
  });
  it("treats a plan directory entry as a prefix", () => {
    const p: PlanResult = { ...plan, tasks: [{ id: "T1", description: "d", files: ["tools/scheduler/src/"] }] };
    expect(scopeGate(["tools/scheduler/src/x.ts"], p, parseSpec(fx("good-backend.md").replace("- `schemas/thing.json`", "- `tools/scheduler/`")), globs)).toEqual({ ok: true });
  });
  it("allows extra prefixes like plan scope (AC-18)", () => {
    expect(scopeGate(["docs/decisions/0007-x.md"], plan, spec, globs, ["docs/decisions/"])).toEqual({ ok: true });
    expect(scopeGate(["docs/decisions/0007-x.md"], plan, spec, globs)).toEqual({ ok: false, violations: ["docs/decisions/0007-x.md: outside plan file scope"] });
  });
  it("admits a sensitive test file only when section 4 names it as a backticked repo-relative path or directory (spec 196 AC-6)", () => {
    const p: PlanResult = { ...plan, tasks: [{ id: "T1", description: "d", files: ["tools/scheduler/test/"] }] };
    const withSection = (lines: string) =>
      parseSpec(fx("good-backend.md").replace("- `backend/crates/thing/src/lib.rs`\n- `schemas/thing.json`", lines));
    const diff = ["tools/scheduler/test/host.test.ts"];
    const bad = { ok: false, violations: ["tools/scheduler/test/host.test.ts: sensitive path not listed in the spec"] };
    expect(scopeGate(diff, p, withSection("- `host.test.ts`"), globs)).toEqual(bad);
    expect(scopeGate(diff, p, withSection("- tools/scheduler/test/host.test.ts in prose"), globs)).toEqual(bad);
    expect(scopeGate(diff, p, withSection("- `tools/scheduler/test`"), globs)).toEqual(bad);
    expect(scopeGate(diff, p, withSection("- `tools/scheduler/test/host.test.ts`"), globs)).toEqual({ ok: true });
    expect(scopeGate(diff, p, withSection("- `tools/scheduler/test/`"), globs)).toEqual({ ok: true });
  });
  it("reads every backticked path of section 4 as listed, from the root, and a glob as nothing (spec 264 AC-6)", () => {
    const g = ["tools/scheduler/", "**/vitest.config.*", "package.json"];
    const withSection = (lines: string) =>
      parseSpec(fx("good-backend.md").replace("- `backend/crates/thing/src/lib.rs`\n- `schemas/thing.json`", lines));
    const planFor = (f: string): PlanResult => ({ ...plan, tasks: [{ id: "T1", description: "d", files: [f] }] });
    const run = (lines: string, f: string) => scopeGate([f], planFor(f), withSection(lines), g);
    expect(run("- Not changed: `package.json`.", "package.json")).toEqual({ ok: true });
    expect(run("- `tools/scheduler/` is a sensitive path; nothing under it changes.", "tools/scheduler/src/x.ts")).toEqual({ ok: true });
    const rel = "- `backend/crates/relay/`: `src/lib.rs` and `tests/`.";
    expect(withSection(rel).listedPaths).toEqual(["backend/crates/relay/", "src/lib.rs", "tests/"]);
    expect(run(rel, "tests/vitest.config.ts")).toEqual({ ok: true });
    expect(run("- `tools/scheduler/test/*.test.ts`", "tools/scheduler/test/host.test.ts")).toEqual({
      ok: false,
      violations: ["tools/scheduler/test/host.test.ts: sensitive path not listed in the spec"],
    });
  });
  it("isSensitive returns the matching paths", () => {
    expect(isSensitive(["web/a.ts", "tools/scheduler/src/x.ts"], globs)).toEqual(["tools/scheduler/src/x.ts"]);
  });
});

describe("specScopeGate: the top design of a sub-design parent (spec 052 AC-1 to AC-3)", () => {
  const SPEC = "specs/010-a/spec.md";
  const SUB = "docs/designs/new.md";
  const TOP = "docs/delivery-system-design.md";
  const before = "# Top\n\nBody.\n\n## Children\n\n- `docs/designs/old.md`\n";
  const childrenOnly = before + "- `docs/designs/new.md`\n";
  const outside = childrenOnly.replace("Body.", "Other.");
  const diff = [SPEC, SUB, TOP];
  const topOf = (after: string, path = TOP) => ({ path, before, after });
  const call = (d: string[], parent: string, top: ReturnType<typeof topOf> | null, product = false) =>
    specScopeGate(d, SPEC, parent, "", "", product, "", top);
  it("allows the Children-only change of the top (AC-1)", () => {
    expect(call(diff, SUB, topOf(childrenOnly))).toEqual({ ok: true });
  });
  it("fails a change outside the Children section, the other top, no top, and a top-design parent (AC-2)", () => {
    expect(call(diff, SUB, topOf(outside))).toEqual({ ok: false, violations: [`${TOP}: changes outside its Children section`] });
    expect(call([SPEC, SUB, "docs/product-spec.md"], SUB, topOf(childrenOnly))).toEqual({ ok: false, violations: ["docs/product-spec.md: outside spec PR scope"] });
    expect(call(diff, SUB, null)).toEqual({ ok: false, violations: [`${TOP}: outside spec PR scope`] });
    expect(call([SPEC, TOP], "docs/product-spec.md", topOf(childrenOnly))).toEqual({ ok: false, violations: [`${TOP}: outside spec PR scope`] });
  });
  it("never allows the charter, widens nothing for a non-top path, and allows both tops in full with a product answer (AC-2)", () => {
    expect(call([SPEC, "docs/charter.md"], SUB, topOf(childrenOnly))).toEqual({ ok: false, violations: ["docs/charter.md: the charter is never changed by a spec PR"] });
    expect(call([SPEC, "docs/charter.md"], SUB, topOf(childrenOnly, "docs/charter.md"))).toMatchObject({ ok: false });
    expect(call([SPEC, "docs/other.md"], SUB, topOf(childrenOnly, "docs/other.md"))).toEqual({ ok: false, violations: ["docs/other.md: outside spec PR scope"] });
    expect(call([SPEC, TOP, "docs/product-spec.md"], SUB, topOf(outside), true)).toEqual({ ok: true });
  });
  it("passes both gates on a new sub-design with its spec (AC-3)", () => {
    const tree = (top: string) => new Map(Object.entries({
      "docs/charter.md": "# Charter\n",
      "docs/product-spec.md": "Parent: docs/charter.md\n## Children\n",
      "docs/delivery-system-design.md": `Parent: docs/charter.md\n## Children\n${top}`,
      [SUB]: "Parent: docs/delivery-system-design.md\n## Children\n- `specs/010-a/spec.md`\n- planned: b\n  title: T b\n  brief: Brief b.\n",
      [SPEC]: "Parent: docs/designs/new.md\n",
    }));
    expect(checkDesignTree(tree("- `docs/designs/new.md`\n"))).toEqual([]);
    expect(checkDesignTree(tree("")).join()).toContain("docs/designs/new.md: not listed in the Children of its parent docs/delivery-system-design.md");
    const top = { path: TOP, before: "Parent: docs/charter.md\n## Children\n", after: "Parent: docs/charter.md\n## Children\n- `docs/designs/new.md`\n" };
    expect(specScopeGate(diff, SPEC, SUB, "", "", false, "", top)).toEqual({ ok: true });
  });
});

describe("specScopeGate (AC-21, AC-22)", () => {
  const SPEC = "specs/010-x/spec.md";
  const TOP = "docs/product-spec.md";
  const before = "# Product\n\nDecision one.\n\n## Children\n\n- `specs/009-y/spec.md`\n\n## Notes\n\nTail.\n";
  const childrenOnly = before.replace("- `specs/009-y/spec.md`\n", "- `specs/009-y/spec.md`\n- `specs/010-x/spec.md`\n");
  const aboveChildren = childrenOnly.replace("Decision one.", "Decision two.");
  const diff = [SPEC, "docs/designs/a.md", "docs/decisions/0007-x.md", TOP];
  it("allows the spec dir, docs/designs, docs/decisions and a Children-only change to a top-design parent", () => {
    expect(specScopeGate(diff, SPEC, TOP, before, childrenOnly)).toEqual({ ok: true });
    expect(specScopeGate(["specs/010-x/design/a.png", "docs/delivery-system-design.md"], SPEC, "docs/delivery-system-design.md", before, childrenOnly)).toEqual({ ok: true });
  });
  it("fails a top-design parent changed outside its Children section", () => {
    expect(specScopeGate(diff, SPEC, TOP, before, aboveChildren)).toEqual({ ok: false, violations: [`${TOP}: changes outside its Children section`] });
  });
  it("allows a parent under docs/designs/ in full", () => {
    expect(specScopeGate(["docs/designs/a.md"], SPEC, "docs/designs/a.md", before, aboveChildren)).toEqual({ ok: true });
  });
  it("fails the charter as parent, even for a Children-only change", () => {
    const r = specScopeGate([SPEC, "docs/charter.md"], SPEC, "docs/charter.md", before, childrenOnly);
    expect(r).toMatchObject({ ok: false, violations: expect.arrayContaining(["docs/charter.md: not a design"]) });
  });
  it("fails a parent that is not a design even when the diff touches only the spec (C5)", () => {
    expect(specScopeGate([SPEC], SPEC, "docs/charter.md", before, before)).toMatchObject({ ok: false, violations: ["docs/charter.md: not a design"] });
    expect(specScopeGate([SPEC], SPEC, "docs/top.md", before, before)).toMatchObject({ ok: false, violations: ["docs/top.md: not a design"] });
    expect(specScopeGate([SPEC], SPEC, null, before, before)).toMatchObject({ ok: false });
  });
  it("normalises the parent path, so a path escaping docs/designs/ is not a design (review minor B)", () => {
    expect(specScopeGate([SPEC], SPEC, "docs/designs/../charter.md", before, before)).toEqual({ ok: false, violations: ["docs/charter.md: not a design"] });
  });
  it("holds the charter and top designs even when the spec path's directory would contain them (review minor A)", () => {
    expect(specScopeGate(["docs/charter.md", TOP], "docs/spec.md", TOP, before, aboveChildren).ok).toBe(false);
    expect(specScopeGate(["docs/charter.md", TOP], "docs/spec.md", TOP, before, aboveChildren)).toMatchObject({ violations: [expect.stringMatching(/^docs\/charter\.md: /), `${TOP}: changes outside its Children section`] });
  });
  it("fails the charter and files outside the allowed set", () => {
    expect(specScopeGate(["docs/charter.md"], SPEC, TOP, before, before)).toMatchObject({ ok: false, violations: [expect.stringMatching(/^docs\/charter\.md: /)] });
    expect(specScopeGate(["tools/scheduler/src/x.ts"], SPEC, TOP, before, before)).toMatchObject({ ok: false, violations: [expect.stringMatching(/^tools\/scheduler\/src\/x\.ts: /)] });
  });
  it("allows a top design in full only while recording a product answer, never the charter", () => {
    expect(specScopeGate([SPEC, TOP], SPEC, TOP, before, aboveChildren).ok).toBe(false);
    expect(specScopeGate([SPEC, TOP], SPEC, TOP, before, aboveChildren, true)).toEqual({ ok: true });
    expect(specScopeGate([SPEC, "docs/delivery-system-design.md"], SPEC, TOP, before, before, true)).toEqual({ ok: true });
    expect(specScopeGate(["docs/charter.md"], SPEC, TOP, before, before, true).ok).toBe(false);
  });
  it("allows docs/design-tree.md only while recording a product answer (spec 397 AC-2)", () => {
    const tree = "docs/design-tree.md";
    expect(specScopeGate([SPEC, tree], SPEC, TOP, before, before, true)).toEqual({ ok: true });
    expect(specScopeGate([SPEC, tree], SPEC, TOP, before, before, false)).toEqual({ ok: false, violations: [`${tree}: outside spec PR scope`] });
    const charter = { ok: false, violations: ["docs/charter.md: the charter is never changed by a spec PR"] };
    expect(specScopeGate(["docs/charter.md"], SPEC, TOP, before, before, true)).toEqual(charter);
    expect(specScopeGate(["docs/charter.md"], SPEC, TOP, before, before, false)).toEqual(charter);
  });
  describe("another spec's spec.md (spec 039 AC-1 to AC-3)", () => {
    const S006 = "specs/006-no-human-stops/spec.md";
    const gate = (files: string[], text: string) => specScopeGate(files, SPEC, TOP, before, childrenOnly, false, text);
    it("allows it when the new spec links to it, relative or from the root", () => {
      expect(gate([SPEC, S006], "See [x](../006-no-human-stops/spec.md).")).toEqual({ ok: true });
      expect(gate([SPEC, S006], "See specs/006-no-human-stops/spec.md.")).toEqual({ ok: true });
    });
    it("reports a violation that says why when it is not linked", () => {
      const msg = { ok: false, violations: [`${S006}: another spec; ${SPEC} does not link to it`] };
      expect(gate([S006], "No links here.")).toEqual(msg);
      expect(gate([S006], "")).toEqual(msg);
      expect(specScopeGate([S006], SPEC, TOP, before, childrenOnly)).toEqual(msg);
    });
    it("allows only spec.md of another spec, whatever the new spec links to", () => {
      const text = "../006-no-human-stops/spec.md ../029-design-stage/spec.md ../012-metrics-reflection/spec.md";
      for (const f of ["specs/006-no-human-stops/plans/plan.md", "specs/029-design-stage/design/home.png", "specs/012-metrics-reflection/README.md"]) {
        expect(gate([f], text)).toEqual({ ok: false, violations: [`${f}: outside spec PR scope`] });
      }
    });
    it("leaves the charter, top designs and specs/README.md as they were", () => {
      const text = "docs/charter.md specs/README.md ../006-no-human-stops/spec.md";
      expect(gate(["docs/charter.md"], text)).toMatchObject({ ok: false, violations: [expect.stringMatching(/^docs\/charter\.md: /)] });
      expect(specScopeGate([TOP], SPEC, TOP, before, aboveChildren, false, text)).toEqual({ ok: false, violations: [`${TOP}: changes outside its Children section`] });
      expect(gate(["specs/README.md"], text)).toEqual({ ok: false, violations: ["specs/README.md: outside spec PR scope"] });
    });
  });
});

describe("fixLoopGate (AC-13)", () => {
  const first = { rescueActive: false, replans: 0, specRevisions: 0 };
  it("passes 0 and 1, ignores at 2 without a label on a first attempt (spec 006 AC-1)", () => {
    expect(fixLoopGate({ ...first, fixes: 0 }).ok).toBe(true);
    expect(fixLoopGate({ ...first, fixes: 1 }).ok).toBe(true);
    expect(fixLoopGate({ ...first, fixes: 2 })).toEqual({ ok: false, action: "ignore", reason: "fix loop limit reached (2 fixes)" });
  });
  it("grows with the escalation ladder: 3 under a rescue or after a re-plan, 4 after a spec revision (maintainer direction 2026-11-22)", () => {
    expect(fixBound(first)).toBe(2);
    expect(fixBound({ ...first, rescueActive: true })).toBe(3);
    expect(fixBound({ ...first, replans: 1 })).toBe(3);
    expect(fixBound({ ...first, replans: 1, specRevisions: 1 })).toBe(4);
    expect(fixBound({ ...first, rescueActive: true, replans: 1, specRevisions: 1 })).toBe(4);
    expect(fixLoopGate({ ...first, rescueActive: true, fixes: 2 }).ok).toBe(true);
    expect(fixLoopGate({ ...first, rescueActive: true, fixes: 3 }).ok).toBe(false);
    expect(fixLoopGate({ ...first, specRevisions: 1, fixes: 3 }).ok).toBe(true);
    expect(fixLoopGate({ ...first, specRevisions: 1, fixes: 4 }).ok).toBe(false);
    expect([MAX_FIXES, RESCUE_FIXES, REPLAN_FIXES, SPEC_REVISION_FIXES, MAX_CONFLICT_ROUNDS, MAX_BOARD_WAITS]).toEqual([2, 3, 3, 4, 20, 4]);
  });
});

describe("livenessGate (AC-15)", () => {
  const now = new Date("2026-10-12T12:00:00Z");
  it("passes while a run is in flight regardless of age", () => {
    expect(livenessGate("2026-10-12T00:00:00Z", true, now, 2).ok).toBe(true);
  });
  it("passes with recent activity", () => {
    expect(livenessGate("2026-10-12T11:00:00Z", false, now, 2).ok).toBe(true);
  });
  it("expires after the window with no run", () => {
    expect(livenessGate("2026-10-12T09:59:00Z", false, now, 2)).toMatchObject({ ok: false, action: "ignore", reason: expect.stringMatching(/liveness/) });
  });
});

describe("designScopeGate (spec 029 AC-2)", () => {
  const SPEC = "specs/030-console/spec.md";
  it("allows files under the spec's design/ directory", () => {
    expect(designScopeGate(["specs/030-console/design/home.stories.tsx", "specs/030-console/design/home.mobile.png"], SPEC)).toEqual({ ok: true });
  });
  it("rejects the spec itself, docs and tools", () => {
    expect(designScopeGate([SPEC, "docs/x.md", "tools/a.ts", "specs/031-other/design/a.png"], SPEC)).toEqual({
      ok: false,
      violations: [`${SPEC}: outside design PR scope`, "docs/x.md: outside design PR scope", "tools/a.ts: outside design PR scope", "specs/031-other/design/a.png: outside design PR scope"],
    });
  });
});

describe("livenessGate with downtime (spec 100 AC-6)", () => {
  const now = new Date("2026-10-12T10:00:00Z");
  const last = "2026-10-12T00:00:00Z";
  it("does not expire a claim whose idle time is mostly downtime", () => {
    expect(livenessGate(last, false, now, 2, (9 * 60 + 50) * 60_000).ok).toBe(true);
  });
  it("expires once the running idle time exceeds the window", () => {
    expect(livenessGate(last, false, now, 2, 7 * 3_600_000).ok).toBe(false);
  });
});
