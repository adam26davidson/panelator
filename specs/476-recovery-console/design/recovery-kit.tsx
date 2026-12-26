import type { ReactNode } from "react";
import { Icon } from "../../051-console/design/console-kit.tsx";
import { clock, glyph, Shell8 } from "./console-kit.tsx";
import {
  action, classes, costCodes, coverage, crowded, drillCounts, due, evidence, longMoney, longSize, longTime,
  max, next, plan, stamp, unavailable, type Evidence, type Example,
} from "./evidence.ts";
import "./recovery.css";

const dash = () => glyph("M5 12h14");
const ring = () => glyph("M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0");
const slash = (s?: number) => glyph("M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M6 18 18 6", s);
const flask = (s?: number) => glyph("M9 3h6M10 3v7L4 20h16l-6-10V3M8 14h8", s);
const marks: Record<string, [string, string, () => ReactNode]> = {
  current: ["Current", "ok", Icon.check], verified: ["Verified", "ok", Icon.check],
  unknown: ["Unknown", "quiet", dash], disabled: ["Disabled", "quiet", slash],
  unavailable: ["Unavailable", "quiet", dash], "never-run": ["Never run", "plain", ring],
  test: ["Test", "plain", flask], synthetic: ["Synthetic", "plain", flask],
  stale: ["Stale", "warn", clock], partial: ["Partial", "warn", ring],
  unhealthy: ["Unhealthy", "danger", Icon.x], failed: ["Failed", "danger", Icon.x],
  fallback: ["Fallback", "warn", Icon.undo],
};
function State({ value, success = false }: { value: string; success?: boolean }) {
  const [label, tone, icon] = Object.hasOwn(marks, value) ? marks[value] : ["Not recognised", "quiet", dash] as const;
  if (tone === "ok" && !success) return <span className="hw-st quiet">{dash()}{label}</span>;
  return <span className={`hw-st ${tone}`}>{icon()}{label}</span>;
}
function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="c-section-head"><h2>{title}</h2><span className="hw-lede">{children}</span></div>;
}
function Group({ title, children, state }: { title: string; children?: ReactNode; state?: ReactNode }) {
  return <div className="hw-group">
    <div className="hw-group-head"><h3>{title}</h3>{state}</div>{children}
  </div>;
}
function Missing({ title, reason = "no-input" }: { title: string; reason?: keyof typeof unavailable }) {
  return <section className="hw-none">
    <div className="hw-group-head"><h3>{title}</h3><State value="unavailable" /></div>
    <p className="c-sm">{unavailable[reason]}</p>
  </section>;
}
function Codes({ list, big, title }: { list: string[]; big?: boolean; title: string }) {
  if (!list.length) return <p className="hw-lede">{title}: none</p>;
  return <ul className="rc-codes" aria-label={title}>{list.map(code =>
    <li key={code}><span className="c-mono">{code}</span> × <b>{big ? max : 1}</b></li>)}</ul>;
}
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="hw-tight">{rows.map(([key, value]) =>
    <div className="rc-line" key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
}
function Metrics({ labels, values, big }: { labels: string[]; values: (string | number)[]; big?: boolean }) {
  return <dl className={`rc-grid${big ? " big" : ""}`}>{labels.map((label, i) => <div className="c-kv" key={label}>
    <dt>{label}</dt><dd className={values[i] === 0 ? "zero" : ""}>{values[i]}</dd>
  </div>)}</dl>;
}
function Matrix({ e, policy = false }: { e: Evidence; policy?: boolean }) {
  const rows = policy ? e.planRows : e.dueRows;
  const labels = policy ? plan : due;
  const name = policy ? "Plan by class" : "Backups by priority";
  if (e.largest) return <ul className="rc-data" aria-label={name}>
    {rows.map((row, i) => <li key={classes[i]}><b>{classes[i]}</b>
      <Metrics labels={labels} values={row.map(v => typeof v === "string" ? longSize : max)} big />
    </li>)}
  </ul>;
  return <table className="hw-matrix rc-matrix" aria-label={name}>
    <thead><tr><th scope="col">{policy ? "Class" : "Priority"}</th>{labels.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={classes[i]}><th scope="row">{classes[i]}</th>
      {row.map((v, j) => <td key={labels[j]} data-label={labels[j]} className={v === 0 ? "zero" : ""}>{v}</td>)}
    </tr>)}</tbody>
  </table>;
}
function Basis({ estimated, at }: { estimated?: boolean; at: string }) {
  return <div className="c-wrap"><span className={`rc-basis${estimated ? " model" : ""}`}>
    {estimated ? glyph("M3 9q4-5 9 0t9 0M3 15q4-5 9 0t9 0") : glyph("M3 6h18v12H3zM7 6v5M12 6v3M17 6v5")}
    {estimated ? "Estimated" : "Measured"}</span><span className="hw-lede">{at}</span></div>;
}

const activation = "Activation is a separate decision for the maintainer, and this page asks for nothing.";
function Lead({ e }: { e: Evidence }) {
  const none = e.example === "none";
  const refused = e.example === "refused";
  const [tone, icon, title, copy] = none ? ["muted", slash, "Recovery is not enabled", "This scheduler publishes no recovery summary. Nothing on the laptop is protected by this system."] as const :
    refused ? ["danger", Icon.x, "Summary refused", "A summary was offered but could not be read. Coverage is unknown."] as const :
    e.expired ? ["warn", clock, "Summary expired · status unknown", `Nothing has renewed the summary since ${stamp} UTC. Silence is not health. All values and evidence ages are as of ${stamp} UTC.`] as const :
    e.disabled ? ["muted", slash, "Recovery has never been enabled", "Nothing on the laptop is protected by this system."] as const :
    e.test ? ["test", flask, "Test data only", "This summary was made from test data. It is evidence of nothing. The actions below are examples only."] as const :
    e.noHealth ? ["muted", Icon.question, "Backups: not known", `Whether backups run is not known. ${unavailable["expired-input"]}`] as const :
    ["normal", clock, "Recovery is enabled", ""] as const;
  return <div className={`c-card rc-lead ${tone}`} role="note">{icon(24)}<div>
    <h2>{title}</h2>{copy && <p>{copy}</p>}
    {!none && !refused && <p className="c-sm">Summary · {stamp} UTC · {e.age} old</p>}
    {none && <p className="rc-activation"><strong>Required actions</strong><br />{activation}</p>}
  </div></div>;
}
function Item({ text, children }: { text: string; children?: ReactNode }) {
  return <li className="rc-action">{Icon.alert(16)}<div><p className="c-strong">{text}</p>{children}</div></li>;
}
function Actions({ e }: { e: Evidence }) {
  const { largest, over, gaps, test, expired } = e;
  const active = e.conditions.length > 0 || gaps || over;
  return <section className="c-card c-section">
    <Heading title="Required actions">{expired ? `As of ${stamp} UTC` : test ? "Test data" : null}</Heading>
    {e.disabled ? <p>{activation}</p> : e.noHealth ? <p>Health actions are unknown.</p> : !active ? <p>Nothing is asked for now.</p> : null}
    {active && <ul>
      {e.conditions.map(([code, count, total, age, reasons]) => <Item key={code} text={action[code]}>
        <p className="hw-lede">{total === "0" ? `${count} missed intervals · reported total 0` : `${count} of ${total}`} · Age: {age}</p>
        <Codes title="Reasons" list={reasons} big={largest} />
      </Item>)}
      {over && <Item text={`Capture deferred. Check again at ${next} UTC.`} />}
      {(over || test) && <Item text="The estimate does not fit the budget assumptions.">
        <Codes title="Estimate reasons" big={largest} list={largest ? crowded.health : test ? ["basis-synthetic"] : costCodes} />
      </Item>}
      {gaps && <><Item text={largest ? "Review the plan. Its evidence is stale." : "Review the plan. It cannot cover all datasets."} />
        <Item text="Review datasets with gaps or only a local copy.">
          <p className="hw-lede">Unknown: {largest ? max : 1} · Denied: {largest ? max : 1} · Local copy only: {largest ? max : 2}</p>
        </Item></>}
    </ul>}
  </section>;
}
function Limits() {
  return <section className="c-card c-section rc-limits">
    <Heading title="What the console cannot tell" />
    <ul className="c-list">
      <li>{Icon.pause(20)}A laptop that is off, asleep or broken reports nothing and raises no notice.</li>
      <li>{Icon.cloudOff(20)}Without network access the summary is not renewed and no notice is delivered until the network is back.</li>
      <li>{clock(20)}You can tell silence from health only by the summary’s age.</li>
      <li>{slash(20)}No monitor exists outside the laptop.</li>
    </ul>
    <a className="c-link" href="https://github.com/adam26davidson/panelator/blob/main/docs/designs/data-protection-and-recovery.md" target="_blank" rel="noreferrer">
      Data protection and recovery design {Icon.external(16)}
    </a>
  </section>;
}

function Backup({ e }: { e: Evidence }) {
  const { area, enabled, largest, off, disabled } = e;
  return <Group title="Last successful backup" state={<State value={area(largest ? "unhealthy" : off ? "stale" : e.mixed ? "partial" : "current")} success={enabled} />}>
    <p className="rc-value">{disabled ? "Never" : e.backup}</p>
    <div className="hw-group-head rc-top"><h4>Heartbeat</h4><State value={area(off || largest ? "stale" : "current")} success={enabled} /></div>
    <Facts rows={[
      ["Last run", disabled ? "Never" : off ? "25 Dec 04:36" : "26 Dec 10:31"],
      ["Silence", disabled ? "Not recorded" : largest ? longTime : off ? "30.0 h" : "5 min"],
      ["Expected interval", disabled ? "Not recorded" : largest ? longTime : "60 min"],
    ]} />
  </Group>;
}
function Restore({ e }: { e: Evidence }) {
  const { disabled, area, enabled, mixed, largest, test } = e;
  const state = mixed ? "never-run" : largest ? "unhealthy" : "verified";
  return <Group title="Last verified restore" state={<State value={area(state)} success={enabled} />}>
    {(mixed || test || disabled || largest || e.off) && <p className="hw-flag plain">{Icon.alert()}No restore has verified the current backups.</p>}
    {["Sample", "Full"].map((label, i) => <div key={label} className="hw-tight rc-top">
      <div className="hw-group-head"><h4>{label}</h4>
        <State value={area(largest ? i ? "unhealthy" : "partial" : i && mixed ? "never-run" : "verified")} success={enabled} />
      </div>
      <p className="rc-value">{disabled || test || (i && mixed) ? "Never" : largest ? "Not recorded" : i ? e.full : e.sample}</p>
      {largest && <p className="hw-lede">Latest real attempt · {i ? e.full : e.sample}</p>}
    </div>)}
  </Group>;
}
function Drill({ e, full }: { e: Evidence; full: boolean }) {
  const { largest, test, enabled } = e;
  const title = full ? "Latest full drill" : "Latest sample drill";
  const outcome = largest ? full ? "failed" : "fallback" : "verified";
  const time = largest ? longTime : full ? "4 min" : "45 s";
  const target = largest ? longTime : "2.0 h";
  return <Group title={title} state={full && e.mixed ? null : test ? <State value="synthetic" /> : <span className="hw-lede">Real</span>}>
    {full && e.mixed ? <p className="c-muted">Never</p> : <>
      <div className="hw-group-head"><State value={outcome} success={enabled && !test} /><span className="c-sm">Fallback: {outcome === "fallback" ? "yes" : "no"}</span></div>
      <Basis at={full ? e.full : e.sample} />
      <Facts rows={[
        ["Elapsed", `${time} · target ${target} · met`],
        ["Critical loss window", `${largest ? longTime : "45 min"} · target ${largest ? longTime : "60 min"} · met`],
        ["Standard loss window", `${largest ? longTime : "6.0 h"} · target ${largest ? longTime : "24.0 h"} · met`],
      ]} />
      <div className="rc-top"><Metrics labels={drillCounts} values={largest ? drillCounts.map(() => max) : [full ? 8 : 2, 0, 0, 0, 0]} big={largest} /></div>
      {largest && <h4>Drill gaps</h4>}<Codes title="Drill gaps" list={largest ? crowded.health : []} big={largest} />
    </>}
  </Group>;
}
function History({ e }: { e: Evidence }) {
  return <section className="c-card c-section">
    <Heading title="Backups and restores">{!e.noHealth && `Health · ${stamp} UTC · ${e.age} old`}</Heading>
    <p>A successful backup is not a restore test.</p>
    {e.expired && <p className="hw-lede">As of {stamp} UTC</p>}
    {e.noHealth ? <Missing title="Health" reason="expired-input" /> : <>
      <div className="hw-two"><Backup e={e} /><Restore e={e} /></div>
      <h3>Backups due by priority</h3><Matrix e={e} />
    </>}
    {e.unavailable ? <Missing title="Drills" /> : <div className="hw-two"><Drill e={e} full={false} /><Drill e={e} full /></div>}
  </section>;
}
function Coverage({ e }: { e: Evidence }) {
  if (e.unavailable) return <Missing title="Coverage" />;
  const { largest, gaps } = e;
  return <section className="c-card c-section">
    <Heading title="Coverage">Inventory · 26 Dec 10:16 UTC · 20 min old</Heading>
    {e.expired && <p className="hw-lede">As of {stamp} UTC</p>}
    <h3>Datasets by coverage state</h3>
    <ul className="rc-states">{coverage.map((label, i) => {
      const count = largest ? max : e.coverageCounts[i];
      const mark = i === 7 && e.enabled && count !== 0;
      return <li key={label}>
        {i < 3 ? <span className={count ? "rc-gap" : "c-muted"}>{count ? Icon.alert() : null} Gap · {label}</span> :
          mark ? <span className="rc-ok">{Icon.check()}{label}</span> : <span>{label}</span>}
        <b className={!count ? "c-muted" : ""}>{count}</b>
        {i === 3 && <p className="hw-lede">Lost with the laptop.</p>}
        {i === 6 && <p className="hw-lede">No restore has verified it.</p>}
      </li>;
    })}</ul>
    {gaps && <h3>Inventory gaps</h3>}
    <Codes title="Inventory gaps" list={largest ? crowded.inventory : gaps ? ["directory-denied", "local-copy-only", "root-missing", "unclassified-entries"] : []} big={largest} />
    {e.noHealth ? <p className="rc-top c-muted">No policy summary</p> : <>
      <div className="hw-group-head rc-top"><h3>Capture plan by class</h3><span className="hw-lede">Evidence: {largest ? "stale" : "fresh"} · {gaps ? "Plan incomplete" : "Plan complete"}</span></div>
      <p className="hw-lede">Planned capture sizes are measured by the inventory.</p>
      <Matrix e={e} policy />
      {gaps && <h3>Policy reasons</h3>}
      <Codes title="Policy reasons" list={largest ? crowded.policy : gaps ? ["state-denied", "state-unknown"] : []} big={largest} />
      <div className="hw-group-head rc-top"><h3>Recovery targets</h3><p className="hw-lede">A target is not a guarantee.</p></div>
      <div className="hw-two">{["Critical", "Standard"].map((label, i) => <Group key={label} title={label}>
        <Metrics labels={["Loss window", "Restore time"]} values={largest ? [longTime, longTime] : i ? ["24.0 h", "8.0 h"] : ["60 min", "2.0 h"]} big={largest} />
      </Group>)}</div>
    </>}
  </section>;
}

function Capacity({ e }: { e: Evidence }) {
  if (e.unavailable) return <Missing title="Disk space" />;
  const { largest, over } = e;
  const growth = e.example === "shrinking" ? "−32 MiB/h · shrinkage" : "8 MiB/h";
  const at = "26 Dec 10:26 UTC · 10 min old";
  return <Group title="Disk space" state={<span className="hw-lede">{over ? "Capture deferred" : "Capture may proceed"}</span>}>
    <Basis at={at} />
    <Metrics labels={["Source size", "Least free space", "Incomplete datasets"]} values={largest ? [longSize, longSize, max] : ["24 GiB", over ? "16 GiB" : "80 GiB", 0]} big={largest} />
    <div className="rc-top"><Basis estimated at={at} /></div>
    <Metrics labels={["Hourly growth", "Peak workspace", "Least space after run"]} values={largest ? [`${longSize}/h`, longSize, longSize] : [growth, "30 GiB", over ? "0 B" : "50 GiB"]} big={largest} />
    <Facts rows={[["Next check", over ? `${next} UTC` : "Not recorded"]]} />
    <Codes title="Capacity reasons" list={largest ? crowded.health : over ? ["peak-exceeds-headroom"] : []} big={largest} />
  </Group>;
}
function Cost({ e }: { e: Evidence }) {
  if (e.unavailable) return <Missing title="Cost" />;
  const { largest, prices, over, test } = e;
  return <Group title="Monthly cost" state={<span className="hw-lede">{over || test ? "Does not fit" : "Fits the assumed budget"}</span>}>
    <Basis estimated at={`Prices · ${prices}`} />
    <div className="rc-metric"><p className="rc-value">{largest ? longMoney : "$4.80"}</p>
      <p className="hw-lede">Expected monthly cost for planning · final month, high case</p></div>
    {["First month", "Last month"].map((label, i) => <div className="hw-tight rc-top rc-range" key={label}><h4>{label}</h4>
      <Metrics labels={["Low", "Expected", "High"]} values={largest ? [longMoney, longMoney, longMoney] : i ? ["$2.20", "$3.10", "$4.80"] : ["$1.20", "$1.35", "$1.55"]} big={largest} />
    </div>)}
    <Codes title="Estimate reasons" list={largest ? crowded.health : over ? costCodes : test ? ["basis-synthetic"] : []} big={largest} />
  </Group>;
}
function Budget({ e }: { e: Evidence }) {
  const { largest, prices, over, test } = e;
  const months = largest ? max : "12";
  return <Group title="Budget assumptions" state={<Basis estimated at={`Prices · ${prices}`} />}>
    <div className="hw-two"><Facts rows={[
      ["Basis", test ? "From synthetic sizes, not from this laptop" : "From measured sizes"],
      ["Horizon", `${months} months`], ["Protection", "Governance lock"], ["Lock period", `${largest ? max : 30} days`],
      ["Extra copy", "None"],
    ]} /><Facts rows={[
      ["Repository size", largest ? longSize : "24 GiB"], ["Daily growth", largest ? longSize : "192 MiB"],
      ["Monthly cap input", largest ? longMoney : over ? "$5.00" : "$10.00"], ["Already committed input", largest ? longMoney : "$2.00"],
      ["Months within cap", `${largest ? max : over ? 5 : 12} of ${months}`],
    ]} /></div>
  </Group>;
}
function Resources({ e }: { e: Evidence }) {
  return <section className="c-card c-section">
    <Heading title="Capacity and cost">{!e.noHealth && <State value={e.area(e.over || e.test ? "unhealthy" : "current")} success={e.enabled} />}</Heading>
    {!e.noHealth && <p className="hw-lede">Health · {stamp} UTC · {e.age} old · Next check: {e.over ? `${next} UTC` : "not recorded"}</p>}
    {e.expired && <p className="hw-lede">As of {stamp} UTC</p>}
    <div className="hw-two"><Capacity e={e} /><Cost e={e} /></div>
    {!e.unavailable && <Budget e={e} />}
    <p className="hw-flag plain">{Icon.alert()}The estimate is not a spending allowance. Nothing has been reserved or provisioned. No region has been chosen.</p>
  </section>;
}
export function Recovery({ example }: { example: Example }) {
  const e = evidence(example);
  return <Shell8 fresh={example === "offline" ? "stale" : example === "unreachable" ? "offline" : "fresh"}>
    <Lead e={e} />
    {example !== "none" && example !== "refused" && <>
      <Actions e={e} /><History e={e} /><Coverage e={e} /><Resources e={e} />
    </>}
    <Limits />
  </Shell8>;
}
