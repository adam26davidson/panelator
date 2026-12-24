// The repeat-order readiness report of spec 430: fixed words and numbers of the
// version 5 evidence summary, one line each. It reads the summary alone, so it
// can hold nothing the summary's allowlist does not. It orders nothing,
// qualifies nothing and writes only through `io`.
//
//   node tools/hardware-check/src/readiness-report.ts --register <dir> --zone <zone> --hour <hour> [--requirements <file>]
import { CONFLICTS_V5, READINESS_GATES, UNIT_CHECK_STATES, UNIT_CHECKS, type HardwareEvidenceSummaryV5 } from "./evidence-summary.ts";
import { buildSummaryV5 } from "./acceptance-summary.ts";
import type { CommandIo } from "./register-summary.ts";

export const USAGE_MESSAGE = "usage: readiness-report --register <dir> --zone <zone> --hour <hour> [--requirements <file>]";
export const FAILURE_MESSAGE = "readiness-report failed";
export const LAST_LINE = "This report orders nothing and qualifies nothing; a repeat order is the maintainer's decision.";

const NEW_CONFLICTS = CONFLICTS_V5.slice(-7);
const QUALIFICATION_WORDS = { accepted: "accepted by the maintainer", rejected: "rejected by the maintainer", "not-recorded": "not recorded", unknown: "unknown" } as const;

export function renderReadinessReport(summary: HardwareEvidenceSummaryV5): string[] {
  const acc = summary.acceptance;
  const section = acc.status === "available" ? acc : null;
  const cur = section?.current ?? null;
  const un = summary.units.status === "available" ? summary.units : null;
  const n = (v: number | null | undefined): string => (typeof v === "number" ? String(v) : "unknown");
  const lines: string[] = [];
  lines.push(`Repeat-order readiness: revision ${section ? section.revision : "unknown"}`);
  lines.push(
    `units: ${n(un?.fabricated)} fabricated, ${n(un?.assembled)} assembled, ${n(un?.received)} received, ${n(cur?.registered)} identified, ${n(un?.installed)} on the rig`,
  );
  for (const c of UNIT_CHECKS) {
    lines.push(`${c}: ${UNIT_CHECK_STATES.map((s) => `${cur ? cur.checks[c][s] : "unknown"} ${s}`).join(", ")}`);
  }
  lines.push(`acceptance: ${cur ? QUALIFICATION_WORDS[cur.qualification] : "unknown"}`);
  for (const g of READINESS_GATES) lines.push(`${g}: ${section && section.readiness[g] === "met" ? "met" : "open"}`);
  const listed = NEW_CONFLICTS.filter((c) => (summary.conflicts as readonly string[]).includes(c));
  lines.push(listed.length === 0 ? "conflicts: none" : `conflicts: ${listed.join(", ")}`);
  const open = section ? section.open_gates : READINESS_GATES.length;
  lines.push(open === 0 ? "result: every recorded gate is met" : `result: ${open} of ${READINESS_GATES.length} gates open`);
  lines.push(LAST_LINE);
  return lines;
}

export function runReadinessReport(argv: string[], io: CommandIo): number {
  try {
    const summary = buildSummaryV5(argv, io, USAGE_MESSAGE);
    if (summary === 2) return 2;
    for (const l of renderReadinessReport(summary)) io.out(`${l}\n`);
    return summary.acceptance.status === "available" && summary.acceptance.open_gates === 0 ? 0 : 1;
  } catch {
    try {
      io.err(`${FAILURE_MESSAGE}\n`);
    } catch {
      // nothing more can be said
    }
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = runReadinessReport(process.argv.slice(2), {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    now: () => new Date(),
  });
}
