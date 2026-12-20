import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rankIssues, workOf } from "../src/shortlist/rank.ts";
import { preGate, selectEligible } from "../src/shortlist/select.ts";
import { withTopDesign } from "./helpers/repo-pair.ts";
import type { IssueData } from "../src/types.ts";

const BOT = "panelator-pipeline[bot]";
const ME = "adam26davidson";
const labels = { priority: "priority", stops_pipeline: "stops-pipeline", ranked: ["bottleneck", "ranked:meta", "ranked:charter"], feature_classes: ["class:product"], debt_classes: ["class:bug", "class:tooling", "class:dependency"] };
const good = readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-backend.md"), "utf8");

function issue(n: number, over: Partial<IssueData> = {}): IssueData {
  return {
    number: n, title: `i${n}`, author: BOT, body: "Spec: specs/010-thing/spec.md", labels: ["validated", "class:product"],
    labelEvents: [{ label: "validated", actor: BOT, action: "labeled", at: "2026-10-01T00:00:00Z" }],
    createdAt: `2026-10-0${n}T00:00:00Z`, ...over,
  };
}

describe("rankIssues", () => {
  it('classifies by the Parent chain on main, with label fallback only when no chain resolves',()=>{
    const files:Record<string,string>={'docs/designs/sub.md':'Parent: docs/delivery-system-design.md'};
    expect(workOf(issue(1),'Parent: docs/product-spec.md',p=>files[p]??null)).toBe('product');
    expect(workOf(issue(1),'Parent: docs/designs/sub.md',p=>files[p]??null)).toBe('system');
    expect(workOf(issue(1,{labels:['class:product']}),null,()=>null)).toBe('product');
    expect(workOf(issue(1,{labels:[]}),null,()=>null)).toBe('system');
    expect(workOf(issue(1,{labels:[]}),'Parent: docs/loop.md',()=> 'Parent: docs/loop.md')).toBe('system');
  });
  it("puts priority first, then the kind behind the work share, then oldest", () => {
    const a = issue(1, { labels: ["validated", "class:bug"] });
    const b = issue(2, { labels: ["validated", "class:product"] });
    const c = issue(3, { labels: ["validated", "class:product", "priority"] });
    const d = issue(4, { labels: ["validated", "class:product"] });
    expect(rankIssues([a, b, c, d], labels, { feature: 2, debt: 0, system:0, product:0 }).map((i) => i.number)).toEqual([3, 1, 2, 4]);
    expect(rankIssues([a, b, c, d], labels, { feature: 0, debt: 0, system:4, product:0 }).map((i) => i.number)).toEqual([3, 2, 4, 1]);
    const e = issue(5, { labels: ["validated", "class:product", "stops-pipeline"] });
    const f = issue(6, { labels: ["validated", "class:product", "stops-pipeline", "priority"] });
    expect(rankIssues([a, b, c, d, e, f], labels, { feature: 0, debt: 0, system: 4, product: 0 }).map((i) => i.number)).toEqual([3, 6, 5, 2, 4, 1]);
    for(const share of [0,0.5,0.75,1]) {
      const ranked=rankIssues([a,b],labels,{feature:0,debt:0,system:1,product:0},share);
      expect(ranked[0].number).toBe(share>0.5?1:2);
    }
  });
  it("ranks the bottleneck label inside the kind of work, after the share and before age (spec 223 AC-1)", () => {
    const systemPreferred = { feature: 0, debt: 0, system: 0, product: 0 };
    const productPreferred = { feature: 0, debt: 0, system: 4, product: 0 };
    const older = issue(1, { labels: ["validated", "class:tooling"] });
    const younger = issue(2, { labels: ["validated", "class:tooling", "bottleneck"] });
    // (a) two system issues, system preferred: the younger labelled one first.
    expect(rankIssues([older, younger], labels, systemPreferred).map((i) => i.number)).toEqual([2, 1]);
    // (b) product preferred: an unlabelled product issue ahead of a labelled system issue.
    const product = issue(3, { labels: ["validated", "class:product"] });
    expect(rankIssues([younger, product], labels, productPreferred).map((i) => i.number)).toEqual([3, 2]);
    // (c) and (d): priority and stops-pipeline ahead of the bottleneck label alone.
    const prio = issue(4, { labels: ["validated", "class:tooling", "priority"] });
    const stops = issue(5, { labels: ["validated", "class:tooling", "stops-pipeline"] });
    expect(rankIssues([younger, prio], labels, systemPreferred).map((i) => i.number)).toEqual([4, 2]);
    expect(rankIssues([younger, stops], labels, systemPreferred).map((i) => i.number)).toEqual([5, 2]);
  });
  it("ranks every reflection's label inside the kind of work (spec 240 AC-1)", () => {
    const systemPreferred = { feature: 0, debt: 0, system: 0, product: 0 };
    const productPreferred = { feature: 0, debt: 0, system: 4, product: 0 };
    const older = issue(1, { labels: ["validated", "class:tooling"] });
    const meta = issue(2, { labels: ["validated", "class:tooling", "ranked:meta"] });
    expect(rankIssues([older, meta], labels, systemPreferred).map((i) => i.number)).toEqual([2, 1]);
    const product = issue(3, { labels: ["validated", "class:product"] });
    const charter = issue(4, { labels: ["validated", "class:tooling", "ranked:charter"] });
    expect(rankIssues([charter, product], labels, productPreferred).map((i) => i.number)).toEqual([3, 4]);
    const bottleneck = issue(1, { labels: ["validated", "class:tooling", "bottleneck"] });
    expect(rankIssues([meta, bottleneck], labels, systemPreferred).map((i) => i.number)).toEqual([1, 2]);
  });
});

describe("selectEligible", () => {
  const ctx = {
    appBot: BOT, maintainer: ME, labels, claimed: new Set<number>(),
    readSpec: (p: string) => withTopDesign({ "specs/010-thing/spec.md": good }, "specs/010-thing/spec.md")[p] ?? null,
    listDesign: () => [],
  };
  it("returns eligible issues and a decision per failed gate", () => {
    const ok = issue(1);
    const noLabel = issue(2, { labels: [] });
    const badSpec = issue(3, { body: "Spec: specs/999-none/spec.md" });
    const claimed = issue(4);
    const blocked = issue(5, { labels: ["validated", "blocked"] });
    const needs = issue(6, { labels: ["validated", "needs-human"] });
    const r = selectEligible([ok, noLabel, badSpec, claimed, blocked, needs], { ...ctx, claimed: new Set([4]) });
    expect(r.eligible.map((i) => i.number)).toEqual([1, 3]);
    expect(r.decisions.find((d) => d.issue === 3)).toMatchObject({ gate: "spec-present", result: { ok: false, action: "ignore" } });
    expect(r.decisions.find((d) => d.issue === 2)).toMatchObject({ gate: "validated", result: { action: "ignore" } });
    expect(r.decisions.filter((d) => d.issue === 4)).toEqual([]);
    expect(r.decisions.filter((d) => d.issue === 5)).toEqual([]);
    expect(r.decisions.filter((d) => d.issue === 6)).toEqual([]);
  });
  it("makes an issue whose spec is missing eligible, with the reason in specProblems (spec 006 AC-19)", () => {
    const r = selectEligible([issue(1), issue(3, { body: "Spec: specs/999-none/spec.md" })], ctx);
    expect(r.eligible.map((i) => i.number)).toEqual([1, 3]);
    expect(r.specProblems.get(3)).toMatch(/not found on main/);
    expect(r.specProblems.has(1)).toBe(false);
    expect(r.decisions.filter((d) => d.issue === 3)).toEqual([{ issue: 3, gate: "spec-present", result: { ok: false, action: "ignore", reason: expect.stringMatching(/not found on main/) } }]);
  });
  it("does not make an issue with a paused record eligible, even without needs-decision (AC-13)", () => {
    // The loop passes paused-record issues in `claimed`.
    const r = selectEligible([issue(1), issue(2)], { ...ctx, claimed: new Set([2]) });
    expect(r.eligible.map((i) => i.number)).toEqual([1]);
    expect(r.decisions.filter((d) => d.issue === 2)).toEqual([]);
  });
  it("no longer skips an issue labelled security-review: no label blocks a security finding (spec 006 AC-9)", () => {
    const sec = issue(7, { labels: ["validated", "class:product", "security-review"] });
    const r = selectEligible([sec], ctx);
    expect(r.eligible.map((i) => i.number)).toEqual([7]);
  });
  it("makes a bot-validated issue whose spec lists tools/scheduler/ eligible: no automation gate (AC-11)", () => {
    const auto = good.replace("- `schemas/thing.json`", "- `tools/scheduler/`\n- `agents/`");
    const r = selectEligible([issue(1)], { ...ctx, readSpec: (p: string) => withTopDesign({ "specs/010-thing/spec.md": auto }, "specs/010-thing/spec.md")[p] ?? null });
    expect(r.eligible.map((i) => i.number)).toEqual([1]);
    expect(r.decisions).toEqual([{ issue: 1, gate: "eligible", result: { ok: true } }]);
  });
  it("skips issues labelled needs-decision, needs-design-stage or abandoned: neither eligible nor decided", () => {
    const r = selectEligible(["needs-decision", "needs-design-stage", "abandoned"].map((l, i) => issue(i + 1, { labels: ["validated", "class:product", l] })), ctx);
    expect(r.eligible).toEqual([]);
    expect(r.decisions).toEqual([]);
  });
  it.each([
    [["someone"], "assigned to @someone"],
    [["a", "b"], "assigned to @a, @b"],
    [[ME, BOT], `assigned to @${ME}, @${BOT}`],
  ])("skips an issue assigned to %j with only an assigned decision (spec 168 AC-1)", (assignees, reason) => {
    const r = selectEligible([issue(1, { assignees })], ctx);
    expect(r.eligible).toEqual([]);
    expect(r.specProblems.size).toBe(0);
    expect(r.designProblems.size).toBe(0);
    expect(r.decisions).toEqual([{ issue: 1, gate: "assigned", result: { ok: false, action: "ignore", reason } }]);
  });
  it("selects the issue once it is unassigned, or when it has no assignees field (spec 168 AC-2)", () => {
    const r = selectEligible([issue(1, { assignees: [] }), issue(2)], ctx);
    expect(r.eligible.map((i) => i.number)).toEqual([1, 2]);
    expect(r.decisions).toEqual([1, 2].map((n) => ({ issue: n, gate: "eligible", result: { ok: true } })));
  });
  it("makes no decision for a claimed issue that is also assigned (spec 168 AC-3)", () => {
    const r = selectEligible([issue(1, { assignees: ["someone"] })], { ...ctx, claimed: new Set([1]) });
    expect(r.eligible).toEqual([]);
    expect(r.decisions).toEqual([]);
  });
  it.each(["blocked", "in-progress", "abandoned", "needs-human"])("makes no decision for an assigned issue labelled %s (spec 168 AC-4)", (l) => {
    const r = selectEligible([issue(1, { labels: ["validated", l], assignees: ["someone"] })], ctx);
    expect(r.eligible).toEqual([]);
    expect(r.decisions).toEqual([]);
  });
  it("decides assigned before the firmware hold applies (spec 168 AC-4)", () => {
    const firmwareHold = { issues: new Set([1]), paths: ["firmware/"] };
    const r = selectEligible([issue(1, { assignees: ["someone"] })], { ...ctx, firmwareHold });
    expect(r.eligible).toEqual([]);
    expect(r.decisions).toMatchObject([{ issue: 1, gate: "assigned" }]);
  });
  it("stops at the first failing gate per issue", () => {
    const r = selectEligible([issue(9, { author: "stranger", labels: [] })], ctx);
    expect(r.decisions.filter((d) => d.issue === 9)).toHaveLength(1);
    expect(r.decisions[0].gate).toBe("authority");
  });
});

describe("selectEligible: UI design (spec 029 AC-1)", () => {
  const web = readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-webui.md"), "utf8");
  const ctxFor = (design: string[]) => ({
    appBot: BOT, maintainer: ME, labels, claimed: new Set<number>(),
    readSpec: (p: string) => withTopDesign({ "specs/010-thing/spec.md": web }, "specs/010-thing/spec.md")[p] ?? null,
    listDesign: () => design,
  });
  const sizes = ["editor-empty", "editor-populated"].flatMap((n) => [`${n}.png`, `${n}.mobile.png`, `${n}.tablet.png`]);

  it("makes an issue eligible with the reason when design/ lacks the three renders", () => {
    const r = selectEligible([issue(1)], ctxFor(["editor.stories.tsx", "editor-empty.png", "editor-populated.png"]));
    expect(r.eligible.map((i) => i.number)).toEqual([1]);
    expect(r.designProblems.get(1)).toMatch(/editor-empty\.mobile\.png/);
    expect(r.decisions.find((d) => d.issue === 1)).toMatchObject({ gate: "ui-design", result: { ok: false, action: "ignore" } });
    expect(r.specProblems.size).toBe(0);
  });
  it("is eligible without a design problem when design/ is complete", () => {
    const r = selectEligible([issue(1)], ctxFor(["editor.stories.tsx", ...sizes]));
    expect(r.eligible.map((i) => i.number)).toEqual([1]);
    expect(r.designProblems.size).toBe(0);
    expect(r.decisions.at(-1)).toMatchObject({ gate: "eligible" });
  });
  it("plans no design run for a spec that declares no screens (spec 273 AC-4)", () => {
    const none = readFileSync(join(import.meta.dirname, "fixtures", "specs", "no-screens-webui.md"), "utf8");
    const r = selectEligible([issue(1)], { ...ctxFor([]), readSpec: (p) => withTopDesign({ "specs/010-thing/spec.md": none }, "specs/010-thing/spec.md")[p] ?? null });
    expect(r.eligible.map((i) => i.number)).toEqual([1]);
    expect(r.decisions.at(-1)).toMatchObject({ gate: "eligible" });
    expect(r.designProblems.size).toBe(0);
    expect(r.specProblems.size).toBe(0);
  });
  it("leaves a non-UI spec unchanged", () => {
    const r = selectEligible([issue(1)], { ...ctxFor([]), readSpec: (p) => withTopDesign({ "specs/010-thing/spec.md": good }, "specs/010-thing/spec.md")[p] ?? null });
    expect(r.designProblems.size).toBe(0);
    expect(r.eligible).toHaveLength(1);
  });
  it("still skips an issue labelled needs-design-stage", () => {
    const r = selectEligible([issue(1, { labels: ["validated", "needs-design-stage"] })], ctxFor([]));
    expect(r.eligible).toEqual([]);
    expect(r.designProblems.size).toBe(0);
  });
});

describe("preGate: what is dropped before the authority gate (spec 343 AC-3)", () => {
  const context = { appBot: BOT, maintainer: ME, labels, claimed: new Set([1]), readSpec: () => good, listDesign: () => [], firmwareHold: { issues: new Set([7]), paths: ["firmware/"] } };
  const cases: [string, IssueData, "skip" | "assigned" | "gates"][] = [
    ["claimed", issue(1), "skip"],
    ["in progress", issue(2, { labels: ["validated", "in-progress"] }), "skip"],
    ["blocked", issue(3, { labels: ["validated", "blocked"] }), "skip"],
    ["abandoned", issue(4, { labels: ["validated", "abandoned"] }), "skip"],
    ["needs-", issue(5, { labels: ["validated", "needs-decision"] }), "skip"],
    ["assigned", issue(6, { assignees: ["someone"] }), "assigned"],
    ["held for the board", issue(7), "skip"],
    ["claimed and assigned", issue(1, { assignees: ["someone"] }), "skip"],
    ["assigned and held", issue(7, { assignees: ["someone"] }), "assigned"],
    ["ordinary", issue(8), "gates"],
    ["another author without validated", issue(9, { author: "stranger", labels: [] }), "gates"],
  ];
  it.each(cases)("%s: agrees with selectEligible", (_name, i, expected) => {
    const pre = preGate(i, context);
    expect(typeof pre === "string" ? pre : pre.gate).toBe(expected);
    const selected = selectEligible([i], context);
    if (expected === "gates") expect(selected.decisions.map((d) => d.gate)).not.toContain("assigned");
    if (expected === "gates") expect(selected.decisions).toHaveLength(1);
    else expect(selected).toMatchObject({ eligible: [], decisions: typeof pre === "string" ? [] : [pre] });
  });
});
