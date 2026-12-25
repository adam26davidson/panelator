import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { APPROVAL_PHRASE, loadOptions, loadPrices, NOT_FOLLOWING_PHRASE, PREFLIGHT_IDS, REGIONS } from "../src/s3-options.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const optionsText = readFileSync(join(here, "s3-options.yaml"), "utf8");
const pricesText = readFileSync(join(here, "s3-prices.yaml"), "utf8");
const alter = (text: string, fn: (o: any) => void): string => { const o = parse(text); fn(o); return stringify(o); };
const problems = (text: string): string[] => { const r = loadOptions(text); return r.ok ? [] : r.problems; };

describe("spec 456 AC-12: the options file", () => {
  it("is valid", () => { expect(problems(optionsText)).toEqual([]); expect(loadOptions(optionsText).ok).toBe(true); });
  it("names no choice at any depth", () => {
    const o = loadOptions(optionsText);
    expect(o.ok).toBe(true);
    const keys: string[] = [];
    const walk = (v: any): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); } };
    walk(parse(optionsText));
    for (const k of ["chosen", "default", "selected", "recommended"]) expect(keys).not.toContain(k);
  });
  it("holds the regions, the notes, the protection facts, the copy facts and noncurrent_expiry", () => {
    const o = (loadOptions(optionsText) as any).options;
    expect(Object.keys(o.regions)).toEqual([...REGIONS]);
    expect(o.regions["us-east-2"].notes).toEqual(["cli-profile-default"]);
    expect(o.protection.versioned.maintenance_can_remove_at_once).toBe(true);
    expect(o.protection["locked-compliance"].commitment_irreversible).toBe(true);
    expect(o.protection["locked-governance"].lock_days).toEqual([30, 90, 365]);
    for (const c of Object.values<any>(o.copy)) expect(c["account-loss"]).toBe(false);
    expect(o.noncurrent_expiry).toEqual(["none"]);
    expect(optionsText).toMatch(/No option here survives the loss of the delivery account/);
  });
  const cases: Array<[string, string, (o: any) => void]> = [
    ["another region", "regions", (o) => { o.regions["ap-south-1"] = { notes: [] }; }],
    ["a missing region", "regions", (o) => { delete o.regions["us-west-2"]; }],
    ["a bad note", "region-notes", (o) => { o.regions["us-east-1"].notes = ["nearby"]; }],
    ["the cli note on another region", "region-notes", (o) => { o.regions["us-east-1"].notes = ["cli-profile-default"]; }],
    ["another protection value", "protection", (o) => { o.protection.extra = o.protection.versioned; }],
    ["a writer that can remove", "protection-values", (o) => { o.protection.versioned.writer_can_remove = true; }],
    ["a locked variant removable at once", "protection-values", (o) => { o.protection["locked-governance"].maintenance_can_remove_at_once = true; }],
    ["a reversible compliance lock", "protection-values", (o) => { o.protection["locked-compliance"].commitment_irreversible = false; }],
    ["other lock days", "lock-days", (o) => { o.protection["locked-governance"].lock_days = [30, 90]; }],
    ["lock days on versioned", "protection-fields", (o) => { o.protection.versioned.lock_days = [30, 90, 365]; }],
    ["another copy value", "copy", (o) => { o.copy.third = o.copy.none; }],
    ["a copy that survives account loss", "copy-account-loss", (o) => { o.copy["other-region"]["account-loss"] = true; }],
    ["a cover outside the set", "copy-covers", (o) => { o.copy["same-region"].covers = ["account-loss"]; }],
    ["another noncurrent expiry", "noncurrent-expiry", (o) => { o.noncurrent_expiry = ["30d"]; }],
    ["a forbidden key", "forbidden-key", (o) => { o.protection.versioned.recommended = true; }],
    ["a forbidden key deep", "forbidden-key", (o) => { o.regions["us-east-1"].extra = [{ chosen: 1 }]; }],
    ["another version", "version", (o) => { o.version = 2; }],
    ["another top key", "keys", (o) => { o.extra = 1; }],
  ];
  for (const [name, code, fn] of cases) it(`refuses ${name}`, () => { expect(problems(alter(optionsText, fn))).toContain(code); });
  it("refuses text that is not a mapping", () => { expect(problems("- a")).toEqual(["file"]); expect(problems(": : :\n  - [")).toEqual(["file"]); });
});

describe("spec 456 AC-16: the preflight checklist", () => {
  const items = (loadOptions(optionsText) as any).options.preflight as any[];
  it("holds the ids in order, with the approvers", () => {
    expect(items.map((i) => i.id)).toEqual([...PREFLIGHT_IDS]);
    expect(PREFLIGHT_IDS).toHaveLength(14);
    for (const i of items) expect(i.approver).toBe(["approve-provisioning", "approve-private-uploads", "approve-recovery-key-arrangements", "account-and-region", "protection-and-retention"].includes(i.id) ? "maintainer" : "operator");
  });
  it("says what the criterion lists", () => {
    const by = Object.fromEntries(items.map((i) => [i.id, `${i.asks} ${i.evidence}`]));
    expect(by["measured-size-and-change"]).toMatch(/spec 431/);
    expect(by["measured-size-and-change"]).toMatch(/run log/);
    expect(by["measured-size-and-change"]).toMatch(/measured/);
    expect(by.permissions).toMatch(/three distinct principals/);
    expect(by.permissions).toMatch(/denials/);
    expect(by.permissions).toMatch(/not the service's own requests/);
    expect(by["protection-and-retention"]).toMatch(/locked-compliance cannot be undone before its days pass/);
    expect(by["cost-within-cap"]).toMatch(/fits true/);
    expect(by["cost-within-cap"]).toMatch(/spec 022's gate/);
    expect(by["cost-within-cap"]).toMatch(/changes no cap/);
    expect(by["key-recovery"]).toMatch(/spec 447/);
    expect(by["restore-rehearsal"]).toMatch(/verified/);
    expect(by["restore-rehearsal"]).toMatch(/spec 449 AC-16/);
    expect(by["transport-reviewed"]).toMatch(/AC-1 and AC-2/);
    expect(by["store-classified"]).toMatch(/catalog entry and the store register lines/);
    expect(by["store-classified"]).toMatch(/pull request that provisions it/);
  });
  it("makes each approval the maintainer's explicit answer, that follows from nothing else", () => {
    for (const id of ["approve-provisioning", "approve-private-uploads", "approve-recovery-key-arrangements"]) {
      const asks = items.find((i) => i.id === id).asks as string;
      expect(asks).toContain(APPROVAL_PHRASE);
      expect(asks).toContain(NOT_FOLLOWING_PHRASE);
    }
  });
  it("refuses another id, order, approver or approval text", () => {
    expect(problems(alter(optionsText, (o) => { o.preflight[0].id = "other"; }))).toContain("preflight-id");
    expect(problems(alter(optionsText, (o) => { [o.preflight[0], o.preflight[1]] = [o.preflight[1], o.preflight[0]]; }))).toContain("preflight-id");
    expect(problems(alter(optionsText, (o) => { o.preflight.pop(); }))).toContain("preflight");
    expect(problems(alter(optionsText, (o) => { o.preflight[11].approver = "operator"; }))).toContain("preflight-approver");
    expect(problems(alter(optionsText, (o) => { o.preflight[0].approver = "maintainer"; }))).toContain("preflight-approver");
    expect(problems(alter(optionsText, (o) => { o.preflight[12].asks = "May data be uploaded?"; }))).toContain("preflight-approval-text");
    expect(problems(alter(optionsText, (o) => { o.preflight[0].extra = 1; }))).toContain("preflight-fields");
  });
});

describe("spec 456 AC-13: the price table's form", () => {
  const pr = (text: string, regions?: string[]) => loadPrices(text, regions);
  it("is valid, dated, sourced, and has exactly the regions of the options file", () => {
    const r = pr(pricesText);
    expect(r.ok).toBe(true);
    const p = (r as any).prices;
    expect(p.price_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p.source.length).toBeGreaterThan(0);
    expect(p.max_age_days).toBe(90);
    expect(Object.keys(p.regions).sort()).toEqual(Object.keys((loadOptions(optionsText) as any).options.regions).sort());
  });
  const bad = (fn: (o: any) => void): string[] => { const r = pr(alter(pricesText, fn)); return r.ok ? [] : r.problems; };
  it("refuses a departure from the form", () => {
    expect(bad((o) => { delete o.regions["us-west-2"]; })).toContain("prices-regions");
    expect(bad((o) => { o.regions["us-east-2"].storage_gb_month = 0; })).toContain("prices-figures");
    expect(bad((o) => { delete o.regions["us-east-2"].alarm_month; })).toContain("prices-figures");
    expect(bad((o) => { o.regions["us-east-2"].extra = 1; })).toContain("prices-figures");
    expect(bad((o) => { o.price_date = "yesterday"; })).toContain("prices-date");
    expect(bad((o) => { o.source = []; })).toContain("prices-source");
    expect(bad((o) => { o.max_age_days = 30; })).toContain("prices-max-age");
    expect(bad((o) => { o.currency = "EUR"; })).toContain("prices-currency");
    expect(pr("- a").ok).toBe(false);
  });
});
