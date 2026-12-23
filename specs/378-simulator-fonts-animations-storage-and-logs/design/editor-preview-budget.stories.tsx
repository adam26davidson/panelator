// The editor's preview without the board's per-call budget (spec 378 section 7, AC-19): spec 249's `editor-board-zone`
// screen (itself spec 230's `editor` with the timezone line), its frame, regions, kit and tokens, with one line of
// static text that says the preview does not apply the board's per-call time budget. Only `BudgetLine` and its cell in
// `ViewControls` are new; everything else is spec 249's story markup, restated here because that story file exports
// only its stories. The kit (the frame, the panel's still, the fixtures) and the stylesheet are spec 249's, by import.
//
// States (section 7): `default` (spec 249's `default` plus the line), `applied` (the switch on Applied, the same line
// in the same place) and `zone-unread` (spec 249's longest timezone line together with the budget line). flow.md has
// the line's copy, its place in the reading order, how it wraps at each viewport and the component mapping.
import type { ReactNode } from "react";
import {
  Button,
  Connection,
  Dot,
  GroupHeading,
  Segmented,
  SettingsLink,
  Tag,
  WideColumn,
} from "../../../web/src/shared/ui/index.ts";
import {
  CLOCK,
  drawOrder,
  LedPanel,
  PANEL,
  type Placed,
  Screen,
  TWO_CLOCKS,
} from "../../249-editor-preview-in-board-timezone/design/kit.tsx";

export default { title: "editor-preview-budget" };

/* ------------------------------------------------------------------ the preview's timezone (spec 249 AC-5, unchanged) */

/** What the editor knows of the board's zone (spec 249 AC-1 to AC-4). */
type Zone =
  /** The read has not answered: no line, the panel unlit (AC-2). */
  | { kind: "pending" }
  /** The board's zone in use, its offset from `Intl` (AC-1) or from the zone list (AC-3). */
  | { kind: "board"; zone: string }
  /** Neither the browser nor the zone list knows the name: offset 0 (AC-3). */
  | { kind: "unknown"; zone: string }
  /** The read failed: the browser's own zone (AC-4). */
  | { kind: "unread"; browser: string };

const Name = ({ children }: { children: ReactNode }) => (
  <span className="font-mono font-semibold text-text wrap-anywhere">{children}</span>
);

/**
 * Spec 249 AC-5's line, as landed: one static paragraph, never a live region, never a control. The board's zone is a quiet fact (muted
 * label, the name in mono at full contrast); the two fallbacks are full sentences in text colour after the warn dot,
 * because the preview then shows something other than the board.
 */
function ZoneLine({ zone }: { zone: Zone }) {
  if (zone.kind === "pending") return null;
  if (zone.kind === "board")
    return (
      <p data-zone-line="" className="min-w-0 text-sm text-muted">
        Board timezone: <Name>{zone.zone}</Name>
      </p>
    );
  return (
    <p data-zone-line="" className="flex min-w-0 gap-2 text-sm text-text">
      <span className="flex h-[1lh] flex-none items-center">
        <Dot look="warn" />
      </span>
      {zone.kind === "unknown" ? (
        <span>
          <Name>{zone.zone}</Name> is not known to this browser or the backend, so the preview shows it as UTC.
        </span>
      ) : (
        <span>
          The board's timezone could not be read, so the preview shows your browser's timezone,{" "}
          <Name>{zone.browser}</Name>. Open the editor again to retry.
        </span>
      )}
    </p>
  );
}

/* ------------------------------------------------------------------ the budget line (spec 378 AC-19) */

/** The line's copy: both facts of AC-19 in one sentence. The tests of AC-19 match it. */
const BUDGET_COPY =
  "The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still runs here.";

/**
 * AC-19's line: one static paragraph in the muted 14px style of `Board timezone:` and of the editor's other notes
 * under the switches. No dot, no live region, no control, no dismissal: it is a standing fact about the preview, the
 * same in every state, not a report of something that went wrong. From 720px it spans the three columns of the
 * switches' grid, on the row under whatever the timezone line needs.
 */
function BudgetLine() {
  return (
    <p data-budget-line="" className="text-sm text-muted tablet:col-span-3">
      {BUDGET_COPY}
    </p>
  );
}

/* ------------------------------------------------------------------ head and status (spec 230, as the app draws them) */

function Head() {
  return (
    <div className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between tablet:gap-6">
      <div className="flex min-w-0 flex-col gap-2">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a
            href="/boards"
            className="-ml-1 inline-flex min-h-tap items-center gap-1 rounded-sm px-1 font-mono text-base font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            <span aria-hidden="true" className="font-sans text-xl leading-none">
              ‹
            </span>
            kitchen
            <span className="sr-only">, all boards</span>
          </a>
          <Connection connected />
          <SettingsLink id="b1" name="kitchen" />
        </p>
        <h1 tabIndex={-1} className="text-xl font-bold leading-tight tablet:text-2xl">
          Morning
        </h1>
      </div>
      <label className="flex flex-col gap-1 tablet:w-[240px]">
        <span className="text-sm text-muted">Screen</span>
        <select
          defaultValue="Morning"
          className="min-h-tap rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text"
        >
          <option>Evening</option>
          <option>Morning</option>
        </select>
      </label>
    </div>
  );
}

type Status = "Unsaved changes" | "Applied";
const SENTENCE: Record<Status, string> = {
  "Unsaved changes": "Only this tab has these changes. Save keeps them; Apply also sends them to the board.",
  Applied: "The board shows this screen.",
};

function StatusBar({ status }: { status: Status }) {
  return (
    <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-3 tablet:flex-row tablet:items-center tablet:gap-6 tablet:p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p role="status" className="flex items-center gap-2 font-semibold">
          <Dot look={status === "Applied" ? "ok" : "warn"} />
          {status}
        </p>
        <p className="text-sm text-muted">{SENTENCE[status]}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 tablet:flex tablet:flex-none">
        <Button variant="secondary" disabled={status !== "Unsaved changes"}>
          Save
        </Button>
        <Button variant="primary" disabled={status === "Applied"}>
          Apply
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the panel column */

/**
 * The view controls with the two lines. DOM order: the Draft/Applied switch, the timezone line, the look switch, the
 * budget line; so the budget line is read after the timezone line and is the last thing before the notes and the
 * panel. Mobile: one column in that order. From 720px spec 249's three-column grid (the switch, the timezone line or
 * nothing, the look switch at the end; a fallback sentence on the second row) and the budget line on the next free
 * row, across all three columns. The switches' row is as spec 249 draws it at every viewport: the line never shares
 * it. The view's own notes (`What the board was last sent…`) follow the block, so the budget line keeps its place
 * when the switch changes.
 */
function ViewControls({ view, zone }: { view: "Draft" | "Applied"; zone: Zone }) {
  const long = zone.kind === "unknown" || zone.kind === "unread";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-3 tablet:grid tablet:grid-cols-[auto_minmax(0,1fr)_auto] tablet:items-center tablet:gap-x-6 tablet:gap-y-2">
        <Segmented label="Show on the panel" options={["Draft", "Applied"] as const} value={view} />
        {zone.kind !== "pending" && (
          <div className={long ? "tablet:col-span-3 tablet:row-start-2" : ""}>
            <ZoneLine zone={zone} />
          </div>
        )}
        <div className="tablet:col-start-3 tablet:row-start-1">
          <Segmented label="Look" options={["LED look", "Raw pixels"] as const} value="LED look" />
        </div>
        <BudgetLine />
      </div>
      {view === "Applied" && (
        <p className="text-sm text-muted">
          <strong className="font-semibold text-text">What the board was last sent</strong>, applied 12 Dec 2026,
          09:14. Read-only: switch to Draft to edit.
        </p>
      )}
    </div>
  );
}

/** Spec 230's caption, unchanged: the panel's size and, while the draft is shown, how to move and resize. */
function Caption({ editing }: { editing: boolean }) {
  return (
    <p className="text-sm text-muted">
      <span className="tabular-nums">
        {PANEL.width} × {PANEL.height} LEDs.
      </span>
      {editing &&
        " Drag a widget to move it, drag its corner handle to resize. On the panel: arrow keys move by 1 LED, Shift + arrow by 8; Alt + arrow resizes."}
    </p>
  );
}

function AddControl({ disabled }: { disabled?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        aria-expanded={false}
        aria-disabled={disabled ? true : undefined}
        className={`inline-flex min-h-tap items-center justify-center gap-2 rounded-sm border-(length:--line) px-6 font-semibold leading-tight ${
          disabled
            ? "cursor-not-allowed border-border text-muted"
            : "cursor-pointer border-border-strong text-text hover:bg-raised"
        }`}
      >
        <span aria-hidden="true" className="text-lg leading-none">
          +
        </span>
        Add widget
      </button>
      <p className="text-sm text-muted">{disabled ?? "2 of 16 widgets"}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ the side column (spec 230, unchanged) */

function Layers({ placements, selected, readOnly }: { placements: Placed[]; selected?: string; readOnly: boolean }) {
  const front = drawOrder(placements).reverse();
  return (
    <section aria-labelledby="layers" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <GroupHeading id="layers">Layers</GroupHeading>
        <p className="text-sm text-muted">Front first</p>
      </div>
      <ul
        role={readOnly ? undefined : "listbox"}
        aria-label="Layers, front first"
        className="flex flex-col border-t-(length:--line) border-border"
      >
        {front.map((p) => {
          const on = p.id === selected;
          return (
            <li
              key={p.id}
              role={readOnly ? undefined : "option"}
              aria-selected={readOnly ? undefined : on}
              className={`relative flex min-h-tap flex-col justify-center gap-1 border-b-(length:--line) border-border py-2 pr-2 pl-4 ${
                on ? "bg-accent-soft" : readOnly ? "" : "cursor-pointer hover:bg-raised"
              }`}
            >
              {on && <span aria-hidden="true" className="absolute inset-y-[0px] left-[0px] w-1 bg-select" />}
              <p className="font-mono font-semibold">{p.id}</p>
              <p className="text-sm text-muted">
                <span className="font-mono">
                  {p.widget.name} {p.widget.version}
                </span>{" "}
                · <span className="tabular-nums">{`${p.width} × ${p.height}`}</span>
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const SELECT = "min-h-tap w-full rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text";

function Field({ label, help, written, children }: { label: string; help: string; written?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b-(length:--line) border-border py-3">
      <div className="flex min-h-tap items-center justify-between gap-3">
        <span className="font-semibold">{label}</span>
        {written ? (
          <button
            type="button"
            className="-my-2 min-h-tap cursor-pointer rounded-sm px-2 text-sm font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            Use default<span className="sr-only"> for {label}</span>
          </button>
        ) : (
          <Tag>default</Tag>
        )}
      </div>
      {children}
      <p className="text-sm text-muted">{help}</p>
    </div>
  );
}

/**
 * The inspector of the selected clock, its form open. Only the Timezone field's help differs from spec 230's design:
 * the sentence `In this preview, board time is your browser's timezone.` is gone (flow.md, "The Timezone field").
 */
function Inspector({ p }: { p: Placed }) {
  return (
    <section aria-labelledby="inspector" className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <GroupHeading id="inspector">Selected widget</GroupHeading>
        <p className="font-mono text-lg font-semibold leading-tight">{p.id}</p>
        <p className="font-mono text-sm text-muted">
          {CLOCK.namespace}/{CLOCK.name} {CLOCK.version}
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Position and size, in LEDs</legend>
        <div className="grid grid-cols-4 gap-3">
          {(
            [
              ["X", p.x],
              ["Y", p.y],
              ["Width", p.width],
              ["Height", p.height],
            ] as const
          ).map(([label, value]) => (
            <label key={label} className="flex min-w-0 flex-col gap-1">
              <span className="text-sm text-muted">{label}</span>
              <input
                type="number"
                defaultValue={value}
                className="min-h-tap w-full min-w-0 rounded-sm border-(length:--line) border-border-strong bg-bg px-3 font-mono text-base text-text tabular-nums"
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-2">
        <GroupHeading>Config</GroupHeading>
        <div role="tablist" aria-label="Edit the config as" className="grid grid-cols-2 border-b-(length:--line) border-border">
          {["Form", "JSON"].map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === "Form"}
              className={`min-h-tap cursor-pointer border-b-(length:--line-focus) px-4 font-semibold ${
                t === "Form" ? "border-accent text-text" : "border-transparent text-muted hover:text-text"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="flex flex-col">
          <Field label="Hour format" help="24-hour time, or 12-hour time with an AM or PM marker.">
            <select className={SELECT} defaultValue="24h">
              <option>24h</option>
              <option>12h</option>
            </select>
          </Field>
          <Field label="Timezone" help="The board's timezone, or a zone by its IANA name.">
            <select className={SELECT} defaultValue="board">
              <option>board</option>
              <option>Europe/Berlin</option>
              <option>UTC</option>
            </select>
          </Field>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the screen */

function Editor({ view, zone, status }: { view: "Draft" | "Applied"; zone: Zone; status: Status }) {
  const editing = view === "Draft";
  const pending = zone.kind === "pending";
  const selected = editing ? "clock-2" : undefined;
  const sel = TWO_CLOCKS.find((p) => p.id === selected);
  const label = `${editing ? "Draft" : "Applied screen"} of Morning, ${PANEL.width} by ${PANEL.height} LEDs, 2 widgets`;
  return (
    <Screen>
      <WideColumn>
        <Head />
        <StatusBar status={status} />
        <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-inspector)]">
          <div className="flex min-w-0 flex-col gap-3">
            <ViewControls view={view} zone={zone} />
            <LedPanel
              panel={PANEL}
              placements={TWO_CLOCKS}
              look="led"
              selected={selected}
              outlines={editing}
              lit={!pending}
              label={label}
            />
            <Caption editing={editing} />
            <AddControl disabled={editing ? undefined : "Switch to Draft to add widgets."} />
          </div>
          <div className="grid min-w-0 content-start gap-8 tablet:grid-cols-[var(--size-side)_minmax(0,1fr)] desktop:grid-cols-1">
            <Layers placements={TWO_CLOCKS} selected={selected} readOnly={!editing} />
            {sel ? (
              <Inspector p={sel} />
            ) : (
              <section aria-labelledby="inspector" className="flex flex-col gap-2">
                <GroupHeading id="inspector">Selected widget</GroupHeading>
                <p className="border-y-(length:--line) border-border py-3 text-muted">
                  The applied screen is read-only. Switch to Draft to select and edit a widget.
                </p>
              </section>
            )}
          </div>
        </div>
      </WideColumn>
    </Screen>
  );
}

const BERLIN: Zone = { kind: "board", zone: "Europe/Berlin" };

/** `default`: spec 249's `default` (clock-2 selected, `Unsaved changes`, `Board timezone: Europe/Berlin`) plus the line. */
export const Default = () => <Editor view="Draft" zone={BERLIN} status="Unsaved changes" />;

/** `applied`: the switch on Applied, the panel read-only; the same line in the same place, above the view's note. */
export const Applied = () => <Editor view="Applied" zone={BERLIN} status="Applied" />;

/** `zone-unread`: spec 249's longest timezone line (the read failed, AC-4 there) with the budget line under it. */
export const ZoneUnread = () => (
  <Editor view="Draft" zone={{ kind: "unread", browser: "America/New_York" }} status="Unsaved changes" />
);
