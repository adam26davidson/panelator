// Fictional units, logs and acceptances for spec 430. Nothing here is a real board, serial number or person.
import { RECONCILIATION_CHECKS, UNIT_CHECKS } from "../../src/evidence-summary.ts";
import { projectAcceptance } from "../../src/unit-acceptance.ts";
import { projectRegister } from "../../src/order-register.ts";
import { summarizeV5 } from "../../src/evidence-summary.ts";
import { attempt, ev, COMMIT, COMMIT2, emptyRegister, obs, pkg, recordFor, type Register } from "./registers.ts";
import { baseRecord, NOW } from "./records.ts";

type R = Record<string, unknown>;
export { COMMIT, COMMIT2, NOW };
export const TRY = "try-1";

export interface UnitsRegister extends Register {
  units: R[];
  unit_log: R[];
  acceptances: R[];
}

/** One attempt of five fabricated boards, two of them assembled, and no unit yet. */
export function unitsRegister(receipts: number[] = [2, 3]): UnitsRegister {
  const r = emptyRegister() as UnitsRegister;
  r.packages.push(pkg());
  r.attempts.push(attempt(TRY));
  r.observations.push(obs(TRY, "disposition", "completed", "2026-12-10"));
  r.observations.push(obs(TRY, "fabrication", "completed", "2026-12-10", 5));
  r.observations.push(obs(TRY, "assembly", "completed", "2026-12-10", 2));
  for (const boards of receipts) r.receipts.push({ attempt: TRY, boards, observed: "2026-12-12" });
  r.units = [];
  r.unit_log = [];
  r.acceptances = [];
  return r;
}

export const unit = (id: string, kind = "assembled", attempt_ = TRY): R => ({ id, attempt: attempt_, kind, serial: "fictional-serial" });
export const result = (u: string, check: string, state: string, observed: string, o: R = {}): R => ({
  unit: u, event: "result", check, state, observed, source: "maintainer", power: "external", peripherals: ["devkit", "panel"], firmware: COMMIT, ...o,
});
export const rework = (u: string, observed: string): R => ({ unit: u, event: "rework", observed });
export const assign = (u: string, to: string, observed: string, peripherals: string[] = []): R => ({ unit: u, event: "assignment", to, observed, peripherals });
export const accept = (units: string[], observed: string, o: R = {}): R => ({ attempt: TRY, decision: "accepted", by: "maintainer", observed, units, ...o });
/** Seven established passes for a unit, all on one day. */
export const passAll = (u: string, observed = "2026-12-15"): R[] => UNIT_CHECKS.map((c) => result(u, c, "passed", observed));

export const ok = (value: unknown) => ({ ok: true as const, value });

export function project(reg: unknown, now = NOW, record: unknown = ok(baseRecord())): any {
  const p = projectAcceptance(ok(reg), record as any, now) as any;
  return p.ok ? p.value : p;
}
export const current = (reg: unknown, now = NOW): any => project(reg, now).current;

const met = { state: "met", reasons: [] };
export function reconciliationValue(over: R = {}): R {
  return {
    revision: "A2", checks: Object.fromEntries(RECONCILIATION_CHECKS.map((k) => [k, met])),
    counts: { required: 7, selected: 7, assembled: 7, omitted: 0, substituted: 0, rotation_changes: 0, exports_other_attempts: 0 },
    observed_on: "2026-12-20", issues: [], ...over,
  };
}

/** A public record whose gates are all passed, with a carrier and a panel attached. */
export function passedRecord(): R {
  const r = baseRecord() as any;
  for (const k of Object.keys(r.prototype.evidence)) r.prototype.evidence[k] = "passed";
  r.rig.connection = "external-power";
  r.rig.carrier_attached = true;
  r.rig.panel_attached = true;
  return r;
}

export interface SumOpts { record?: unknown; reconciliation?: unknown; acceptance?: unknown; now?: Date; actions?: R[] }
/** The version 5 summary of a register, made as the command makes it. */
export function sum5(reg: unknown, o: SumOpts = {}): any {
  const now = o.now ?? NOW;
  const record = "record" in o ? (o.record as any) : ok(baseRecord());
  const full = { ...(reg as R), actions: o.actions ?? (reg as R).actions };
  const rg = ok(full);
  return summarizeV5({
    now, record, register: projectRegister(rg, record, now),
    reconciliation: "reconciliation" in o ? (o.reconciliation as any) : ok(reconciliationValue()),
    acceptance: "acceptance" in o ? (o.acceptance as any) : projectAcceptance(rg, record, now),
  });
}

/** Two assembled units with seven passes each, one on the rig with a panel, accepted by the maintainer: every gate is met. */
export function allMet(): { reg: UnitsRegister; opts: SumOpts } {
  const reg = unitsRegister();
  for (const k of ["local_package", "selected_bom", "placement_preview", "final_engineering_report"]) reg.evidence.push(ev(TRY, k, "held", "2026-12-11"));
  reg.units.push(unit("a"), unit("b"), unit("c", "bare"), unit("d", "bare"), unit("e", "bare"));
  reg.unit_log.push(...passAll("a"), ...passAll("b"), assign("a", "rig", "2026-12-16", ["devkit", "panel"]), assign("b", "bench", "2026-12-16"));
  reg.acceptances.push(accept(["a", "b"], "2026-12-17"));
  return { reg, opts: { record: ok(passedRecord()) } };
}
export { recordFor };
