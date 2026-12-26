// The replacement-laptop runbook as data (spec 483 AC-1, AC-2). Public text: it names no secret, host, account or
// path. This file imports nothing; renderers and the rehearsal runner read the value it exports.

export interface RunbookStep { id: string; text: string }
export type PrerequisiteKind = "tool" | "holding" | "access" | "document";
export interface Prerequisite { id: string; kind: PrerequisiteKind; text: string; class?: string }
export interface RunbookStage {
  id: string;
  title: string;
  needs: string[];
  places: string[];
  steps: RunbookStep[];
  gate: string;
  rollback: RunbookStep[];
  operator_only: boolean;
}
export interface ActivationTopic { id: string; title: string; preflight: string[] }
export interface ActivationAct { id: string; title: string }
export interface Runbook {
  version: 1;
  prerequisites: Prerequisite[];
  stages: RunbookStage[];
  activation: { topics: ActivationTopic[]; acts: ActivationAct[] };
}

const steps = (prefix: string, texts: string[]): RunbookStep[] => texts.map((text, i) => ({ id: `${prefix}-${i + 1}`, text }));

/** The rollback every stage shares: its own target goes, nothing restored earlier is touched, an older point is tried. */
const back = (target: string): RunbookStep[] => [
  { id: "remove-target", text: `Remove ${target} and nothing else.` },
  { id: "leave-the-rest", text: "Leave the repository and every holding as they were, and touch nothing restored by an earlier stage." },
  { id: "older-point", text: "Try an older recovery point, or stop and keep the report if none is left." },
];

const stage = (s: Omit<RunbookStage, "operator_only"> & { operator_only?: boolean }): RunbookStage => ({ operator_only: false, ...s });

function freeze<T>(v: T): T {
  if (typeof v === "object" && v !== null) {
    for (const x of Object.values(v)) freeze(x);
    Object.freeze(v);
  }
  return v;
}

const prerequisites: Prerequisite[] = [
  { id: "tool-git", kind: "tool", text: "Stock git, at any version that can clone from a bundle file." },
  { id: "tool-node", kind: "tool", text: "Node at the version the repository pins, only to read the archive's records." },
  { id: "tool-restic", kind: "tool", text: "Restic at the pinned version, its binary checked against the digest in the head of this text." },
  { id: "document-offline-kit", kind: "document", text: "The offline kit: a copy of this text and of the pinned Restic release asset, kept outside the laptop, with the digest that verifies the asset." },
  { id: "holding-backup-repository-key", kind: "holding", class: "backup-repository-key", text: "A holding of the backup repository key, kept outside the laptop and the delivery AWS account." },
  { id: "holding-account-access", kind: "holding", class: "account-access", text: "A holding of the accounts' recovery material, by kind of account." },
  { id: "holding-rig-network-settings", kind: "holding", class: "rig-network-settings", text: "A holding of the rig's network settings as the maintainer reported them." },
  { id: "access-accounts", kind: "access", text: "Access to the accounts the later stages need, recovered from the holdings and not from the old laptop." },
];

const stages: RunbookStage[] = [
  stage({
    id: "prepare-host",
    title: "Prepare an empty replacement host",
    needs: ["tool-git", "tool-node", "tool-restic", "document-offline-kit"],
    places: [],
    steps: steps("prepare", [
      "Use a host with no scheduler service, timer, hook or attached device, and nothing restored on it.",
      "Install the tools at their pinned versions and check each binary against its digest.",
      "Create one empty directory for the whole recovery and keep every later target inside it.",
    ]),
    gate: "Every tool prerequisite is present at its pin.",
    rollback: back("the recovery directory"),
  }),
  stage({
    id: "recover-access",
    title: "Recover access from the holdings",
    needs: ["holding-backup-repository-key", "holding-account-access", "holding-rig-network-settings", "access-accounts"],
    places: [],
    steps: steps("access", [
      "Bring each holding of the recover classes from where it is kept, away from the old laptop.",
      "Recover account access from the account holding, kind by kind.",
      "Check that a holding of the repository key is present and readable, without writing it to disk.",
    ]),
    gate: "A holding of the repository key is present. With none, stop and read the lost procedure of that class in the checklist.",
    rollback: back("any copy of a holding made on this host"),
  }),
  stage({
    id: "open-repository",
    title: "Open the repository offline",
    needs: ["tool-restic", "holding-backup-repository-key"],
    places: [],
    steps: steps("open", [
      "Obtain a local copy of the repository. From the remote copy, once one exists, use the recovery role and the as-of selection of the mirror plan.",
      "Disconnect the network. Every later stage works on the local copy alone.",
      "Open the repository with the key from its holding and run the integrity check.",
    ]),
    gate: "The integrity check passes.",
    rollback: back("the local copy of the repository made on this host"),
  }),
  stage({
    id: "restore-set",
    title: "Restore the latest recovery point",
    needs: ["tool-restic"],
    places: [],
    steps: steps("set", [
      "Restore the latest recovery point into an empty directory.",
      "Check it as a full drill: manifests, digests, prerequisites and the loss window against the policy.",
      "When the point fails, restore the next older point and say so in the record.",
    ]),
    gate: "The drill's outcome is verified or fallback.",
    rollback: back("the directory the point was restored into"),
  }),
  stage({
    id: "restore-source",
    title: "Restore the source archive",
    needs: ["tool-git"],
    places: ["git-repository", "github-hosting-metadata"],
    steps: steps("source", [
      "Restore the Git archive to a clean clone. The clone needs only stock git and the archive.",
      "Verify the refs of the clone against the archive's record.",
      "Read the hosting export for inspection only: it gives no authority over issue state, identities or permission to act.",
    ]),
    gate: "The archive's refs verify.",
    rollback: back("the clone"),
  }),
  stage({
    id: "layout-scheduler",
    title: "Lay out the scheduler's state held",
    needs: [],
    places: [
      "scheduler-events", "scheduler-merges", "scheduler-questions", "scheduler-parameters", "scheduler-actions",
      "scheduler-findings", "scheduler-reflections", "scheduler-firmware-ledger", "scheduler-spend",
      "scheduler-work-state", "scheduler-saved-patches", "scheduler-notification-state", "scheduler-approvals",
    ],
    steps: steps("layout", [
      "Lay the scheduler's datasets out as a state directory in an empty target, and write the recovery hold first.",
      "Rebuild the event index from the restored events.",
      "Start no scheduler and enable no timer: the state is only laid out.",
    ]),
    gate: "The hold is present.",
    rollback: back("the laid-out state directory"),
  }),
  stage({
    id: "restore-evidence",
    title: "Recover the hardware evidence as files",
    needs: [],
    places: ["hardware-private-register", "hil-last-good", "host-tool-versions"],
    steps: steps("evidence", [
      "Recover the hardware register, its attachments, the last-good firmware and the configuration files as plain files.",
      "Check each referenced attachment by digest.",
      "Start no service and flash no device.",
    ]),
    gate: "Every referenced attachment is present by digest.",
    rollback: back("the directory of recovered evidence"),
  }),
  stage({
    id: "reissue-secrets",
    title: "Issue the reissue classes again",
    needs: ["access-accounts"],
    places: [],
    steps: steps("reissue", [
      "Issue each reissue class again through its own procedure in the checklist. None is restored from an archive.",
      "List each class not yet issued again as pending in the record.",
    ]),
    gate: "None: a class not yet issued again is listed as pending.",
    rollback: back("each credential issued on this host, revoked at its provider"),
  }),
  stage({
    id: "reconcile",
    title: "Reconcile the held state with external truth",
    needs: [],
    places: [],
    steps: steps("reconcile", [
      "Compare the held state with what the hosting service, the cloud and the notification channels report now.",
      "With GitHub unreachable every unknown outcome stays held and the release waits.",
      "No purchase, notification, merge, job, credential change or flash is replayed from the snapshot.",
      "Write the report of what was settled and what stays held.",
    ]),
    gate: "The operator has read the report.",
    rollback: back("the report of this stage"),
  }),
  stage({
    id: "release",
    title: "Release the hold",
    needs: [],
    places: [],
    steps: steps("release", [
      "The operator alone removes the recovery hold. Nothing is replayed from the snapshot.",
    ]),
    gate: "None.",
    rollback: back("nothing, since the operator alone acts here"),
    operator_only: true,
  }),
];

const topics: ActivationTopic[] = [
  { id: "region", title: "Region", preflight: ["account-and-region"] },
  { id: "inventory", title: "Inventory", preflight: ["dataset-allowlist", "measured-size-and-change", "store-classified"] },
  { id: "cost", title: "Cost", preflight: ["protection-and-retention", "prices-reread", "cost-within-cap"] },
  {
    id: "access",
    title: "Access approvals",
    preflight: ["permissions", "key-recovery", "transport-reviewed", "approve-provisioning", "approve-private-uploads", "approve-recovery-key-arrangements"],
  },
  { id: "rehearsal", title: "Restore rehearsal", preflight: ["restore-rehearsal"] },
];

const acts: ActivationAct[] = [
  { id: "metadata-inventory", title: "The metadata-only inventory of named roots" },
  { id: "provisioning", title: "Provisioning of the bucket and its roles" },
  { id: "private-uploads", title: "Private uploads of recovery data" },
  { id: "key-arrangements", title: "Recovery-key arrangements" },
  { id: "live-restore", title: "A restore on live data" },
  { id: "retention-change", title: "A cleanup or a change to retention protections" },
];

export const RUNBOOK: Runbook = freeze({ version: 1 as const, prerequisites, stages, activation: { topics, acts } });
