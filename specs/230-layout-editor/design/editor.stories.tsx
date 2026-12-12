// Editor (spec 230 AC-6 to AC-19, section 7): the frame; the board's name (the link back to `boards`) and its
// connection; the screen's name and, when the board has several, the screen select; the status of AC-16 with Save
// and Apply; the panel view with the Draft/Applied switch and the look toggle; the add control; the layers list; and
// the inspector (position and size, order, delete, then the config form with its JSON tab). Default is the state
// `editing`; every other state of section 7 is a named export. The view takes its state as properties, as the page's
// view does. The panel draws the clock's golden frame per placement (editor-kit.tsx); the app runs the engine.
import type { ReactNode } from "react";
import { Button, PageHeading } from "../../../web/src/shared/ui/index.ts";
import {
  CLOCK,
  Connection,
  DangerButton,
  Dot,
  drawOrder,
  GroupHeading,
  LedPanel,
  Message,
  PANEL,
  type Panel,
  type Placed,
  Screen,
  Segmented,
  Tag,
  TWO_CLOCKS,
  WideColumn,
} from "./editor-kit.tsx";

export default { title: "editor" };

type Status = "Unsaved changes" | "Saved, not applied" | "Applied";

interface Board {
  name: string;
  connected: boolean;
  panel: Panel;
  /** The applied time as the browser's locale writes it; null when nothing was ever applied. */
  applied: string | null;
}

interface Ready {
  state: "ready";
  board: Board;
  screens: string[];
  screen: string;
  /** A draft not yet created by a save (AC-6). */
  isNew?: boolean;
  status: Status;
  panel: Panel;
  placements: Placed[];
  selected?: string;
  view: "Draft" | "Applied";
  look: "led" | "raw";
  tab: "form" | "json";
  jsonError?: string;
  /** Problems answered by a save, by placement id, and those that name no placement. */
  problems?: { at: Record<string, { key: string; message: string }[]>; rest: { pointer: string; message: string }[] };
  addOpen?: boolean;
  message?: ReactNode;
}

type ViewState =
  | Ready
  | { state: "loading"; board: Board }
  | { state: "not-found" }
  | { state: "failed"; message: string };

const KITCHEN: Board = { name: "kitchen", connected: true, panel: PANEL, applied: "12 Dec 2026, 09:14" };

/** The catalogue (`GET /api/v0/widgets`): the clock this app has a module for, and a later one it does not. */
const CATALOGUE = [
  { ...CLOCK, available: true, size: "64 × 32" },
  { ...CLOCK, version: "0.2.0", available: false, size: "64 × 32" },
];

/* ------------------------------------------------------------------ head and status */

function Head({ board, screens, screen, isNew }: { board: Board; screens: string[]; screen?: string; isNew?: boolean }) {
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
            {board.name}
            <span className="sr-only">, all boards</span>
          </a>
          <Connection connected={board.connected} />
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {screen ? (
            <h1 tabIndex={-1} className="text-xl font-bold leading-tight tablet:text-2xl">
              {screen}
            </h1>
          ) : (
            <h1 className="text-xl font-bold leading-tight text-muted tablet:text-2xl">Loading screen…</h1>
          )}
          {isNew && <Tag>new, not saved yet</Tag>}
        </div>
      </div>
      {screens.length > 1 && (
        <label className="flex flex-col gap-1 tablet:w-[240px]">
          <span className="text-sm text-muted">Screen</span>
          <select
            defaultValue={screen}
            className="min-h-tap rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text"
          >
            {screens.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

const STATUS_DETAIL: Record<Status, string> = {
  "Unsaved changes": "Only this tab has these changes. Save keeps them; Apply also sends them to the board.",
  "Saved, not applied": "Saved. The board still shows the screen last applied.",
  Applied: "The board shows this screen.",
};

function StatusBar({ status, isNew }: { status: Status; isNew?: boolean }) {
  const look = status === "Unsaved changes" ? "warn" : status === "Applied" ? "ok" : "ring";
  return (
    <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-3 tablet:flex-row tablet:items-center tablet:gap-6 tablet:p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p role="status" className="flex items-center gap-2 font-semibold">
          <Dot look={look} />
          {status}
        </p>
        <p className="text-sm text-muted">
          {isNew ? "This screen is not saved yet. Save creates it; Apply also sends it to the board." : STATUS_DETAIL[status]}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 tablet:flex tablet:flex-none">
        <ActionButton variant="secondary" disabled={status !== "Unsaved changes"}>
          Save
        </ActionButton>
        <ActionButton variant="primary" disabled={status === "Applied"}>
          Apply
        </ActionButton>
      </div>
    </div>
  );
}

/** The app's two button looks with a disabled look (muted, no fill), for controls that can be unavailable. */
function ActionButton({
  variant,
  disabled,
  children,
}: {
  variant: "primary" | "secondary";
  disabled?: boolean;
  children: ReactNode;
}) {
  const look = disabled
    ? "cursor-not-allowed border-border bg-transparent text-muted"
    : variant === "primary"
      ? "cursor-pointer border-transparent bg-accent text-on-accent hover:bg-accent-hover"
      : "cursor-pointer border-border-strong bg-transparent text-text hover:bg-raised";
  return (
    <button
      type="button"
      aria-disabled={disabled || undefined}
      className={`inline-flex min-h-tap items-center justify-center rounded-sm border-(length:--line) px-6 font-semibold leading-tight whitespace-nowrap ${look}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ the panel column */

function ViewControls({ view, look, appliedAt }: { view: "Draft" | "Applied"; look: "led" | "raw"; appliedAt: string | null }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <Segmented
          label="Show on the panel"
          options={["Draft", "Applied"]}
          value={view}
          disabled={appliedAt ? undefined : "Applied"}
        />
        <Segmented label="Look" options={["LED look", "Raw pixels"]} value={look === "led" ? "LED look" : "Raw pixels"} />
      </div>
      {view === "Applied" ? (
        <p className="text-sm text-muted">
          <strong className="font-semibold text-text">What the board was last sent</strong>, applied {appliedAt}.
          Read-only: switch to Draft to edit.
        </p>
      ) : appliedAt === null ? (
        <p className="text-sm text-muted">Applied is unavailable: nothing has been applied to this board yet.</p>
      ) : null}
    </div>
  );
}

function PanelCaption({ panel, editing }: { panel: Panel; editing: boolean }) {
  return (
    <p className="text-sm text-muted">
      <span className="tabular-nums">
        {panel.width} × {panel.height} LEDs.
      </span>{" "}
      {editing &&
        "Drag a widget to move it, drag its corner handle to resize. On the panel: arrow keys move by 1 LED, Shift + arrow by 8; Alt + arrow resizes."}
    </p>
  );
}

function AddControl({ open, count, disabled }: { open?: boolean; count: number; disabled?: string }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-expanded={open ?? false}
          aria-disabled={disabled ? true : undefined}
          className={`inline-flex min-h-tap items-center justify-center gap-2 rounded-sm border-(length:--line) px-6 font-semibold leading-tight ${
            disabled ? "cursor-not-allowed border-border text-muted" : "cursor-pointer border-border-strong text-text hover:bg-raised"
          }`}
        >
          <span aria-hidden="true" className="text-lg leading-none">
            {open ? "−" : "+"}
          </span>
          Add widget
        </button>
        <p className="text-sm text-muted">{disabled ?? `${count} of 16 widgets`}</p>
      </div>
      {open && (
        <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-4">
          {count === 0 && (
            <p>
              <strong className="font-semibold">This screen is empty.</strong> Add a widget to place it on the panel;
              then move it, resize it and set it up.
            </p>
          )}
          <ul aria-label="Widgets you can add" className="flex flex-col">
            {CATALOGUE.map((w) => (
              <li
                key={`${w.name}-${w.version}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t-(length:--line) border-border py-3 first:border-t-0 first:pt-[0px] last:pb-[0px]"
              >
                <div className="flex min-w-0 flex-col">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className={`font-mono font-semibold ${w.available ? "" : "text-muted"}`}>{w.name}</span>
                    <span className="font-mono text-sm text-muted">{w.version}</span>
                  </p>
                  <p className="text-sm text-muted">
                    {w.available ? `${w.namespace} · ${w.size} LEDs by default` : "No preview in this web app"}
                  </p>
                </div>
                <ActionButton variant="secondary" disabled={!w.available}>
                  Add
                  <span className="sr-only">
                    {" "}
                    {w.name} {w.version}
                  </span>
                </ActionButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ the side column: layers */

function Layers({
  placements,
  selected,
  readOnly,
  problems,
}: {
  placements: Placed[];
  selected?: string;
  readOnly?: boolean;
  problems?: Record<string, unknown[]>;
}) {
  const front = drawOrder(placements).reverse();
  return (
    <section aria-labelledby="layers" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <GroupHeading id="layers">Layers</GroupHeading>
        {front.length > 0 && <p className="text-sm text-muted">Front first</p>}
      </div>
      {front.length === 0 ? (
        <p className="border-y-(length:--line) border-border py-3 text-muted">No widgets yet.</p>
      ) : (
        <ul
          role={readOnly ? undefined : "listbox"}
          aria-label="Layers, front first"
          className="flex flex-col border-t-(length:--line) border-border"
        >
          {front.map((p) => {
            const on = p.id === selected;
            const count = problems?.[p.id]?.length ?? 0;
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
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold">{p.id}</span>
                  {p.preview !== "clock" && <Tag tone="warn">no preview</Tag>}
                  {p.preview === "unknown" && <Tag tone="warn">not in catalogue</Tag>}
                  {count > 0 && <Tag tone="danger">{count === 1 ? "1 problem" : `${count} problems`}</Tag>}
                </p>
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
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ the side column: inspector */

function NumberField({ label, value, readOnly }: { label: string; value: number; readOnly?: boolean }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-sm text-muted">{label}</span>
      <input
        type="number"
        defaultValue={value}
        readOnly={readOnly}
        className={`min-h-tap w-full min-w-0 rounded-sm border-(length:--line) px-3 font-mono text-base tabular-nums ${
          readOnly ? "border-border bg-surface text-muted" : "border-border-strong bg-bg text-text"
        }`}
      />
    </label>
  );
}

/** A field of the generated form: label, `default` tag or the control that removes the key, the control, help. */
function Field({
  label,
  help,
  written,
  error,
  children,
  inline,
}: {
  label: string;
  help: string;
  written?: boolean;
  error?: string;
  children: ReactNode;
  inline?: boolean;
}) {
  const marks = written ? (
    <button
      type="button"
      className="-my-2 min-h-tap cursor-pointer rounded-sm px-2 text-sm font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
    >
      Use default<span className="sr-only"> for {label}</span>
    </button>
  ) : (
    <Tag>default</Tag>
  );
  return (
    <div className="flex flex-col gap-1 border-b-(length:--line) border-border py-3">
      {inline ? (
        <div className="flex min-h-tap items-center justify-between gap-3">
          <label className="flex min-h-tap flex-1 cursor-pointer items-center gap-3 self-stretch font-semibold">
            {children}
            {label}
          </label>
          {marks}
        </div>
      ) : (
        <>
          <div className="flex min-h-tap items-center justify-between gap-3">
            <span className="font-semibold">{label}</span>
            {marks}
          </div>
          {children}
        </>
      )}
      <p className="text-sm text-muted">{help}</p>
      {error && <p className="text-sm font-semibold text-danger">{error}</p>}
    </div>
  );
}

const SELECT = "min-h-tap w-full rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text";
const CHECK = "size-6 flex-none cursor-pointer accent-(--color-accent)";

function ClockForm({ config, problems }: { config: Record<string, unknown>; problems?: { key: string; message: string }[] }) {
  const has = (k: string) => k in config;
  return (
    <div className="flex flex-col">
      {problems && problems.length > 0 && (
        <div role="alert" className="mb-2 flex flex-col gap-2 rounded-md border-(length:--line) border-danger p-3">
          <p className="font-semibold">Not saved: the backend refused this config</p>
          {problems.map((p) => (
            <p key={p.key} className="text-sm">
              <span className="font-mono font-semibold">{p.key}</span>: {p.message}. It has no field here; edit it in
              JSON.
            </p>
          ))}
        </div>
      )}
      <Field label="Hour format" help="24-hour time, or 12-hour time with an AM or PM marker." written={has("hour_format")}>
        <select className={SELECT} defaultValue="24h">
          <option>24h</option>
          <option>12h</option>
        </select>
      </Field>
      <Field label="Show seconds" help="Whether the time shows seconds." written={has("show_seconds")} inline>
        <input type="checkbox" defaultChecked className={CHECK} />
      </Field>
      <Field label="Show date" help="Whether a date line is shown below the time." written={has("show_date")} inline>
        <input type="checkbox" defaultChecked className={CHECK} />
      </Field>
      <Field label="Date format" help="iso: 2026-12-31, dmy: 31.12.2026, mdy: 12/31/2026." written={has("date_format")}>
        <select className={SELECT} defaultValue="iso">
          <option>iso</option>
          <option>dmy</option>
          <option>mdy</option>
        </select>
      </Field>
      <Field
        label="Timezone"
        help="The board's timezone, or a zone by its IANA name. In this preview, board time is your browser's timezone."
        written={has("timezone")}
      >
        <select className={SELECT} defaultValue="board">
          <option>board</option>
          <option>Europe/Berlin</option>
          <option>UTC</option>
        </select>
      </Field>
    </div>
  );
}

function JsonEditor({ config, error }: { config: Record<string, unknown>; error?: string }) {
  const broken = error ? '{\n  "show_seconds": true\n  "hour_format": "12h"\n}' : JSON.stringify(config, null, 2);
  return (
    <div className="flex flex-col gap-3 pt-3">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Config as JSON</span>
        <textarea
          rows={6}
          defaultValue={broken}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "json-error" : undefined}
          className={`w-full rounded-sm border-(length:--line) bg-bg p-3 font-mono text-sm leading-normal text-text ${
            error ? "border-danger" : "border-border-strong"
          }`}
        />
      </label>
      {error && (
        <div id="json-error" role="alert" className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-danger">Not valid JSON: {error}</p>
          <p className="text-sm text-muted">The config is unchanged.</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 tablet:flex">
        <ActionButton variant="secondary">Use this JSON</ActionButton>
        <ActionButton variant="secondary" disabled={!error}>
          Revert
        </ActionButton>
      </div>
      <p className="text-sm text-muted">
        Keys the form cannot show are edited here. The backend checks the whole config when you save.
      </p>
    </div>
  );
}

function Inspector({ p, ready }: { p?: Placed; ready: Ready }) {
  if (!p)
    return (
      <section aria-labelledby="inspector" className="flex flex-col gap-2">
        <GroupHeading id="inspector">Selected widget</GroupHeading>
        <p className="border-y-(length:--line) border-border py-3 text-muted">
          Select a widget on the panel or in the layers to move it, resize it and set it up.
        </p>
      </section>
    );
  const front = drawOrder(ready.placements).at(-1)?.id === p.id;
  const back = drawOrder(ready.placements)[0]?.id === p.id;
  const resizable = p.preview !== "unknown";
  const problems = ready.problems?.at[p.id];
  return (
    <section aria-labelledby="inspector" className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <GroupHeading id="inspector">Selected widget</GroupHeading>
        <p className="font-mono text-lg font-semibold leading-tight">{p.id}</p>
        <p className="font-mono text-sm text-muted">
          {p.widget.namespace}/{p.widget.name} {p.widget.version}
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Position and size, in LEDs</legend>
        <div className="grid grid-cols-4 gap-3">
          <NumberField label="X" value={p.x} />
          <NumberField label="Y" value={p.y} />
          <NumberField label="Width" value={p.width} readOnly={!resizable} />
          <NumberField label="Height" value={p.height} readOnly={!resizable} />
        </div>
        <p className="text-sm text-muted">Width 25 to 128, height 8 to 32 (the widget's sizes).</p>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Order</legend>
        <div className="grid grid-cols-2 gap-3">
          <ActionButton variant="secondary" disabled={front}>
            To front
          </ActionButton>
          <ActionButton variant="secondary" disabled={front}>
            Forward
          </ActionButton>
          <ActionButton variant="secondary" disabled={back}>
            Backward
          </ActionButton>
          <ActionButton variant="secondary" disabled={back}>
            To back
          </ActionButton>
        </div>
      </fieldset>
      <div className="flex flex-col">
        <DangerButton>Delete {p.id}</DangerButton>
      </div>
      <div className="flex flex-col gap-2">
        <GroupHeading>Config</GroupHeading>
        <div role="tablist" aria-label="Edit the config as" className="grid grid-cols-2 border-b-(length:--line) border-border">
          {(["form", "json"] as const).map((t) => {
            const on = ready.tab === t;
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={on}
                className={`min-h-tap cursor-pointer border-b-(length:--line-focus) px-4 font-semibold ${
                  on ? "border-accent text-text" : "border-transparent text-muted hover:text-text"
                }`}
              >
                {t === "form" ? "Form" : "JSON"}
              </button>
            );
          })}
        </div>
        <div role="tabpanel">
          {ready.tab === "form" ? (
            <ClockForm config={p.config} problems={problems} />
          ) : (
            <JsonEditor config={p.config} error={ready.jsonError} />
          )}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the screen */

function EditorReady({ v }: { v: Ready }) {
  const editing = v.view === "Draft";
  const otherPanel = v.panel.width !== v.board.panel.width || v.panel.height !== v.board.panel.height;
  const sel = editing ? v.placements.find((p) => p.id === v.selected) : undefined;
  const label = `${v.view === "Draft" ? "Draft" : "Applied screen"} of ${v.screen}, ${v.panel.width} by ${v.panel.height} LEDs, ${v.placements.length} widgets`;
  return (
    <WideColumn>
      <Head board={v.board} screens={v.screens} screen={v.screen} isNew={v.isNew} />
      <StatusBar status={v.status} isNew={v.isNew} />
      {v.message}
      <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-inspector)]">
        <div className="flex min-w-0 flex-col gap-3">
          <ViewControls view={v.view} look={v.look} appliedAt={v.board.applied} />
          {otherPanel && (
            <Message tone="warn" title="This screen is for another panel size" role="alert">
              <p>
                It is laid out for a <span className="tabular-nums">{`${v.panel.width} × ${v.panel.height}`}</span>{" "}
                panel; {v.board.name} is{" "}
                <span className="tabular-nums">{`${v.board.panel.width} × ${v.board.panel.height}`}</span>. Apply will be
                refused until they match. You are editing it at its own size.
              </p>
            </Message>
          )}
          <LedPanel
            panel={v.panel}
            placements={v.placements}
            look={v.look}
            selected={sel?.id}
            outlines={editing}
            label={label}
          />
          <PanelCaption panel={v.panel} editing={editing} />
          {editing ? (
            <AddControl open={v.addOpen} count={v.placements.length} />
          ) : (
            <AddControl count={v.placements.length} disabled="Switch to Draft to add widgets." />
          )}
        </div>
        <div className="grid content-start gap-8 tablet:grid-cols-[var(--size-side)_minmax(0,1fr)] desktop:grid-cols-1">
          <Layers placements={v.placements} selected={sel?.id} readOnly={!editing} problems={v.problems?.at} />
          {editing ? (
            <Inspector p={sel} ready={v} />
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
  );
}

function EditorLoading({ board }: { board: Board }) {
  return (
    <WideColumn>
      <Head board={board} screens={[]} />
      <div aria-hidden="true" className="h-[86px] rounded-md border-(length:--line) border-border bg-surface tablet:h-[78px]" />
      <div aria-busy="true" className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-inspector)]">
        <div className="flex min-w-0 flex-col gap-3">
          <div aria-hidden="true" className="h-tap w-[200px] rounded-sm bg-raised" />
          <LedPanel panel={board.panel} placements={[]} look="led" outlines={false} lit={false} label="Panel, loading" />
          <p className="text-sm text-muted">Loading the screen and its widgets…</p>
        </div>
        <div aria-hidden="true" className="flex flex-col gap-3">
          <div className="h-6 w-[96px] rounded-sm bg-raised" />
          <div className="h-12 rounded-sm bg-raised" />
          <div className="h-12 rounded-sm bg-raised" />
        </div>
      </div>
    </WideColumn>
  );
}

function EditorView({ view }: { view: ViewState }) {
  if (view.state === "ready") return <EditorReady v={view} />;
  if (view.state === "loading") return <EditorLoading board={view.board} />;
  if (view.state === "not-found")
    return (
      <WideColumn>
        <div className="flex max-w-reading flex-col gap-8">
          <PageHeading
            eyebrow="Not found"
            title="There is no such board or screen"
            lead="This backend does not know the board or the screen this address names. It may have been deleted, or the link may be incomplete."
          />
          <div className="flex flex-col tablet:flex-row">
            <a
              href="/boards"
              className="inline-flex min-h-tap items-center justify-center rounded-sm border-(length:--line) border-transparent bg-accent px-6 font-semibold leading-tight text-on-accent no-underline hover:bg-accent-hover"
            >
              All boards
            </a>
          </div>
        </div>
      </WideColumn>
    );
  return (
    <WideColumn>
      <div
        role="alert"
        className="flex max-w-reading flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
      >
        <div className="flex flex-col gap-2">
          <h1 className="text-sm font-semibold tracking-wide text-danger uppercase">Backend unreachable</h1>
          <p className="text-lg font-bold leading-tight">The editor could not be loaded</p>
        </div>
        <p>
          The app could not reach the backend, so it cannot show this board's screen. Check that the backend is running,
          then load again.
        </p>
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted">What the app was told</p>
          <p className="rounded-sm border-(length:--line) border-border bg-bg p-3 font-mono text-sm wrap-anywhere">
            {view.message}
          </p>
        </div>
        <div className="flex flex-col tablet:flex-row">
          <Button variant="primary">Load again</Button>
        </div>
      </div>
    </WideColumn>
  );
}

const render = (view: ViewState) => (
  <Screen>
    <EditorView view={view} />
  </Screen>
);

const EDITING: Ready = {
  state: "ready",
  board: KITCHEN,
  screens: ["Evening", "Morning"],
  screen: "Morning",
  status: "Unsaved changes",
  panel: PANEL,
  placements: TWO_CLOCKS,
  selected: "clock-2",
  view: "Draft",
  look: "led",
  tab: "form",
};

/** `editing`: two overlapping clocks, clock-2 in front and selected (outline, handle, form), `Unsaved changes`. */
export const Default = () => render(EDITING);

/** `loading`: the board is known; the panel's place is held at its size, unlit. */
export const Loading = () => render({ state: "loading", board: KITCHEN });

/** `empty`: a board with no screen: the new draft `Screen 1`, no placements, the add control open with its prompt. */
export const Empty = () =>
  render({
    ...EDITING,
    board: { ...KITCHEN, applied: null },
    screens: [],
    screen: "Screen 1",
    isNew: true,
    placements: [],
    selected: undefined,
    addOpen: true,
  });

/** `raw`: `editing` with the look toggle on raw pixels. */
export const Raw = () => render({ ...EDITING, look: "raw" });

/** `json`: the JSON tab, the text not parsing, its error with its position; the config unchanged. */
export const Json = () =>
  render({
    ...EDITING,
    tab: "json",
    jsonError: "expected ',' or '}' after a property value at line 3, column 3.",
  });

/** `problems`: a save answered `invalid`: one problem at clock-2 (its layer row and its config), one in the list. */
export const Problems = () =>
  render({
    ...EDITING,
    placements: TWO_CLOCKS.map((p) => (p.id === "clock-2" ? { ...p, config: { show_seconds: true, colour: "red" } } : p)),
    problems: {
      at: { "clock-2": [{ key: "colour", message: "additional properties are not allowed" }] },
      rest: [{ pointer: "/name", message: "must be 1 to 64 characters, none a control character" }],
    },
    message: (
      <Message tone="danger" title="Not saved: 2 problems" role="alert">
        <p>The problem at a widget is shown at its layer and in its config. Your draft is kept. The other:</p>
        <ul className="flex flex-col gap-1">
          <li className="text-sm">
            <span className="font-semibold">Screen name</span>{" "}
            <span className="font-mono text-muted">(/name)</span>: must be 1 to 64 characters, none a control character.
          </li>
        </ul>
      </Message>
    ),
  });

/** `stale`: a save answered `stale`: the screen changed elsewhere; the draft kept; the action that discards it. */
export const Stale = () =>
  render({
    ...EDITING,
    message: (
      <Message tone="warn" title="This screen was changed elsewhere" role="alert">
        <p>
          It was saved from another tab or browser after you opened it, so your changes were not saved. Your draft is
          kept. Loading the saved screen shows that version and discards your draft (you are asked first).
        </p>
        <div className="flex flex-col pt-1 tablet:flex-row">
          <ActionButton variant="secondary">Load the saved screen</ActionButton>
        </div>
      </Message>
    ),
  });

/** `applied`: `Applied`; the switch on Applied (read-only, no outlines); the message that the board was sent it. */
export const Applied = () =>
  render({
    ...EDITING,
    status: "Applied",
    view: "Applied",
    message: (
      <Message tone="ok" title="Sent to the board">
        <p>kitchen was sent this screen at 09:14 on 12 Dec 2026.</p>
      </Message>
    ),
  });

/** `offline-applied`: applied while the board is offline: it receives the screen when it connects. */
export const OfflineApplied = () =>
  render({
    ...EDITING,
    board: { ...KITCHEN, connected: false },
    status: "Applied",
    message: (
      <Message tone="info" title="Applied; the board is offline">
        <p>kitchen is not connected. It will receive this screen when it next connects.</p>
      </Message>
    ),
  });

/** `missing`: a clock version this app has no module for, and a widget not in the catalogue: hatched, `no preview`. */
export const Missing = () =>
  render({
    ...EDITING,
    status: "Saved, not applied",
    placements: [
      TWO_CLOCKS[0],
      { ...TWO_CLOCKS[1], widget: { ...CLOCK, version: "0.2.0" }, preview: "missing" },
      {
        id: "ticker-1",
        widget: { namespace: "acme", name: "ticker", version: "1.0.0" },
        x: 0,
        y: 48,
        width: 40,
        height: 16,
        z: 2,
        config: {},
        preview: "unknown",
      },
    ],
    selected: "clock-2",
  });

/** `other-panel`: the screen is for 64 × 32, the board is 128 × 64 (AC-7). */
export const OtherPanel = () =>
  render({
    ...EDITING,
    status: "Saved, not applied",
    panel: { width: 64, height: 32 },
    placements: [{ ...TWO_CLOCKS[0] }],
    selected: "clock-1",
  });

/** `not-found`: an unknown board or screen, with the link to `boards`. */
export const NotFound = () => render({ state: "not-found" });

/** `failed`: the backend unreachable, the error's message, the control that loads again. */
export const Failed = () =>
  render({ state: "failed", message: "unreachable: Failed to fetch (GET /api/v0/boards/9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40)" });
