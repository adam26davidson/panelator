import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface StatePaths {
  /** Spec 070 AC-4: the test board's state. */
  board: string;
  /** Spec 070 AC-7: which board change was alerted and reminded; AC-8: the releases; AC-9: the HIL results read; and the last listing. */
  firmwareAlert: string;
  firmwareReleases: string;
  firmwareHilRead: string;
  firmwareListed: string;
  /** Spec 426 AC-9: the rig host's recent serial observations, kept by the rig-context command. */
  rigObservations: string;
  /** Spec 072 AC-4: when the plain-credential-file reminder last went out, and for which files. */
  plainFilesReminder: string;
  /** Spec 428 AC-11: the hardware reminders' state (marks, the day last sent, the run of failed reads). */
  hardwareReminders: string;
  /** Spec 446 AC-5: the last accepted hardware evidence document of the console and the state of the last read. */
  hardwareConsoleEvidence: string;
  /** Spec 100: the host monitor's state (pause, last tick seen, downtime log). */
  host: string;
  telegramOffset: string;
  telegramPending: string;
  root: string;
  claims: string;
  runs: string;
  usage: string;
  patches: string;
  findingsQueue: string;
  findingsRejected: string;
  token: string;
  log: string;
  serviceLog: string;
  worktrees: string;
  paused: string;
  /** Spec 060: records of chains waiting for main. */
  blocked: string;
  escalations: string;
  questionsLog: string;
  parameters: string;
  parametersHistory: string;
  actionsLog: string;
  /** Spec 083: the first-contact gate's log (refused calls, removed parties). */
  contactsLog: string;
  /** Spec 099: the approved parties (AC-8). */
  contactsParties: string;
  /** Spec 281 AC-2: the latest wider-scope question and the maintainer's decision about it. */
  contactsScope: string;
  /** Spec 099 AC-3: the last `credential_expiry` emission per name, and the last `credential-expiry` notification per name. */
  credentialsExpiryState: string;
  /** Spec 099 AC-7: ids of the messages the notifier sent. */
  telegramAlerts: string;
  /** Spec 102 AC-2: notices the chat could not take, kept until the channel is back. */
  telegramOutbox: string;
  /** Spec 102 AC-5: identity -> ISO time of the last notification sent, so a restart keeps the collapse windows. */
  notifySent: string;
  agents: string;
  mainChecks: string;
  findingsCursor: string;
  findingsTriage: string;
  /** Spec 549 AC-1, AC-5: the private advisory ledger and the daily advisory notice's state. */
  advisoryLedger: string;
  advisoryNotice: string;
  advisoryFollow: string;
  /** Spec 026: the event store; the index and the backfill marker are the only other files under `events/`. */
  events: string;
  /** Spec 028: one plan file per reflection run, `reflections/<agent>/<plan key>.json`. */
  reflections: string;
  eventsIndex: string;
  eventsBackfilled: string;
  /** Spec 026: issues already recorded as eligible. Not under `events/`: it is rewritten. */
  eligibleMarks: string;
  /** Spec 013: the quota book. */
  quota: string;
  /** Spec 029 AC-8: the issues whose needs-design-stage label was removed, so a restart comments once. */
  designRelabelled: string;
  /** Spec 031 AC-4: consecutive scans on which a planned child could not be filed. */
  childrenFailures: string;
  /** Spec 064: the disk sweep's report, and the patches it saves of a worktree's work before removing it. */
  diskSweep: string;
  patchesSweep: string;
  /** Spec 022: the delivery-system AWS account's last pulled cost and its spend ledger. */
  awsCost: string;
  awsLedger: string;
  /** Spec 022 AC-8, AC-9, AC-4: which notices went out this month, and the pull failures of the day. */
  awsNotices: string;
  /** Spec 051 AC-4: every console change received and its outcome; the last id is the poll cursor. */
  consoleChanges: string;
  /** Spec 324 AC-1: what the last `console deploy` deployed. */
  consoleDeploy: string;
  /** Spec 367: the automatic console deploy's state. */
  consoleAutoDeploy: string;
  /** Spec 253 AC-2: written once when the resumed runs' costs were corrected. */
  costCorrections: string;
  /** Spec 253 AC-5: the `main` head and start time of the outside-merge watch. */
  mergeWatch: string;
  /** Spec 457 AC-8: the recovery hold; a scheduler does nothing while it exists. */
  recoveryHold: string;
  /** Spec 550 AC-2: the private lane's token, state, minutes ledger, clone, worktrees and records root. */
  privateLaneToken: string;
  privateLaneState: string;
  privateLaneMinutes: string;
  privateLaneClone: string;
  privateLaneWorktrees: string;
  privateLaneRecords: string;
}

export function statePaths(root: string): StatePaths {
  return {
    root,
    board: join(root, "board.json"),
    firmwareAlert: join(root, "firmware", "alert.json"),
    firmwareReleases: join(root, "firmware", "releases.json"),
    firmwareHilRead: join(root, "firmware", "hil-read.json"),
    firmwareListed: join(root, "firmware", "listed.json"),
    rigObservations: join(root, "rig-observations.json"),
    host: join(root, 'host.json'),
    telegramOffset:join(root,'telegram','offset.json'),
    plainFilesReminder: join(root, "plain-files-reminder.json"),
    hardwareReminders: join(root, "hardware", "reminders.json"),
    hardwareConsoleEvidence: join(root, "hardware", "console-evidence.json"),
    telegramPending:join(root,'telegram','pending.json'),
    parameters: join(root, 'parameters.json'),
    parametersHistory: join(root, 'parameters', 'history.jsonl'),
    actionsLog: join(root, 'actions', 'log.jsonl'),
    contactsLog: join(root, 'contacts', 'log.jsonl'),
    contactsParties: join(root, 'contacts', 'parties.json'),
    contactsScope: join(root, 'contacts', 'scope.json'),
    credentialsExpiryState: join(root, 'credentials', 'expiry-state.json'),
    telegramAlerts: join(root, 'telegram', 'alerts.json'),
    telegramOutbox: join(root, 'telegram', 'outbox.json'),
    notifySent: join(root, 'notify', 'sent.json'),
    agents: join(root, 'agents'),
    mainChecks: join(root, 'main-checks.json'),
    findingsCursor: join(root, 'findings', 'cursor.json'),
    findingsTriage: join(root, 'findings', 'triage.jsonl'),
    advisoryLedger: join(root, 'findings', 'advisories.jsonl'),
    advisoryNotice: join(root, 'findings', 'advisory-notice.json'),
    advisoryFollow: join(root, 'findings', 'advisory-follow.json'),
    events: join(root, 'events'),
    reflections: join(root, 'reflections'),
    eventsIndex: join(root, 'events', 'index.sqlite'),
    eventsBackfilled: join(root, 'events', 'backfilled.json'),
    eligibleMarks: join(root, 'shortlist', 'eligible.json'),
    claims: join(root, "claims"),
    runs: join(root, "runs"),
    usage: join(root, "usage"),
    patches: join(root, "patches"),
    findingsQueue: join(root, "findings", "queue.jsonl"),
    findingsRejected: join(root, "findings", "rejected"),
    token: join(root, "token.json"),
    log: join(root, "log"),
    serviceLog: join(root, "log", "service.jsonl"),
    worktrees: join(root, "worktrees"),
    paused: join(root, "paused"),
    blocked: join(root, "blocked"),
    escalations: join(root, "escalations"),
    questionsLog: join(root, "questions", "log.jsonl"),
    quota: join(root, "quota.json"),
    designRelabelled: join(root, "design", "relabelled.json"),
    childrenFailures: join(root, "children", "failures.json"),
    diskSweep: join(root, "disk-sweep.json"),
    patchesSweep: join(root, "patches", "sweep"),
    awsCost: join(root, "aws", "cost.json"),
    awsLedger: join(root, "aws", "ledger.json"),
    awsNotices: join(root, "aws", "notices.json"),
    consoleChanges: join(root, "console", "changes.jsonl"),
    consoleDeploy: join(root, "console", "deploy.json"),
    consoleAutoDeploy: join(root, "console", "auto-deploy.json"),
    costCorrections: join(root, "cost-corrections.json"),
    mergeWatch: join(root, "merge-watch.json"),
    recoveryHold: join(root, "recovery-hold.json"),
    privateLaneToken: join(root, "lanes", "private", "token.json"),
    privateLaneState: join(root, "lanes", "private", "lane.json"),
    privateLaneMinutes: join(root, "lanes", "private", "actions-minutes.jsonl"),
    privateLaneClone: join(root, "lanes", "private", "repo"),
    privateLaneWorktrees: join(root, "lanes", "private", "worktrees"),
    privateLaneRecords: join(root, "lanes", "private", "state"),
  };
}

export async function ensureStateDirs(p: StatePaths): Promise<void> {
  for (const d of [dirname(p.telegramOffset), p.claims, p.runs, p.usage, p.patches, p.findingsRejected, p.log, p.worktrees, p.paused, p.blocked, p.escalations, dirname(p.questionsLog), dirname(p.parametersHistory), dirname(p.actionsLog), dirname(p.designRelabelled), dirname(p.childrenFailures), p.agents, p.events, p.reflections, dirname(p.eligibleMarks), dirname(p.awsCost), dirname(p.notifySent), dirname(p.consoleChanges), dirname(p.firmwareReleases)]) await mkdir(d, { recursive: true });
}
