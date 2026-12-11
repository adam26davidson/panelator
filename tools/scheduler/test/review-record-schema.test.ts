import { describe, expect, it } from "vitest";
import { validate } from "../src/schema/validate.ts";

const entry = { criterion: "AC-1", judged: "met", evidence: ["a/b.ts:3"], carried: false };
const res = (criteria?: unknown) => ({ verdict: "approve", findings_on_pr: [], declined_to_judge: [], ...(criteria === undefined ? {} : { criteria }) });

describe("review result criteria (spec 228 AC-2)", () => {
  it("accepts a result with and without criteria", () => {
    expect(validate("review-result", res()).ok).toBe(true);
    expect(validate("review-result", res([entry, { ...entry, criterion: "rule:agents/profiles/x/review-criteria.md criterion 2", judged: "not_applicable", evidence: [] }])).ok).toBe(true);
  });
  it("rejects the failing shapes", () => {
    const { carried: _c, ...missing } = entry;
    expect(validate("review-result", res([missing])).ok).toBe(false);
    expect(validate("review-result", res([{ ...entry, extra: 1 }])).ok).toBe(false);
    expect(validate("review-result", res([{ ...entry, judged: "partly" }])).ok).toBe(false);
    expect(validate("review-result", res([{ ...entry, criterion: "criterion 2" }])).ok).toBe(false);
    expect(validate("review-result", res([{ ...entry, evidence: [""] }])).ok).toBe(false);
  });
});

describe("stage-input re_review and claim review_record (spec 228)", () => {
  it("stage input accepts a string re_review only", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, re_review: "x" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, re_review: 1 }).ok).toBe(false);
  });
});
