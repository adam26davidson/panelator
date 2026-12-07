import type { TriageEntry } from "./input.ts";

const REF = /^issue:([1-9]\d*)$/;
const positive = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

/**
 * Spec 145 AC-1, AC-2: the issues the filer's genuine `rewrite` rows replaced with `issue`, directly or through
 * a chain of rewrites. Keyed by predecessor; `replacedAt` is the `at` of the row that rewrote it, `via` the issues
 * from its successor up to and including `issue`. A predecessor with two different successors is in no lineage,
 * and a walk back that reaches `issue` again gives an empty lineage. Pure: the caller reads the rows.
 */
export function rewriteLineage(triage: TriageEntry[], issue: number): Map<number, { replacedAt: string; via: number[] }> {
  const successor = new Map<number, { to: number; at: string } | "ambiguous">();
  for (const t of triage) {
    if (t.outcome !== "rewrite" || t.failed === true) continue;
    const m = typeof t.ref === "string" ? REF.exec(t.ref) : null;
    if (!m) continue;
    const from = Number(m[1]);
    if (!positive(t.issue) || t.issue === from) continue;
    const prev = successor.get(from);
    if (prev === undefined) successor.set(from, { to: t.issue, at: t.at });
    else if (prev !== "ambiguous") {
      if (prev.to !== t.issue) successor.set(from, "ambiguous");
      else if (Date.parse(t.at) < Date.parse(prev.at)) successor.set(from, { to: t.issue, at: t.at });
    }
  }
  const preds = new Map<number, number[]>();
  for (const [from, s] of successor) {
    if (s === "ambiguous") continue;
    preds.set(s.to, [...(preds.get(s.to) ?? []), from]);
  }
  const out = new Map<number, { replacedAt: string; via: number[] }>();
  const walk = (node: number, via: number[]): boolean => {
    for (const p of preds.get(node) ?? []) {
      if (p === issue) return false;
      if (out.has(p)) continue;
      const s = successor.get(p) as { to: number; at: string };
      out.set(p, { replacedAt: s.at, via });
      if (!walk(p, [p, ...via])) return false;
    }
    return true;
  };
  return walk(issue, [issue]) ? out : new Map();
}
