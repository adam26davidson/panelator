import { Fragment, useState } from "react";
import { ago, when } from "../../../console/src/shared/lib/format.ts";
import {
  CURRENT, Icon, LineChart, METRICS, OTHER_CLAIMS, Shell, UP_NEXT,
} from "../../051-console/design/console-kit.tsx";

export default { title: "home-blocked" };

type Block = {
  issue: number;
  title: string;
  track: "spec" | "design" | "issue";
  pr: number;
  since: string;
  kind: "main_green" | "paths" | "board";
  waits_on: string;
  blocks: number;
  ended_at?: string;
};

const now = Date.parse("2026-11-22T10:44:00Z");
const repo = "adam26davidson/panelator";
const check: Block = {
  issue: 92, title: "Keep the last good widget frame", track: "spec", pr: 192,
  since: "2026-11-22T07:45:00Z", kind: "main_green", waits_on: "test", blocks: 2,
};
const paths: Block = {
  issue: 95, title: "Record why a block ended", track: "issue", pr: 196,
  since: "2026-11-22T08:42:00Z", kind: "paths", blocks: 1,
  waits_on: [
    "tools/scheduler/src/console/state.ts",
    // 120 characters without a space (AC-6).
    "tools/scheduler/test/fixtures/console/blocked-pull-requests/snapshots/paths-block-ended-while-all-slots-are-in-use.jsonl",
    "tools/scheduler/test/console/blocked-records.test.ts",
  ].join(", "),
};
const board: Block = {
  issue: 103, title: "Retry Wi-Fi after a timeout", track: "issue", pr: 198,
  since: "2026-11-22T10:02:00Z", kind: "board", waits_on: "test board", blocks: 0,
};
const three = [check, paths, board];
const five: Block[] = [
  ...three,
  { ...check, issue: 108, title: "Show the display preview at actual size", track: "design", pr: 201,
    since: "2026-11-22T10:15:00Z", blocks: 1 },
  { ...check, issue: 112, title: "Group reminders by issue", pr: 203, since: "2026-11-22T10:33:00Z" },
];
const idle: Block[] = [
  { ...paths, since: "2026-11-21T08:42:00Z", waits_on: "tools/scheduler/src/console/state.ts, tools/scheduler/src/state/blocked.ts",
    ended_at: "2026-11-22T10:39:00Z" },
  { ...check, title: "" },
];

const CSS = `
.c-blocked .c-section-head { justify-content: flex-start; align-items: center; gap: var(--space-2); }
.c-blocked li {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2);
  padding: var(--space-4) 0; overflow-wrap: anywhere;
}
.c-blocked li + li { border-top: 1px solid var(--color-border); }
.c-blocked li:last-child { padding-bottom: 0; }
.c-blocked .c-link { min-width: 44px; }
.c-blocked .c-link:hover { text-decoration: underline; }
.c-blocked :focus-visible { outline: 3px solid var(--color-accent); outline-offset: 2px; }
.c-block-refs { gap: var(--space-4); }
.c-block-refs .c-badge { margin-left: auto; }
.c-block-paths {
  display: block; margin-top: var(--space-1); padding: var(--space-2) var(--space-3);
  background: var(--color-surface); border-radius: var(--radius-sm);
}
.c-block-paths span { display: block; padding-left: var(--space-4); text-indent: calc(-1 * var(--space-4)); }
.c-block-paths span + span { margin-top: var(--space-1); }
.c-blocked .c-block-ended { margin-top: var(--space-2); }
.c-block-time { gap: var(--space-1) var(--space-4); font-variant-numeric: tabular-nums; }
.c-block-more { display: flex; justify-content: center; margin-top: var(--space-4); }
.c-block-more button { width: 100%; }
@media (min-width: 720px) {
  .c-block-refs .c-badge { margin-left: 0; }
  .c-block-more button { width: auto; }
}
@media (min-width: 1200px) {
  .c-blocked li {
    grid-template-columns: minmax(0, 3fr) minmax(0, 5fr) 224px; gap: var(--space-6); align-items: start;
  }
  .c-block-time { flex-direction: column; align-items: flex-start; }
}
`;

function Condition({ entry }: { entry: Block }) {
  const verb = entry.ended_at ? "Waited" : "Waits";
  if (entry.kind === "board") return <p>{verb} for the test board</p>;
  if (entry.kind === "main_green") {
    return <p>{verb} for check <code className="c-mono c-strong">{entry.waits_on}</code> to be green on main</p>;
  }
  return (
    <p>
      {verb} for a change on main to{" "}
      <code className="c-mono c-block-paths">
        {entry.waits_on.split(/(?<=, )/).map((path, i) => (
          <span key={i}>
            {path.split("/").map((part, j) => <Fragment key={j}>{j > 0 && <>/<wbr /></>}{part}</Fragment>)}
          </span>
        ))}
      </code>
    </p>
  );
}

function BlockRow({ entry }: { entry: Block }) {
  const { issue, title, track, pr, since, blocks, ended_at } = entry;
  return (
    <li>
      <div>
        {title && <h3 className="c-strong">{title}</h3>}
        <div className="c-wrap c-block-refs">
          <a className="c-link" href={`https://github.com/${repo}/issues/${issue}`} target="_blank" rel="noreferrer">
            #{issue} {Icon.external(16)}
          </a>
          <a className="c-link" href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer">
            PR #{pr} {Icon.external(16)}
          </a>
          <span className="c-badge">{track}</span>
        </div>
      </div>
      <div>
        <Condition entry={entry} />
        {ended_at && (
          <p className="c-sm c-block-ended">
            <strong>Block ended {ago(ended_at, now)};</strong> resumes when a slot is free
          </p>
        )}
      </div>
      <div className="c-wrap c-muted c-sm c-block-time">
        <span>since <time dateTime={since}>{when(since)}</time> ({ago(since, now)})</span>
        {blocks > 0 && <span>{blocks} {blocks === 1 ? "block" : "blocks"} on main</span>}
      </div>
    </li>
  );
}

function BlockedPRs({ entries, expanded }: { entries: Block[]; expanded: boolean }) {
  const [all, setAll] = useState(expanded);
  return (
    <section className="c-card full c-blocked" aria-labelledby="blocked-title">
      <div className="c-section-head">
        <h2 id="blocked-title">Blocked PRs</h2>
        <span className="c-badge">{entries.length}</span>
      </div>
      <ul id="blocked-list">
        {(all ? entries : entries.slice(0, 3)).map(entry => <BlockRow key={entry.issue} entry={entry} />)}
      </ul>
      {entries.length > 3 && (
        <div className="c-block-more">
          <button type="button" className="c-btn" aria-controls="blocked-list" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${entries.length}`}
          </button>
        </div>
      )}
    </section>
  );
}

// The kit exports the shell and fixtures, but not Home's individual cards.
function Claims({ running }: { running: boolean }) {
  if (!running) return (
    <section className="c-card c-section" aria-label="Running now" style={{ gap: 8, alignSelf: "start" }}>
      <span className="c-eyebrow">Idle</span>
      <h2 style={{ fontSize: "var(--text-lg)" }}>Nothing is running</h2>
      <p className="c-muted">The next tick is at 10:46. It claims the first ready issue in up next.</p>
    </section>
  );
  const { issue, title, pr, stages, model, elapsed, cost } = CURRENT;
  const cols = { gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` };
  const i = stages.findIndex(s => s.status === "running");
  return (
    <div className="c-section">
      <section className="c-card c-current c-section" aria-label="Running now" style={{ gap: 16 }}>
        <div className="c-between">
          <div className="c-section" style={{ gap: 4, minWidth: 0 }}>
            <span className="c-eyebrow"><span style={{ color: "var(--color-accent)" }}>● Running</span> · issue #{issue}</span>
            <h2>{title}</h2>
          </div>
          <a className="c-btn" href={`#pr-${pr}`}>PR #{pr} {Icon.external(16)}</a>
        </div>
        <div className="c-section" style={{ gap: 6 }}>
          <div className="c-stages" style={cols} role="img" aria-label={`Stage ${i + 1} of ${stages.length}: ${stages[i].name}`}>
            {stages.map(s => <div key={s.name} className={`c-seg ${s.status}`} />)}
          </div>
          <div className="c-stage-labels" style={cols}>
            {stages.map(s => <span key={s.name} className={s.status}>{s.status === "done" ? "✓ " : ""}{s.name}</span>)}
          </div>
          <div className="c-stage-caption">
            <b style={{ color: "var(--color-accent)" }}>{stages[i].name}</b>
            <span className="c-muted"> · stage {i + 1} of {stages.length} · next: {stages[i + 1].name}</span>
          </div>
        </div>
        <dl className="c-meta">
          <div className="c-kv"><dt>Model</dt><dd className="c-ellipsis">{model}</dd></div>
          <div className="c-kv"><dt>Elapsed</dt><dd>{elapsed}</dd></div>
          <div className="c-kv"><dt>Cost so far</dt><dd>{cost}</dd></div>
        </dl>
      </section>
      <ul className="c-list" aria-label="Also running">
        {OTHER_CLAIMS.map(o => (
          <li key={o.issue}>
            <a className="c-claim" href={`#issue-${o.issue}`}>
              <span className="c-badge accent">{o.stage}</span>
              <span className="grow">
                <span className="c-ellipsis c-strong" style={{ display: "block" }}>#{o.issue} {o.title}</span>
                <span className="c-sm c-muted">{o.elapsed} · {o.cost} · no PR yet</span>
              </span>
              {Icon.chevron()}
            </a>
          </li>
        ))}
      </ul>
    </div>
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

function Home({ entries, expanded = false, running = true }: { entries: Block[]; expanded?: boolean; running?: boolean }) {
  return (
    <Shell screen="home">
      <style>{CSS}</style>
      <div className="c-home">
        <a className="c-qbanner full" href="#questions">
          <span className="c-count">2</span>
          <span className="grow">2 open questions for you</span>
          {Icon.chevron()}
        </a>
        <Claims running={running} />
        <UpNext />
        <BlockedPRs entries={entries} expanded={expanded} />
        <Stats />
      </div>
    </Shell>
  );
}

export const Default = () => <Home entries={three} />;
export const Many = () => <Home entries={five} />;
export const ManyExpanded = () => <Home entries={five} expanded />;
export const EndedWhileIdle = () => <Home entries={idle} running={false} />;
