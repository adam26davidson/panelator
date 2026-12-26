import { Skel } from "../../051-console/design/console-kit.tsx";
import { WaitingMessage } from "../../221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx";
import { Shell8, SignInRecovery } from "./console-kit.tsx";
import { Recovery } from "./recovery-kit.tsx";

export default { title: "recovery" };

// The current scheduler supplies no summary. The remaining examples are fictional.
export const NoSummary = () => <Recovery example="none" />;
export const Disabled = () => <Recovery example="disabled" />;
export const TestData = () => <Recovery example="test" />;
export const Expired = () => <Recovery example="expired" />;
export const Offline = () => <Recovery example="offline" />;
export const HostWasOff = () => <Recovery example="off" />;
export const MixedCoverage = () => <Recovery example="mixed" />;
export const OverCap = () => <Recovery example="over" />;
export const ShrinkingSource = () => <Recovery example="shrinking" />;
export const FuturePrices = () => <Recovery example="future" />;
export const SectionsUnavailable = () => <Recovery example="healthOnly" />;
export const Refused = () => <Recovery example="refused" />;
export const Largest = () => <Recovery example="largest" />;
export const Verified = () => <Recovery example="verified" />;
export const NotKnown = () => <Recovery example="missingHealth" />;
export const Loading = () => (
  <Shell8 fresh="loading" openQuestions={0}>
    <div className="c-card c-section" aria-busy="true"><Skel h={24} w="40%" /><Skel h={56} /><Skel h={56} /></div>
    <div className="c-card c-section" aria-busy="true">{[0, 1, 2, 3].map(k => <Skel key={k} h={44} />)}</div>
  </Shell8>
);
export const SignedOut = () => <SignInRecovery />;
export const Unreachable = () => <Recovery example="unreachable" />;
export const NoSnapshot = () => (
  <Shell8 openQuestions={0} chip={<span className="c-fresh waiting"><span className="c-dot hollow" />No snapshot yet</span>}>
    <WaitingMessage />
  </Shell8>
);
