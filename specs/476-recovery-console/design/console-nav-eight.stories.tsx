import { Skel } from "../../051-console/design/console-kit.tsx";
import { Shell8 } from "./console-kit.tsx";

export default { title: "console-nav-eight" };

// As in 446, reserve the body for the screen's own design. Leave room for all four sheet entries.
function Navigation({ home, open }: { home?: boolean; open?: boolean }) {
  return <Shell8 screen={home ? "home" : "recovery"} moreOpen={open}>
    <div className="c-card c-section" aria-hidden="true"><Skel h={24} w="40%" /><Skel h={56} /><Skel h={56} /></div>
    <div className="c-card c-section" aria-hidden="true"><Skel h={24} w="30%" /><Skel h={120} /></div>
  </Shell8>;
}
export const HomeCurrent = () => <Navigation home />;
export const RecoveryCurrent = () => <Navigation />;
export const MoreOpen = () => <Navigation open />;
