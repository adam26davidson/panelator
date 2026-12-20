// Pieces spec 221 adds to the console's design (spec 051). Not a story file.
// The shell, the tokens, the components and the fixture snapshot are spec 051's, imported from its kit
// unchanged; this file adds only what that kit lacks: the "No snapshot yet" chip, the bare "Offline"
// chip and its banner, the waiting message, and Home's body with the stage rule of spec 221 AC-4 and AC-5.
// Every colour, size and radius below is one of spec 051's tokens (specs/051-console/design/tokens.html).
import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import {
  CURRENT, FreshAlert, FreshChip, Icon, LineChart, METRICS, OTHER_CLAIMS, type ScreenName, Shell, UP_NEXT,
} from "../../051-console/design/console-kit.tsx";

const CSS = `
/* chip: neutral like Loading (track and muted), a hollow dot instead of the spinner */
.c-fresh.waiting { background: var(--color-track); color: var(--color-muted); }
.c-dot.hollow { background: transparent; border: 2px solid currentColor; }

/* the waiting message: one card in place of the screen's content */
.c-waiting { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--space-2);
  padding: var(--space-8) var(--space-4); }
.c-waiting .icon { width: 48px; height: 48px; border-radius: 50%; background: var(--color-accent-soft); color: var(--color-accent);
  display: flex; align-items: center; justify-content: center; margin-bottom: var(--space-2); }
.c-waiting h2 { font-size: var(--text-lg); line-height: 1.3; font-weight: 650; }
.c-waiting p { color: var(--color-muted); max-width: 480px; }
@media (min-width: 720px) { .c-waiting { padding: 48px var(--space-6); } }

/* stage progress with no running stage: the caption is the only place the stage is named, so it shows at every width */
.c-stage-caption.always { display: block; }
`;

/* ------------------------------------------------------------------ no snapshot yet (AC-6, AC-8) */

function WaitingChip() {
  return <span className="c-fresh waiting"><span className="c-dot hollow" />No snapshot yet</span>;
}

/** The Offline chip without an age: there is no snapshot whose age it could give. */
function OfflineChip() {
  return <span className="c-fresh offline"><span className="c-dot" />Offline</span>;
}

/** Spec 051's unreachable banner with the words the app already has for "no snapshot kept". */
function OfflineAlert() {
  return (
    <div className="c-alert offline" role="alert">
      <div>
        <strong>Can't reach the console API</strong>
        No snapshot yet. Retrying every 10 s. Changes are off until it is back.
      </div>
      <button type="button" className="c-btn">Retry now</button>
    </div>
  );
}

const clock = (
  <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

/** The one message of AC-6, the same on all six screens. */
export function WaitingMessage() {
  return (
    <section className="c-card c-waiting" role="status">
      <div className="icon">{clock}</div>
      <h2>Waiting for the scheduler's first snapshot</h2>
      <p>
        You are signed in, but the scheduler has not sent its state to this console yet. It sends its first snapshot
        once the console block is in <span className="c-mono">agents/scheduler.yaml</span> and the scheduler is running.
        This page checks every 10 seconds and fills in when the snapshot arrives.
      </p>
    </section>
  );
}

/** Replaces the kit shell's freshness chip and banner, and nothing else of it. */
function swapFreshness(node: ReactNode, chip: ReactNode, alert: ReactNode): ReactNode {
  return Children.map(node, (child) => {
    if (!isValidElement(child)) return child;
    if (child.type === FreshChip) return chip;
    if (child.type === FreshAlert) return alert;
    const kids = (child.props as { children?: ReactNode }).children;
    if (kids === undefined || typeof kids === "string") return child;
    return cloneElement(child, undefined, swapFreshness(kids, chip, alert));
  });
}

/**
 * Spec 051's shell for a signed-in console without a snapshot: the kit's `Shell` as it is (rail, tab bar, header,
 * no count on Questions), with the chip and banner of this state where the kit's `FreshChip` and `FreshAlert` stand.
 */
export function WaitingScreen({ screen, narrow, offline }: { screen: ScreenName; narrow?: boolean; offline?: boolean }) {
  const shell = Shell({
    screen, narrow, openQuestions: 0,
    children: <><style>{CSS}</style><WaitingMessage /></>,
  });
  return <>{swapFreshness(shell, offline ? <OfflineChip /> : <WaitingChip />, offline ? <OfflineAlert /> : null)}</>;
}

/* ------------------------------------------------------------------ Home's stage progress (AC-4, AC-5) */

export type StageStatus = "done" | "running" | "pending" | "failed";
export type Claim = {
  issue: number; title: string; stage: string; model: string; elapsed: string; cost: string; pr: number | null;
  stages: { name: string; status: StageStatus }[];
};

const STAGES = ["plan", "implement", "verify", "review", "fix", "merge"];
const claim = (stage: string, statuses: StageStatus[], rest: Pick<Claim, "elapsed" | "cost" | "pr">): Claim => ({
  issue: CURRENT.issue, title: CURRENT.title, model: CURRENT.model, stage, ...rest,
  stages: STAGES.map((name, i) => ({ name, status: statuses[i] })),
});

/** AC-4: a red verify sent the chain to fix; review has not run. */
export const CLAIM_FIX_AFTER_RED_VERIFY = claim("fix", ["done", "done", "failed", "pending", "running", "pending"], { elapsed: "1.9 h", cost: "$8.64", pr: 205 });
/** AC-1's fifth row: verify and review passed after a fix round, and this pass needed no fix. */
export const CLAIM_MERGE_AFTER_FIX = claim("merge", ["done", "done", "done", "done", "pending", "running"], { elapsed: "2.5 h", cost: "$11.20", pr: 205 });
/** AC-5: a question check whose asking stage the claim does not record, so the snapshot marks no stage running. */
export const CLAIM_NO_RUNNING_STAGE = claim("question-check", ["pending", "pending", "pending", "pending", "pending", "pending"], { elapsed: "9 min", cost: "$0.62", pr: null });

/**
 * Spec 051's stage progress with one rule changed: the stage named is the running one, never a failed one.
 * Segments and labels are drawn from each status exactly as spec 051's design draws them.
 */
function StageProgress({ c }: { c: Claim }) {
  const { stages } = c;
  const cols = { gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` };
  const i = stages.findIndex((s) => s.status === "running");
  const at = i < 0 ? null : stages[i];
  const next = at ? stages[i + 1] : undefined;
  return (
    <div className="c-section" style={{ gap: 6 }}>
      <div className="c-stages" style={cols} role="img" aria-label={at ? `Stage ${i + 1} of ${stages.length}: ${at.name}` : `Stage: ${c.stage}`}>
        {stages.map((s) => <div key={s.name} className={`c-seg ${s.status}`} />)}
      </div>
      <div className="c-stage-labels" style={cols}>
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
