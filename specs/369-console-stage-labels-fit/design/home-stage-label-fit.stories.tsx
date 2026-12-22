import { CURRENT } from "../../051-console/design/console-kit.tsx";
import {
  CLAIM_FIX_AFTER_RED_VERIFY, CLAIM_MERGE_AFTER_FIX, CLAIM_NO_RUNNING_STAGE, type Claim, type StageStatus,
} from "../../221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx";
import { HomeWithClaim } from "./snapshot-kit.tsx";

export default { title: "home-stage-label-fit" };

function stages(...statuses: StageStatus[]): Claim["stages"] {
  return CURRENT.stages.map(({ name }, i) => ({ name, status: statuses[i] }));
}

const running: Claim = {
  ...CURRENT, stage: "implement",
  stages: stages("done", "running", "pending", "pending", "pending", "pending"),
};
const failed: Claim = {
  ...CLAIM_FIX_AFTER_RED_VERIFY,
  stages: stages("done", "failed", "pending", "pending", "running", "pending"),
};
const pending: Claim = {
  ...CLAIM_NO_RUNNING_STAGE, stage: "plan",
  stages: stages("running", "pending", "pending", "pending", "pending", "pending"),
};

/** fixAfterRedVerify: the marked implement that wrapped in spec 221's tablet drawing. */
export const Default = () => <HomeWithClaim c={CLAIM_FIX_AFTER_RED_VERIFY} />;
export const ImplementRunning = () => <HomeWithClaim c={running} />;
export const ImplementFailed = () => <HomeWithClaim c={failed} />;
export const ImplementPending = () => <HomeWithClaim c={pending} />;
export const MergeAfterFix = () => <HomeWithClaim c={CLAIM_MERGE_AFTER_FIX} />;
export const NoRunningStage = () => <HomeWithClaim c={CLAIM_NO_RUNNING_STAGE} />;
export const OneStage = () => (
  <HomeWithClaim c={{ ...CURRENT, stage: "spec", pr: null, stages: [{ name: "spec", status: "running" }] }} />
);
