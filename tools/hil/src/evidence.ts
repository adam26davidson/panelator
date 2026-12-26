// The second artifact of a HIL run (spec 478): the whole publication-safe console and the relay stubs' events, kept
// apart from the bounded result. Everything here works on text that is already final; nothing is spooled raw.
import { renameSync, rmSync, writeFileSync } from "node:fs";
import type { StubEvent } from "./relay-stub.ts";

export interface EvidenceIdentity {
  sha: string;
  run_id: number;
  kind: string;
}

/** One relay stub of the run, its events already sanitized, one JSON object per line. */
export interface StubSection {
  ordinal: number;
  startedBy: string;
  lines: string[];
}

/** The started_by of a stub that no test started (the harness itself, outside the suite loop). */
export const HARNESS_LABEL = "(harness)";

/** The evidence text: header, console section, one section per stub. No size cap and no selection. */
export function formatEvidence(id: EvidenceIdentity, console_: string, stubs: StubSection[]): string {
  const out: string[] = [
    "# panelator HIL evidence (spec 478)",
    `sha: ${id.sha}`,
    `run_id: ${id.run_id}`,
    `kind: ${id.kind}`,
    "",
    "## console",
  ];
  out.push(console_ === "" ? "(no board text was read in this run)" : console_.replace(/\n$/, ""));
  out.push("", "## relay stubs");
  if (stubs.length === 0) out.push("(no relay stub was started in this run)");
  for (const s of stubs) {
    out.push("", `### stub ${s.ordinal} started_by=${s.startedBy}`);
    out.push(...(s.lines.length === 0 ? ["(this stub has no events)"] : s.lines));
  }
  return `${out.join("\n")}\n`;
}

function scrub(value: unknown, redact: (text: string) => string): unknown {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map((v) => scrub(v, redact));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[redact(k)] = scrub(v, redact);
    return out;
  }
  return value;
}

/** One redacted JSON line per event, in order. The input events are not changed. */
export function sanitizeEvents(events: readonly StubEvent[], redact: (text: string) => string): string[] {
  return events.map((e) => redact(JSON.stringify(scrub(e, redact))));
}

const staging = (path: string): string => `${path}.tmp`;

/** Removes the evidence file and its staging file, when present. */
export function clearEvidence(path: string): void {
  rmSync(path, { force: true, recursive: true });
  rmSync(staging(path), { force: true, recursive: true });
}

/** Writes the finalized text through a staging file beside `path`. A failure leaves no file of this attempt, and its message holds none of the text. */
export function publish(path: string, text: string): void {
  const tmp = staging(path);
  try {
    writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true, recursive: true });
    const code = (e as NodeJS.ErrnoException).code ?? "error";
    throw new Error(`the evidence file ${path} could not be written: ${code}`);
  }
}
