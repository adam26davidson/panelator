import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";
import { MAX_SUMMARY_BYTES, summarizeV2, readSummaryV2, type RegisterInput } from "../src/evidence-summary.ts";
import { loadRegister, MAX_REGISTER_BYTES, parseRegister, projectRegister } from "../src/order-register.ts";
import { NOW } from "./fixtures/records.ts";
import {
  attempt, emptyDir, emptyRegister, ev, obs, oneAttempt, pkg, recordFor, removeMade, REGISTER_CANARIES as CAN, writeRegisterDir,
  type Register, COMMIT, COMMIT2, SHA, SHA2,
} from "./fixtures/registers.ts";

afterEach(() => {
  removeMade();
  vi.restoreAllMocks();
});

const project = (r: unknown, record: any = recordFor()) => projectRegister({ ok: true, value: r }, record, NOW);
const val = (r: RegisterInput): any => {
  if (!r.ok) throw new Error(`unreadable: ${r.reason}`);
  return r.value;
};
const proj = (r: unknown, record?: any) => val(project(r, record));
const cur = (r: unknown, record?: any) => proj(r, record).order.current;
const issues = (r: unknown) => proj(r).order.issues as { code: string; count: number }[];
const count = (r: unknown, code: string) => issues(r).find((i) => i.code === code)?.count ?? 0;
const sum = (r: unknown, record: any = recordFor()) =>
  summarizeV2({ now: NOW, record: record, register: project(r, record) });

describe("AC-1 the one file and missing access", () => {
  it("reads register.yaml and parses it", () => {
    const d = writeRegisterDir(oneAttempt());
    expect(loadRegister(d)).toEqual(parseRegister(stringify(oneAttempt())));
  });
  it("reports a missing directory and a missing file", () => {
    expect(loadRegister(`${emptyDir()}/nope`)).toEqual({ ok: false, reason: "source-missing" });
    expect(loadRegister(emptyDir())).toEqual({ ok: false, reason: "source-missing" });
  });
  it("reports a directory or a symbolic link in the file's place as unreadable", () => {
    const a = emptyDir();
    mkdirSync(join(a, "register.yaml"));
    expect(loadRegister(a)).toEqual({ ok: false, reason: "source-unreadable" });
    const b = writeRegisterDir(oneAttempt());
    const c = emptyDir();
    symlinkSync(join(b, "register.yaml"), join(c, "register.yaml"));
    expect(loadRegister(c)).toEqual({ ok: false, reason: "source-unreadable" });
  });
  it("never throws for odd paths", () => {
    expect(loadRegister("a\0b")).toEqual({ ok: false, reason: "source-unreadable" });
    expect(loadRegister(5 as any).ok).toBe(false);
  });
  it("refuses a file over the limit without reading it", () => {
    const d = writeRegisterDir("x".repeat(MAX_REGISTER_BYTES + 1));
    expect(loadRegister(d)).toEqual({ ok: false, reason: "source-malformed" });
  });
  it("is the same with canary-named and canary-filled neighbours", () => {
    const alone = writeRegisterDir(oneAttempt());
    const files: Record<string, string> = {};
    CAN.forEach((c, i) => (files[`n${i}-${c.replace(/[^A-Za-z0-9]/g, "_")}.txt`] = c));
    const near = writeRegisterDir(oneAttempt(), files);
    expect(loadRegister(near)).toEqual(loadRegister(alone));
  });
});

describe("AC-2 the format and its compatibility", () => {
  it("parses one document only and gives no parser message", () => {
    expect(parseRegister("a: [")).toEqual({ ok: false, reason: "source-malformed" });
    expect(parseRegister("a: 1\n---\nb: 2")).toEqual({ ok: false, reason: "source-malformed" });
    expect(parseRegister("a: 1")).toEqual({ ok: true, value: { a: 1 } });
  });
  it("is malformed for another schema, another version or no mapping", () => {
    for (const v of [5, [], null, { ...emptyRegister(), schema: "x" }, { ...emptyRegister(), version: 2 }, { ...emptyRegister(), version: "1" }]) {
      expect(project(v)).toEqual({ ok: false, reason: "source-malformed" });
    }
  });
  it("hands on an unreadable register and survives odd inputs", () => {
    expect(projectRegister({ ok: false, reason: "source-missing" }, undefined, NOW)).toEqual({ ok: false, reason: "source-missing" });
    expect(projectRegister(5 as any, undefined, NOW)).toEqual({ ok: false, reason: "source-malformed" });
    expect(projectRegister({ ok: true, value: emptyRegister() }, undefined, new Date("x"))).toEqual({ ok: false, reason: "source-malformed" });
  });
  it("treats absent lists as empty and a non-sequence as empty with an issue", () => {
    const r: any = { schema: "panelator-hardware-register", version: 1 };
    expect(proj(r)).toEqual({
      actions: [], units: { fabricated: null, assembled: null, received: null, installed: null },
      order: { revision: "unknown", attempts: 0, replaced: 0, current: null, issues: [] },
    });
    expect(proj({ ...r, attempts: { a: 1 }, receipts: "x" }).order.issues).toEqual([{ code: "unrecognized-value", count: 2 }]);
  });
  it("ignores keys and lists it does not name", () => {
    const plain = oneAttempt();
    const extra: any = oneAttempt();
    extra.price = "USD 1"; extra.suppliers = [{ id: "x" }]; extra.packages[0].tracking = "1Z";
    extra.attempts[0].note = "n"; extra.observations[0].payment_ref = "p"; extra.observations[0].due_on = "2026-12-30";
    expect(proj(extra)).toEqual(proj(plain));
  });
});

describe("AC-3 packages and attempts", () => {
  it("drops malformed and repeated ids with entry-malformed", () => {
    const r = emptyRegister();
    r.packages.push(pkg(), pkg(), { revision: "A2" }, 5 as any, pkg("x".repeat(65)), pkg(""));
    r.attempts.push(attempt("a"), attempt("a"), { package: "pkg-a" }, "s" as any, attempt("b"));
    expect(count(r, "entry-malformed")).toBe(8);
    expect(proj(r).order.attempts).toBe(2);
  });
  it("keeps an attempt with an unknown package, with an issue", () => {
    const r = emptyRegister();
    r.attempts.push(attempt("a", "none"));
    expect(proj(r).order.attempts).toBe(1);
    expect(count(r, "unrecognized-value")).toBe(1);
  });
  it("does not follow a bad replaces", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a", "pkg-a", "a"), attempt("b", "pkg-a", "zzz"));
    expect(proj(r).order.replaced).toBe(0);
    expect(count(r, "unrecognized-value")).toBe(2);
    expect(cur(r).replaces_earlier).toBe(false);
  });
  it("the current attempt is the last one nothing replaces", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"), attempt("b", "pkg-a", "a"), attempt("c"));
    r.observations.push(obs("b", "disposition", "on-hold", "2026-12-01"), obs("c", "disposition", "cancelled", "2026-12-02"));
    expect(cur(r).disposition).toBe("cancelled");
    r.attempts.push(attempt("d", "pkg-a", "c"));
    expect(proj(r).order).toMatchObject({ attempts: 4, replaced: 2 });
    expect(cur(r).replaces_earlier).toBe(true);
    expect(cur(r).disposition).toBe("unknown");
  });
  it("has no current attempt when each is replaced, and caps counts at 99", () => {
    const r = emptyRegister();
    r.attempts.push(attempt("a", "p", "b"), attempt("b", "p", "a"));
    expect(cur(r)).toBeNull();
    const big = emptyRegister();
    for (let i = 0; i < 150; i++) big.attempts.push(attempt(`a${i}`, "p", i > 0 ? `a${i - 1}` : undefined));
    expect(proj(big).order).toMatchObject({ attempts: 99, replaced: 99 });
  });
});

describe("AC-4 observations", () => {
  const base = () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"));
    return r;
  };
  it("an older observation appended late replaces nothing newer", () => {
    const r = base();
    r.observations.push(obs("a", "fabrication", "completed", "2026-12-10"), obs("a", "fabrication", "in-production", "2026-12-05"));
    expect(cur(r).fabrication).toBe("completed");
  });
  it("the last listed of the latest day wins, and an instant counts by its day", () => {
    const r = base();
    r.observations.push(obs("a", "shipment", "in-transit", "2026-12-10"), obs("a", "shipment", "delivered", "2026-12-10T03:00:00Z"));
    expect(cur(r).shipment).toBe("delivered");
    expect(cur(r).observed_on).toBe("2026-12-10");
  });
  it("a newer unreadable word shows unknown, never the older word", () => {
    const r = base();
    r.observations.push(obs("a", "assembly", "completed", "2026-12-05"), obs("a", "assembly", "frobnicated", "2026-12-06"));
    expect(cur(r).assembly).toBe("unknown");
    expect(count(r, "unrecognized-value")).toBe(1);
  });
  it("a written unknown is unrecognized", () => {
    const r = base();
    r.observations.push(obs("a", "assembly", "unknown", "2026-12-06"));
    expect(count(r, "unrecognized-value")).toBe(1);
  });
  it("drops entries with the matching issue", () => {
    const r = base();
    r.observations.push(
      "x" as any, obs("zz", "fabrication", "completed", "2026-12-01"), obs("a", "bogus", "completed", "2026-12-01"),
      obs("a", "fabrication", "completed", "soon"), { attempt: "a", aspect: "fabrication", state: "completed" },
      obs("a", "fabrication", "completed", "2026-02-30"),
    );
    expect(count(r, "entry-malformed")).toBe(3);
    expect(count(r, "time-malformed")).toBe(3);
    expect(cur(r).fabrication).toBe("unknown");
  });
  it("the day boundary is two days after the UTC date of now", () => {
    const r = base();
    r.observations.push(obs("a", "fabrication", "completed", "2026-12-25"));
    expect(count(r, "time-in-future")).toBe(0);
    expect(cur(r).fabrication).toBe("completed");
    r.observations.push(obs("a", "shipment", "delivered", "2026-12-26"), obs("a", "shipment", "delivered", "2026-12-26T00:00:00Z"));
    expect(count(r, "time-in-future")).toBe(2);
    expect(cur(r).shipment).toBe("unknown");
  });
  it("skips payment without an issue", () => {
    const r = base();
    r.observations.push(obs("a", "payment", "paid", "2026-12-01"), obs("a", "payment", "x", "bad"));
    expect(issues(r)).toEqual([]);
  });
  it("counts are read only for fabrication and assembly and null when bad", () => {
    const r = base();
    r.observations.push(obs("a", "fabrication", "completed", "2026-12-01", 5), obs("a", "assembly", "completed", "2026-12-01", 1000), obs("a", "shipment", "delivered", "2026-12-01", 3));
    const u = proj(r).units;
    expect(u).toEqual({ fabricated: 5, assembled: null, received: null, installed: null });
    expect(count(r, "unrecognized-value")).toBe(1);
  });
});

describe("AC-5 nothing is inherited and nothing is assumed", () => {
  it("a replacement inherits nothing (spec 563 AC-1, AC-2: null observed_on, no order issue)", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"), attempt("b", "pkg-a", "a"));
    r.observations.push(
      obs("a", "disposition", "cancelled", "2026-12-01"), obs("a", "fabrication", "completed", "2026-12-01", 5),
      obs("a", "assembly", "completed", "2026-12-01", 2), obs("a", "shipment", "delivered", "2026-12-02"), obs("a", "batch-label", "delivered", "2026-12-02"),
    );
    for (const k of ["local_package", "submission_receipt", "selected_bom", "placement_preview", "final_engineering_report"]) r.evidence.push(ev("a", k, "held", "2026-12-01"));
    r.receipts.push({ attempt: "a", boards: 2 });
    const p = proj(r);
    expect(p.order.current).toMatchObject({
      disposition: "unknown", batch_label: "unknown", fabrication: "unknown", assembly: "unknown", shipment: "unknown", replaces_earlier: true,
      evidence: { local_package: "unknown", submission_receipt: "unknown", selected_bom: "unknown", placement_preview: "unknown", final_engineering_report: "unknown" },
      observed_on: null,
    });
    expect(p.order).toMatchObject({ attempts: 2, replaced: 1 });
    expect(p.units.received).toBeNull();
    expect(sum(r).order).toMatchObject({ status: "available", current: { age_days: null, freshness: "unknown" } });
    expect(sum(r).issues.filter((i) => i.section === "order")).toEqual([]);
  });
  it("spec 563 AC-2: a current attempt whose only entries are not kept has observed_on null and counts no field-missing", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"));
    r.observations.push(obs("a", "payment", "paid", "2026-12-05"), obs("a", "fabrication", "completed", "2026-13-45"));
    expect(proj(r).order.current).toMatchObject({ observed_on: null });
    const s = sum(r);
    expect(s.order).toMatchObject({ status: "available", current: { age_days: null, freshness: "unknown" } });
    expect(s.issues.filter((i) => i.section === "order" && i.code === "field-missing")).toEqual([]);
  });
  it("a disposition change leaves the job states and receipts as observed", () => {
    for (const d of ["on-hold", "under-investigation", "cancelled"]) {
      const r = emptyRegister();
      r.packages.push(pkg());
      r.attempts.push(attempt("a"));
      r.observations.push(
        obs("a", "fabrication", "in-production", "2026-12-01", 4), obs("a", "assembly", "review", "2026-12-01"),
        obs("a", "shipment", "in-transit", "2026-12-02"), obs("a", "disposition", d, "2026-12-03"),
      );
      r.receipts.push({ attempt: "a", boards: 3 });
      expect(cur(r)).toMatchObject({ disposition: d, fabrication: "in-production", assembly: "review", shipment: "in-transit" });
      expect(proj(r).units).toMatchObject({ fabricated: 4, received: 3 });
    }
  });
  it("a batch label fills neither fabrication nor assembly", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"));
    r.observations.push(obs("a", "batch-label", "in-production", "2026-12-01"));
    expect(cur(r)).toMatchObject({ batch_label: "in-production", fabrication: "unknown", assembly: "unknown" });
  });
  it("fabrication and assembly are independent", () => {
    for (const [f, a] of [["completed", "in-production"], ["in-production", "completed"]]) {
      const r = emptyRegister();
      r.packages.push(pkg());
      r.attempts.push(attempt("a"));
      r.observations.push(obs("a", "fabrication", f!, "2026-12-01"), obs("a", "assembly", a!, "2026-12-01"));
      expect(cur(r)).toMatchObject({ fabrication: f, assembly: a });
    }
  });
});

describe("AC-6 package identity", () => {
  const one = (p: Record<string, unknown> = pkg()) => {
    const r = emptyRegister();
    r.packages.push(p);
    r.attempts.push(attempt("a"));
    return r;
  };
  it("matches the record", () => {
    expect(cur(one())).toMatchObject({ package: "matches-record" });
    expect(proj(one()).order.revision).toBe("A2");
  });
  it("differs when any of the three differs", () => {
    expect(cur(one(pkg("pkg-a", "A3"))).package).toBe("differs-from-record");
    expect(cur(one(pkg("pkg-a", "A2", COMMIT2))).package).toBe("differs-from-record");
    expect(cur(one(pkg("pkg-a", "A2", COMMIT, SHA2))).package).toBe("differs-from-record");
  });
  it("is unknown in every other case", () => {
    expect(cur(one(pkg("pkg-a", "a2"))).package).toBe("unknown");
    expect(proj(one(pkg("pkg-a", "a2"))).order.revision).toBe("unknown");
    expect(cur(one(pkg("pkg-a", "A2", "abc"))).package).toBe("unknown");
    expect(cur(one(pkg("pkg-a", "A2", "A".repeat(40)))).package).toBe("unknown");
    expect(cur(one(pkg("pkg-a", "A2", COMMIT, "zz"))).package).toBe("unknown");
    expect(val(projectRegister({ ok: true, value: one() }, undefined, NOW)).order.current.package).toBe("unknown");
    expect(val(projectRegister({ ok: true, value: one() }, { ok: false, reason: "source-missing" }, NOW)).order.current.package).toBe("unknown");
    for (const bad of [{ revision: "x" }, { design_commit: "abc" }, { gerber_sha256: 5 }, { revision: undefined }]) {
      expect(cur(one(), recordFor(bad)).package).toBe("unknown");
    }
    const noPkg = emptyRegister();
    noPkg.attempts.push(attempt("a", "missing"));
    expect(cur(noPkg).package).toBe("unknown");
  });
  it("two attempts may share a package and carry no hash", () => {
    const r = one();
    r.attempts.push(attempt("b", "pkg-a", "a"));
    expect(cur(r).package).toBe("matches-record");
    expect(JSON.stringify(proj(r))).not.toMatch(/[0-9a-f]{40}/);
  });
});

describe("AC-7 evidence", () => {
  it("is chosen as observations are and never a pass", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"));
    r.evidence.push(
      ev("a", "local_package", "held", "2026-12-01"), ev("a", "selected_bom", "pending", "2026-12-01"),
      ev("a", "selected_bom", "unavailable", "2026-12-04"), ev("a", "selected_bom", "held", "2026-12-02"),
      ev("a", "placement_preview", "held", "2026-12-01"), ev("a", "placement_preview", "weird", "2026-12-02"),
    );
    expect(cur(r).evidence).toEqual({
      local_package: "held", submission_receipt: "unknown", selected_bom: "unavailable", placement_preview: "unknown", final_engineering_report: "unknown",
    });
    expect(cur(r).observed_on).toBe("2026-12-04");
    expect(sum(r).conflicts).not.toContain("prototype-result-before-receipt");
  });
  it("drops invalid entries as observations are dropped", () => {
    const r = emptyRegister();
    r.attempts.push(attempt("a"));
    r.evidence.push(ev("a", "payment", "held", "2026-12-01"), ev("zz", "local_package", "held", "2026-12-01"), ev("a", "local_package", "held", "x"), ev("a", "local_package", "held", "2027-01-30"));
    expect(count(r, "entry-malformed")).toBe(2);
    expect(count(r, "time-malformed")).toBe(1);
    expect(count(r, "time-in-future")).toBe(1);
  });
});

describe("AC-8 actions", () => {
  it("lists open before resolved, each in order, and hands on words only", () => {
    const r = emptyRegister();
    r.actions.push(
      { category: "hold", owner: "maintainer", state: "resolved", next: "n" }, { category: "follow-up", owner: "shipper", state: "open" },
      7 as any, { category: "zzz", owner: 3, state: "wat" }, { category: "unit-test", owner: "manufacturer", state: "resolved" },
    );
    expect(proj(r).actions).toEqual([
      { category: "follow-up", owner: "shipper", state: "open" }, { category: null, owner: null, state: null },
      { category: "hold", owner: "maintainer", state: "resolved" }, { category: "unit-test", owner: "manufacturer", state: "resolved" },
    ]);
    expect(count(r, "entry-malformed")).toBe(1);
    const s = sum(r);
    expect(s.issues.find((i) => i.section === "actions" && i.code === "unrecognized-value")?.count).toBe(3);
  });
  it("the limit of 16 drops resolved actions before open ones", () => {
    const r = emptyRegister();
    for (let i = 0; i < 10; i++) r.actions.push({ category: "hold", owner: "maintainer", state: "resolved" });
    for (let i = 0; i < 10; i++) r.actions.push({ category: "follow-up", owner: "maintainer", state: "open" });
    const s = sum(r);
    const a = s.actions.status === "available" ? s.actions : null;
    expect(a?.entries.filter((e) => e.state === "open").length).toBe(10);
    expect(a?.truncated).toBe(true);
  });
});

describe("AC-9 receipts and unit counts", () => {
  const base = () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    r.attempts.push(attempt("a"));
    r.observations.push(obs("a", "fabrication", "completed", "2026-12-01", 5), obs("a", "assembly", "completed", "2026-12-02", 2));
    r.receipts.push({ attempt: "a", boards: 2 }, { attempt: "a", boards: 3 });
    return r;
  };
  it("sums receipts and flags nothing at five", () => {
    const s = sum(base());
    expect(s.units).toEqual({ status: "available", fabricated: 5, assembled: 2, received: 5, installed: null });
    expect(s.conflicts).toEqual([]);
    expect(JSON.stringify(s)).not.toMatch(/:7[,}]/);
  });
  it("flags more received than fabricated", () => {
    const r = base();
    r.receipts.push({ attempt: "a", boards: 2 });
    const s = sum(r);
    expect(s.units).toMatchObject({ received: 7 });
    expect(s.conflicts).toContain("units-exceed-fabricated");
  });
  it("received is null with no receipt, never 0, and capped", () => {
    const r = base();
    r.receipts.length = 0;
    expect(proj(r).units.received).toBeNull();
    r.receipts.push({ attempt: "a", boards: 0 });
    expect(proj(r).units.received).toBe(0);
    for (let i = 0; i < 5; i++) r.receipts.push({ attempt: "a", boards: 999 });
    expect(proj(r).units.received).toBe(999);
  });
  it("drops bad receipts and ignores other attempts' receipts", () => {
    const r = base();
    r.attempts.push(attempt("b", "pkg-a", "a"));
    r.receipts.push({ attempt: "zz", boards: 1 }, { attempt: "a", boards: 1000 }, { attempt: "a", boards: "2" }, 4 as any, { attempt: "b", boards: 9 });
    expect(count(r, "entry-malformed")).toBe(4);
    expect(proj(r).units).toEqual({ fabricated: null, assembled: null, received: 9, installed: null });
  });
  it("is all null with no current attempt", () => {
    expect(proj(emptyRegister()).units).toEqual({ fabricated: null, assembled: null, received: null, installed: null });
  });
});

describe("AC-14 sensitive input and the bound", () => {
  const c = (i: number) => CAN[i % CAN.length]!;
  const everything = (): any => {
    const r: any = { schema: "panelator-hardware-register", version: 1 };
    const e = (n: number) => ({
      id: c(n), revision: c(n + 1), design_commit: c(n + 2), gerber_sha256: c(n + 3), package: c(n), replaces: c(n + 4), attempt: c(n),
      aspect: c(n + 1), kind: c(n + 2), state: c(n + 3), observed: c(n + 4), count: c(n + 5), boards: c(n + 6), category: c(n), owner: c(n + 1),
      order_ref: c(n), note: c(n + 1), cost: c(n + 2), due_on: c(n + 3), tracking: c(n + 4), [c(n + 5)]: c(n + 6), nested: { [c(n)]: [c(n + 1)] },
    });
    for (const l of ["packages", "attempts", "observations", "evidence", "actions", "receipts"]) r[l] = [e(0), e(3), e(5)];
    r[c(2)] = [e(1)];
    r.order_ref = c(0);
    return r;
  };
  const check = (v: unknown, record: any = { ok: true, value: { prototype: { revision: c(0), design_commit: c(1), gerber_sha256: c(2) } } }) => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")];
    const p = projectRegister({ ok: true, value: v }, record, NOW);
    const s = summarizeV2({ now: NOW, record, register: p });
    const text = JSON.stringify(p) + JSON.stringify(s);
    for (const k of CAN) expect(text).not.toContain(k);
    for (const sp of spies) expect(sp).not.toHaveBeenCalled();
    expect(readSummaryV2(JSON.parse(JSON.stringify(s))).ok).toBe(true);
  };
  it("leaks nothing from a register full of canaries", () => check(everything()));
  it("leaks nothing when canaries are valid ids and every key read", () => {
    const r = emptyRegister();
    r.packages.push({ ...pkg(c(0), "A2"), order_ref: c(1) });
    r.attempts.push({ ...attempt(c(1), c(0)), note: c(2) }, attempt(c(2), c(0), c(1)));
    r.observations.push({ ...obs(c(2), "fabrication", "completed", "2026-12-01", 3), cost: c(3) });
    r.evidence.push({ ...ev(c(2), "local_package", "held", "2026-12-01"), [c(4)]: c(5) });
    r.receipts.push({ attempt: c(2), boards: 2, tracking: c(6) });
    r.actions.push({ category: "hold", owner: "maintainer", state: "open", due_on: c(7), next: c(8) });
    check(r);
  });
  it("leaks nothing through invalid YAML, other schema or other version, or neighbour files", () => {
    for (const text of [`a: [${c(0)}`, `schema: ${c(1)}\nversion: 1\nx: ${c(2)}`, `schema: panelator-hardware-register\nversion: 9\nx: ${c(3)}`]) {
      const d = writeRegisterDir(text, { [`${c(1).replace(/[^A-Za-z0-9]/g, "_")}.txt`]: c(4) });
      const p = projectRegister(loadRegister(d), undefined, NOW);
      const text2 = JSON.stringify(p) + JSON.stringify(summarizeV2({ now: NOW, register: p }));
      for (const k of CAN) expect(text2).not.toContain(k);
    }
  });
  it("stays within MAX_SUMMARY_BYTES for a register of MAX_REGISTER_BYTES", () => {
    const r = emptyRegister();
    r.packages.push(pkg());
    let text = "";
    const head = stringify({ schema: r.schema, version: 1 });
    const parts: string[] = [];
    const add = (label: string, make: (i: number) => unknown, n: number) => {
      const items = Array.from({ length: n }, (_, i) => make(i));
      parts.push(stringify({ [label]: items }));
    };
    add("packages", () => pkg(), 1);
    add("attempts", (i) => attempt(`a${i}`, "pkg-a", i ? `a${i - 1}` : undefined), 3000);
    add("observations", (i) => obs(`a${i % 3000}`, ["fabrication", "assembly", "shipment", "disposition", "batch-label"][i % 5]!, "completed", "2026-12-01", 5), 4000);
    add("evidence", (i) => ev(`a${i % 3000}`, "local_package", "held", "2026-12-01"), 2000);
    add("actions", () => ({ category: "hold", owner: "maintainer", state: "open", next: "x".repeat(20) }), 2000);
    add("receipts", (i) => ({ attempt: `a${i % 3000}`, boards: 1 }), 3000);
    text = head + parts.join("");
    text += `# ${"x".repeat(Math.max(0, MAX_REGISTER_BYTES - Buffer.byteLength(text) - 3))}\n`;
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_REGISTER_BYTES);
    const d = writeRegisterDir(text);
    const reg = loadRegister(d);
    expect(reg.ok).toBe(true);
    const s = summarizeV2({ now: NOW, record: recordFor(), register: projectRegister(reg, recordFor(), NOW) });
    expect(Buffer.byteLength(JSON.stringify(s))).toBeLessThanOrEqual(MAX_SUMMARY_BYTES);
    expect(readSummaryV2(s).ok).toBe(true);
    expect(s.order.status).toBe("available");
  }, 60000);
});

describe("AC-17 no access beyond the two directories", () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
  const text = (f: string) => readFileSync(join(dir, f), "utf8");
  const specifiers = (f: string) =>
    [...text(f).matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)].map((m) => m[1]!);
  const own = /^\.\/[a-z-]+\.ts$/;

  it("the projection module imports only the summary module, yaml and node:fs", () => {
    expect(specifiers("order-register.ts").sort()).toEqual(["./evidence-summary.ts", "./evidence-summary.ts", "node:fs", "yaml"]);
  });
  it("the two command modules import only the package's modules and four node modules", () => {
    for (const f of ["register-summary.ts", "register-drill.ts"]) {
      const sp = specifiers(f);
      expect(sp.length).toBeGreaterThan(0);
      for (const x of sp) expect(own.test(x) || ["node:fs", "node:path", "node:url", "node:crypto"].includes(x), `${f}: ${x}`).toBe(true);
    }
  });
  it("names no environment, home directory, process start, socket or writing function", () => {
    const forbidden = new RegExp(
      [
        "process\\.env", "homedir", "\\.local/share", "child_process", "node:(net|http|https|http2|dgram|tls|dns|worker_threads|cluster|vm)\\b", "createServer",
        "(?<![.\\w])(exec|execSync|execFile|spawn|spawnSync|fork)\\s*\\(",
        "\\b(writeFile|appendFile|createWriteStream|writeSync|rename|unlink|rm|rmdir|mkdir|mkdtemp|copyFile|cp|truncate|ftruncate|chmod|chown|symlink|link|utimes)(Sync)?\\s*\\(",
      ].join("|"),
    );
    for (const f of ["order-register.ts", "register-summary.ts", "register-drill.ts"]) expect(text(f)).not.toMatch(forbidden);
  });
  it("the command modules start only when they are the entry module", () => {
    for (const f of ["register-summary.ts", "register-drill.ts"]) {
      const t = text(f);
      expect(t.match(/process\.(argv|stdout|stderr|exitCode)/g)?.length).toBeGreaterThan(0);
      expect(t.slice(0, t.indexOf("if (import.meta.main)"))).not.toMatch(/process\./);
    }
  });
  it("spec 563 AC-3: the projection module names no process", () => {
    expect(text("order-register.ts")).not.toMatch(/\bprocess\b/);
  });
  it("spec 563 AC-3: each command module names process only after its entry guard, and only its argv, streams and exit code", () => {
    for (const f of ["register-summary.ts", "register-drill.ts"]) {
      const t = text(f);
      const guard = t.indexOf("if (import.meta.main)");
      expect(guard, f).toBeGreaterThan(-1);
      const hits = [...t.matchAll(/\bprocess\b/g)];
      expect(hits.length, f).toBeGreaterThan(0);
      for (const m of hits) {
        expect(m.index!, `${f} @${m.index}`).toBeGreaterThan(guard);
        expect(t.slice(m.index! + 7, m.index! + 20), `${f} @${m.index}`).toMatch(/^\.(argv|stdout|stderr|exitCode)\b/);
      }
    }
  });
  it("spec 563 AC-3: no process is started, Sync forms included", () => {
    for (const f of ["order-register.ts", "register-summary.ts", "register-drill.ts"]) {
      expect(text(f), f).not.toMatch(/(?<![.\w])(exec|execFile|spawn|fork)(Sync)?\s*\(|child_process/);
    }
  });
});
