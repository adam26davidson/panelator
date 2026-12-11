// Home's stage progress in the orders spec 221 adds (AC-4, AC-5): the caption and the bar's accessible
// name are those of the running stage, and of the claim's `stage` alone when no stage is running.
import { CLAIM_FIX_AFTER_RED_VERIFY, CLAIM_MERGE_AFTER_FIX, CLAIM_NO_RUNNING_STAGE, HomeWithClaim } from "./snapshot-kit.tsx";

export default { title: "stage-progress" };

/** A failed verify, a pending review and a running fix: "fix · stage 5 of 6 · next: merge". */
export const Default = () => <HomeWithClaim c={CLAIM_FIX_AFTER_RED_VERIFY} />;
/** A pending fix before a running merge, the last stage: "merge · stage 6 of 6", with no "next". */
export const MergeAfterFix = () => <HomeWithClaim c={CLAIM_MERGE_AFTER_FIX} />;
/** No stage is running: the caption is the claim's stage alone, shown at every width. */
export const NoRunningStage = () => <HomeWithClaim c={CLAIM_NO_RUNNING_STAGE} />;
