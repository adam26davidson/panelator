import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { AppliedScreen, BoardReports, WidgetErrorReport, WidgetLogLine } from "@/shared/api";
import { Button, Dot, GroupHeading } from "@/shared/ui";
import { type PreviewEntry, usePreviewEntries } from "../model/previewLog";
import { ErrorBody } from "./StoppedSummary";

type Level = WidgetLogLine["level"];

/** Each character from U+0000 to U+001F, and U+007F, drawn as a space (AC-7). The text is rendered as text only. */
function cleanText(text: string): string {
  return Array.from(text, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f ? " " : ch;
  }).join("");
}

/** What a list holds, oldest first. */
type Row =
  | { kind: "line"; level: Level; at: number; text: string }
  | { kind: "restart"; at: number }
  | { kind: "day"; at: number };

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { timeStyle: "medium" });
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** Adds the day rows: before the first entry when it is not of today, and wherever the day changes. */
function withDays(entries: Exclude<Row, { kind: "day" }>[]): Row[] {
  const out: Row[] = [];
  let before: number | undefined;
  for (const e of entries) {
    if (before === undefined ? !sameDay(e.at, Date.now()) : !sameDay(e.at, before)) out.push({ kind: "day", at: e.at });
    out.push(e);
    before = e.at;
  }
  return out;
}

/** Keys that follow a row's content, so that a row keeps its element when older rows drop off the top (AC-7). */
function keysOf(rows: Row[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${r.kind}:${r.at}:${r.kind === "line" ? `${r.level}:${r.text}` : ""}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

/** Changes with every entry that arrives, also when the list is full and its length stays. */
function signatureOf(keys: string[]): string {
  return `${keys.length}|${keys[0] ?? ""}|${keys[keys.length - 1] ?? ""}`;
}

const LEVEL: Record<Level, string> = {
  debug: "text-muted",
  info: "text-text",
  warn: "font-semibold text-warn",
  error: "font-semibold text-danger",
};

/** Keeps a list at its end while it is there, and otherwise where the reader left it (AC-7). */
function useFollowEnd(signature: string) {
  const list = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) {
      stuck.current = true;
      setAway(false);
      return;
    }
    if (stuck.current) el.scrollTop = el.scrollHeight;
    else setAway(true);
  }, [signature]);
  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
    stuck.current = atEnd;
    setAway(!atEnd);
  };
  const toEnd = () => {
    const el = list.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stuck.current = true;
    setAway(false);
    el.focus();
  };
  return { list, away, onScroll, toEnd };
}

function Rule({ children }: { children: string }) {
  return (
    <li className="flex items-center gap-3 font-sans text-muted">
      <span aria-hidden="true" className="flex-1 border-t-(length:--line) border-border" />
      <span className="tabular-nums">{children}</span>
      <span aria-hidden="true" className="flex-1 border-t-(length:--line) border-border" />
    </li>
  );
}

/** A named group that is not a form fieldset, as the panel editor's props are spread. */
const GROUP = { role: "group" } as const;

function Lines({
  name,
  rows,
  keys,
  follow,
}: {
  name: string;
  rows: Row[];
  keys: string[];
  follow: { list: RefObject<HTMLDivElement | null>; onScroll: () => void };
}) {
  return (
    <div
      ref={follow.list}
      {...GROUP}
      {...{ "aria-label": name }}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable area must be reachable from the keyboard (AC-7)
      tabIndex={0}
      onScroll={follow.onScroll}
      className="relative max-h-log overflow-x-hidden overflow-y-auto rounded-sm border-(length:--line) border-border bg-bg px-3 py-2"
    >
      <ol className="m-[0px] flex list-none flex-col gap-1 p-[0px] font-mono text-sm">
        {rows.map((r, i) => {
          const key = keys[i] as string;
          if (r.kind === "day") return <Rule key={key}>{day(r.at)}</Rule>;
          if (r.kind === "restart") return <Rule key={key}>{`Preview started again, ${clock(r.at)}`}</Rule>;
          return (
            <li key={key} data-line="" className="whitespace-pre-wrap wrap-anywhere">
              <time dateTime={new Date(r.at).toISOString()} className="mr-2 text-muted tabular-nums">
                {clock(r.at)}
              </time>
              <span className={`mr-2 inline-block w-[5ch] ${LEVEL[r.level]}`}>{r.level}</span>
              {cleanText(r.text)}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function SourceHead({ id, name, away, onNewest }: { id: string; name: string; away: boolean; onNewest: () => void }) {
  return (
    <div className="flex min-h-tap items-center justify-between gap-3">
      <h3 id={id} className="font-semibold">
        {name}
      </h3>
      {away && (
        <Button variant="secondary" onClick={onNewest}>
          <span>
            <span aria-hidden="true">↓</span> Newest line<span className="sr-only"> of {name}</span>
          </span>
        </Button>
      )}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>;

function Unread({ failure }: { failure: { code: string; message: string } }) {
  return (
    <div data-unread="" className="flex flex-col gap-1 text-sm">
      <p className="flex gap-2 font-semibold">
        <span className="flex h-[1lh] flex-none items-center">
          <Dot look="warn" />
        </span>
        The board's lines could not be read.
      </p>
      <p className="font-mono wrap-anywhere">{`${failure.code}: ${failure.message}`}</p>
      <p className="text-muted">The app tries again every 15 seconds.</p>
    </div>
  );
}

function PreviewSource({ id, entries }: { id: string; entries: readonly PreviewEntry[] }) {
  const rows = withDays(entries.map((e) => (e.kind === "line" ? e : { kind: "restart" as const, at: e.at })));
  const keys = keysOf(rows);
  const follow = useFollowEnd(signatureOf(keys));
  const lines = entries.some((e) => e.kind === "line");
  return (
    <section aria-labelledby={`${id}-preview`} className="flex min-w-[0px] flex-col gap-2">
      <SourceHead id={`${id}-preview`} name="Preview" away={follow.away} onNewest={follow.toEnd} />
      <Note>What the widget wrote in this page's preview.</Note>
      {!lines && <Note>This widget has written no line in the preview.</Note>}
      {entries.length > 0 && <Lines name={`Preview lines of ${id}`} rows={rows} keys={keys} follow={follow} />}
    </section>
  );
}

/** The sentence under the head of case 4: what the board's connection and the following say, each in words. */
function boardSentence(connected: boolean, following: boolean): string {
  const parts = connected
    ? ["What the board sent since the screen was applied."]
    : ["The board is offline.", "These lines were received before."];
  if (!following) parts.push("The lines are checked every 15 seconds.");
  else if (connected) parts.push("New lines appear as they arrive.");
  return parts.join(" ");
}

function BoardSource({
  id,
  reports,
  following,
  failure,
  connected,
  applied,
  onBoard,
  firmware,
}: {
  id: string;
  reports: BoardReports | undefined;
  following: boolean;
  failure: { code: string; message: string } | null;
  connected: boolean;
  applied: AppliedScreen | null;
  onBoard: boolean;
  firmware: string | undefined;
}) {
  const since = applied ? Date.parse(applied.applied_at) : Number.NEGATIVE_INFINITY;
  const lines: Row[] = (reports?.logs ?? [])
    .filter((l) => l.placement === id && !(Date.parse(l.received_at) < since))
    .map((l) => ({ kind: "line", level: l.level, at: Date.parse(l.received_at), text: l.text }));
  const rows = withDays(lines as Exclude<Row, { kind: "day" }>[]);
  const keys = keysOf(rows);
  const follow = useFollowEnd(signatureOf(keys));
  const error: WidgetErrorReport | undefined = reports?.errors.find((e) => e.placement === id);
  const head = (
    <SourceHead id={`${id}-board`} name="Board" away={follow.away && lines.length > 0} onNewest={follow.toEnd} />
  );
  let body: ReactNode;
  if (reports === undefined && !failure) body = <Note>Reading the board's lines…</Note>;
  else if (reports === undefined && failure) body = <Unread failure={failure} />;
  else if (!onBoard)
    body = <p className="text-sm">This widget is not on the board yet. Apply the screen to put it there.</p>;
  else
    body = (
      <>
        {error && (
          <div
            data-board-error=""
            className="flex flex-col gap-1 rounded-sm border-(length:--line) border-danger p-3 text-sm"
          >
            <p className="flex items-center gap-2 font-semibold">
              <Dot look="danger" />
              The board stopped this widget
            </p>
            <ErrorBody error={error} firmware={firmware} />
          </div>
        )}
        {failure && <Unread failure={failure} />}
        <Note>{boardSentence(connected, following)}</Note>
        {lines.length === 0 ? (
          <Note>This widget has written no line since the screen was applied.</Note>
        ) : (
          <Lines name={`Board lines of ${id}`} rows={rows} keys={keys} follow={follow} />
        )}
      </>
    );
  return (
    <section aria-labelledby={`${id}-board`} className="flex min-w-[0px] flex-col gap-2">
      {head}
      {body}
    </section>
  );
}

/**
 * The log panel (AC-6 to AC-9): with a selected placement in `Draft`, its `id` and the two sources, never merged;
 * otherwise one sentence. `previewEntries` stands in for the module's entries in stories.
 */
export function LogPanel({
  placement,
  reports,
  following,
  failure,
  connected,
  applied,
  onBoard,
  firmware,
  previewEntries,
  className,
}: {
  placement: string | undefined;
  reports: BoardReports | undefined;
  following: boolean;
  failure: { code: string; message: string } | null;
  connected: boolean;
  applied: AppliedScreen | null;
  onBoard: boolean;
  firmware: string | undefined;
  previewEntries?: readonly PreviewEntry[];
  className: string;
}) {
  const own = usePreviewEntries(placement);
  return (
    <section aria-labelledby="log-heading" className={`flex min-w-[0px] flex-col gap-3 ${className}`}>
      <div className="flex flex-col gap-1">
        <GroupHeading id="log-heading">Log</GroupHeading>
        {placement && <p className="font-mono text-lg font-semibold leading-tight wrap-anywhere">{placement}</p>}
      </div>
      {placement ? (
        <div className="grid gap-6 tablet:grid-cols-2">
          <PreviewSource id={placement} entries={previewEntries ?? own} />
          <BoardSource
            id={placement}
            reports={reports}
            following={following}
            failure={failure}
            connected={connected}
            applied={applied}
            onBoard={onBoard}
            firmware={firmware}
          />
        </div>
      ) : (
        <p className="border-y-(length:--line) border-border py-3 text-muted">
          Select a widget in Draft to see its log.
        </p>
      )}
    </section>
  );
}
