// The Hardware screen (spec 446 AC-7 to AC-15), after design/hardware-kit.tsx. It reads only the snapshot, shows
// every value through the label table and has no control but the disclosure of the resolved actions.
import { type ReactNode, useState } from "react";
import { useConsole } from "../../app/ConsoleProvider.tsx";
import { Screen } from "../../app/layout/Shell.tsx";
import { when } from "../../shared/lib/format.ts";
import { Icon } from "../../shared/ui/Icon.tsx";
import { Skel } from "../../shared/ui/parts.tsx";
import { type Action, BAD, type Evidence, type Hardware as HardwareView, readHardware } from "./read.ts";
import { CONFLICT_SECTION, DUE, type Entry, MARK, NOT_RECOGNISED, STATE, WORDS } from "./words.tsx";

const GITHUB = "https://github.com/adam26davidson/panelator/blob/main/hardware/";
const word = (table: Record<string, string>, v: string | boolean) =>
  Object.hasOwn(table, String(v)) ? (table[String(v)] as string) : NOT_RECOGNISED.label;
const num = (n: number | null) => (n === null ? "not recorded" : String(n));
const asOf = (age: string | null, old: boolean, made: string) =>
  age === null ? "not recorded" : old ? `${age}, as of ${made}` : age;
const keys = <T extends object>(t: T) => Object.keys(t) as (keyof T & string)[];

function St({ v, table = STATE, children }: { v: string; table?: Record<string, Entry>; children?: ReactNode }) {
  const s = Object.hasOwn(table, v) ? (table[v] as Entry) : NOT_RECOGNISED;
  return (
    <span className={`hw-st ${s.tone}`}>
      {MARK[s.mark](16)}
      {s.label}
      {children}
    </span>
  );
}

function Out({ file }: { file: "status.yaml" | "tracking.md" }) {
  return (
    <a className="c-link" href={`${GITHUB}${file}`} target="_blank" rel="noreferrer">
      hardware/{file} {Icon.external(16)}
    </a>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="c-section" aria-label={title}>
      <div className="c-section-head">
        <h2>{title}</h2>
        {aside ? <span className="c-sm c-muted">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** AC-11: the heading, "Unavailable" and the reason's sentence, and none of the section's gates, checks or counts. */
function Missing({ title, reason }: { title: string; reason: string }) {
  return (
    <Section title={title}>
      <div className="hw-none">
        <St v="unavailable" />
        <span>{word(WORDS.unavailable, reason)}</span>
      </div>
    </Section>
  );
}

function Conflicts({ ev, section }: { ev: Evidence; section: string }) {
  return (
    <>
      {ev.conflicts
        .filter((c) => CONFLICT_SECTION[c] === section)
        .map((c) => (
          <div key={c} className="hw-flag" role="note">
            {Icon.alert(18)}
            <span>
              <b>Conflict.</b> {word(WORDS.conflict, c)} Both are shown as given; neither is corrected here.
            </span>
          </div>
        ))}
    </>
  );
}

function KV({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="c-kv">
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Tally({ states, good, noun }: { states: string[]; good: "passed" | "met"; noun: string }) {
  return (
    <>
      {states.filter((s) => s === good).length} of {states.length} {noun} {good}
    </>
  );
}

const Unavail = ({ reason }: { reason: string }) => (
  <div className="hw-tight c-muted">
    <St v="unavailable" />
    <span>{word(WORDS.unavailable, reason)}</span>
  </div>
);

/* ---------------------------------------------------------------- the rig section (AC-9, AC-10) */

function serialAnswer(h: HardwareView, ev: Evidence): { positive: boolean; why?: string } {
  const host = ev.host;
  const rigConflict = ev.conflicts.some((c) => CONFLICT_SECTION[c] === "rig");
  if (host.status === "unavailable")
    return {
      positive: false,
      why: `the host observation is unavailable: ${word(WORDS.unavailable, host.reason).toLowerCase()}`,
    };
  if (h.old === "failed")
    return {
      positive: false,
      why: `the evidence is old: the last read failed, and this is what the rig host saw ${ev.made}.`,
    };
  if (h.old) return { positive: false, why: `the evidence is old: it was made ${ev.made}.` };
  if (rigConflict) return { positive: false, why: "the evidence is in conflict (see below)." };
  if (host.serial === "absent") return { positive: false, why: "the rig host sees no serial candidate." };
  if (host.serial === "ambiguous")
    return { positive: false, why: "the rig host sees more than one serial candidate and chooses none." };
  if (host.serial !== "candidate")
    return { positive: false, why: "the rig host could not tell whether a serial candidate is present." };
  if (host.freshness !== "current") return { positive: false, why: "the latest observation is stale." };
  return { positive: true };
}

function opticalAnswer(ev: Evidence): { possible: boolean; why?: string } {
  const w = ev.wiring;
  if (w.status === "unavailable")
    return {
      possible: false,
      why: `the reported wiring is unavailable: ${word(WORDS.unavailable, w.reason).toLowerCase()}`,
    };
  if (ev.conflicts.some((c) => CONFLICT_SECTION[c] === "rig"))
    return { possible: false, why: "the evidence is in conflict (see below)." };
  if (w.optical === "reported-available" && w.freshness === "current") return { possible: true };
  if (w.optical === "unavailable" && w.connection === "usb-only")
    return { possible: false, why: "the reported wiring is USB only, with no panel." };
  if (w.optical === "unavailable") return { possible: false, why: "the reported wiring names no panel." };
  if (w.freshness !== "current") return { possible: false, why: "the wiring report is stale." };
  return { possible: false, why: "the report does not say whether a panel is attached." };
}

function Rig({ h, ev }: { h: HardwareView; ev: Evidence }) {
  const old = h.old !== null;
  const serial = serialAnswer(h, ev);
  const optical = opticalAnswer(ev);
  const w = ev.wiring;
  const host = ev.host;
  const usbOnly = w.status === "available" && w.connection === "usb-only" && w.panel === false;
  return (
    <Section title="The rig today">
      <div className="c-card hw-stack">
        <div>
          <div className="hw-answer">
            <div>
              <h3 className="hw-h3">Serial work</h3>
              <p className="hw-lede">Driver and frame tests over the serial port</p>
            </div>
            <div className="hw-tight">
              {serial.positive ? (
                <p className="verdict present">{Icon.dot(22)}A serial candidate is present on the rig host</p>
              ) : (
                <>
                  <p className="verdict not">{Icon.slash(22)}Not established</p>
                  <p>Why: {serial.why}</p>
                </>
              )}
            </div>
          </div>
          <div className="hw-answer">
            <div>
              <h3 className="hw-h3">Optical and on-panel checks</h3>
              <p className="hw-lede">Reading a code, scanning a QR code, looking at the panel</p>
            </div>
            <div className="hw-tight">
              {optical.possible ? (
                <p className="verdict present">
                  {Icon.dot(22)}Reported possible by the maintainer; a report, not an observation
                </p>
              ) : (
                <>
                  <p className="verdict off">{Icon.dash(22)}Unavailable</p>
                  <p>Why: {optical.why}</p>
                </>
              )}
              {usbOnly ? <p>A green HIL run on this wiring is no optical result.</p> : null}
            </div>
          </div>
        </div>
        <div>
          <h3 className="hw-h3 hw-gap">The limits, whatever the lines above say</h3>
          <ul className="hw-limits">
            <li>
              {Icon.dash(16)}
              <span>
                A serial candidate and a HIL run do not establish the board's identity, the carrier, the ribbon, the
                panel, external power or optical output.
              </span>
            </li>
            <li>
              {Icon.dash(16)}
              <span>Only the HIL workflow opens, resets or flashes the board. This page opens no port.</span>
            </li>
            <li>
              {Icon.dash(16)}
              <span>
                The wiring changes only by the maintainer's report in hardware/status.yaml, never by an observation.
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="c-card hw-stack">
        <div className="hw-two">
          <div className="hw-group" role="group" aria-label="Reported wiring">
            <div className="hw-group-head">
              <h3 className="hw-h3">Reported wiring</h3>
              <span className="c-badge">A report</span>
            </div>
            {w.status === "unavailable" ? (
              <Unavail reason={w.reason} />
            ) : (
              <>
                <dl className="hw-kvs">
                  <KV k="Source">{word(WORDS.source, w.source)}</KV>
                  <KV k="Reported on">{w.reported_on ?? "not recorded"}</KV>
                  <KV k="Age">{asOf(w.age, old, ev.made)}</KV>
                  <KV k="Freshness">
                    <St v={w.freshness} />
                  </KV>
                  <KV k="Devkit">{word(WORDS.devkit, w.devkit)}</KV>
                  <KV k="Connection">{word(WORDS.connection, w.connection)}</KV>
                  <KV k="Carrier">{word(WORDS.tri, w.carrier)}</KV>
                  <KV k="Panel">{word(WORDS.tri, w.panel)}</KV>
                  <KV k="Optical checks">{word(WORDS.optical, w.optical)}</KV>
                </dl>
                {w.freshness === "stale" ? (
                  <div className="hw-flag plain" role="note">
                    {Icon.alert(18)}
                    <span>
                      This report is stale. Its age attaches and detaches nothing: the values stand as reported until
                      the maintainer reports again.
                    </span>
                  </div>
                ) : null}
              </>
            )}
          </div>
          <div className="hw-group" role="group" aria-label="Observed on the rig host">
            <div className="hw-group-head">
              <h3 className="hw-h3">Observed on the rig host</h3>
              <span className="c-badge">An observation</span>
            </div>
            {host.status === "unavailable" ? (
              <Unavail reason={host.reason} />
            ) : (
              <dl className="hw-kvs">
                <KV k="Latest state">{host.latest ? <St v={host.latest.serial} /> : "no observation kept"}</KV>
                <KV k="Observed">{host.latest ? host.latest.at : "not recorded"}</KV>
                <KV k="Age">{host.latest ? asOf(host.latest.age, old, ev.made) : "not recorded"}</KV>
                <KV k="Freshness">
                  <St v={old ? "stale" : host.freshness} />
                </KV>
                <KV k="Last candidate">{host.last_candidate ? host.last_candidate.at : "none kept"}</KV>
                <KV k="Its age">
                  {host.last_candidate ? asOf(host.last_candidate.age, old, ev.made) : "not recorded"}
                </KV>
                <KV k="Rejected observations">{num(host.rejected)}</KV>
                <KV k="From another host">{num(host.other_host)}</KV>
              </dl>
            )}
          </div>
        </div>
        <Conflicts ev={ev} section="rig" />
        <p className="hw-lede">
          The two are kept apart: a report is what the maintainer said was wired, an observation is a directory listing
          on the rig host. Neither is turned into the other.
        </p>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- the other sections (AC-13) */

function PrototypeSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const p = ev.prototype;
  if (p.status === "unavailable") return <Missing title="Prototype" reason={p.reason} />;
  const gates = keys(WORDS.gate);
  return (
    <Section
      title="Prototype"
      aside={<Tally states={gates.map((g) => p.gates[g] as string)} good="passed" noun="gates" />}
    >
      <div className="c-card hw-stack">
        <dl className="hw-kvs wide">
          <KV k="Revision">{p.revision === null ? "not recorded" : <span className="c-mono">{p.revision}</span>}</KV>
          <KV k="Stage">{word(WORDS.stage, p.stage)}</KV>
          <KV k="Checked on">
            {p.checked_on ?? "not recorded"}
            {p.age ? ` (${asOf(p.age, old, ev.made)})` : ""}
          </KV>
          <KV k="Freshness of the check">
            <St v={p.freshness} />
          </KV>
          <KV k="User soldering">{word(WORDS.soldering, p.soldering)}</KV>
          <KV k="Placements per board">{num(p.placements)}</KV>
          <KV k="Permitted omissions">{num(p.omissions)}</KV>
        </dl>
        <Conflicts ev={ev} section="prototype" />
        <div>
          <h3 className="hw-h3">Gates</h3>
          <ul className="hw-rows cols">
            {gates.map((g) => (
              <li key={g}>
                <span>{WORDS.gate[g]}</span>
                <St v={p.gates[g] as string} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}

function OrderSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const o = ev.order;
  if (o.status === "unavailable") return <Missing title="Order" reason={o.reason} />;
  const c = o.current;
  const kinds = keys(WORDS.evidenceKind);
  return (
    <Section
      title="Order"
      aside={`${num(o.attempts)} ${o.attempts === 1 ? "attempt" : "attempts"} · ${num(o.replaced)} replaced`}
    >
      <div className="c-card hw-stack">
        {c === null ? (
          <p className="c-strong">No current attempt</p>
        ) : (
          <>
            {c.replaces ? (
              <div className="hw-flag plain" role="note">
                {Icon.alert(18)}
                <span>The current attempt replaces an earlier one and inherits no approval from it.</span>
              </div>
            ) : null}
            <div>
              <h3 className="hw-h3">The current attempt: five separate states</h3>
              <p className="hw-lede">
                The manufacturer's label is the name the manufacturer shows for the batch. It is not a state of
                fabrication.
              </p>
            </div>
            <dl className="hw-kvs five">
              <KV k="Disposition">{word(WORDS.disposition, c.disposition)}</KV>
              <KV k="Manufacturer's label">{word(WORDS.batch, c.batch)}</KV>
              <KV k="Fabrication">{word(WORDS.job, c.fabrication)}</KV>
              <KV k="Assembly">{word(WORDS.job, c.assembly)}</KV>
              <KV k="Shipment">{word(WORDS.shipment, c.shipment)}</KV>
            </dl>
            <dl className="hw-kvs wide">
              <KV k="Ordered package">{word(WORDS.pkg, c.pkg)}</KV>
              <KV k="Last observed">{asOf(c.age, old, ev.made)}</KV>
              <KV k="Freshness">
                <St v={c.freshness} />
              </KV>
            </dl>
            <Conflicts ev={ev} section="order" />
            <div>
              <h3 className="hw-h3">Evidence held for this attempt</h3>
              <ul className="hw-rows cols">
                {kinds.map((k) => (
                  <li key={k}>
                    <span>{WORDS.evidenceKind[k]}</span>
                    <St v={c.evidence[k] as string} />
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}

const DUE_RANK: Record<string, number> = { overdue: 0, today: 1, scheduled: 2, none: 3, unreadable: 4 };

function ActionRowView({ a }: { a: Action }) {
  const by = a.overdue_days === null ? "an unrecorded time" : a.overdue_days === 1 ? "1 day" : `${a.overdue_days} days`;
  return (
    <li className="c-trow hw-actions-grid">
      <div className="hw-cell first">
        <span className="k c-only-narrow">Category</span>
        <span className="v">{word(WORDS.category, a.category)}</span>
      </div>
      <div className="hw-cell">
        <span className="k c-only-narrow">Owner</span>
        <span className="v">{word(WORDS.owner, a.owner)}</span>
      </div>
      <div className="hw-cell">
        <span className="k c-only-narrow">State</span>
        <span>
          <St v={a.state} />
        </span>
      </div>
      <div className="hw-cell full">
        <span className="k c-only-narrow">Due</span>
        <span>
          <St v={a.due} table={DUE}>
            {a.due === "overdue" ? ` by ${by}` : ""}
          </St>
        </span>
      </div>
      <div className="hw-cell">
        <span className="k c-only-narrow">Attempt</span>
        <span className="v">{word(WORDS.attempt, a.attempt)}</span>
      </div>
      <div className="hw-cell">
        <span className="k c-only-narrow">Reminder</span>
        <span className="v">{word(WORDS.reminder, a.reminder)}</span>
      </div>
    </li>
  );
}

function ActionsSection({ ev }: { ev: Evidence }) {
  const [shown, setShown] = useState(false);
  const a = ev.actions;
  if (a.status === "unavailable") return <Missing title="Actions" reason={a.reason} />;
  const open = a.entries
    .filter((x) => x.state === "open")
    .sort((x, y) => (DUE_RANK[x.due] ?? 9) - (DUE_RANK[y.due] ?? 9));
  const resolved = a.entries.filter((x) => x.state !== "open");
  const overdue = open.filter((x) => x.due === "overdue").length;
  return (
    <Section title="Actions" aside={`${open.length} open · ${overdue} overdue · ${resolved.length} resolved`}>
      <p className="hw-lede">
        Who owes what, and whether it is due. A reminder is not permission to act: nothing is ordered, paid, approved or
        sent from here.
      </p>
      {a.truncated ? (
        <div className="hw-flag plain" role="note">
          {Icon.alert(18)}
          <span>More actions exist in the register than the {a.entries.length} shown here.</span>
        </div>
      ) : null}
      <div className="c-card c-tbody">
        <div className="c-thead hw-actions-grid" aria-hidden="true">
          <span>Category</span>
          <span>Owner</span>
          <span>State</span>
          <span>Due</span>
          <span>Attempt</span>
          <span>Reminder</span>
        </div>
        {open.length === 0 ? (
          <p className="c-trow c-muted">No open action.</p>
        ) : (
          <ul>
            {open.map((x, i) => (
              <ActionRowView key={`o${i}`} a={x} />
            ))}
          </ul>
        )}
        {resolved.length > 0 ? (
          <>
            <button
              type="button"
              className="hw-toggle"
              aria-expanded={shown}
              aria-controls="hw-resolved"
              onClick={() => setShown(!shown)}
            >
              <span>
                {shown ? "Hide" : "Show"} {resolved.length} resolved {resolved.length === 1 ? "action" : "actions"}
              </span>
              {Icon.chevron(18)}
            </button>
            {shown ? (
              <ul id="hw-resolved">
                {resolved.map((x, i) => (
                  <ActionRowView key={`r${i}`} a={x} />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </Section>
  );
}

function ChecksSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const r = ev.reconciliation;
  if (r.status === "unavailable") return <Missing title="Supplier checks" reason={r.reason} />;
  const checks = keys(WORDS.check);
  const counts = keys(WORDS.count);
  return (
    <Section
      title="Supplier checks"
      aside={<Tally states={checks.map((c) => r.checks[c]?.state ?? BAD)} good="met" noun="checks" />}
    >
      <div className="c-card hw-stack">
        <Conflicts ev={ev} section="checks" />
        <ul className="hw-rows" aria-label="The nine checks">
          {checks.map((c) => {
            const x = r.checks[c];
            return (
              <li key={c}>
                <span>{WORDS.check[c]}</span>
                <St v={x?.state ?? BAD} />
                {x && x.reasons.length > 0 ? (
                  <span className="why">Open because {x.reasons.map((y) => word(WORDS.reason, y)).join("; ")}.</span>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div>
          <h3 className="hw-h3 hw-gap">Counts from the supplier's exports</h3>
          <dl className="hw-kvs wide seven">
            {counts.map((c) => (
              <KV key={c} k={WORDS.count[c]}>
                {num(r.counts[c] ?? null)}
              </KV>
            ))}
          </dl>
        </div>
        <dl className="hw-kvs wide">
          <KV k="Last checked">{asOf(r.age, old, ev.made)}</KV>
          <KV k="Freshness">
            <St v={r.freshness} />
          </KV>
        </dl>
      </div>
    </Section>
  );
}

function UnitsSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const u = ev.units;
  const acc = ev.acceptance;
  if (u.status === "unavailable" && acc.status === "unavailable")
    return <Missing title="Units and acceptance" reason={acc.reason} />;
  const cur = acc.status === "available" ? acc.current : null;
  const gates = keys(WORDS.readiness);
  const unitChecks = keys(WORDS.unitCheck);
  const states = keys(WORDS.unitState);
  const places = keys(WORDS.assigned);
  return (
    <Section
      title="Units and acceptance"
      aside={
        acc.status === "available" ? (
          <Tally states={gates.map((g) => acc.readiness[g] ?? BAD)} good="met" noun="readiness gates" />
        ) : undefined
      }
    >
      <div className="c-card hw-stack">
        <Conflicts ev={ev} section="units" />
        <div>
          <h3 className="hw-h3 hw-gap">Unit counts</h3>
          {u.status === "unavailable" ? (
            <Unavail reason={u.reason} />
          ) : (
            <dl className="hw-kvs wide">
              <KV k="Fabricated">{num(u.fabricated)}</KV>
              <KV k="Assembled">{num(u.assembled)}</KV>
              <KV k="Received">{num(u.received)}</KV>
              <KV k="Installed">{num(u.installed)}</KV>
            </dl>
          )}
        </div>
        {acc.status === "unavailable" ? (
          <div className="hw-tight c-muted">
            <h3 className="hw-h3">Acceptance</h3>
            <St v="unavailable" />
            <span>{word(WORDS.unavailable, acc.reason)}</span>
          </div>
        ) : cur === null ? (
          <p className="c-strong">No unit is registered for the current attempt.</p>
        ) : (
          <>
            <div>
              <h3 className="hw-h3 hw-gap">Registered units of the current attempt</h3>
              <dl className="hw-kvs wide">
                <KV k="Registered">{num(cur.registered)}</KV>
                <KV k="Assembled">{num(cur.assembled)}</KV>
                <KV k="Bare">{num(cur.bare)}</KV>
                <KV k="Reworked">{num(cur.reworked)}</KV>
              </dl>
            </div>
            <div>
              <h3 className="hw-h3 hw-gap">Where units are assigned</h3>
              <dl className="hw-kvs wide six">
                {places.map((p) => (
                  <KV key={p} k={WORDS.assigned[p]}>
                    {num(cur.assigned[p] ?? null)}
                  </KV>
                ))}
              </dl>
            </div>
            <div>
              <h3 className="hw-h3">Unit checks: units in each state</h3>
              <table className="hw-matrix">
                <thead>
                  <tr>
                    <th scope="col">Check</th>
                    {states.map((s) => (
                      <th key={s} scope="col">
                        {WORDS.unitState[s]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {unitChecks.map((c) => (
                    <tr key={c}>
                      <th scope="row">{WORDS.unitCheck[c]}</th>
                      {states.map((s) => {
                        const n = cur.checks[c]?.[s] ?? null;
                        return (
                          <td key={s} data-label={WORDS.unitState[s]} className={n === 0 ? "zero" : undefined}>
                            {n === null ? "not recorded" : n}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="hw-kvs wide">
              <KV k="Units passing every check">{num(cur.passing)}</KV>
              <KV k="Qualification">
                <St v={cur.qualification} />
              </KV>
              <KV k="Unit evidence last recorded">{asOf(cur.age, old, ev.made)}</KV>
              <KV k="Freshness">
                <St v={cur.freshness} />
              </KV>
            </dl>
            {cur.evidence_after ? (
              <div className="hw-flag" role="note">
                {Icon.alert(18)}
                <span>
                  <b>Evidence after acceptance.</b> Unit evidence was recorded after this acceptance, so the acceptance
                  does not cover it.
                </span>
              </div>
            ) : null}
          </>
        )}
        {acc.status === "available" ? (
          <div>
            <h3 className="hw-h3">Readiness gates</h3>
            <ul className="hw-rows cols">
              {gates.map((g) => (
                <li key={g}>
                  <span>{WORDS.readiness[g]}</span>
                  <St v={acc.readiness[g] ?? BAD} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function HistorySection({ ev, old }: { ev: Evidence; old: boolean }) {
  const host = ev.host;
  const o = ev.order;
  const acc = ev.acceptance;
  const earlier =
    o.status === "available" && o.attempts !== null ? Math.max(o.attempts - (o.current ? 1 : 0), 0) : null;
  return (
    <Section title="History" aside={`${ev.kept} of at most 16 observations kept`}>
      <div className="c-card hw-stack">
        <div>
          <h3 className="hw-h3">Observations of the rig host, newest first</h3>
          {ev.runs.length === 0 ? (
            <p className="c-muted">No observation is kept.</p>
          ) : (
            <ul className="hw-runs">
              {ev.runs.map((r) => (
                <li key={r.from}>
                  <span>
                    <St v={r.serial} />
                  </span>
                  <span>{r.count === 1 ? when(r.from) : `${when(r.from)} to ${when(r.to)}`}</span>
                  <span className="n c-muted">
                    {r.count} {r.count === 1 ? "observation" : "observations"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <dl className="hw-kvs wide">
          <KV k="Last candidate">
            {host.status === "available" && host.last_candidate
              ? `${host.last_candidate.at} (${asOf(host.last_candidate.age, old, ev.made)})`
              : "none kept"}
          </KV>
          <KV k="Earlier attempts">{o.status === "available" ? num(earlier) : "unavailable"}</KV>
          <KV k="Replaced attempts">{o.status === "available" ? num(o.replaced) : "unavailable"}</KV>
          <KV k="Unit records of other attempts">
            {acc.status === "available" ? num(acc.other_attempts) : "unavailable"}
          </KV>
        </dl>
        <p className="hw-lede">
          An earlier attempt's records stay in the register and count for nothing here. This is not a log of changes: it
          holds what the summary and the kept observations hold.
        </p>
      </div>
    </Section>
  );
}

function NotesSection({ ev }: { ev: Evidence }) {
  if (ev.issues.length === 0) return null;
  return (
    <Section title="Reader notes" aside="what the reader skipped or could not read">
      <div className="c-card">
        <table className="hw-notes">
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col">Note</th>
              <th scope="col">Count</th>
            </tr>
          </thead>
          <tbody>
            {ev.issues.map((i, n) => (
              <tr key={n}>
                <td>{word(WORDS.issueSection, i.section)}</td>
                <td>{word(WORDS.issueCode, i.code)}</td>
                <td>{num(i.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- the page */

function OldNotice({ h, ev }: { h: HardwareView; ev: Evidence }) {
  if (h.old === null) return null;
  const at = h.read.at === null ? "at a time not recorded" : when(h.read.at);
  if (h.read.state === "failed")
    return (
      <div className="c-alert offline hw-old" role="status">
        {Icon.alert(22)}
        <div>
          <strong>The hardware reader failed; this evidence is old</strong>
          The last read, {at}, failed: {word(WORDS.read, h.read.reason)}. Shown below is the last evidence it made,{" "}
          {ev.made}. Every age is as of {ev.made}, and nothing below says what the rig is doing now.
        </div>
      </div>
    );
  const why =
    h.old === "stale-snapshot"
      ? `It was made ${ev.made} and the snapshot that carries it has not been renewed since.`
      : h.old === "future"
        ? `It was made ${ev.made}, which is later than the snapshot that carries it, so it is not treated as fresh.`
        : `It was made ${ev.made}, more than 30 minutes before the snapshot that carries it.`;
  return (
    <div className="c-alert stale hw-old" role="status">
      {Icon.alert(22)}
      <div>
        <strong>This evidence is old</strong>
        {why} Every age is as of {ev.made}, and nothing below says what the rig is doing now.
      </div>
    </div>
  );
}

function Body({ h }: { h: HardwareView | null }) {
  const ev = h?.evidence ?? null;
  const old = h?.old != null;
  return (
    <>
      <div className="hw-intro">
        <p>
          Read only: this page changes nothing.
          {ev && h?.read.state === "ok" ? ` Evidence made ${ev.made}; the scheduler reads it every 10 minutes.` : ""}
        </p>
        <div className="hw-links">
          <Out file="status.yaml" />
          <Out file="tracking.md" />
        </div>
      </div>
      {h === null ? (
        <div className="hw-none" role="status">
          <h2 className="hw-h3">No hardware evidence has been read</h2>
          <span>
            The scheduler reads it on its first pass and then every 10 minutes, when it runs with a console block. Until
            a read is accepted this page shows no section.
          </span>
        </div>
      ) : ev === null ? (
        h.read.state === "failed" ? (
          <div className="c-alert offline hw-old" role="status">
            {Icon.x(22)}
            <div>
              <strong>The hardware reader failed and no evidence is kept</strong>
              The last read, {h.read.at === null ? "at a time not recorded" : when(h.read.at)}, failed:{" "}
              {word(WORDS.read, h.read.reason)}. No earlier read was accepted, so this page shows no section. The
              scheduler tries again every 10 minutes.
            </div>
          </div>
        ) : (
          <div className="hw-none" role="status">
            <h2 className="hw-h3">No hardware evidence has been read</h2>
            <span>The last read left no evidence this page can show.</span>
          </div>
        )
      ) : (
        <>
          <OldNotice h={h} ev={ev} />
          <Rig h={h} ev={ev} />
          <PrototypeSection ev={ev} old={old} />
          <OrderSection ev={ev} old={old} />
          <ActionsSection ev={ev} />
          <ChecksSection ev={ev} old={old} />
          <UnitsSection ev={ev} old={old} />
          <HistorySection ev={ev} old={old} />
          <NotesSection ev={ev} />
        </>
      )}
    </>
  );
}

export function Hardware() {
  const { view } = useConsole();
  return (
    <Screen
      screen="hardware"
      skeleton={
        <div className="c-card c-section" aria-busy="true">
          {[0, 1, 2].map((k) => (
            <Skel key={k} h={72} />
          ))}
        </div>
      }
    >
      {(s) => <Body h={readHardware(s, view.fresh)} />}
    </Screen>
  );
}
