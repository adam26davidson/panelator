// The console's navigation with seven destinations (spec 446 AC-7). From 720px the rail lists all seven. Below
// 720px the bar holds four tabs and More, a disclosure for Agents, Parameters and Hardware.
// The body under the navigation is a placeholder: the six landed screens keep their own designs.
import { Skel } from "../../051-console/design/console-kit.tsx";
import { type ScreenName7, Shell7 } from "./hardware-kit.tsx";

export default { title: "console-nav" };

function Body({ screen, moreOpen }: { screen: ScreenName7; moreOpen?: boolean }) {
  return (
    <Shell7 screen={screen} moreOpen={moreOpen}>
      <p className="c-sm c-muted">The screen's own content is not part of this drawing. Only the navigation is.</p>
      <div className="c-card c-section" aria-hidden="true"><Skel h={24} w="40%" /><Skel h={56} /><Skel h={56} /></div>
      <div className="c-card c-section" aria-hidden="true"><Skel h={24} w="30%" /><Skel h={120} /></div>
    </Shell7>
  );
}

/** HomeCurrent: seven destinations, Home current, two open questions. */
export const Default = () => <Body screen="home" />;
Default.storyName = "HomeCurrent";
/** Hardware current: its rail entry from 720px; below, the More tab carries the current mark. */
export const HardwareCurrent = () => <Body screen="hardware" />;
/** More pressed on Hardware, below 720px. From 720px there is no More and this draws the rail again. */
export const MoreOpen = () => <Body screen="hardware" moreOpen />;
