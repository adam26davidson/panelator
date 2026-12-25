// Spec 446: the Hardware screen. It reads only the snapshot's `hardware` key, through `cleanHardware`, and shows every
// value through the label table. It has no form, no input and no control but one disclosure; its only links are the two
// files of the repository on GitHub. Ported from specs/446-hardware-delivery-console/design/hardware-kit.tsx.
import { type ReactNode, useState } from "react";
import { useConsole } from "../../app/ConsoleProvider.tsx";
import { Screen } from "../../app/layout/Shell.tsx";
import type { ConsoleState } from "../../shared/api/types.ts";
import { asOf } from "../../shared/lib/format.ts";
import { Icon } from "../../shared/ui/Icon.tsx";
import { Skel } from "../../shared/ui/parts.tsx";
import { type Act, cleanHardware, type Evidence, type Hardware as Model, type N } from "./clean.ts";
import { CONFLICT_SECTION, DUE, type Entry, type Mark, NOT_RECOGNISED, STATE, WORDS } from "./labels.ts";

const MARK: Record<Mark, (s?: number) => ReactNode> = {
  check: Icon.check,
  x: Icon.x,
  ring: Icon.ring,
  slash: Icon.slash,
  dash: Icon.dash,
  dot: Icon.dot,
  alert: Icon.alert,
};

const has = (t: object, k: unknown): k is string => typeof k === "string" && Object.hasOwn(t, k);
const word = (table: object, v: string | boolean): string => {
  const t = table as Record<string, string>;
  return has(t, String(v)) ? (t[String(v)] as string) : NOT_RECOGNISED.label;
};
/** null is "not recorded"; undefined is "not recognised" (AC-8, AC-11). */
const num = (n: N | number): string =>
  n === null ? "not recorded" : n === undefined ? NOT_RECOGNISED.label : String(n);
/** A formatted instant or day: null is "not recorded", undefined is "not recognised". */
const text = (t: string | null | undefined): string =>
  t === null ? "not recorded" : t === undefined ? NOT_RECOGNISED.label : t;
const sectionOf = (c: string): string => (has(CONFLICT_SECTION, c) ? (CONFLICT_SECTION[c] as string) : "rig");

function St({ v, table = STATE, children }: { v: string; table?: Record<string, Entry>; children?: ReactNode }) {
  const s = has(table, v) ? (table[v] as Entry) : NOT_RECOGNISED;
  return (
    <span className={`hw-st ${s.tone}`}>
      {MARK[s.mark](16)}
      {s.label}
      {children}
    </span>
  );
}

const GITHUB = "https://github.com/adam26davidson/panelator/blob/main/hardware/";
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
  const mine = ev.conflicts.filter((c) => sectionOf(c) === section);
  return (
    <>
      {mine.map((c, i) => (
        <div key={`${c}-${i}`} className="hw-flag" role="note">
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

/** AC-11: a tally is computed from the states shown. */
function Tally({ states, good, noun }: { states: string[]; good: "passed" | "met"; noun: string }) {
  return (
    <>
      {states.filter((s) => s === good).length} of {states.length} {noun} {good}
    </>
  );
}

// ---- the rig section (AC-9, AC-10) ----

function serialAnswer(h: Model, ev: Evidence): { positive: boolean; why?: string } {
  const host = ev.host_observation;
  const rigConflict = ev.conflicts.some((c) => sectionOf(c) === "rig");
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
  const w = ev.reported_wiring;
  if (w.status === "unavailable")
    return {
      possible: false,
      why: `the reported wiring is unavailable: ${word(WORDS.unavailable, w.reason).toLowerCase()}`,
    };
  if (ev.conflicts.some((c) => sectionOf(c) === "rig"))
    return { possible: false, why: "the evidence is in conflict (see below)." };
  if (w.optical === "reported-available" && w.freshness === "current") return { possible: true };
  if (w.optical === "unavailable" && w.connection === "usb-only")
    return { possible: false, why: "the reported wiring is USB only, with no panel." };
  if (w.optical === "unavailable") return { possible: false, why: "the reported wiring names no panel." };
  if (w.freshness !== "current") return { possible: false, why: "the wiring report is stale." };
  return { possible: false, why: "the report does not say whether a panel is attached." };
}

function Rig({ h, ev }: { h: Model; ev: Evidence }) {
  const old = Boolean(h.old);
  const serial = serialAnswer(h, ev);
  const optical = opticalAnswer(ev);
  const w = ev.reported_wiring;
  const host = ev.host_observation;
  const usbOnly = w.status === "available" && w.connection === "usb-only" && w.panel === "false";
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
          <h3 className="hw-h3 gap-2">The limits, whatever the lines above say</h3>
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
              <div className="hw-tight c-muted">
                <St v="unavailable" />
                <span>{word(WORDS.unavailable, w.reason)}</span>
              </div>
            ) : (
              <>
                <dl className="hw-kvs">
                  <KV k="Source">{word(WORDS.source, w.source)}</KV>
                  <KV k="Reported on">{text(w.reported_on)}</KV>
                  <KV k="Age">{asOf(w.age, old, ev.made)}</KV>
                  <KV k="Freshness">
                    <St v={w.freshness} />
                  </KV>
                  <KV k="Devkit">{word(WORDS.devkit, w.devkit)}</KV>
                  <KV k="Connection">{word(WORDS.connection, w.connection)}</KV>
                  <KV k="Carrier">{word(WORDS.tri, w.carrier)}</KV>
                  <KV k="Panel">{word(WORDS.tri, w.panel)}</KV>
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
              <div className="hw-tight c-muted">
                <St v="unavailable" />
                <span>{word(WORDS.unavailable, host.reason)}</span>
              </div>
            ) : (
              <dl className="hw-kvs">
                <KV k="Latest state">{host.latest ? <St v={host.latest.serial} /> : "no observation kept"}</KV>
                <KV k="Observed">{host.latest ? text(host.latest.at) : "not recorded"}</KV>
                <KV k="Age">{host.latest ? asOf(host.latest.age, old, ev.made) : "not recorded"}</KV>
                <KV k="Freshness">
                  <St v={old ? "stale" : host.freshness} />
                </KV>
                <KV k="Last candidate">{host.last_candidate ? text(host.last_candidate.at) : "none kept"}</KV>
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

// ---- prototype, order, actions, checks, units, history ----

function PrototypeSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const p = ev.prototype;
  if (p.status === "unavailable") return <Missing title="Prototype" reason={p.reason} />;
  const gates = Object.keys(WORDS.gate) as (keyof typeof WORDS.gate)[];
  return (
    <Section
      title="Prototype"
      aside={<Tally states={gates.map((g) => p.gates[g] as string)} good="passed" noun="gates" />}
    >
      <div className="c-card hw-stack">
        <dl className="hw-kvs wide">
          <KV k="Revision">
            <span className="c-mono">{p.revision ?? NOT_RECOGNISED.label}</span>
          </KV>
          <KV k="Stage">{word(WORDS.stage, p.stage)}</KV>
          <KV k="Checked on">
            {text(p.checked_on)}
            {p.age ? ` (${asOf(p.age, old, ev.made)})` : ""}
          </KV>
          <KV k="Freshness of the check">
            <St v={p.freshness} />
          </KV>
          <KV k="User soldering">{word(WORDS.soldering, p.user_soldering)}</KV>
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
  const kinds = Object.keys(WORDS.evidenceKind) as (keyof typeof WORDS.evidenceKind)[];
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
            {c.replaces_earlier ? (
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
              <KV k="Manufacturer's label">{word(WORDS.batch, c.batch_label)}</KV>
              <KV k="Fabrication">{word(WORDS.job, c.fabrication)}</KV>
              <KV k="Assembly">{word(WORDS.job, c.assembly)}</KV>
              <KV k="Shipment">{word(WORDS.shipment, c.shipment)}</KV>
            </dl>
            <dl className="hw-kvs wide">
              <KV k="Ordered package">{word(WORDS.pkg, c.package)}</KV>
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
        {c === null ? <Conflicts ev={ev} section="order" /> : null}
      </div>
    </Section>
  );
}

const DUE_RANK: Record<string, number> = { overdue: 0, today: 1, scheduled: 2, none: 3, unreadable: 4 };
const rank = (d: string) => (has(DUE_RANK, d) ? (DUE_RANK[d] as number) : 9);

function overdueBy(n: N): string {
  return n === null ? " by an unrecorded time" : n === undefined ? "" : n === 1 ? " by 1 day" : ` by ${n} days`;
}

function ActionRowView({ a }: { a: Act }) {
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
            {a.due === "overdue" ? overdueBy(a.overdue_days) : ""}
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
  const [resolvedOpen, setResolvedOpen] = useState(false);
  const a = ev.actions;
  if (a.status === "unavailable") return <Missing title="Actions" reason={a.reason} />;
  // Open before resolved, overdue first; an entry whose state is not recognised is kept with the open ones, never hidden.
  const open = a.entries.filter((x) => x.state !== "resolved").sort((x, y) => rank(x.due) - rank(y.due));
  const resolved = a.entries.filter((x) => x.state === "resolved");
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
              aria-expanded={resolvedOpen}
              aria-controls="hw-resolved"
              onClick={() => setResolvedOpen(!resolvedOpen)}
            >
              <span>
                {resolvedOpen ? "Hide" : "Show"} {resolved.length} resolved{" "}
                {resolved.length === 1 ? "action" : "actions"}
              </span>
              {resolvedOpen ? Icon.chevronDown(18) : Icon.chevron(18)}
            </button>
            {resolvedOpen ? (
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
  const checks = Object.keys(WORDS.check) as (keyof typeof WORDS.check)[];
  const counts = Object.keys(WORDS.count) as (keyof typeof WORDS.count)[];
  const at = (c: string) => r.checks[c] as { state: string; reasons: string[] };
  return (
    <Section title="Supplier checks" aside={<Tally states={checks.map((c) => at(c).state)} good="met" noun="checks" />}>
      <div className="c-card hw-stack">
        <Conflicts ev={ev} section="checks" />
        <ul className="hw-rows" aria-label="The nine checks">
          {checks.map((c) => (
            <li key={c}>
              <span>{WORDS.check[c]}</span>
              <St v={at(c).state} />
              {at(c).reasons.length > 0 ? (
                <span className="why">
                  Open because{" "}
                  {at(c)
                    .reasons.map((x) => word(WORDS.reason, x))
                    .join("; ")}
                  .
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        <div>
          <h3 className="hw-h3 gap-3">Counts from the supplier's exports</h3>
          <dl className="hw-kvs wide seven">
            {counts.map((c) => (
              <KV key={c} k={WORDS.count[c]}>
                {num(r.counts[c])}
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
  const gates = Object.keys(WORDS.readiness) as (keyof typeof WORDS.readiness)[];
  const unitChecks = Object.keys(WORDS.unitCheck) as (keyof typeof WORDS.unitCheck)[];
  const states = Object.keys(WORDS.unitState) as (keyof typeof WORDS.unitState)[];
  const places = Object.keys(WORDS.assigned) as (keyof typeof WORDS.assigned)[];
  return (
    <Section
      title="Units and acceptance"
      aside={
        acc.status === "available" ? (
          <Tally states={gates.map((g) => acc.readiness[g] as string)} good="met" noun="readiness gates" />
        ) : undefined
      }
    >
      <div className="c-card hw-stack">
        <Conflicts ev={ev} section="units" />
        <div>
          <h3 className="hw-h3 gap-3">Unit counts</h3>
          {u.status === "unavailable" ? (
            <div className="hw-tight c-muted">
              <St v="unavailable" />
              <span>{word(WORDS.unavailable, u.reason)}</span>
            </div>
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
              <h3 className="hw-h3 gap-3">Registered units of the current attempt</h3>
              <dl className="hw-kvs wide">
                <KV k="Registered">{num(cur.registered)}</KV>
                <KV k="Assembled">{num(cur.assembled)}</KV>
                <KV k="Bare">{num(cur.bare)}</KV>
                <KV k="Reworked">{num(cur.reworked)}</KV>
              </dl>
            </div>
            <div>
              <h3 className="hw-h3 gap-3">Where units are assigned</h3>
              <dl className="hw-kvs wide six">
                {places.map((p) => (
                  <KV key={p} k={WORDS.assigned[p]}>
                    {num(cur.assigned[p])}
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
                      {states.map((s, i) => {
                        const n = (cur.checks[c] as (number | undefined)[])[i];
                        return (
                          <td key={s} data-label={WORDS.unitState[s]} className={n === 0 ? "zero" : undefined}>
                            {num(n)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="hw-kvs wide">
              <KV k="Units passing every check">{num(cur.passing_units)}</KV>
              <KV k="Qualification">
                <St v={cur.qualification} />
              </KV>
              <KV k="Unit evidence last recorded">{asOf(cur.age, old, ev.made)}</KV>
              <KV k="Freshness">
                <St v={cur.freshness} />
              </KV>
            </dl>
            {cur.evidence_after_acceptance ? (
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
                  <St v={acc.readiness[g] as string} />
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
  const host = ev.host_observation;
  const o = ev.order;
  const acc = ev.acceptance;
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
                <li key={`${r.from}-${r.serial}`}>
                  <span>
                    <St v={r.serial} />
                  </span>
                  <span>{r.count === 1 ? r.from : `${r.from} to ${r.to}`}</span>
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
              ? `${text(host.last_candidate.at)} (${asOf(host.last_candidate.age, old, ev.made)})`
              : "none kept"}
          </KV>
          <KV k="Earlier attempts">
            {o.status === "available"
              ? o.attempts === undefined
                ? NOT_RECOGNISED.label
                : Math.max(o.attempts - (o.current ? 1 : 0), 0)
              : "unavailable"}
          </KV>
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
            {ev.issues.map((i, k) => (
              <tr key={`${i.section}-${i.code}-${k}`}>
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

// ---- the page ----

function Intro({ h }: { h?: Model }) {
  const ev = h?.evidence;
  return (
    <div className="hw-intro">
      <p>
        Read only: this page changes nothing.
        {ev && h.read.state === "ok" ? ` Evidence made ${ev.made}; the scheduler reads it every 10 minutes.` : ""}
      </p>
      <div className="hw-links">
        <Out file="status.yaml" />
        <Out file="tracking.md" />
      </div>
    </div>
  );
}

/** AC-12: old evidence stays on the page under this notice. It never collapses. */
function OldNotice({ h, ev }: { h: Model; ev: Evidence }) {
  if (!h.old) return null;
  if (h.read.state === "failed")
    return (
      <div className="c-alert offline hw-old" role="status">
        {Icon.alert(22)}
        <div>
          <strong>The hardware reader failed; this evidence is old</strong>
          The last read, {h.read.at}, failed: {word(WORDS.read, h.read.reason)}. Shown below is the last evidence it
          made, {ev.made}. Every age is as of {ev.made}, and nothing below says what the rig is doing now.
        </div>
      </div>
    );
  return (
    <div className="c-alert stale hw-old" role="status">
      {Icon.alert(22)}
      <div>
        <strong>This evidence is old</strong>
        {h.old === "stale-snapshot"
          ? `It was made ${ev.made} and the snapshot that carries it has not been renewed since.`
          : h.old === "future"
            ? `It says it was made ${ev.made}, which is later than the snapshot that carries it, so it is not treated as fresh.`
            : `It was made ${ev.made}, more than 30 minutes before the snapshot that carries it.`}{" "}
        Every age is as of {ev.made}, and nothing below says what the rig is doing now.
      </div>
    </div>
  );
}

function Body({ s }: { s: ConsoleState }) {
  const { view } = useConsole();
  const h = cleanHardware(s.hardware, s.generated_at, view.fresh);
  const ev = h?.evidence ?? null;
  const old = Boolean(h?.old);
  return (
    <>
      <Intro h={h} />
      {h === undefined ? (
        <div className="hw-none" role="status">
          <h2 className="hw-h3">No hardware evidence has been read</h2>
          <span>
            The scheduler reads it on its first pass and then every 10 minutes, when it runs with a console block. Until
            a read is accepted this page shows no section.
          </span>
        </div>
      ) : ev === null ? (
        <div className="c-alert offline hw-old" role="status">
          {Icon.x(22)}
          <div>
            <strong>
              {h.read.state === "failed"
                ? "The hardware reader failed and no evidence is kept"
                : "No hardware evidence is kept"}
            </strong>
            {h.read.state === "failed"
              ? `The last read, ${h.read.at}, failed: ${word(WORDS.read, h.read.reason)}. No earlier read was accepted, so this page shows no section. The scheduler tries again every 10 minutes.`
              : "The last read was accepted but holds no evidence, so this page shows no section."}
          </div>
        </div>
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
  return (
    <Screen
      screen="hardware"
      skeleton={
        <div aria-busy="true">
          <Skel h={44} w={300} />
          {[0, 1, 2].map((k) => (
            <div key={k} className="c-card c-section">
              <Skel h={22} w="40%" />
              <Skel h={14} w="70%" />
              <Skel h={120} />
            </div>
          ))}
        </div>
      }
    >
      {(s) => <Body s={s} />}
    </Screen>
  );
}
