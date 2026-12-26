// The Recovery screen (spec 476 AC-8 to AC-18), after design/recovery-kit.tsx. It reads only the snapshot, shows every
// value through the closed tables of words.ts, and has no form, input or control: the only link out is to the design.
import type { ReactNode } from "react";
import { useConsole } from "../../app/ConsoleProvider.tsx";
import { Screen } from "../../app/layout/Shell.tsx";
import { age, bytes, dayYear, grouped, money, span, when } from "../../shared/lib/format.ts";
import { Icon } from "../../shared/ui/Icon.tsx";
import { Skel } from "../../shared/ui/parts.tsx";
import {
  type Counted,
  counted,
  dayOf,
  flag,
  list,
  num,
  type Reading,
  type Rec,
  readRecovery,
  rec,
  type Section,
  section,
  time,
  word,
} from "./read.ts";
import {
  BASIS,
  CLASS,
  CONDITION,
  COPY,
  COVERAGE,
  COVERAGE_ORDER,
  DECISION,
  DUE,
  type Entry,
  GAP_CODES,
  GAP_STATES,
  NOT_RECOGNISED,
  POLICY_CODES,
  POLICY_EVIDENCE,
  PRIORITY,
  PROTECTION,
  ROW,
  STATE,
  UNAVAILABLE,
} from "./words.ts";

const DESIGN = "https://github.com/adam26davidson/panelator/blob/main/docs/designs/data-protection-and-recovery.md";
const NR = NOT_RECOGNISED.label;
const ACTIVATION_SENTENCE = "Activation is a separate decision for the maintainer, and this page asks for nothing.";

interface Ctx {
  r: Reading;
  /** The snapshot's own clock (the scheduler's), against which ages are told. */
  snapAt: number;
  /** The Enabled case of AC-10: the only case that may show a success mark. */
  ok: boolean;
}

const utc = (iso: string | null | undefined): string =>
  iso === undefined ? NR : iso === null ? "Never" : `${when(iso)} UTC`;
const val = <T,>(v: T | null | undefined, f: (x: T) => string, none = "Not recorded"): string =>
  v === undefined ? NR : v === null ? none : f(v);
const natText = (v: unknown): string => val(num(v), grouped);
const spanText = (v: unknown): string => val(num(v), span);
const ageAt = (ctx: Ctx, iso: string | null | undefined): string => {
  if (typeof iso !== "string" || ctx.r.madeAt === null) return "";
  const s = (Date.parse(ctx.r.madeAt) - Date.parse(iso)) / 1000;
  return s >= 0 ? ` · ${age(s)}` : "";
};

function St({ v, ctx, success }: { v: unknown; ctx: Ctx; success?: boolean }) {
  const key = word(STATE, v);
  const s: Entry = key === undefined ? NOT_RECOGNISED : (STATE[key] as Entry);
  const tone = s.tone === "ok" && !(success ?? ctx.ok) ? "quiet" : s.tone;
  const mark = s.tone === "ok" && tone === "quiet" ? "dash" : s.mark;
  return (
    <span className={`hw-st ${tone}`}>
      {Icon[mark](16)}
      {s.label}
    </span>
  );
}
/** An expired summary reads every area state as unknown (AC-10). */
const area = (ctx: Ctx, v: unknown): unknown => (ctx.r.mode === "expired" ? "unknown" : v);

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="c-section-head">
      <h2>{title}</h2>
      {children ? <span className="hw-lede">{children}</span> : null}
    </div>
  );
}
function Group({ title, state, children }: { title: string; state?: ReactNode; children?: ReactNode }) {
  return (
    <div className="hw-group">
      <div className="hw-group-head">
        <h3>{title}</h3>
        {state}
      </div>
      {children}
    </div>
  );
}
function Missing({ title, s, ctx }: { title: string; s: Section; ctx: Ctx }) {
  const reason = s.kind === "missing" ? word(UNAVAILABLE, s.reason) : undefined;
  return (
    <section className="hw-none" aria-label={title}>
      <div className="hw-group-head">
        <h3>{title}</h3>
        <St v="unavailable" ctx={ctx} />
      </div>
      <p className="c-sm">{reason === undefined ? NR : UNAVAILABLE[reason]}</p>
    </section>
  );
}
function Codes({ items, title }: { items: Counted[]; title: string }) {
  if (items.length === 0) return <p className="hw-lede">{title}: none</p>;
  return (
    <ul className="rc-codes" aria-label={title}>
      {items.map((c) => (
        <li key={c.code}>
          <span className="c-mono">{c.code}</span> × <b>{grouped(c.count)}</b>
        </li>
      ))}
    </ul>
  );
}
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="hw-tight">
      {rows.map(([k, v]) => (
        <div className="rc-line" key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Metrics({ items, big }: { items: [string, string][]; big?: boolean }) {
  return (
    <dl className={`rc-grid${big ? " big" : ""}`}>
      {items.map(([k, v]) => (
        <div className="c-kv" key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
/** A matrix of counts: a real table, or a list of labelled groups when a count has more than nine digits. */
function Matrix({
  name,
  first,
  head,
  rows,
}: {
  name: string;
  first: string;
  head: string[];
  rows: { key: string; label: string; cells: [number | null | undefined, string][] }[];
}) {
  const long = rows.some((r) => r.cells.some(([, t]) => t.length > 9));
  if (long)
    return (
      <ul className="rc-data" aria-label={name}>
        {rows.map((r) => (
          <li key={r.key}>
            <b>{r.label}</b>
            <Metrics big items={r.cells.map(([, t], i) => [head[i] as string, t])} />
          </li>
        ))}
      </ul>
    );
  return (
    <table className="hw-matrix rc-matrix" aria-label={name}>
      <thead>
        <tr>
          <th scope="col">{first}</th>
          {head.map((h) => (
            <th scope="col" key={h}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row">{r.label}</th>
            {r.cells.map(([n, t], i) => (
              <td key={head[i]} data-label={head[i]} className={n === 0 ? "zero" : ""}>
                {t}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Basis({ estimated, at }: { estimated?: boolean; at: string }) {
  return (
    <div className="c-wrap">
      <span className={`rc-basis${estimated ? " model" : ""}`}>
        {estimated ? Icon.estimate(16) : Icon.ruler(16)}
        {estimated ? "Estimated" : "Measured"}
      </span>
      <span className="hw-lede">{at}</span>
    </div>
  );
}

// ---- the lead card (AC-10) ----

function Lead({ ctx }: { ctx: Ctx }) {
  const { r } = ctx;
  const stamp = utc(r.madeAt);
  const reason = r.health.kind === "missing" ? word(UNAVAILABLE, r.health.reason) : undefined;
  const age0 = r.madeAt === null || r.ahead ? null : Math.max(0, ctx.snapAt - Date.parse(r.madeAt)) / 1000;
  const [tone, icon, title, copy]: [string, ReactNode, string, string] = (() => {
    switch (r.mode) {
      case "none":
        return [
          "muted",
          Icon.slash(24),
          "Recovery is not enabled",
          "This scheduler publishes no recovery summary. The recovery system is not enabled. Nothing on the laptop is protected by it.",
        ];
      case "refused":
        return [
          "danger",
          Icon.x(24),
          "Summary refused",
          "A summary was offered but could not be read. Coverage is unknown.",
        ];
      case "expired":
        return [
          "warn",
          Icon.history(24),
          "Summary expired · status unknown",
          r.ahead
            ? "The summary is dated after the snapshot. Its age is unknown. Silence is not health."
            : `Nothing has renewed the summary since ${stamp}. Silence is not health. All values and evidence ages are as of ${stamp}.`,
        ];
      case "disabled":
        return [
          "muted",
          Icon.slash(24),
          "Recovery has never been enabled",
          "The recovery system has never been enabled. Nothing on the laptop is protected by it.",
        ];
      case "test":
        return [
          "test",
          Icon.flask(24),
          "Test data only",
          "This summary was made from test data. It is evidence of nothing. The actions below are examples only.",
        ];
      case "unknown":
        return [
          "muted",
          Icon.question(24),
          "Backups: not known",
          `Whether backups run is not known. ${reason === undefined ? NR : UNAVAILABLE[reason]}`,
        ];
      default:
        return ["normal", Icon.history(24), "Recovery is enabled", ""];
    }
  })();
  return (
    <>
      <div className={`c-card rc-lead ${tone}`} role="note">
        {icon}
        <div>
          <h2>{title}</h2>
          {copy ? <p>{copy}</p> : null}
          {r.mode !== "none" && r.mode !== "refused" ? (
            <p className="c-sm">
              Summary · {stamp}
              {age0 === null ? "" : ` · ${age(age0)}`}
            </p>
          ) : null}
          {r.mode === "none" ? (
            <p className="rc-activation">
              <strong>Required actions</strong>
              <br />
              {ACTIVATION_SENTENCE}
            </p>
          ) : null}
        </div>
      </div>
      {r.mode === "expired" && r.testData ? (
        <div className="c-card rc-lead test" role="note">
          {Icon.flask(24)}
          <div>
            <h2>Test data only</h2>
            <p>This summary was made from test data. It is evidence of nothing.</p>
          </div>
        </div>
      ) : null}
    </>
  );
}

// ---- required actions (AC-12) ----

function Item({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <li className="rc-action">
      {Icon.alert(16)}
      <div>
        <p className="c-strong">{text}</p>
        {children}
      </div>
    </li>
  );
}

function Actions({ ctx }: { ctx: Ctx }) {
  const { r } = ctx;
  const d = r.doc;
  const items: ReactNode[] = [];
  if (r.health.kind === "ok") {
    for (const c of list(r.health.d.conditions, 13)) {
      const x = rec(c);
      const code = word(CONDITION, x.code);
      if (code === undefined) continue;
      const count = num(x.count);
      const total = num(x.total);
      items.push(
        <Item key={code} text={CONDITION[code] as string}>
          <p className="hw-lede">
            {total === 0
              ? `${val(count, grouped)} missed intervals · reported total 0`
              : `${val(count, grouped)} of ${val(total, grouped)}`}{" "}
            · Age: {spanText(x.age_s)}
          </p>
          <Codes title="Reasons" items={counted(x.reasons)} />
        </Item>,
      );
    }
  }
  const cap = section(d.capacity);
  if (cap.kind === "ok" && cap.d.decision === "defer")
    items.push(<Item key="defer" text={`Capture deferred. Check again at ${utc(time(cap.d.next_check_at))}.`} />);
  const cost = section(d.cost);
  if (cost.kind === "ok" && cost.d.fits === false)
    items.push(
      <Item key="cost" text="The estimate does not fit the budget assumptions.">
        <Codes title="Estimate reasons" items={counted(cost.d.reasons)} />
      </Item>,
    );
  const cov = section(d.coverage);
  if (cov.kind === "ok") {
    if (cov.d.ready === false) items.push(<Item key="plan" text="Review the plan. It cannot cover all datasets." />);
    if (cov.d.evidence === "stale") items.push(<Item key="stale" text="Review the plan. Its evidence is stale." />);
    if (cov.d.evidence === "future")
      items.push(<Item key="future" text="Review the plan. Its evidence is dated in the future." />);
    const st = rec(cov.d.states);
    const n = (k: string): number => num(st[k]) ?? 0;
    if (n("unknown") > 0 || n("denied") > 0 || n("local-copy-only") > 0)
      items.push(
        <Item key="gaps" text="Review datasets with gaps or only a local copy.">
          <p className="hw-lede">
            Unknown: {grouped(n("unknown"))} · Denied: {grouped(n("denied"))} · Local copy only:{" "}
            {grouped(n("local-copy-only"))}
          </p>
        </Item>,
      );
  }
  const passive = r.mode === "disabled";
  return (
    <section className="c-card c-section" aria-label="Required actions">
      <Heading title="Required actions">
        {r.mode === "expired" ? `As of ${utc(r.madeAt)}` : r.mode === "test" ? "Test data" : null}
      </Heading>
      {passive ? <p>{ACTIVATION_SENTENCE}</p> : null}
      {!passive && r.mode === "unknown" && items.length === 0 ? <p>Health actions are unknown.</p> : null}
      {!passive && r.mode !== "unknown" && items.length === 0 ? <p>Nothing is asked for now.</p> : null}
      {!passive && items.length > 0 ? <ul>{items}</ul> : null}
    </section>
  );
}

// ---- backups and restores (AC-14) ----

function DrillGroup({ title, entry, ctx }: { title: string; entry: unknown; ctx: Ctx }) {
  const e = rec(entry);
  if (entry === null) {
    return (
      <Group title={title}>
        <p className="c-muted">Never</p>
      </Group>
    );
  }
  const real = e.evidence === "real";
  const at = time(e.at);
  const lossRows = list(e.loss, 2).map((l) => {
    const x = rec(l);
    const p = word(PRIORITY, x.priority);
    const met = flag(x.met);
    return (
      <div className="rc-line" key={String(p)}>
        <dt>{p === undefined ? NR : PRIORITY[p]} loss window</dt>
        <dd>
          {val(num(x.window_s), span)} · target {spanText(x.rpo_s)} ·{" "}
          {met === true ? "met" : met === false ? "missed" : "Not recorded"}
        </dd>
      </div>
    );
  });
  const met = flag(e.rto_met);
  const cov = rec(e.coverage);
  return (
    <Group title={title} state={<St v={e.evidence} ctx={ctx} />}>
      <div className="hw-group-head">
        <St v={e.outcome} ctx={ctx} success={ctx.ok && real} />
        <span className="c-sm">Fallback: {e.fallback === true ? "yes" : e.fallback === false ? "no" : NR}</span>
      </div>
      <Basis at={utc(at)} />
      <dl className="hw-tight">
        <div className="rc-line">
          <dt>Elapsed</dt>
          <dd>
            {spanText(e.total_s)} · target {spanText(e.rto_s)} ·{" "}
            {met === true ? "met" : met === false ? "missed" : "Not recorded"}
          </dd>
        </div>
        {lossRows}
      </dl>
      <div className="rc-top">
        <Metrics big items={Object.keys(ROW).map((k) => [ROW[k] as string, natText(cov[k])])} />
      </div>
      <Codes title="Drill gaps" items={counted(e.gaps)} />
    </Group>
  );
}

function History({ ctx }: { ctx: Ctx }) {
  const { r } = ctx;
  const h = r.health;
  const dr = section(r.doc.drills);
  const hd = h.kind === "ok" ? h.d : {};
  const bk = rec(hd.backup);
  const hb = rec(hd.heartbeat);
  const rs = rec(hd.restore);
  const lastBackup = time(bk.last_success_at);
  const real = [time(rec(rs.sample).last_real_at), time(rec(rs.full).last_real_at)].filter(
    (t): t is string => typeof t === "string",
  );
  const newest = [...real].sort().pop() ?? null;
  const unverified = newest === null || (typeof lastBackup === "string" && lastBackup > newest);
  const byPrio = rec(bk.by_priority);
  const stampLede = h.kind === "ok" ? `Health · ${utc(time(hd.at))}${ageAt(ctx, time(hd.at))}` : null;
  return (
    <section className="c-card c-section" aria-label="Backups and restores">
      <Heading title="Backups and restores">{stampLede}</Heading>
      <p>A successful backup is not a restore test.</p>
      {r.mode === "expired" ? <p className="hw-lede">As of {utc(r.madeAt)}</p> : null}
      {h.kind !== "ok" ? (
        <Missing title="Health" s={h} ctx={ctx} />
      ) : (
        <>
          <div className="hw-two">
            <Group title="Last successful backup" state={<St v={area(ctx, bk.state)} ctx={ctx} />}>
              <p className="rc-value">
                {utc(lastBackup)}
                {ageAt(ctx, lastBackup)}
              </p>
              <div className="hw-group-head rc-top">
                <h4>Heartbeat</h4>
                <St v={area(ctx, hb.state)} ctx={ctx} />
              </div>
              <Facts
                rows={[
                  ["Last run", utc(time(hb.last_at))],
                  ["Silence", spanText(hb.silence_s)],
                  ["Expected interval", spanText(hb.expected_s)],
                ]}
              />
            </Group>
            <Group title="Last verified restore" state={<St v={area(ctx, rs.state)} ctx={ctx} />}>
              {unverified ? (
                <p className="hw-flag plain">
                  {Icon.alert(18)}
                  No restore has verified the current backups.
                </p>
              ) : null}
              {(["sample", "full"] as const).map((k) => {
                const x = rec(rs[k]);
                const dd = rec(rec(dr.kind === "ok" ? dr.d : {})[k]);
                const lastReal = time(x.last_real_at);
                const attempt =
                  dd.evidence === "real" && (dd.outcome !== "verified" || dd.fallback === true)
                    ? time(dd.at)
                    : undefined;
                return (
                  <div key={k} className="hw-tight rc-top">
                    <div className="hw-group-head">
                      <h4>{k === "sample" ? "Sample" : "Full"}</h4>
                      <St v={area(ctx, x.state)} ctx={ctx} />
                    </div>
                    <p className="rc-value">
                      {utc(lastReal)}
                      {ageAt(ctx, lastReal)}
                    </p>
                    {typeof attempt === "string" ? (
                      <p className="hw-lede">Latest real attempt · {utc(attempt)}</p>
                    ) : null}
                  </div>
                );
              })}
            </Group>
          </div>
          <h3>Backups due by priority</h3>
          <Matrix
            name="Backups due by priority"
            first="Priority"
            head={Object.keys(DUE).map((k) => DUE[k] as string)}
            rows={Object.keys(PRIORITY).map((p) => ({
              key: p,
              label: PRIORITY[p] as string,
              cells: Object.keys(DUE).map((k): [number | null | undefined, string] => {
                const n = num(rec(byPrio[p])[k]);
                return [n, natText(rec(byPrio[p])[k])];
              }),
            }))}
          />
        </>
      )}
      {dr.kind !== "ok" ? (
        <Missing title="Drills" s={dr} ctx={ctx} />
      ) : (
        <div className="hw-two">
          <DrillGroup title="Latest sample drill" entry={dr.d.sample} ctx={ctx} />
          <DrillGroup title="Latest full drill" entry={dr.d.full} ctx={ctx} />
        </div>
      )}
    </section>
  );
}

// ---- coverage (AC-13) ----

function Coverage({ ctx }: { ctx: Ctx }) {
  const cov = section(ctx.r.doc.coverage);
  if (cov.kind !== "ok") return <Missing title="Coverage" s={cov} ctx={ctx} />;
  const d = cov.d;
  const states = rec(d.states);
  const observed = time(d.observed_at);
  const classes = list(d.classes, 5);
  const targets = list(d.targets, 2);
  const evKey = word(POLICY_EVIDENCE, d.evidence);
  return (
    <section className="c-card c-section" aria-label="Coverage">
      <Heading title="Coverage">
        Inventory · {utc(observed)}
        {ageAt(ctx, observed)}
      </Heading>
      {ctx.r.mode === "expired" ? <p className="hw-lede">As of {utc(ctx.r.madeAt)}</p> : null}
      <h3>Datasets by coverage state</h3>
      <ul className="rc-states">
        {COVERAGE_ORDER.map((k) => {
          const n = num(states[k]);
          const gap = GAP_STATES.includes(k);
          const label = COVERAGE[k] as string;
          const mark = k === "restore-verified" && ctx.ok && typeof n === "number" && n > 0;
          return (
            <li key={k}>
              {gap ? (
                <span className={n ? "rc-gap" : "c-muted"}>
                  {n ? Icon.alert(16) : null} Gap · {label}
                </span>
              ) : mark ? (
                <span className="rc-ok">
                  {Icon.check(16)}
                  {label}
                </span>
              ) : (
                <span>{label}</span>
              )}
              <b className={n ? "" : "c-muted"}>{natText(states[k])}</b>
              {k === "local-copy-only" ? <p className="hw-lede">Lost with the laptop.</p> : null}
              {k === "remotely-protected" ? <p className="hw-lede">No restore has verified it.</p> : null}
            </li>
          );
        })}
      </ul>
      <h3>Inventory gaps</h3>
      <Codes title="Inventory gaps" items={counted(d.gaps, GAP_CODES)} />
      {evKey === undefined && d.evidence === null ? (
        <p className="rc-top c-muted">No policy summary</p>
      ) : (
        <>
          <div className="hw-group-head rc-top">
            <h3>Capture plan by class</h3>
            <span className="hw-lede">
              Evidence: {evKey === undefined ? NR : POLICY_EVIDENCE[evKey]} ·{" "}
              {d.ready === true ? "Plan complete" : d.ready === false ? "Plan incomplete" : NR}
            </span>
          </div>
          <p className="hw-lede">Planned capture sizes are measured by the inventory.</p>
          <Matrix
            name="Plan by class"
            first="Class"
            head={["Datasets", "Capture", "Deny", "Absent", "Exclude", "Capture size"]}
            rows={classes.map((c, i) => {
              const x = rec(c);
              const k = word(CLASS, x.class);
              const cells: [number | null | undefined, string][] = [
                "datasets",
                "capture",
                "deny",
                "absent",
                "exclude",
              ].map((f) => [num(x[f]), natText(x[f])]);
              cells.push([num(x.bytes), val(num(x.bytes), bytes)]);
              return { key: `${k ?? "x"}${i}`, label: k === undefined ? NR : (CLASS[k] as string), cells };
            })}
          />
          <h3>Policy reasons</h3>
          <Codes title="Policy reasons" items={counted(d.reasons, POLICY_CODES)} />
          <div className="hw-group-head rc-top">
            <h3>Recovery targets</h3>
            <p className="hw-lede">A target is not a guarantee.</p>
          </div>
          {targets.length === 0 ? <p className="c-muted">No policy summary</p> : null}
          <div className="hw-two">
            {targets.map((t, i) => {
              const x = rec(t);
              const p = word(PRIORITY, x.priority);
              return (
                <Group key={`${p ?? "x"}${i}`} title={p === undefined ? NR : (PRIORITY[p] as string)}>
                  <Metrics
                    items={[
                      ["Loss window", spanText(x.rpo_s)],
                      ["Restore time", spanText(x.rto_s)],
                    ]}
                  />
                </Group>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

// ---- capacity and cost (AC-15) ----

const growthText = (v: unknown): string => {
  const n = num(v);
  if (n === undefined) return NR;
  if (n === null) return "Not recorded";
  return n < 0 ? `−${bytes(-n)}/h · shrinkage` : `${bytes(n)}/h`;
};

function Capacity({ ctx }: { ctx: Ctx }) {
  const s = section(ctx.r.doc.capacity);
  if (s.kind !== "ok") return <Missing title="Disk space" s={s} ctx={ctx} />;
  const d = s.d;
  const at = `${utc(time(d.observed_at))}${ageAt(ctx, time(d.observed_at))}`;
  const dec = word(DECISION, d.decision);
  return (
    <Group title="Disk space" state={<span className="hw-lede">{dec === undefined ? NR : DECISION[dec]}</span>}>
      <Basis at={at} />
      <Metrics
        items={[
          ["Source size", val(num(d.source_bytes), bytes)],
          ["Least free space", val(num(d.free_bytes), bytes)],
          ["Incomplete datasets", natText(d.incomplete)],
        ]}
      />
      <div className="rc-top">
        <Basis estimated at={at} />
      </div>
      <Metrics
        items={[
          ["Hourly growth", growthText(d.growth_bytes_per_hour)],
          ["Peak workspace", val(num(d.peak_bytes), bytes)],
          ["Least space after run", val(num(d.after_bytes), bytes)],
        ]}
      />
      <Facts rows={[["Next check", utc(time(d.next_check_at)).replace("Never", "Not recorded")]]} />
      <Codes title="Capacity reasons" items={counted(d.reasons)} />
    </Group>
  );
}

function priceText(d: Rec): string {
  const day = dayOf(d.price_date);
  const a = num(d.price_age_days);
  const stale = counted(d.reasons).some((c) => c.code === "prices-stale");
  const date = day === undefined ? NR : day === null ? "Not recorded" : dayYear(`${day}T00:00:00Z`);
  if (typeof a !== "number") return `Prices · ${date}`;
  if (a < 0) return `Prices · ${date} · future price date, ${grouped(-a)} days ahead`;
  return `Prices · ${date} · ${grouped(a)} days old${stale ? " · stale" : ""}`;
}

function Cost({ ctx }: { ctx: Ctx }) {
  const s = section(ctx.r.doc.cost);
  if (s.kind !== "ok") return <Missing title="Cost" s={s} ctx={ctx} />;
  const d = s.d;
  const month = (m: unknown): [string, string][] => {
    const x = rec(m);
    return [
      ["Low", val(num(x.low_cents), money)],
      ["Expected", val(num(x.expected_cents), money)],
      ["High", val(num(x.high_cents), money)],
    ];
  };
  return (
    <Group
      title="Monthly cost"
      state={
        <span className="hw-lede">
          {d.fits === true ? "Fits the assumed budget" : d.fits === false ? "Does not fit" : NR}
        </span>
      }
    >
      <Basis estimated at={priceText(d)} />
      <div className="rc-metric">
        <p className="rc-value">{val(num(d.expected_monthly_cents), money)}</p>
        <p className="hw-lede">Expected monthly cost for planning · final month, high case</p>
      </div>
      {(["first_month", "last_month"] as const).map((k) => (
        <div className="hw-tight rc-top rc-range" key={k}>
          <h4>{k === "first_month" ? "First month" : "Last month"}</h4>
          <Metrics items={month(d[k])} />
        </div>
      ))}
      <Codes title="Estimate reasons" items={counted(d.reasons)} />
    </Group>
  );
}

function Budget({ ctx }: { ctx: Ctx }) {
  const s = section(ctx.r.doc.cost);
  if (s.kind !== "ok") return null;
  const d = s.d;
  const basis = word(BASIS, d.basis);
  const prot = word(PROTECTION, d.protection);
  const copy = word(COPY, d.copy);
  const months = natText(d.horizon_months);
  return (
    <Group title="Budget assumptions" state={<Basis estimated at={priceText(d)} />}>
      <div className="hw-two">
        <Facts
          rows={[
            ["Basis", basis === undefined ? NR : BASIS[basis]],
            ["Horizon", `${months} months`],
            ["Protection", prot === undefined ? NR : (PROTECTION[prot] as string)],
            ["Lock period", val(num(d.lock_days), (n) => `${grouped(n)} days`)],
            ["Extra copy", copy === undefined ? NR : (COPY[copy] as string)],
          ]}
        />
        <Facts
          rows={[
            ["Repository size", val(num(d.repository_bytes), bytes)],
            ["Daily growth", val(num(d.added_bytes_per_day), bytes)],
            ["Monthly cap input", val(num(d.cap_cents), money)],
            ["Already committed input", val(num(d.committed_cents), money)],
            ["Months within cap", `${natText(d.months_within_cap)} of ${months}`],
          ]}
        />
      </div>
    </Group>
  );
}

function Resources({ ctx }: { ctx: Ctx }) {
  const h = ctx.r.health;
  const cap = h.kind === "ok" ? rec(h.d.capacity) : {};
  return (
    <section className="c-card c-section" aria-label="Capacity and cost">
      <Heading title="Capacity and cost">{h.kind === "ok" ? <St v={area(ctx, cap.state)} ctx={ctx} /> : null}</Heading>
      {h.kind === "ok" ? (
        <p className="hw-lede">
          Health · {utc(time(h.d.at))}
          {ageAt(ctx, time(h.d.at))} · Next check: {utc(time(cap.next_check_at)).replace("Never", "not recorded")}
        </p>
      ) : null}
      {ctx.r.mode === "expired" ? <p className="hw-lede">As of {utc(ctx.r.madeAt)}</p> : null}
      <div className="hw-two">
        <Capacity ctx={ctx} />
        <Cost ctx={ctx} />
      </div>
      <Budget ctx={ctx} />
      <p className="hw-flag plain">
        {Icon.alert(18)}
        The estimate is not a spending allowance. Nothing has been reserved or provisioned. No region has been chosen.
      </p>
    </section>
  );
}

// ---- limits (AC-16) ----

function Limits() {
  return (
    <section className="c-card c-section rc-limits" aria-label="What the console cannot tell">
      <Heading title="What the console cannot tell" />
      <ul className="c-list">
        <li>{Icon.pause(20)}A laptop that is off, asleep or broken reports nothing and raises no notice.</li>
        <li>
          {Icon.cloudOff(20)}Without network access the summary is not renewed and no notice is delivered until the
          network is back.
        </li>
        <li>{Icon.history(20)}You can tell silence from health only by the summary’s age.</li>
        <li>{Icon.slash(20)}No monitor exists outside the laptop.</li>
      </ul>
      <a className="c-link" href={DESIGN} target="_blank" rel="noreferrer">
        Data protection and recovery design {Icon.external(16)}
      </a>
    </section>
  );
}

export function Recovery() {
  const { view } = useConsole();
  return (
    <Screen
      screen="recovery"
      skeleton={
        <div className="c-card c-section" aria-busy="true">
          {[0, 1, 2].map((k) => (
            <Skel key={k} h={72} />
          ))}
        </div>
      }
    >
      {(s) => {
        const r = readRecovery(s.recovery, s.generated_at, view.fresh !== "fresh");
        const ctx: Ctx = { r, snapAt: Date.parse(s.generated_at), ok: r.mode === "enabled" };
        const full = r.mode !== "none" && r.mode !== "refused";
        return (
          <>
            <Lead ctx={ctx} />
            {full ? (
              <>
                <Actions ctx={ctx} />
                <History ctx={ctx} />
                <Coverage ctx={ctx} />
                <Resources ctx={ctx} />
              </>
            ) : null}
            <Limits />
          </>
        );
      }}
    </Screen>
  );
}
