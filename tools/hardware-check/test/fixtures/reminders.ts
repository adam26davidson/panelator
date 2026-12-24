// Fictional registers for spec 428 (reminders). Nothing here is a real order or person.
import { attempt, emptyRegister, obs, pkg, REGISTER_CANARIES, type Register } from "./registers.ts";

type R = Record<string, unknown>;

/** One attempt `try-1`, with the given actions. */
export function withActions(actions: R[]): Register {
  const r = emptyRegister();
  r.packages.push(pkg());
  r.attempts.push(attempt("try-1"));
  r.observations.push(obs("try-1", "disposition", "submitted", "2026-12-20"));
  r.actions.push(...actions);
  return r;
}

/** Attempt `a` on hold and replaced by `b` (spec 428 AC-5). */
export function replacedRegister(actions: R[]): Register {
  const r = emptyRegister();
  r.packages.push(pkg());
  r.attempts.push(attempt("a"), attempt("b", "pkg-a", "a"));
  r.observations.push(obs("a", "disposition", "on-hold", "2026-12-20"));
  r.actions.push(...actions);
  return r;
}

/** Every canary as every action's due_on, attempt, reminder, next, resolution and id, as an extra key, and more. */
export function canaryRegister(): Register {
  const r = withActions([]);
  REGISTER_CANARIES.forEach((c, i) => {
    r.actions.push({
      category: "follow-up", owner: "maintainer", state: i % 2 ? "open" : "resolved",
      due_on: c, attempt: c, reminder: c, next: c, resolution: c, id: c, [`extra${i}`]: c,
    });
  });
  return r;
}

export function datedActions(n: number): R[] {
  return Array.from({ length: n }, (_, i) => ({
    category: "follow-up", owner: "maintainer", state: "open", due_on: `2026-12-${String(1 + (i % 28)).padStart(2, "0")}`, attempt: "try-1", reminder: "automatic",
    next: "a fictional note", id: `act-${i}`,
  }));
}
