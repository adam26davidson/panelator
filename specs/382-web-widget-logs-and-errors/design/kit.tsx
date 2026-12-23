// Shared pieces of spec 382's design stories. Not a story file.
//
// The editor is drawn again (ADR 0037) as spec 379's design kit draws it (itself spec 230's editor with the lines of
// specs 249 and 378): the frame, the stills, the fixtures and the image field come from that kit by import. Its
// `Editor`, panel, status bar, view controls and layers take no part for what this spec adds, so those regions are
// copied here and changed: the summary, the marks on the row and on the outline, `Apply` at the status `Applied`, and
// the log panel. The classes are the app's Tailwind utilities; design.css adds the one size of this design.
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import clockTick0 from "../../../sdk/conformance/golden/clock-default/tick-0.png";
import { Button, Connection, Dot, GroupHeading, Segmented, SettingsLink, WideColumn } from "../../../web/src/shared/ui/index.ts";
import {
  AURORA_GIF,
  CLOCK,
  CLOCK_1,
  IMAGE,
  PANEL,
  Pixels,
  type Placed,
  Screen,
  SUNRISE_PNG,
} from "../../379-web-assets-and-pickers/design/kit.tsx";
import "./design.css";

export { CLOCK_1, Screen };

/* ------------------------------------------------------------------ fixtures */

/** image-1 shows the gif `aurora`: the widget the stories select, and the one the board stopped. */
export const IMAGE_1: Placed = { id: "image-1", widget: IMAGE, x: 64, y: 0, width: 64, height: 32, z: 1, draw: { kind: "art", art: AURORA_GIF.art } };
export const CLOCK_2: Placed = { id: "clock-2", widget: CLOCK, x: 0, y: 32, width: 64, height: 32, z: 2, draw: { kind: "clock" } };
export const IMAGE_2: Placed = { id: "image-2", widget: IMAGE, x: 64, y: 32, width: 64, height: 32, z: 3, draw: { kind: "art", art: SUNRISE_PNG.art } };

/** The board's firmware version, which the copy for `missing` names. */
export const FIRMWARE = "0.4.1";

/* ------------------------------------------------------------------ the errors' copy (AC-11): one module for both pages */

/** An error as the stories hold it: spec 348's `WidgetErrorReport` with `reported_at` already in the browser's locale. */
export interface Stopped {
  placement: string;
  error: string;
  detail: string;
  reported: string;
}

/** What happened and what the owner can do, in flow.md's final words. An unknown `error` has no remedy. */
export function errorCopy(error: string, firmware: string | undefined): { fact: ReactNode; remedy: string | null } {
  switch (error) {
    case "overruns":
      return {
        fact: "This widget kept taking longer than the board allows for one update, so the board stopped it. Its layer is blank; the other widgets keep running.",
        remedy: "Apply the screen again to start it again. If the board stops it again, give it lighter settings or remove it.",
      };
    case "trap":
      return {
        fact: "This widget's code failed, so the board stopped it.",
        remedy: "Apply the screen again to start it again. If it fails again, remove it: the fault is in the widget, not in your layout.",
      };
    case "load":
      return {
        fact: "The board could not load or start this widget.",
        remedy: "Apply the screen again to try again. If it fails again, remove it.",
      };
    case "missing":
      return {
        fact: firmware ? (
          <>
            The board's firmware, version <span className="font-mono tabular-nums">{firmware}</span>, does not hold this
            widget at this version.
          </>
        ) : (
          "The board's firmware does not hold this widget at this version."
        ),
        remedy: "Remove the widget, or update the board's firmware. Applying again does not help until then.",
      };
    default:
      return {
        fact: (
          <>
            The board stopped this widget. The board's own word for why:{" "}
            <span className="font-mono wrap-anywhere">{error}</span>
          </>
        ),
        remedy: null,
      };
  }
}

/** The lines every error shows after its fact and remedy: the board's own word, when there is one, and the time. */
function ErrorFoot({ e }: { e: Stopped }) {
  return (
    <>
      {e.detail !== "" && (
        <p className="text-sm text-muted">
          The board's own word: <span className="font-mono text-text wrap-anywhere">{e.detail}</span>
        </p>
      )}
      <p className="text-sm text-muted tabular-nums">Reported {e.reported}</p>
    </>
  );
}

/** The mark of AC-12 and AC-14: the kit's danger `Dot` before words that say it without the colour. */
export function StoppedMark({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 font-sans text-sm font-semibold text-text">
      <Dot look="danger" />
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ the summary (AC-10) */

/**
 * The summary: one labelled region in the box of the kit's `Message`, danger tone (the 4px bar, the bordered
 * surface). It is not the `Message` component, whose root is always a live region (`status` or `alert`): the summary
 * must not speak again on every stream, so it is a `section` named by its heading, with no dismissal. One error is a
 * reading-width column; two or more are two columns from 1200px.
 */
function Summary({ errors, applied, shown, firmware }: { errors: Stopped[]; applied: Placed[]; shown: (id: string) => boolean; firmware: string }) {
  const many = errors.length > 1;
  return (
    <section
      aria-labelledby="stopped-heading"
      className="relative flex flex-col gap-3 overflow-hidden rounded-md border-(length:--line) border-border bg-surface py-3 pr-4 pl-6"
    >
      <span aria-hidden="true" className="absolute inset-y-[0px] left-[0px] w-1 bg-danger" />
      <h2 id="stopped-heading" className="flex items-center gap-2 font-semibold leading-tight">
        <Dot look="danger" />
        The board stopped {errors.length === 1 ? "1 widget" : `${errors.length} widgets`}
      </h2>
      <ul className={`m-[0px] flex list-none flex-col gap-4 p-[0px] ${many ? "desktop:grid desktop:grid-cols-2 desktop:gap-x-8" : ""}`}>
        {errors.map((e) => {
          const on = applied.find((p) => p.id === e.placement);
          const copy = errorCopy(e.error, firmware);
          return (
            <li key={e.placement} className={`flex flex-col gap-1 ${many ? "border-t-(length:--line) border-border pt-3" : "max-w-reading"}`}>
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-mono font-semibold wrap-anywhere">{e.placement}</span>
                {on && (
                  <span className="font-mono text-sm text-muted">
                    {on.widget.name} {on.widget.version}
                  </span>
                )}
              </p>
              <p>{copy.fact}</p>
              {copy.remedy && <p>{copy.remedy}</p>}
              {!shown(e.placement) && <p>This placement is on the board and not in this draft.</p>}
              <ErrorFoot e={e} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ the panel's still, with the mark on a stopped placement */

const drawOrder = (placements: Placed[]): Placed[] =>
  placements
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.z - b.p.z || a.i - b.i)
    .map((e) => e.p);

// The clock's default config at 64 × 32 draws its ground at x 0, y 3, 64 × 26 (spec 216's design).
const GROUND = { x: 0, y: 3, width: 64, height: 26 };

function FrameLayer({ placements, scale }: { placements: Placed[]; scale: number }) {
  return (
    <>
      {drawOrder(placements).map((p) => {
        const d = p.draw;
        if (d.kind === "clock")
          return (
            <div
              key={p.id}
              className="absolute overflow-hidden"
              style={{ left: (p.x + GROUND.x) * scale, top: (p.y + GROUND.y) * scale, width: GROUND.width * scale, height: GROUND.height * scale }}
            >
              <img
                src={clockTick0}
                alt=""
                width={64}
                height={32}
                className="block max-w-none [image-rendering:pixelated]"
                style={{ width: 64 * scale, height: 32 * scale, marginLeft: -GROUND.x * scale, marginTop: -GROUND.y * scale }}
              />
            </div>
          );
        if (d.kind !== "art") return null;
        const box = { left: p.x * scale, top: p.y * scale, width: p.width * scale, height: p.height * scale };
        return (
          <div key={p.id} className="absolute overflow-hidden" style={box}>
            <Pixels art={d.art} style={{ width: box.width, height: box.height }} />
          </div>
        );
      })}
    </>
  );
}

const DISCS: CSSProperties = {
  maskImage:
    "radial-gradient(circle at center, #000 calc(var(--led) * 0.375 - 0.5px), transparent calc(var(--led) * 0.375 + 0.5px))",
  maskSize: "var(--led) var(--led)",
  maskRepeat: "repeat",
};

/**
 * The panel view as spec 379's kit draws it, with AC-12's mark. A stopped placement's outline is solid and in the
 * danger colour (the selected one keeps the selection's colour and handle), and carries a chip in the look of spec
 * 379's note chip, `stopped` after a danger dot, at the outline's top left corner so that it covers as little of the
 * drawing as it can. With `outlines` false (the `Applied` view, spec 230 AC-14 as amended) only the stopped
 * placements are outlined. The panel's accessible name ends with the stopped placements' ids (`label`).
 */
function LedPanel({ placements, selected, outlines, stopped, label }: { placements: Placed[]; selected?: string; outlines: boolean; stopped: string[]; label: string }) {
  const well = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = well.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const room = el.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight) - 2;
      setScale(Math.max(1, Math.floor(room / PANEL.width)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const led = scale >= 3;
  const size = { width: PANEL.width * scale, height: PANEL.height * scale, "--led": `${scale}px` } as CSSProperties;
  const order = drawOrder(placements);
  const sel = placements.find((p) => p.id === selected);
  const box = (p: Placed) => ({ left: p.x * scale, top: p.y * scale, width: p.width * scale, height: p.height * scale });
  const isStopped = (p: Placed) => stopped.includes(p.id);
  return (
    <div
      ref={well}
      className="-mx-4 overflow-x-auto border-y-(length:--line) border-border bg-surface py-3 tablet:mx-[0px] tablet:rounded-md tablet:border-(length:--line) tablet:p-4"
    >
      <div className="mx-auto w-fit border-(length:--line) border-border-strong bg-panel-off">
        <div role="img" aria-label={label} tabIndex={outlines ? 0 : undefined} className="relative isolate" style={size}>
          <div className="absolute inset-[0px] overflow-hidden" style={led ? DISCS : undefined}>
            <FrameLayer placements={placements} scale={scale} />
          </div>
          {led && (
            <div aria-hidden="true" className="led-glow absolute inset-[0px] overflow-hidden">
              <FrameLayer placements={placements} scale={scale} />
            </div>
          )}
          {order
            .filter((p) => p.id !== selected && (outlines || isStopped(p)))
            .map((p) => (
              <div
                key={p.id}
                aria-hidden="true"
                className={`pointer-events-none absolute shadow-[0_0_0_1px_var(--color-panel-off)] ${
                  isStopped(p) ? "border-(length:--line-focus) border-danger" : "border-(length:--line) border-dashed border-placement"
                }`}
                style={box(p)}
              />
            ))}
          {outlines && sel && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute border-(length:--line-focus) border-select shadow-[0_0_0_1px_var(--color-panel-off),inset_0_0_0_1px_var(--color-panel-off)]"
              style={box(sel)}
            >
              <span className="absolute right-[-9px] bottom-[-9px] size-[14px] border-(length:--line) border-panel-off bg-select" />
            </div>
          )}
          {order.filter(isStopped).map((p) => (
            <div key={`stopped-${p.id}`} aria-hidden="true" className="pointer-events-none absolute" style={box(p)}>
              <span className="absolute top-1 left-1 inline-flex items-center gap-2 rounded-sm bg-surface px-2 text-sm font-semibold whitespace-nowrap text-text">
                <Dot look="danger" />
                stopped
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the editor's regions (as landed, with what changes) */

function Head({ connected }: { connected: boolean }) {
  return (
    <div className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between tablet:gap-6">
      <div className="flex min-w-[0px] flex-col gap-2">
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
          <Connection connected={connected} />
          <SettingsLink id="b1" name="kitchen" />
        </p>
        <h1 tabIndex={-1} className="text-xl font-bold leading-tight tablet:text-2xl">
          Morning
        </h1>
      </div>
      <label className="flex flex-col gap-1 tablet:w-[240px]">
        <span className="text-sm text-muted">Screen</span>
        <select defaultValue="Morning" className="min-h-tap rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text">
          <option>Evening</option>
          <option>Morning</option>
        </select>
      </label>
    </div>
  );
}

export type Status = "Unsaved changes" | "Saved, not applied" | "Applied";
const SENTENCE: Record<Status, string> = {
  "Unsaved changes": "Only this tab has these changes. Save keeps them; Apply also sends them to the board.",
  "Saved, not applied": "Saved. The board still shows the screen last applied.",
  Applied: "The board shows this screen.",
};
const DOT = { "Unsaved changes": "warn", "Saved, not applied": "ring", Applied: "ok" } as const;

/**
 * The status bar. AC-13: at `Applied`, `Apply` is enabled while the board reports a stopped widget, and the sentence
 * under the status says why; with no error the bar is spec 230's (`Apply` disabled at `Applied`).
 */
function StatusBar({ status, stopped }: { status: Status; stopped: number }) {
  const again = status === "Applied" && stopped > 0;
  return (
    <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-3 tablet:flex-row tablet:items-center tablet:gap-6 tablet:p-4">
      <div className="flex min-w-[0px] flex-1 flex-col gap-1">
        <p role="status" className="flex items-center gap-2 font-semibold">
          <Dot look={DOT[status]} />
          {status}
        </p>
        <p className="text-sm text-muted">
          {again
            ? `The board has this screen and stopped ${stopped === 1 ? "1 widget" : `${stopped} widgets`}. Apply sends the screen again.`
            : SENTENCE[status]}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 tablet:flex tablet:flex-none">
        <Button variant="secondary" disabled={status !== "Unsaved changes"}>
          Save
        </Button>
        <Button variant="primary" disabled={status === "Applied" && !again}>
          Apply
        </Button>
      </div>
    </div>
  );
}

function ViewControls({ view }: { view: "Draft" | "Applied" }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-3 tablet:grid tablet:grid-cols-[auto_minmax(0,1fr)_auto] tablet:items-center tablet:gap-x-6 tablet:gap-y-2">
        <Segmented label="Show on the panel" options={["Draft", "Applied"] as const} value={view} />
        <p className="min-w-[0px] text-sm text-muted">
          Board timezone: <span className="font-mono font-semibold text-text">Europe/Berlin</span>
        </p>
        <div className="tablet:col-start-3 tablet:row-start-1">
          <Segmented label="Look" options={["LED look", "Raw pixels"] as const} value="LED look" />
        </div>
        <p className="text-sm text-muted tablet:col-span-3">
          The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still
          runs here.
        </p>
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

/** The layers list. AC-12: a stopped placement's row carries `Stopped by the board` after its id, in both views. */
function Layers({ placements, selected, readOnly, stopped }: { placements: Placed[]; selected?: string; readOnly: boolean; stopped: string[] }) {
  return (
    <section aria-labelledby="layers" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <GroupHeading id="layers">Layers</GroupHeading>
        <p className="text-sm text-muted">Front first</p>
      </div>
      <ul
        role={readOnly ? undefined : "listbox"}
        aria-label="Layers, front first"
        className="m-[0px] flex list-none flex-col border-t-(length:--line) border-border p-[0px]"
      >
        {drawOrder(placements)
          .reverse()
          .map((p) => {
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
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono font-semibold">
                  {p.id}
                  {stopped.includes(p.id) && <StoppedMark>Stopped by the board</StoppedMark>}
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
    </section>
  );
}

function Inspector({ p, view, children }: { p?: Placed; view: "Draft" | "Applied"; children: ReactNode }) {
  if (!p)
    return (
      <section aria-labelledby="inspector" className="flex flex-col gap-2">
        <GroupHeading id="inspector">Selected widget</GroupHeading>
        <p className="border-y-(length:--line) border-border py-3 text-muted">
          {view === "Applied"
            ? "The applied screen is read-only. Switch to Draft to select and edit a widget."
            : "Select a widget on the panel or in the layers to move it, resize it and set it up."}
        </p>
      </section>
    );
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
          {(
            [
              ["X", p.x],
              ["Y", p.y],
              ["Width", p.width],
              ["Height", p.height],
            ] as const
          ).map(([label, value]) => (
            <label key={label} className="flex min-w-[0px] flex-col gap-1">
              <span className="text-sm text-muted">{label}</span>
              <input
                type="number"
                defaultValue={value}
                className="min-h-tap w-full min-w-[0px] rounded-sm border-(length:--line) border-border-strong bg-bg px-3 font-mono text-base text-text tabular-nums"
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-2">
        <GroupHeading>Config</GroupHeading>
        <div role="tablist" aria-label="Config editor" className="flex">
          {["Form", "JSON"].map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === "Form"}
              className={`min-h-tap flex-1 cursor-pointer border-b-(length:--line-focus) font-semibold ${
                t === "Form" ? "border-accent text-text" : "border-border text-muted"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="flex flex-col">
          {children}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the log panel (AC-6 to AC-9) */

export type Level = "debug" | "info" | "warn" | "error";

/** What a source's list holds, oldest first: a line, the preview's restart entry, or the row that names a day. */
export type Entry =
  | { kind: "line"; level: Level; time: string; text: string; /** The story scrolls a list that is away from its end to this line. */ show?: boolean }
  | { kind: "restart"; time: string }
  | { kind: "day"; date: string };

/** The `Board` source for the selected placement: AC-8's cases in their order. */
export type BoardSource =
  /** 1: nothing read yet and nothing failed. */
  | { kind: "reading" }
  /** 2: nothing read and a read failed; `failure` is the API's code and message. */
  | { kind: "unread"; failure: string }
  /** 3: the placement is not on the board. */
  | { kind: "not-on-board" }
  /** 4: the lines since the screen was applied, with the sentences and the error that go with them. */
  | { kind: "lines"; entries: Entry[]; offline?: boolean; polled?: boolean; failure?: string; error?: Stopped };

const LEVEL: Record<Level, string> = {
  debug: "text-muted",
  info: "text-text",
  warn: "font-semibold text-warn",
  error: "font-semibold text-danger",
};

/** A row that is not a line: the preview's restart, or a day. A rule on each side, the words in the muted colour. */
function Rule({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 font-sans text-muted">
      <span aria-hidden="true" className="flex-1 border-t-(length:--line) border-border" />
      <span className="tabular-nums">{children}</span>
      <span aria-hidden="true" className="flex-1 border-t-(length:--line) border-border" />
    </li>
  );
}

/**
 * A source's list (AC-7): at most `--size-log` tall, scrolling on its own, focusable so that the arrow keys scroll
 * it, named, and not a live region. A line is one paragraph in the monospaced face: the time, the level as its word
 * in a five-character column, then the text, which wraps anywhere at the list's width, the next rows starting at the
 * list's edge. `at` is where the story leaves the list: at its end, as it stays while lines arrive, or scrolled away.
 */
function Lines({ name, entries, at }: { name: string; entries: Entry[]; at: "end" | "away" }) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const end = el.scrollHeight - el.clientHeight;
    const show = el.querySelector<HTMLElement>("[data-show]");
    el.scrollTop = at === "end" ? end : show ? Math.max(0, show.offsetTop - 56) : Math.round(end * 0.4);
  }, [at]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable area must be reachable from the keyboard (AC-7)
    <div
      ref={list}
      role="group"
      aria-label={name}
      tabIndex={0}
      className="relative max-h-log overflow-x-hidden overflow-y-auto rounded-sm border-(length:--line) border-border bg-bg px-3 py-2"
    >
      <ol className="m-[0px] flex list-none flex-col gap-1 p-[0px] font-mono text-sm">
        {entries.map((e, i) => {
          const key = `${i}`;
          if (e.kind === "day") return <Rule key={key}>{e.date}</Rule>;
          if (e.kind === "restart") return <Rule key={key}>Preview started again, {e.time}</Rule>;
          return (
            <li key={key} data-show={e.show ? "" : undefined} className="whitespace-pre-wrap wrap-anywhere">
              <time className="mr-2 text-muted tabular-nums">{e.time}</time>
              <span className={`mr-2 inline-block w-[5ch] ${LEVEL[e.level]}`}>{e.level}</span>
              {e.text}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A source's head: its name on a 44px row, with `Newest line` at the row's end while the reader is scrolled away. */
function SourceHead({ id, name, away }: { id: string; name: string; away: boolean }) {
  return (
    <div className="flex min-h-tap items-center justify-between gap-3">
      <h3 id={id} className="font-semibold">
        {name}
      </h3>
      {away && (
        <Button variant="secondary">
          <span>
            <span aria-hidden="true">↓</span> Newest line<span className="sr-only"> of {name}</span>
          </span>
        </Button>
      )}
    </div>
  );
}

/** A sentence that stands for a list, or beside one. */
const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>;

/** AC-8 case 2's sentence: the failure's code and message as the API gave them, and that the app tries again. */
function Unread({ failure }: { failure: string }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="flex gap-2 font-semibold">
        <span className="flex h-[1lh] flex-none items-center">
          <Dot look="warn" />
        </span>
        The board's lines could not be read.
      </p>
      <p className="font-mono wrap-anywhere">{failure}</p>
      <p className="text-muted">The app tries again every 15 seconds.</p>
    </div>
  );
}

function PreviewSource({ placement, entries, away }: { placement: string; entries: Entry[]; away: boolean }) {
  return (
    <section aria-labelledby="log-preview" className="flex min-w-[0px] flex-col gap-2">
      <SourceHead id="log-preview" name="Preview" away={away} />
      <Note>What the widget wrote in this page's preview.</Note>
      {entries.length === 0 ? (
        <Note>This widget has written no line in the preview.</Note>
      ) : (
        <Lines name={`Preview lines of ${placement}`} entries={entries} at={away ? "away" : "end"} />
      )}
    </section>
  );
}

function BoardSourceView({ placement, source, away }: { placement: string; source: BoardSource; away: boolean }) {
  return (
    <section aria-labelledby="log-board" className="flex min-w-[0px] flex-col gap-2">
      <SourceHead id="log-board" name="Board" away={away && source.kind === "lines"} />
      {source.kind === "reading" && <Note>Reading the board's lines…</Note>}
      {source.kind === "unread" && <Unread failure={source.failure} />}
      {source.kind === "not-on-board" && (
        <p className="text-sm">This widget is not on the board yet. Apply the screen to put it there.</p>
      )}
      {source.kind === "lines" && (
        <>
          {source.error && (
            <div className="flex flex-col gap-1 rounded-sm border-(length:--line) border-danger p-3 text-sm">
              <p className="flex items-center gap-2 font-semibold">
                <Dot look="danger" />
                The board stopped this widget
              </p>
              <p>{errorCopy(source.error.error, FIRMWARE).fact}</p>
              {errorCopy(source.error.error, FIRMWARE).remedy && <p>{errorCopy(source.error.error, FIRMWARE).remedy}</p>}
              <ErrorFoot e={source.error} />
            </div>
          )}
          {source.failure && <Unread failure={source.failure} />}
          <Note>
            {source.offline
              ? source.polled
                ? "The board is offline. These lines were received before. The lines are checked every 15 seconds."
                : "The board is offline. These lines were received before."
              : source.polled
                ? "What the board sent since the screen was applied. The lines are checked every 15 seconds."
                : "What the board sent since the screen was applied. New lines appear as they arrive."}
          </Note>
          {source.entries.length === 0 ? (
            <Note>This widget has written no line since the screen was applied.</Note>
          ) : (
            <Lines name={`Board lines of ${placement}`} entries={source.entries} at={away ? "away" : "end"} />
          )}
        </>
      )}
    </section>
  );
}

export interface Log {
  preview: Entry[];
  board: BoardSource;
  /** Both lists are scrolled away from their ends, so each shows `Newest line`. */
  away?: boolean;
}

/**
 * The log panel: a region named `Log`, after the inspector in the reading order. With a selected placement in
 * `Draft`: the placement's id, then the two sources, `Preview` before `Board`, stacked below 720px and side by side
 * in two equal columns from 720px. Otherwise one sentence.
 */
function LogPanel({ placement, log, className }: { placement?: string; log?: Log; className: string }) {
  return (
    <section aria-labelledby="log-heading" className={`flex min-w-[0px] flex-col gap-3 ${className}`}>
      <div className="flex flex-col gap-1">
        <GroupHeading id="log-heading">Log</GroupHeading>
        {placement && log && <p className="font-mono text-lg font-semibold leading-tight wrap-anywhere">{placement}</p>}
      </div>
      {placement && log ? (
        <div className="grid gap-6 tablet:grid-cols-2">
          <PreviewSource placement={placement} entries={log.preview} away={log.away === true} />
          <BoardSourceView placement={placement} source={log.board} away={log.away === true} />
        </div>
      ) : (
        <p className="border-y-(length:--line) border-border py-3 text-muted">Select a widget in Draft to see its log.</p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ the screen */

/**
 * The editor. `placements` is what the panel and the layers show (the draft's in `Draft`, the applied screen's in
 * `Applied`), `applied` the applied screen's placements (the default: the same). Reading order: head, status bar,
 * the summary, the view controls and the panel, the layers, the inspector, the log panel. From 1200px the log panel
 * stands under the panel's column, beside the layers and the inspector; the DOM order is unchanged.
 */
export function Editor({
  view = "Draft",
  placements,
  applied = placements,
  selected,
  form,
  status = "Applied",
  connected = true,
  errors = [],
  log,
}: {
  view?: "Draft" | "Applied";
  placements: Placed[];
  applied?: Placed[];
  selected?: string;
  form?: ReactNode;
  status?: Status;
  connected?: boolean;
  errors?: Stopped[];
  log?: Log;
}) {
  const editing = view === "Draft";
  const sel = editing ? placements.find((p) => p.id === selected) : undefined;
  const n = placements.length;
  // AC-12: shown in `Applied` when the screen has the id; in `Draft` when the draft has it and it is on the board.
  const same = (a: Placed, b: Placed) => a.widget.namespace === b.widget.namespace && a.widget.name === b.widget.name && a.widget.version === b.widget.version;
  const shown = (id: string) => {
    const p = placements.find((x) => x.id === id);
    return p !== undefined && (!editing || applied.some((a) => a.id === id && same(a, p)));
  };
  const stopped = errors.map((e) => e.placement).filter(shown);
  const label =
    `${editing ? "Draft" : "Applied screen"} of Morning, ${PANEL.width} by ${PANEL.height} LEDs, ${n} widgets` +
    (stopped.length > 0 ? `, stopped by the board: ${stopped.join(", ")}` : "");
  return (
    <Screen>
      <WideColumn>
        <Head connected={connected} />
        <StatusBar status={status} stopped={errors.length} />
        {errors.length > 0 && <Summary errors={errors} applied={applied} shown={shown} firmware={FIRMWARE} />}
        {/* AC-10: the editor's polite live region says `The board stopped <id>.` once for an error the page had not shown. */}
        <p role="status" className="sr-only" />
        <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-inspector)] desktop:grid-rows-[auto_1fr]">
          <div className="flex min-w-[0px] flex-col gap-3 desktop:col-start-1 desktop:row-start-1">
            <ViewControls view={view} />
            <LedPanel placements={placements} selected={sel?.id} outlines={editing} stopped={stopped} label={label} />
            <p className="text-sm text-muted">
              <span className="tabular-nums">
                {PANEL.width} × {PANEL.height} LEDs.
              </span>
              {editing &&
                " Drag a widget to move it, drag its corner handle to resize. On the panel: arrow keys move by 1 LED, Shift + arrow by 8; Alt + arrow resizes."}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" aria-expanded={false} disabled={!editing}>
                + Add widget
              </Button>
              <p className="text-sm text-muted">{editing ? `${n} of 16 widgets` : "Switch to Draft to add widgets."}</p>
            </div>
          </div>
          <div className="grid min-w-[0px] content-start gap-8 tablet:grid-cols-[var(--size-side)_minmax(0,1fr)] desktop:col-start-2 desktop:row-span-2 desktop:row-start-1 desktop:grid-cols-1">
            <Layers placements={placements} selected={sel?.id} readOnly={!editing} stopped={stopped} />
            <Inspector p={sel} view={view}>
              {form}
            </Inspector>
          </div>
          <LogPanel placement={sel?.id} log={log} className="desktop:col-start-1 desktop:row-start-2" />
        </div>
      </WideColumn>
    </Screen>
  );
}
