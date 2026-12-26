// Navigation portion of spec 446's hardware-kit, copied for the eighth destination.
// Shell7 owns both private style elements, including spec 051's tokens and classes.
import type { ReactNode } from "react";
import { FreshAlert, FreshChip, type Freshness, Icon, QUESTIONS } from "../../051-console/design/console-kit.tsx";
import { type ScreenName7, Shell7 } from "../../446-hardware-delivery-console/design/hardware-kit.tsx";

const shell = Shell7({ screen: "home", children: null });
const [kitStyle, hardwareStyle] = (shell.props as { children: ReactNode[] }).children;

export const glyph = (d: string, size = 16) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export const clock = (s?: number) => glyph("M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2", s);
const chipIcon = (s = 16) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="7" y="7" width="10" height="10" rx="1.5" /><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" />
  </svg>
);
export type Screen = ScreenName7 | "recovery";
const screens: { id: Screen; label: string; icon: (s?: number) => ReactNode }[] = [
  { id: "home", label: "Home", icon: Icon.home },
  { id: "questions", label: "Questions", icon: Icon.question },
  { id: "history", label: "History", icon: Icon.chart },
  { id: "actions", label: "Actions", icon: Icon.list },
  { id: "agents", label: "Agents", icon: Icon.bot },
  { id: "parameters", label: "Parameters", icon: Icon.sliders },
  { id: "hardware", label: "Hardware", icon: chipIcon },
  { id: "recovery", label: "Recovery", icon: clock },
];
const tabs = screens.slice(0, 4);
const more = screens.slice(4);

const CSS = `
.rc-shell .c-header { flex-wrap: wrap; gap: var(--space-1); }
.rc-shell .c-header-end { margin-left: auto; }
.rc-shell .c-fresh:not(.stale,.offline,.loading,.waiting) { color: var(--color-accent); background: var(--color-accent-soft); }
.rc-shell .c-fresh.waiting { background: var(--color-track); color: var(--color-muted); }
.rc-shell .hollow { background: transparent; border: 2px solid currentColor; }
.c-waiting { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--space-2);
  padding: var(--space-8) var(--space-4); }
.c-waiting .icon { width: var(--size-48); height: var(--size-48); border-radius: var(--radius-circle); background: var(--color-accent-soft);
  color: var(--color-accent); display: flex; align-items: center; justify-content: center; margin-bottom: var(--space-2); }
.c-waiting h2 { font-size: var(--text-lg); line-height: 1.3; font-weight: 650; }
.c-waiting p { color: var(--color-muted); max-width: var(--size-480); }
@media (min-width: 720px) { .c-waiting { padding: var(--size-48) var(--space-6); } }
`;

export function Shell8({ screen = "recovery", fresh = "fresh", openQuestions = QUESTIONS.length, moreOpen, chip, children }: {
  screen?: Screen; fresh?: Freshness; openQuestions?: number; moreOpen?: boolean; chip?: ReactNode; children: ReactNode;
}) {
  const here = screens.find(s => s.id === screen)!;
  const inMore = more.includes(here);
  const count = (id: Screen) => id === "questions" && openQuestions > 0 ? <span className="c-count">{openQuestions}</span> : null;
  const link = (id: Screen) => ({ href: id === "home" ? "/" : `/${id}`, "aria-current": id === screen ? "page" as const : undefined });
  return (
    <div className={screen === "recovery" ? "c-root rc-shell" : "c-root"}>
      {kitStyle}{hardwareStyle}<style>{CSS}</style>
      <nav className="c-rail" aria-label="Console">
        <div className="c-rail-inner">
          <div className="c-brand">panelator<span>maintainer console</span></div>
          {screens.map(s => <a key={s.id} className="c-nav" {...link(s.id)}>{s.label}{count(s.id)}</a>)}
          <div className="c-rail-foot">
            <span className="c-muted">Signed in as</span>
            <span className="c-strong">@maintainer</span>
            <button type="button" className="c-btn" style={{ alignSelf: "flex-start" }}>Sign out</button>
          </div>
        </div>
      </nav>
      <main className="c-main">
        <div className="c-inner">
          <header className="c-header">
            <h1>{here.label}</h1>
            <div className="c-header-end">
              {chip ?? <FreshChip state={fresh} />}
              <button type="button" className="c-avatar" aria-label="Account: @maintainer">M</button>
            </div>
          </header>
          <FreshAlert state={fresh} />
          {children}
        </div>
      </main>
      <nav className="c-tabs" aria-label="Console tabs">
        {tabs.map(s => (
          <a key={s.id} className="c-tab" {...link(s.id)}>
            <span className="c-tab-icon">{s.icon(22)}{count(s.id)}</span>{s.label}
          </a>
        ))}
        <button type="button" className={`c-tab hw-more${inMore ? " current" : ""}`} aria-expanded={!!moreOpen}
          aria-controls="hw-more-sheet" aria-label={inMore ? `More: ${here.label}, current screen` : "More screens"}>
          <span className="c-tab-icon">{glyph("M5 12h.01M12 12h.01M19 12h.01", 22)}</span>More
        </button>
        {moreOpen && <div className="hw-sheet" id="hw-more-sheet">
          {more.map(s => <a key={s.id} {...link(s.id)}>{s.icon(22)}{s.label}</a>)}
        </div>}
      </nav>
    </div>
  );
}

export function SignInRecovery() {
  return <div className="c-root">{kitStyle}
    <div className="c-signin"><div className="c-card">
      <div className="c-eyebrow">panelator · maintainer console</div>
      <h1>Sign in to see Recovery</h1>
      <p className="c-muted">Your session has ended or you have not signed in on this device. Only the maintainer's GitHub login can sign in.</p>
      <a className="c-btn c-gh" href="#auth-login">{Icon.github()} Sign in with GitHub</a>
      <p className="c-sm c-muted">After sign-in you return to Recovery.</p>
    </div></div>
  </div>;
}
