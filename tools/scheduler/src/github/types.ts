export interface PullRequestInfo {
  /** Spec 555 AC-2: GitHub's `merged_at`, or null. */
  merged_at: string | null;
  number: number;
  head_sha: string;
  /** I1: the branch the PR merges into and the branch it comes from. */
  base_ref: string;
  head_ref: string;
  url: string;
  body: string;
  mergeable: boolean | null;
  mergeable_state: string;
  merged: boolean;
  state: "open" | "closed";
  /** Spec 171: the PR's `user.login`, empty when GitHub names none. */
  author: string;
  /** Spec 253 AC-5: the login of the account that merged the PR, null when it is not merged. */
  merged_by: string | null;
  /** Spec 387: the PR is a draft. */
  draft: boolean;
  /** Spec 387: the PR's GraphQL node id as GitHub returns it, empty when absent. */
  node_id: string;
  /** Spec 486 AC-8: the commit GitHub made when the pull request merged (on an open one it is the test merge commit, not the landed one); absent in a fake that gives none. */
  merge_commit_sha?: string | null;
}

/** Spec 387 AC-2: the result of marking a pull request ready for review. */
export type MarkReadyResult = { ready: true } | { ready: false; failure: string };

/** Spec 253 AC-5: a closed PR into a base branch, as the list returns it. */
export interface ClosedPullRequest {
  number: number;
  head_ref: string;
  body: string;
  merged_at: string | null;
}

/** Spec 345 AC-6: a pull request GitHub associates with a commit. */
export interface CommitPullRequest {
  number: number;
  merged: boolean;
  head_ref: string;
  body: string;
  labels: string[];
}

export interface CheckRun {
  name: string;
  id: number;
  status: string;
  conclusion: string | null;
  /** The URL of the workflow run's job (spec 101 AC-2); null when the API omits it. */
  details_url: string | null;
  /** Spec 398 AC-2: when the run completed; null when the API gives none. Optional so existing literals stay as they are. */
  completed_at?: string | null;
}

/** Spec 070: one HIL check run with its output. */
export interface HilCheckRun {
  id: number;
  status: string;
  conclusion: string | null;
  completed_at: string | null;
  html_url: string | null;
  output_text: string | null;
  /** Spec 406 AC-5: when the check run started, and the URL of its workflow run (`details_url`). */
  started_at?: string | null;
  details_url?: string | null;
}

/** Spec 290: one run of the HIL workflow, as the run listing shows it. */
export interface WorkflowRun {
  id: number;
  head_sha: string;
  head_branch: string | null;
  event: string;
  status: string;
  run_attempt: number;
  run_started_at: string;
  updated_at: string;
  /** Spec 424 AC-1: how a completed run ended; absent in a run built without it. */
  conclusion?: string | null;
}

export interface Release {
  tag_name: string;
  prerelease: boolean;
  draft: boolean;
  published_at: string | null;
}

export interface CheckSummary {
  status: "green" | "failed" | "pending";
  runs: CheckRun[];
  failed: { name: string; id: number }[];
}

/** Spec 028: one issue read by number, with the pull requests merged against it (from its timeline). */
export interface IssueState {
  number: number;
  author: string;
  state: "open" | "closed";
  labels: string[];
  closedAt: string | null;
  pullRequests: number[];
  /** The REST issue's `state_reason` (`completed`, `not_planned`, `reopened`), or null (spec 202 AC-3). */
  stateReason?: string | null;
}

export interface IssueComment {
  id: number;
  author: string;
  at: string;
  body: string;
}

/** Spec 254: a comment as it stands now, with who edited it (`editors` holds null for an editor GitHub no longer reports). */
export interface CommentAsItStands {
  id: number;
  author: string;
  body: string;
  lastEditedAt: string | null;
  editors: (string | null)[];
  deletedBy: string[];
  editCount: number;
}
