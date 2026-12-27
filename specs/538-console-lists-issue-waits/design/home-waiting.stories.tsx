import { useState } from "react";
import "../../../console/src/app/styles.css";
import { BlockedPRs } from "../../../console/src/pages/home/BlockedPRs.tsx";
import { ago, when } from "../../../console/src/shared/lib/format.ts";
import { CURRENT, Icon, LineChart, METRICS, Shell, UP_NEXT } from "../../051-console/design/console-kit.tsx";

export default { title: "home-waiting" };

const now = Date.parse("2026-11-22T10:44:00Z");
const repo = "adam26davidson/panelator";

type Issue = { issue: number; title: string };
type Waiting = Issue & {
  track: "spec" | "design" | "issue";
  since: string;
  waits_for: Issue[];
  pr?: number;
  ended_at?: string;
  abandoned?: number[];
};

const three: Waiting[] = [
  {
    issue: 122, title: "Preview widgets at panel size", track: "design", since: "2026-11-21T09:32:00Z",
    waits_for: [{ issue: 86, title: "Read the panel dimensions from the device" }],
  },
  {
    issue: 124, title: "Show the next reminder time", track: "issue", pr: 201, since: "2026-11-22T08:13:00Z",
    waits_for: [{ issue: 99, title: "Telegram reminders respect quiet hours" }],
  },
  {
    issue: 127, title: "Group widgets by room", track: "spec", since: "2026-11-22T09:51:00Z",
    waits_for: [
      { issue: 106, title: "Name a room when adding a panel" },
      { issue: 89, title: "" },
      { issue: 113, title: "Move a panel between rooms" },
    ],
  },
];

const five: Waiting[] = [
  three[0], three[1],
  {
    issue: 132, title: "Show which widgets are out of date when the panel reconnects", track: "issue",
    since: "2026-11-22T09:40:00Z",
    // AC-7: four 120-character titles in both the short and expanded lists.
    waits_for: [
      { issue: 114, title: "Keep the last frame on the panel while the device reconnects and waits for the first update from the dashboard publisher" },
      { issue: 119, title: "Show when a widget last sent a frame and tell the user when the panel is still showing an older version of the dashboard" },
      { issue: 116, title: "Restore the last published layout after a restart without waiting for a network connection or another update from the UI" },
      { issue: 125, title: "Record the time of the last successful refresh for each widget so the preview can show what parts of the panel are stale" },
    ],
  },
  three[2],
  {
    issue: 129, title: "Compare weekly merge times", track: "design", since: "2026-11-22T10:31:00Z",
    waits_for: [{ issue: CURRENT.issue, title: CURRENT.title }],
  },
];

const idle: Waiting[] = [
  { ...three[0], ended_at: "2026-11-22T10:38:00Z" },
  { ...three[2], ended_at: "2026-11-22T10:41:00Z", abandoned: [106, 89] },
  { ...three[1], title: "", since: "2026-11-22T10:27:00Z" },
];

const CSS = `
/* Shell injects the kit's .c-wrap after the app stylesheet. Restore spec 314's overrides. */
.c-block-refs { gap: var(--space-4); }
.c-block-time { gap: var(--space-1) var(--space-4); }
@media (min-width: 1200px) {
  .c-block-time { align-items: flex-start; }
}

.c-issue-waits .c-section-head { justify-content: flex-start; align-items: center; gap: var(--space-2); }
.c-issue-waits h3 { font-size: var(--text-base); }
.c-issue-waits .c-link { min-width: var(--size-44); }
.c-issue-waits .c-link:hover { text-decoration: underline; }
.c-issue-waits :focus-visible { outline: var(--size-3) solid var(--color-accent); outline-offset: var(--size-2); }
.c-wait-row {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2);
  padding: var(--space-4) 0; overflow-wrap: anywhere;
}
.c-wait-row + .c-wait-row { border-top: var(--size-1) solid var(--color-border); }
.c-wait-row:last-child { padding-bottom: 0; }
.c-issue-waits .c-dependencies {
  display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: var(--space-3);
  margin-top: var(--space-1); padding: 0 var(--space-3);
  background: var(--color-surface); border-radius: var(--radius-sm);
}
.c-dependencies li {
  grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: start;
}
.c-dependencies li + li { border-top: var(--size-1) solid var(--color-track); }
.c-dependencies span { padding-block: var(--space-3); }
.c-issue-waits .c-wait-ended { margin-top: var(--space-2); }
@media (min-width: 720px) {
  .c-dependencies span { padding-block: 6px; }
}
@media (min-width: 1200px) {
  .c-wait-row {
    grid-template-columns: minmax(0, 3fr) minmax(0, 5fr) var(--size-224);
    gap: var(--space-6); align-items: start;
  }
}
`;

function Reference({ number, pull = false }: { number: number; pull?: boolean }) {
  return (
    <a className="c-link" href={`https://github.com/${repo}/${pull ? "pull" : "issues"}/${number}`}
      target="_blank" rel="noreferrer">
      {pull && "PR "}#{number} {Icon.external(16)}
    </a>
  );
}

function WaitRow({ entry }: { entry: Waiting }) {
  const { issue, title, track, pr, waits_for, since, ended_at, abandoned } = entry;
  return (
    <li className="c-wait-row">
      <div>
        {title && <h3 className="c-strong">{title}</h3>}
        <div className="c-wrap c-block-refs">
          <Reference number={issue} />
          {pr !== undefined && <Reference number={pr} pull />}
          <span className="c-badge">{track}</span>
        </div>
      </div>
      <div>
        <p>{ended_at ? "Waited for" : "Waits for"}</p>
        <ul className="c-dependencies c-sm">
          {waits_for.map(item => (
            <li key={item.issue}>
              <Reference number={item.issue} />
              {item.title && <span>{item.title}</span>}
            </li>
          ))}
        </ul>
        {ended_at && (
          <p className="c-sm c-wait-ended">
            <strong>Wait ended {ago(ended_at, now)}{abandoned && `: ${abandoned.map(n => `#${n}`).join(", ")} closed as abandoned`};</strong>{" "}
            plans again when a slot is free
          </p>
        )}
      </div>
      <p className="c-block-time c-muted c-sm">since <time dateTime={since}>{when(since)}</time> ({ago(since, now)})</p>
    </li>
  );
}

function WaitingForIssues({ entries, expanded }: { entries: Waiting[]; expanded: boolean }) {
  const [all, setAll] = useState(expanded);
  return (
    <section className="c-card full c-issue-waits" aria-labelledby="waits-title">
      <div className="c-section-head">
        <h2 id="waits-title">Waiting for issues</h2>
        <span className="c-badge">{entries.length}</span>
      </div>
      <ul id="waits-list">
        {(all ? entries : entries.slice(0, 3)).map(entry => <WaitRow key={entry.issue} entry={entry} />)}
      </ul>
      {entries.length > 3 && (
        <div className="c-block-more">
          <button type="button" className="c-btn" aria-controls="waits-list" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${entries.length}`}
          </button>
        </div>
      )}
    </section>
  );
}

// The Home stories export whole pages, not individual cards. Keep their surrounding markup here.
function Claim({ running }: { running: boolean }) {
  if (!running) return (
    <section className="c-card c-section" aria-label="Running now" style={{ gap: 8 }}>
      <span className="c-eyebrow">Idle</span>
      <h2 style={{ fontSize: "var(--text-lg)" }}>Nothing is running</h2>
      <p className="c-muted">The next tick is at 10:46. It claims the first ready issue in up next.</p>
    </section>
  );
  const { issue, title, pr, stages, model, elapsed, cost } = CURRENT;
  const i = stages.findIndex(s => s.status === "running");
  return (
    <section className="c-card c-current c-section" aria-label="Running now" style={{ gap: 16 }}>
      <div className="c-between">
        <div className="c-section" style={{ gap: 4, minWidth: 0 }}>
          <span className="c-eyebrow"><span style={{ color: "var(--color-accent)" }}>● Running</span> · issue #{issue}</span>
          <h2>{title}</h2>
        </div>
        <a className="c-btn" href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer">PR #{pr} {Icon.external(16)}</a>
      </div>
      <div className="c-progress" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(max-content, 1fr))` }}>
        <div className="c-stages" role="img" aria-label={`Stage ${i + 1} of ${stages.length}: ${stages[i].name}`}>
          {stages.map(s => <div key={s.name} className={`c-seg ${s.status}`} />)}
        </div>
        <div className="c-stage-labels">
          {stages.map(s => <span key={s.name} className={s.status}>{s.status === "done" ? "✓ " : ""}{s.name}</span>)}
        </div>
        <div className="c-stage-caption">
          <b style={{ color: "var(--color-accent)" }}>{stages[i].name}</b>
          <span className="c-muted"> · stage {i + 1} of {stages.length} · next: {stages[i + 1].name}</span>
        </div>
      </div>
      <dl className="c-meta">
        <div className="c-kv"><dt>Model</dt><dd>{model}</dd></div>
        <div className="c-kv"><dt>Elapsed</dt><dd>{elapsed}</dd></div>
        <div className="c-kv"><dt>Cost so far</dt><dd>{cost}</dd></div>
      </dl>
    </section>
  );
}

function UpNext() {
  return (
    <section className="c-card c-section" aria-label="Up next" style={{ gap: 4 }}>
      <div className="c-section-head"><h2>Up next</h2></div>
      <ol>
        {UP_NEXT.slice(0, 3).map((u, i) => (
          <li key={u.issue} className="c-next">
            <span className="c-muted c-strong" style={{ width: 16 }}>{i + 1}</span>
            <span className="grow">
              <span className="c-strong" style={{ display: "block" }}>#{u.issue}</span>
              <span className="c-sm">{u.title}</span>
            </span>
            <span className="c-badge">{u.cls}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Stats() {
  return (
    <section className="c-section full" aria-label="Stats">
      <div className="c-tiles">
        {METRICS.map(m => (
          <a key={m.name} className="c-tile" href={`#history-${m.name}`}>
            <span className="label">{m.label}{Icon.chevron(16)}</span>
            <span className="value">{m.fmt(m.values.at(-1)!)}
              <small>{m.name === "merged_per_week" ? "PRs" : m.name === "issue_to_merge_days" ? "days" : "fix rounds"}</small>
            </span>
            <span className="c-sm c-muted">week of 3 Nov</span>
            <LineChart spark series={[{ name: m.name, values: m.values.slice(-8), color: "var(--color-series-1)" }]} weeks={[]} yMax={m.yMax} />
          </a>
        ))}
        <a className="c-tile" href="#parameters-aws_cap_usd">
          <span className="label">AWS spend{Icon.chevron(16)}</span>
          <span className="value">$0.84<small>of $5 cap</small></span>
          <span className="c-sm c-muted">forecast $1.90 this month</span>
          <div className="c-meter" role="img" aria-label="Actual 0.84, forecast 1.90, cap 5 USD">
            <div className="fill" style={{ width: "16.8%" }} />
            <div className="mark" style={{ left: "38%" }} />
          </div>
        </a>
      </div>
    </section>
  );
}

function Home({ entries, expanded = false, running = true }: { entries: Waiting[]; expanded?: boolean; running?: boolean }) {
  return (
    <Shell screen="home">
      <style>{CSS}</style>
      <div className="c-home">
        <a className="c-qbanner full" href="#questions">
          <span className="c-count">2</span>
          <span className="grow">2 open questions for you</span>
          {Icon.chevron()}
        </a>
        <div className="c-section"><Claim running={running} /></div>
        <UpNext />
        {running && <BlockedPRs repo={repo} now={now} entries={[{
          issue: 92, title: "Keep the last good widget frame", track: "spec", pr: 192,
          since: "2026-11-22T07:45:00Z", kind: "main_green", waits_on: "test", blocks: 2,
        }]} />}
        <WaitingForIssues entries={entries} expanded={expanded} />
        <Stats />
      </div>
    </Shell>
  );
}

export const Default = () => <Home entries={three} />;
export const Many = () => <Home entries={five} />;
export const ManyExpanded = () => <Home entries={five} expanded />;
export const EndedWhileIdle = () => <Home entries={idle} running={false} />;
