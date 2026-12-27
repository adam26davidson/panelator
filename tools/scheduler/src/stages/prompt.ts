import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NonWaitingPlanResult, SpecMode } from "../types.ts";
import { RIG_NOT_SUPPLIED, RIG_RESUME_LEAD } from "./rig-evidence.ts";

export interface StageInput {
  issue: { number: number; title: string; body: string };
  spec: string;
  plan?: NonWaitingPlanResult;
  pr?: { number: number; head_sha: string; url: string; body?: string };
  ci?: string;
  findings?: string;
  fix_input?: string;
  history?: string;
  question?: string;
  answer?: string;
  decision?: string;
  mode?: SpecMode;
  decide_input?: string;
  spec_problem?: string;
  spec_path?: string;
  /** Spec 065: the numbers the scheduler reserved: three digits for a spec, four for an ADR. */
  spec_number?: string;
  adr_number?: string;
  design_problem?: string;
  viewports?: string;
  answered_questions?: string;
  reported_actions?: string;
  held_work?: string;
  /** Spec 284 AC-4: the answers the maintainer gave to earlier questions on this issue that the chain does not hold as its answer. */
  earlier_answers?: string;
  /** Spec 395 AC-7: the answers the maintainer gave on another issue that this issue's body names, for a spec, design, plan or implement stage. */
  named_answers?: string;
  /** Spec 205 AC-2, AC-3: on a resumed step, how the worktree stands against the `origin/main` that moved while it waited. */
  resume_tree?: string;
  /** Spec 228 AC-4: the earlier review's record and the diff since its head, for a re-review. */
  re_review?: string;
  /** Spec 403: provenance and scope of a review after our merge of main. */
  main_update?: string;
  /** Spec 353 AC-5: the plan of an owed spec change: the kept PR, the objection, the earlier plan and the PR's files. */
  spec_change?: string;
  /** Spec 300 AC-5: a review's changed files (`git diff --name-status`), and the file the runner wrote the diff to. */
  pr_files?: string;
  pr_diff_path?: string;
  /** Spec 473 AC-10: for a stacked head, the commit its own patch is read against; the file list and the diff name it in place of a merge base with origin/main. */
  patch_base?: string;
  /** Spec 401: the bound PR, readable worktree and comparison main of this review's artifacts. */
  review_tree?: string;
  /** Spec 305 AC-1: the plan's list of the paths the spec's section 4 names, as the scope gate reads them. */
  listed_paths?: string;
  /** Spec 391 AC-2: only a plan receives the open issues that may carry its prerequisites. */
  open_issues?: string;
  /** Spec 305 AC-2, spec 307 AC-2: the plan's and the spec's list of the sensitive globs. */
  sensitive_globs?: string;
  /** Spec 307 AC-1: the spec's list of the paths and specs its issue cites that exist. */
  cited_paths?: string;
  /** Spec 393 AC-4: the no-change check's claim and the stage that made it, and the pull requests the claim names. */
  no_change_claim?: string;
  merged_prs?: string;
  /** Spec 393: the stage whose claim the check judges (`spec` or `plan`). */
  claim_stage?: string;
  /** Spec 175 AC-3: the accounts this run may `@`-mention. */
  mention_accounts: string;
  /** Spec 426 AC-10: the dated rig paragraph of a run that concerns the rig; unset otherwise. */
  rig_evidence?: string;
  result_path: string;
  profile_instructions: string;
}

/** Specs 300 AC-7, 401 AC-4: only a working review gets its current tree and diff, after any resume-tree note. */
const reviewNotes = (input: { stage: string; conversation?: boolean; review_tree?: string; pr_diff_path?: string; patch_base?: string }): string[] => {
  if (input.stage !== "review" || input.conversation) return [];
  return [
    ...(input.review_tree ? [input.review_tree, "For findings and newly judged criteria, cite repo-relative paths and lines in the declared review worktree, including when its HEAD differs from the remote PR head."] : []),
    ...(input.pr_diff_path ? [input.patch_base ? `The pull request's own patch against the head it was stacked on (${input.patch_base}), at the declared review worktree head, is the file ${input.pr_diff_path}.` : `The review worktree's diff against its merge base with the declared comparison origin/main, at the declared review worktree head, is the file ${input.pr_diff_path}.`] : []),
  ];
};

/** Spec 387 AC-1: the writing stages never open or leave their pull request as a draft; other stages and conversation turns are unchanged. */
const NO_DRAFT_RULE = "Never open or leave your pull request as a draft: create it without the draft flag, and if your existing pull request is a draft, mark it ready (`gh pr ready <number>`) before you return a completed result. A question may leave committed and pushed work with no pull request; it is never a reason to open a draft.";
const noDraft = (stage: string): string[] => (["spec", "design", "implement", "fix"].includes(stage) ? [NO_DRAFT_RULE] : []);
/** Spec 400: old sessions must receive the current reservations, not just a new input file. */
interface ContinuationInput {
 stage: string;
 mode: string;
 result_path: string;
 resume_tree?: string;
 pr_diff_path?: string;
 patch_base?: string;
 review_tree?: string;
 spec_number?: string;
 adr_number?: string;
 rig_evidence?: string;
}
/** Spec 426 AC-11: after the reply, the tree note and the review notes, and before the instruction to continue. */
const rigNote = (input: ContinuationInput): string[] => (input.rig_evidence ? [`${RIG_RESUME_LEAD} ${input.rig_evidence}`] : []);
const reservationNote = (input: ContinuationInput): string[] => {
 const spec = input.stage === 'spec' ? input.spec_number : undefined;
 const adr = ['spec', 'implement', 'fix'].includes(input.stage) ? input.adr_number : undefined;
 if (!spec && !adr) return [];
 return [[
  'Current reservations replace earlier reservation instructions.',
  ...(spec ? [`Use spec number ${spec}: specs/${spec}-<slug>/spec.md. Move any earlier spec directory of this issue under a different number with \`git mv\` and update every reference to the old path.`] : []),
  ...(adr ? [`Use ADR number ${adr}: docs/decisions/${adr}-<slug>.md. Move any earlier ADR of this issue under a different number with \`git mv\` and update every reference to the old path.`] : []),
  'A number held elsewhere is not a maintainer decision: do not ask the maintainer to clear a held number.',
 ].join(' ')];
};
export function renderReplyPrompt(input:ContinuationInput & {answer:string;conversation?:boolean}):string {
 // Spec 205 AC-4: the tree note is its own paragraph after the answer; without it the prompt is unchanged.
 return [input.answer,...(input.resume_tree?[input.resume_tree]:[]),...reviewNotes(input),...rigNote(input),`Continue ${input.stage} in ${input.mode} mode.`,...(input.conversation?[]:reservationNote(input)),...(input.conversation?[]:noDraft(input.stage)),input.conversation?'This is a conversation turn: read only; change nothing in the worktree. Answer using what you learned before asking. Return a follow-up escalation only when the reply asks a question or requests detail (follow_up: true, reply_quote copied exactly, at least 15 characters); otherwise return {"conversation":"settled","decision":"the decision in the maintainer’s terms, with its reasons","findings":[]}.':'Continue your work with the answer, following the stage result schema.',`Write the result to ${input.result_path}. If you have no write tool return the JSON as your final response.`].join('\n\n');
}
/** Spec 260 AC-6: the prompt of a session a usage limit stopped, resumed after the reset; it carries no answer and no conversation instruction. */
export function renderCutResumePrompt(input:ContinuationInput):string {
 return ['The earlier run of this stage was stopped by a usage limit that has now reset. This session continues from where it stopped.',...(input.resume_tree?[input.resume_tree]:[]),...reviewNotes(input),...rigNote(input),`Continue ${input.stage} in ${input.mode} mode.`,...reservationNote(input),...noDraft(input.stage),`Write the result to ${input.result_path}. If you have no write tool return the JSON as your final response.`].join('\n\n');
}
const NONE = "(none)";

/**
 * Issue #467: the stage templates open with the note on a later resume and its conversation shape. A fresh run that carries
 * the maintainer's answer in its input (a quota fallback of an answered resume, a resume that fell back to a fresh session,
 * a chain resumed with Telegram off) is told plainly that it is not that turn, so it returns the stage's own result.
 */
export const FRESH_WITH_ANSWER_NOTE = "This run is not a conversation turn and resumes no earlier session: the maintainer's answer is in your input above. Do this stage's work with it and return this stage's result; a result with a `conversation` property is refused and fails the run.";

export function renderPrompt(template: string, input: StageInput): string {
  const values: Record<string, string> = {
    issue: `#${input.issue.number} ${input.issue.title}\n\n${input.issue.body}`,
    spec: input.spec,
    plan: input.plan ? JSON.stringify(input.plan, null, 2) : NONE,
    pr: input.pr ? `#${input.pr.number} ${input.pr.head_sha} ${input.pr.url}` : NONE,
    pr_body: input.pr?.body === undefined ? NONE : input.pr.body.trim() === "" ? "(empty)" : input.pr.body,
    ci: input.ci ?? NONE,
    findings: input.findings ?? NONE,
    fix_input: input.fix_input ?? NONE,
    history: input.history ?? NONE,
    question: input.question ?? NONE,
    answer: input.answer ?? NONE,
    decision: input.decision ?? NONE,
    mode: input.mode ?? NONE,
    decide_input: input.decide_input ?? NONE,
    spec_problem: input.spec_problem ?? NONE,
    spec_path: input.spec_path ?? NONE,
    spec_number: input.spec_number ?? NONE,
    adr_number: input.adr_number ?? NONE,
    design_problem: input.design_problem ?? NONE,
    viewports: input.viewports ?? NONE,
    answered_questions: input.answered_questions ?? NONE,
    reported_actions: input.reported_actions ?? NONE,
    held_work: input.held_work ?? NONE,
    earlier_answers: input.earlier_answers ?? NONE,
    named_answers: input.named_answers ?? NONE,
    re_review: input.re_review ?? NONE,
    main_update: input.main_update ?? NONE,
    spec_change: input.spec_change ?? NONE,
    pr_files: input.pr_files?.trim() ? input.pr_files.replace(/\n+$/, "") : NONE,
    pr_diff_path: input.pr_diff_path ?? NONE,
    // Spec 473 AC-10: the words of the review prompt that say what the file list and the diff are taken against.
    files_against: input.patch_base ? `against the head it was stacked on (${input.patch_base}), as the pull request's own patch` : "against its merge base\nwith the named comparison origin/main",
    diff_against: input.patch_base ? `against ${input.patch_base}, the pull request's own patch,` : "against that merge base",
    diff_base_note: input.patch_base
      ? `A changed file as it was at ${input.patch_base} is the diff's removed and\ncontext lines; a file the list does not name is in the review worktree as the pull requests\nahead left it, which the diff does not show.`
      : "A\nchanged file as it was at that merge base is the diff's removed and\ncontext lines; a file the list does not name is in the review worktree as it was\nat the merge base, not necessarily as it was at the remote PR head's merge base.",
    review_tree: input.review_tree ?? NONE,
    listed_paths: input.listed_paths ?? NONE,
    open_issues: input.open_issues ?? NONE,
    sensitive_globs: input.sensitive_globs ?? NONE,
    cited_paths: input.cited_paths ?? NONE,
    no_change_claim: input.no_change_claim ?? NONE,
    merged_prs: input.merged_prs ?? NONE,
    claim_stage: input.claim_stage ?? NONE,
    rig_evidence: input.rig_evidence ?? RIG_NOT_SUPPLIED,
    result_path: input.result_path,
    profile_instructions: input.profile_instructions,
  };
  // Spec 175 AC-3: no default; a template that needs the list and gets none is refused below.
  if (input.mention_accounts !== undefined) values.mention_accounts = input.mention_accounts;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in values)) throw new Error(`unknown placeholder {{${key}}}`);
    return values[key];
  });
}

/** Spec 558 AC-8: the block that opens every prompt of a private chain, with the advisory's id put in. */
export function privateLaneBlock(advisoryId: string, dir?: string): string {
  const file = dir ? `${dir}/private-lane.md` : fileURLToPath(new URL("../../../../agents/stages/private-lane.md", import.meta.url));
  return readFileSync(file, "utf8").replaceAll("{{advisory_id}}", advisoryId).trimEnd() + "\n\n";
}
/** The prompt of a private chain: the block first, whatever else the prompt holds. */
export const withPrivateLaneBlock = (prompt: string, advisoryId: string, dir?: string) => privateLaneBlock(advisoryId, dir) + prompt;
