// Home portion of spec 221's snapshot-kit.tsx. Only StageProgress changes (spec 369).
import { Icon, LineChart, METRICS, OTHER_CLAIMS, Shell, UP_NEXT } from "../../051-console/design/console-kit.tsx";
import type { Claim } from "../../221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx";

const CSS = `
.c-progress { display: grid; gap: 6px var(--space-1); }
.c-progress > .c-stages, .c-progress > .c-stage-labels {
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.c-progress > .c-stage-labels { white-space: nowrap; }
.c-progress > .c-stage-labels > :not(:last-child) { padding-inline-end: var(--space-1); }
.c-progress > .c-stage-caption { grid-column: 1 / -1; }
.c-stage-caption.always { display: block; }
`;

function StageProgress({ c }: { c: Claim }) {
  const { stages } = c;
  // Both rows use the full label as a minimum. Below 720px only empty segments size the tracks.
  const cols = { gridTemplateColumns: `repeat(${stages.length}, minmax(max-content, 1fr))` };
  const i = stages.findIndex((s) => s.status === "running");
  const at = i < 0 ? null : stages[i];
  const next = at ? stages[i + 1] : undefined;
  return (
    <div className="c-progress" style={cols}>
      <div className="c-stages" role="img" aria-label={at ? `Stage ${i + 1} of ${stages.length}: ${at.name}` : `Stage: ${c.stage}`}>
        {stages.map((s) => <div key={s.name} className={`c-seg ${s.status}`} />)}
      </div>
      <div className="c-stage-labels">
        {stages.map((s) => (
          <span key={s.name} className={s.status}>{s.status === "done" ? "✓ " : s.status === "failed" ? "✕ " : ""}{s.name}</span>
        ))}
      </div>
      {at ? (
        <div className="c-stage-caption">
          <b style={{ color: "var(--color-accent)" }}>{at.name}</b>
          <span className="c-muted"> · stage {i + 1} of {stages.length}{next ? ` · next: ${next.name}` : ""}</span>
        </div>
      ) : (
        <div className="c-stage-caption always"><b>{c.stage}</b></div>
      )}
    </div>
  );
}

/* The rest of Home's body is spec 051's home story, copied because that file exports its stories only. */

function CurrentCard({ c }: { c: Claim }) {
  return (
    <section className="c-card c-current c-section" aria-label="Running now" style={{ gap: 16 }}>
      <div className="c-between">
        <div className="c-section" style={{ gap: 4, minWidth: 0 }}>
          <span className="c-eyebrow"><span style={{ color: "var(--color-accent)" }}>● Running</span> · issue #{c.issue}</span>
          <h2>{c.title}</h2>
        </div>
        {c.pr ? <a className="c-btn" href={`#pr-${c.pr}`}>PR #{c.pr} {Icon.external(16)}</a> : null}
      </div>
      <StageProgress c={c} />
      <dl className="c-meta">
        <div className="c-kv"><dt>Model</dt><dd className="c-ellipsis">{c.model}</dd></div>
        <div className="c-kv"><dt>Elapsed</dt><dd>{c.elapsed}</dd></div>
        <div className="c-kv"><dt>Cost so far</dt><dd>{c.cost}</dd></div>
      </dl>
    </section>
  );
}

function OtherClaims() {
  return (
    <ul className="c-list" aria-label="Also running">
      {OTHER_CLAIMS.map((o) => (
        <li key={o.issue}>
          <a className="c-claim" href={o.pr ? `#pr-${o.pr}` : `#issue-${o.issue}`}>
            <span className="c-badge accent">{o.stage}</span>
            <span className="grow">
              <span className="c-ellipsis" style={{ display: "block", fontWeight: 600 }}>#{o.issue} {o.title}</span>
              <span className="c-sm c-muted">{o.elapsed} · {o.cost} · {o.pr ? `PR #${o.pr}` : "no PR yet"}</span>
            </span>
            {Icon.chevron()}
          </a>
        </li>
      ))}
    </ul>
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
              <span style={{ display: "block", fontWeight: 600 }}>#{u.issue}</span>
              <span className="c-sm">{u.title}</span>
            </span>
            <span className="c-badge">{u.cls}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function MetricTile({ m }: { m: (typeof METRICS)[number] }) {
  const last = m.values[m.values.length - 1];
  const unit = m.name === "merged_per_week" ? "PRs" : m.name === "issue_to_merge_days" ? "days" : "fix rounds";
  return (
    <a className="c-tile" href={`#history-${m.name}`}>
      <span className="label">{m.label}{Icon.chevron(16)}</span>
      <span className="value">{m.fmt(last as number)}<small>{unit}</small></span>
      <span className="c-sm c-muted">week of 3 Nov</span>
      <LineChart spark series={[{ name: m.name, values: m.values.slice(-8), color: "var(--color-series-1)" }]} weeks={[]} yMax={m.yMax} />
    </a>
  );
}

function AwsTile() {
  return (
    <a className="c-tile" href="#parameters-aws_cap_usd">
      <span className="label">AWS spend{Icon.chevron(16)}</span>
      <span className="value">$0.84<small>of $5 cap</small></span>
      <span className="c-sm c-muted">forecast $1.90 this month</span>
      <div className="c-meter" role="img" aria-label="Actual 0.84, forecast 1.90, cap 5 USD">
        <div className="fill" style={{ width: "16.8%" }} />
        <div className="mark" style={{ left: "38%" }} />
      </div>
    </a>
  );
}

/** Home as spec 051's default story has it, with the large card showing the given claim. */
export function HomeWithClaim({ c }: { c: Claim }) {
  return (
    <Shell screen="home" openQuestions={2}>
      <style>{CSS}</style>
      <div className="c-home">
        <a className="c-qbanner full" href="#questions">
          <span className="c-count">2</span>
          <span className="grow">2 open questions for you</span>
          {Icon.chevron()}
        </a>
        <div className="c-section">
          <CurrentCard c={c} />
          <OtherClaims />
        </div>
        <UpNext />
        <section className="c-section full" aria-label="Stats">
          <div className="c-tiles">
            {METRICS.map((m) => <MetricTile key={m.name} m={m} />)}
            <AwsTile />
          </div>
        </section>
      </div>
    </Shell>
  );
}
