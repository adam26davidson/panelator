import { ABANDONED_LABEL, CLAIM_LABEL } from "../chain/machine.ts";
import type { Config } from "../config.ts";
import { specNamesFirmware } from "../firmware/paths.ts";
import {
  authorityGate, specPresentGate, uiDesignGate, validatedGate, VALIDATED_LABEL, type GateResult,
} from "../gates/index.ts";
import { ignore } from "../gates/types.ts";
import { specPathFromIssueBody } from "../spec/link.ts";
import { parseSpec } from "../spec/parse.ts";
import type { IssueData } from "../types.ts";

export interface SelectContext {
  appBot: string;
  maintainer: string;
  labels: Config["labels"];
  claimed: Set<number>;
  /** Reads any repo-relative file on main (specs and their parent designs); null when absent. */
  readSpec: (path: string) => string | null;
  listDesign: (specPath: string) => string[];
  /** Spec 070 AC-5: present while the test board is bricked or absent. */
  firmwareHold?: { issues: Set<number>; paths: string[] };
}

export interface Decision {
  issue: number;
  gate: string;
  result: GateResult;
}

const SKIP_PREFIX = "needs-";
const BLOCKED = "blocked";

export interface Selection {
  eligible: IssueData[];
  decisions: Decision[];
  /** AC-19: the spec-present failure of each eligible issue whose spec is missing or incomplete; its chain starts at the spec stage. */
  specProblems: Map<number, string>;
  /** Spec 029 AC-1: the UI-design failure of each eligible issue whose UI spec lacks its design; its chain starts at the design stage. */
  designProblems: Map<number, string>;
}

/** What `selectEligible` does with an issue before any gate: drop it silently, drop it with a decision, or run the gates. */
export type PreGate = "skip" | "gates" | Decision;

/** The checks before the authority gate; the loop asks them too, to choose whose label events to read (spec 343 AC-3). */
export function preGate(issue: IssueData, ctx: SelectContext): PreGate {
  if (ctx.claimed.has(issue.number)) return "skip";
  if (issue.labels.includes(CLAIM_LABEL) || issue.labels.includes(BLOCKED) || issue.labels.includes(ABANDONED_LABEL) || issue.labels.some((l) => l.startsWith(SKIP_PREFIX))) return "skip";

  // Spec 168 AC-1: an assigned issue is a person's until the last assignee is removed.
  if (issue.assignees?.length) return { issue: issue.number, gate: "assigned", result: ignore(`assigned to ${issue.assignees.map((a) => `@${a}`).join(", ")}`) };

  const hold = ctx.firmwareHold;
  if (hold && (hold.issues.has(issue.number) || specNamesFirmware(specText(issue, ctx) ?? "", hold.paths))) return "skip";
  return "gates";
}

export function selectEligible(issues: IssueData[], ctx: SelectContext): Selection {
  const eligible: IssueData[] = [];
  const decisions: Decision[] = [];
  const specProblems = new Map<number, string>();
  const designProblems = new Map<number, string>();
  for (const issue of issues) {
    const pre = preGate(issue, ctx);
    if (pre !== "gates") {
      if (pre !== "skip") decisions.push(pre);
      continue;
    }

    const steps: [string, () => GateResult][] = [
      ["authority", () => authorityGate(issue, ctx.appBot, ctx.maintainer, VALIDATED_LABEL)],
      ["validated", () => validatedGate(issue, VALIDATED_LABEL)],
      ["spec-present", () => specPresentGate(issue, specText(issue, ctx), ctx.readSpec)],
      ["ui-design", () => uiDesignGate(parsedSpec(issue, ctx), ctx.listDesign(specPathFromIssueBody(issue.body) ?? ""))],
    ];
    let failed = false;
    for (const [gate, run] of steps) {
      const result = run();
      if (!result.ok) {
        decisions.push({ issue: issue.number, gate, result });
        if (gate === "spec-present" && result.action === "ignore") {
          specProblems.set(issue.number, result.reason);
          eligible.push(issue);
        }
        if (gate === "ui-design" && result.action === "ignore") {
          designProblems.set(issue.number, result.reason);
          eligible.push(issue);
        }
        failed = true;
        break;
      }
    }
    if (!failed) {
      decisions.push({ issue: issue.number, gate: "eligible", result: { ok: true } });
      eligible.push(issue);
    }
  }
  return { eligible, decisions, specProblems, designProblems };
}

function specText(issue: IssueData, ctx: SelectContext): string | null {
  const p = specPathFromIssueBody(issue.body);
  return p ? ctx.readSpec(p) : null;
}

function parsedSpec(issue: IssueData, ctx: SelectContext) {
  // Only reached after specPresentGate passed, so the text exists and parses clean.
  return parseSpec(specText(issue, ctx) ?? "");
}
