// A signed-in console whose API holds no snapshot yet (spec 221 AC-6 to AC-8): spec 051's shell, the
// "No snapshot yet" chip, and one message in place of the screen's content, the same on all six screens.
import { WaitingScreen } from "./snapshot-kit.tsx";

export default { title: "first-snapshot" };

/** Home: `GET /state` answered with `snapshot: null`. */
export const Default = () => <WaitingScreen screen="home" />;
/** The same body under another title, in the narrow column of Questions; the Questions entry carries no count. */
export const Questions = () => <WaitingScreen screen="questions" narrow />;
/** AC-8: the newest answer had no snapshot and a later poll failed. The chip reads Offline and the banner sits above the message. */
export const Unreachable = () => <WaitingScreen screen="home" offline />;
