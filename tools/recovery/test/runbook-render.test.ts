import { describe, expect, it } from "vitest";
import { ACTIVATION_SENTENCES, COVERAGE_SENTENCES, SENTENCES, renderActivation, renderRunbook } from "../src/runbook.ts";
import { RUNBOOK } from "../src/runbook-steps.ts";
import { checklistOrder, renderChecklist } from "../src/custody-register.ts";
import { APPROVAL_PHRASE, NOT_FOLLOWING_PHRASE } from "../src/s3-options.ts";
import { mainCatalog, mainPolicy, mainRegister } from "./helpers.ts";
import { clone, mainOptions, mainPin } from "./runbook-world.ts";

const render = (): string => renderRunbook(RUNBOOK, mainCatalog(), mainRegister(), mainPolicy(), mainPin());
const activation = (rb = RUNBOOK, extra: unknown[] = []): string => (renderActivation as any)(rb, mainOptions(), mainRegister(), ...extra);
const flat = (t: string): string => t.replace(/\s+/g, " ");

describe("spec 483 AC-4, AC-5: renderRunbook", () => {
  const text = render();
  it("is deterministic, ASCII, without a URL, ending in one newline", () => {
    expect(render()).toBe(text);
    expect(/^[\x09\x0a\x20-\x7e]*$/.test(text)).toBe(true);
    expect(text).not.toContain("://");
    expect(text.endsWith("\n") && !text.endsWith("\n\n")).toBe(true);
  });
  it("holds the parts in order", () => {
    const marks = ["REPLACEMENT-LAPTOP", "== PREREQUISITES ==", "== CHECKLIST", "== STAGES ==", "== WHAT YOU HAVE AFTER", "== LIMITS =="];
    const at = marks.map((m) => text.indexOf(m));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const stages = RUNBOOK.stages.map((s) => text.indexOf(`: ${s.id} - `));
    expect([...stages].sort((a, b) => a - b)).toEqual(stages);
    expect(stages.every((x) => x > at[3]!)).toBe(true);
  });
  it("holds the checklist verbatim and keeps every other line within 100 characters", () => {
    const block = renderChecklist(mainRegister());
    expect(text).toContain(block);
    for (const line of text.replace(block, "").split("\n")) expect(line.length, line).toBeLessThanOrEqual(100);
  });
  it("lists the reissue classes in checklist order in reissue-secrets", () => {
    const at = text.indexOf("-- Stage 8 of 10");
    const part = text.slice(at, text.indexOf("-- Stage 9"));
    const ids = checklistOrder(mainRegister()).filter((c) => c.method === "reissue").map((c) => part.indexOf(`- ${c.id}: `));
    expect(ids.every((x) => x > 0)).toBe(true);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });
  it("states the fixed sentences", () => {
    const f = flat(text);
    for (const s of [SENTENCES.nothingEnabled, SENTENCES.noCapture, SENTENCES.noSecret, SENTENCES.synthetic, SENTENCES.unprotected, SENTENCES.limitTime]) expect(f).toContain(s);
    expect(text.indexOf(SENTENCES.noCapture.slice(0, 40))).toBeLessThan(text.indexOf("class: planned-not-in-point"));
  });
  it("holds versions, the pin and the targets, and not the pin's url", () => {
    const pin = mainPin();
    expect(text).toContain("Versions: catalog 1, custody 1, policy 1, runbook 1.");
    expect(text).toContain(`Restic ${pin.version}`);
    expect(text).toContain(pin.binary_sha256);
    expect(text).toContain(pin.asset_sha256);
    expect(flat(text)).toContain(`rpo_s ${mainPolicy().priorities["critical"]!.rpo_s}, rto_s ${mainPolicy().priorities["critical"]!.rto_s}. ${SENTENCES.targets}`);
    expect(text).not.toContain("github.com");
  });
  it("prints the coverage table for no recovery point, unprotected classes under their line", () => {
    const f = text;
    const unp = f.indexOf(SENTENCES.unprotected);
    expect(unp).toBeGreaterThan(0);
    for (const c of ["planned-not-in-point", "out-of-scope"]) expect(f.indexOf(`class: ${c}`)).toBeGreaterThan(unp);
    for (const c of ["rebuilt", "disposable", "reissued", "independent-recovery"]) { const i = f.indexOf(`class: ${c}`); expect(i).toBeGreaterThan(0); expect(i).toBeLessThan(unp); }
    expect(f).not.toContain("class: restored-verified");
    expect(flat(f)).toContain(COVERAGE_SENTENCES.rebuilt);
    expect(flat(f)).toContain("scheduler-events");
  });
});

describe("spec 483 AC-18: renderActivation", () => {
  const text = activation();
  it("is deterministic ASCII within 100 characters", () => {
    expect(activation()).toBe(text);
    expect(/^[\x09\x0a\x20-\x7e]*$/.test(text)).toBe(true);
    for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(100);
  });
  it("has the head", () => {
    const f = flat(text);
    expect(f).toContain(ACTIVATION_SENTENCES.nothingEnabled);
    expect(f).toContain(`An approval is only ${APPROVAL_PHRASE}, and it never follows ${NOT_FOLLOWING_PHRASE}.`);
  });
  it("has five topics in order with every item unresolved", () => {
    const ids = ["region", "inventory", "cost", "access", "rehearsal"].map((t) => text.indexOf(`== TOPIC: ${t} `));
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    expect(ids.every((x) => x >= 0)).toBe(true);
    const items = text.split("\n").filter((l) => l.startsWith("- ") && l.includes("approver:"));
    expect(items).toHaveLength(14);
    for (const l of items) expect(l).toContain("[unresolved]");
    const f = flat(text);
    for (const w of ["nothing chosen", "us-east-2", "eu-central-1", "locked-compliance", "other-region", ACTIVATION_SENTENCES.rehearsalNot]) expect(f).toContain(w);
  });
  it("lists the holdings rows as unknown", () => {
    const rows = text.split("\n").filter((l) => /^- [a-z-]+: required \d, state /.test(l));
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.endsWith("state unknown")).toBe(true);
  });
  it("lists six separate acts and the closing sentences", () => {
    const f = flat(text);
    expect(f).toContain(ACTIVATION_SENTENCES.actNeeds);
    expect(f).toContain(ACTIVATION_SENTENCES.notConsent);
    expect(f).toContain(ACTIVATION_SENTENCES.noAllowance);
    expect(f).toContain(ACTIVATION_SENTENCES.syntheticFigures);
    const acts = text.slice(text.indexOf("== SEPARATE ACTS ==")).split("\n").filter((l) => /^\d\. /.test(l));
    expect(acts).toHaveLength(6);
  });
  it("has no argument that marks an item resolved", () => {
    for (const extra of [[{ resolved: true }], ["resolved"], [true], [{ "account-and-region": "resolved" }]]) {
      const t = activation(RUNBOOK, extra);
      expect(t).toBe(text);
      expect(t.split("\n").filter((l) => l.includes("approver:") && !l.includes("[unresolved]"))).toEqual([]);
    }
    const r = clone(RUNBOOK) as any;
    r.activation.topics[0].resolved = true;
    expect(activation(r).split("\n").filter((l) => l.includes("approver:") && !l.includes("[unresolved]"))).toEqual([]);
  });
});
