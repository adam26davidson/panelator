// Renderer of the rig paragraph of spec 426 AC-4. A pure function of a hardware
// evidence summary (spec 425): no clock, no environment, no access. Every dynamic
// part of the text is a list member, a day, an instant or a bounded integer of the
// summary; every other word is a fixed sentence of this module.
import type { HardwareEvidenceSummary, ReportedWiring, HostObservation, Tri } from "./evidence-summary.ts";

export const RIG_HEADING = "Rig evidence (panelator-hardware-evidence version 1";
export const MAX_RIG_TEXT_BYTES = 3072;

export const OPTICAL_SENTENCES = {
  unavailable:
    "no panel is reported attached, so nobody is to be asked to scan a QR code on the panel, read a code from it or look at it; software questions use protected test-frame evidence and optical checks stay unverified",
  "reported-available":
    "the maintainer's current report says an optical check is possible; this is a report and not an observation",
  unknown:
    "no optical or on-panel check is requested on this evidence; the wiring is asked about first if one is needed",
} as const;

export const LIMITS_LINE =
  "- Limits: a serial candidate does not establish board identity, an attached carrier, ribbon or panel, external power or visible output; a HIL run establishes what its commit's tests compared, never optical output; only the HIL workflow opens, resets or flashes the board; wiring changes only by the maintainer's report in the record.";

const tri = (v: Tri): string => (v === true ? "yes" : v === false ? "no" : "unknown");

function wiringLine(w: HardwareEvidenceSummary["reported_wiring"]): string {
  if (w.status !== "available") {
    return `- Reported wiring: unavailable (${w.reason}); this is not evidence of any wiring.`;
  }
  const r: ReportedWiring = w;
  const age = r.age_days === null ? "unknown" : String(r.age_days);
  let s = `- Reported wiring: source ${r.source}, reported_on ${r.reported_on ?? "unknown"}, age_days ${age}, freshness ${r.freshness}, devkit ${r.devkit}, connection ${r.connection}, carrier_attached ${tri(r.carrier_attached)}, panel_attached ${tri(r.panel_attached)}.`;
  if (r.freshness === "stale") s += " This report is history and its age attaches and detaches nothing.";
  return s;
}

function hostLine(h: HardwareEvidenceSummary["host_observation"]): string {
  if (h.status !== "available") {
    return `- Rig host observation: unavailable (${h.reason}); this says nothing about what is connected.`;
  }
  const o: HostObservation = h;
  let s = `- Rig host observation: serial ${o.serial}`;
  if (o.latest) {
    s += `, latest ${o.latest.serial} at ${o.latest.observed_at} (age_s ${o.latest.age_s}), freshness ${o.freshness}`;
  } else {
    s += ", no observation from the rig host is at hand and this says nothing about what is connected";
  }
  s += o.last_candidate
    ? `, last_candidate ${o.last_candidate.observed_at}.`
    : ", no candidate is recorded.";
  if (o.other_host > 0) s += " A cloud runner cannot observe the rig.";
  if (o.freshness === "stale") s += " The observation is past and the present state unknown.";
  if (o.serial === "absent") s += " An absent serial candidate is not evidence about a panel or a carrier.";
  if (o.serial === "ambiguous") s += " No port is chosen, opened or reset.";
  return s;
}

export function renderRigContext(summary: HardwareEvidenceSummary): string {
  const lines: string[] = [];
  lines.push(`${RIG_HEADING}), generated_at ${summary.generated_at}: reported and observed facts are separate.`);
  lines.push(wiringLine(summary.reported_wiring));
  const optical = summary.reported_wiring.status === "available" ? summary.reported_wiring.optical_checks : "unknown";
  lines.push(`- Optical checks: ${optical}; ${OPTICAL_SENTENCES[optical]}.`);
  lines.push(hostLine(summary.host_observation));
  lines.push(
    summary.conflicts.length === 0
      ? "- Conflicts: none."
      : `- Conflicts: ${summary.conflicts.join(", ")}; both values stand as given and the wiring is asked about, not inferred.`,
  );
  const unread = summary.issues
    .filter((i) => i.section === "record" || i.section === "reported_wiring" || i.section === "host_observation")
    .reduce((n, i) => n + i.count, 0);
  if (summary.issues.some((i) => i.section === "record" || i.section === "reported_wiring" || i.section === "host_observation")) {
    lines.push(`- Unread input: ${unread} entries or fields could not be read.`);
  }
  lines.push(LIMITS_LINE);
  return lines.join("\n");
}
