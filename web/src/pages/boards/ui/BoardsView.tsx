import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { entryLine } from "@/entities/board";
import type { Board } from "@/shared/api";
import {
  ButtonLink,
  Connection,
  Dot,
  FailedState,
  GroupHeading,
  ImagesLink,
  Message,
  PageHeading,
  SettingsLink,
  WideColumn,
} from "@/shared/ui";

export type BoardsState =
  | { state: "loading" }
  | { state: "list"; boards: Board[]; refreshError?: string; stopped?: Record<string, number> }
  | { state: "empty" }
  | { state: "failed"; message: string };

/** A notice above the list: a board just claimed, or the outcome of a factory reset (AC-9, AC-12). */
export type BoardsNotice =
  | { kind: "claimed"; board: Board }
  | { kind: "reset"; result: "sent" | "offline" | "gone"; name: string };

const LEAD =
  "The boards in this account. Open one to lay out its screen, or its settings to see its details or reset it.";
const COLUMNS =
  "desktop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_var(--size-entry-links)] desktop:gap-6";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A fact of a card: its term above its value below 1200px; the term is the header row's from 1200px. */
function Cell({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-[0px] flex-col gap-1 desktop:block">
      <span className="text-sm text-muted desktop:sr-only">{term}</span>
      <span className="min-w-[0px]">{children}</span>
    </div>
  );
}

function Row({ board, stopped = 0 }: { board: Board; stopped?: number }) {
  return (
    <li className={`grid gap-3 border-b-(length:--line) border-border py-4 desktop:items-center ${COLUMNS}`}>
      {/* Below 1200px: the name, then the two links at the line's end; they wrap under a long name together. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 desktop:contents">
        <Link
          to="/boards/$board"
          params={{ board: board.id }}
          className="-my-2 inline-flex min-h-tap w-fit min-w-[0px] items-center font-mono text-lg font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover desktop:order-1"
        >
          {board.name}
        </Link>
        <div className="-mr-2 ml-auto flex items-center gap-2 desktop:order-6 desktop:justify-self-end">
          <ImagesLink id={board.id} name={board.name} />
          <SettingsLink id={board.id} name={board.name} />
        </div>
      </div>
      {stopped > 0 && (
        <p
          data-stopped=""
          className="flex items-center gap-2 text-sm font-semibold text-text desktop:col-start-1 desktop:row-start-2"
        >
          <Dot look="danger" />
          {entryLine(stopped)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 tablet:grid-cols-4 desktop:contents">
        <div className="desktop:order-2">
          <Cell term="Panel">
            <span className="tabular-nums">
              {board.panel.width} × {board.panel.height} LEDs
            </span>
          </Cell>
        </div>
        <div className="desktop:order-3">
          <Cell term="Connection">
            <span className="flex flex-col">
              <Connection connected={board.connected} />
              {!board.connected && (
                <span className="text-sm text-muted tabular-nums">
                  {board.last_hello_at ? `Last connected ${time(board.last_hello_at)}` : "Never connected"}
                </span>
              )}
            </span>
          </Cell>
        </div>
        <div className="desktop:order-4">
          <Cell term="Firmware">
            <span className="font-mono tabular-nums">{board.firmware_version}</span>
          </Cell>
        </div>
        <div className="desktop:order-5">
          <Cell term="Last applied">
            {board.applied ? (
              <span className="tabular-nums">{time(board.applied.applied_at)}</span>
            ) : (
              <span className="text-muted">Nothing applied</span>
            )}
          </Cell>
        </div>
      </div>
    </li>
  );
}

const Placeholder = () => (
  <li aria-hidden="true" className={`grid gap-3 border-b-(length:--line) border-border py-4 ${COLUMNS}`}>
    <span className="h-6 w-[128px] rounded-sm bg-raised" />
    <span className="h-6 w-[96px] rounded-sm bg-raised" />
    <span className="h-6 w-[112px] rounded-sm bg-raised" />
    <span className="h-6 w-[64px] rounded-sm bg-raised" />
    <span className="h-6 w-[144px] rounded-sm bg-raised" />
    <span className="hidden h-6 w-[88px] rounded-sm bg-raised desktop:block" />
  </li>
);

const Claim = () => (
  <ButtonLink variant="primary" to="/boards/claim">
    Claim a board
  </ButtonLink>
);

function NoticeBox({ notice, onDismiss }: { notice: BoardsNotice; onDismiss: () => void }) {
  if (notice.kind === "claimed")
    return (
      <Message tone="ok" title={`${notice.board.name} is now in this account`} onDismiss={onDismiss}>
        <p>
          Its panel shows the name and a tick.{" "}
          <Link
            to="/boards/$board"
            params={{ board: notice.board.id }}
            className="text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            Open its editor
          </Link>
        </p>
      </Message>
    );
  if (notice.result === "gone")
    return (
      <Message tone="warn" title={`${notice.name} is no longer in this account`} onDismiss={onDismiss}>
        <p>It was already reset or released elsewhere.</p>
      </Message>
    );
  return notice.result === "sent" ? (
    <Message tone="ok" title={`${notice.name} was reset`} onDismiss={onDismiss}>
      <p>It is wiping itself and starting again as new. Set it up and claim it to use it again.</p>
    </Message>
  ) : (
    <Message tone="warn" title={`${notice.name} was reset`} onDismiss={onDismiss}>
      <p>It is offline, so it will wipe itself when it next connects.</p>
    </Message>
  );
}

/** The boards page in its states (spec 230 AC-5 as amended by spec 241 AC-9, section 7). */
export function BoardsView({
  view,
  notice,
  onDismiss = () => undefined,
  onReload,
}: {
  view: BoardsState;
  notice?: BoardsNotice | undefined;
  onDismiss?: () => void;
  onReload: () => void;
}) {
  return (
    <WideColumn>
      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-end desktop:justify-between desktop:gap-8">
        <div className="max-w-reading">
          <PageHeading eyebrow="Your panels" title="Boards" lead={LEAD} />
        </div>
        {view.state !== "empty" && (
          <div className="flex flex-col tablet:flex-row desktop:flex-none">
            <Claim />
          </div>
        )}
      </div>
      {notice && (
        <div className="max-w-reading">
          <NoticeBox notice={notice} onDismiss={onDismiss} />
        </div>
      )}
      {view.state === "failed" ? (
        <FailedState what="The boards could not be loaded" message={view.message} onReload={onReload} />
      ) : view.state === "empty" ? (
        <div
          role="status"
          className="flex max-w-reading flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
        >
          <p className="text-lg font-bold leading-tight">No boards in this account yet</p>
          <p>
            A board shows its code on its panel once it is set up and online. Claim it with that code and it appears
            here.
          </p>
          <div className="flex flex-col pt-1 tablet:flex-row">
            <Claim />
          </div>
        </div>
      ) : (
        <section aria-labelledby="boards-heading" aria-busy={view.state === "loading"} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <GroupHeading id="boards-heading" focusable>
              {view.state === "loading"
                ? "Loading boards…"
                : `${view.boards.length} ${view.boards.length === 1 ? "board" : "boards"}`}
            </GroupHeading>
            <span className="text-sm text-muted">Checked every 15 seconds</span>
          </div>
          {view.state === "list" && view.refreshError && (
            <p className="text-sm text-danger">Could not check for changes: {view.refreshError}</p>
          )}
          <div>
            <div
              className={`hidden border-b-(length:--line) border-border pb-2 text-sm font-semibold text-muted desktop:grid ${COLUMNS}`}
            >
              <span>Board</span>
              <span>Panel</span>
              <span>Connection</span>
              <span>Firmware</span>
              <span>Last applied</span>
              <span className="sr-only">Images and settings</span>
            </div>
            <ul className="m-[0px] flex list-none flex-col p-[0px]">
              {view.state === "loading" ? (
                <>
                  <Placeholder />
                  <Placeholder />
                </>
              ) : (
                view.boards.map((b) => (
                  <Row key={b.id} board={b} stopped={view.state === "list" ? view.stopped?.[b.id] : 0} />
                ))
              )}
            </ul>
          </div>
        </section>
      )}
    </WideColumn>
  );
}
