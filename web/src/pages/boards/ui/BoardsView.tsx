import { Link } from "@tanstack/react-router";
import type { Board } from "@/shared/api";
import { Button, Connection, GroupHeading, PageHeading, WideColumn } from "@/shared/ui";

export type BoardsState =
  | { state: "loading" }
  | { state: "list"; boards: Board[]; refreshError?: string }
  | { state: "empty" }
  | { state: "failed"; message: string };

const LEAD = "The boards that have connected to this backend. Open one to lay out its screen and send it to the board.";
const COLUMNS = "tablet:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] tablet:gap-6";

const appliedTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Row({ board }: { board: Board }) {
  return (
    <li className={`grid gap-2 border-b-(length:--line) border-border py-4 tablet:items-center ${COLUMNS}`}>
      <Link
        to="/boards/$board"
        params={{ board: board.id }}
        className="-my-2 inline-flex min-h-tap w-fit items-center font-mono text-lg font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
      >
        {board.name}
      </Link>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm text-muted tablet:sr-only">Panel</span>
        <span className="tabular-nums">
          {board.panel.width} × {board.panel.height} LEDs
        </span>
      </p>
      <p>
        <Connection connected={board.connected} />
      </p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        {board.applied ? (
          <>
            <span className="text-sm text-muted">Applied</span>
            <span className="tabular-nums">{appliedTime(board.applied.applied_at)}</span>
          </>
        ) : (
          <span className="text-muted">Nothing applied</span>
        )}
      </p>
    </li>
  );
}

const Placeholder = () => (
  <li aria-hidden="true" className={`grid gap-3 border-b-(length:--line) border-border py-4 ${COLUMNS}`}>
    <span className="h-6 w-[128px] rounded-sm bg-raised" />
    <span className="h-6 w-[96px] rounded-sm bg-raised" />
    <span className="h-6 w-[96px] rounded-sm bg-raised" />
    <span className="h-6 w-[160px] rounded-sm bg-raised" />
  </li>
);

/** The boards page in its four states (spec 230 AC-5, section 7). */
export function BoardsView({ view, onReload }: { view: BoardsState; onReload: () => void }) {
  return (
    <WideColumn>
      <div className="max-w-reading">
        <PageHeading eyebrow="Your panels" title="Boards" lead={LEAD} />
      </div>
      {view.state === "failed" ? (
        <div
          role="alert"
          className="flex max-w-reading flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
        >
          <div className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold tracking-wide text-danger uppercase">Backend unreachable</h2>
            <p className="text-lg font-bold leading-tight">The boards could not be loaded</p>
          </div>
          <p>The app could not reach the backend. Check that it is running, then load the list again.</p>
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted">What the app was told</p>
            <p className="rounded-sm border-(length:--line) border-border bg-bg p-3 font-mono text-sm wrap-anywhere">
              {view.message}
            </p>
          </div>
          <div className="flex flex-col tablet:flex-row">
            <Button variant="primary" onClick={onReload}>
              Load again
            </Button>
          </div>
        </div>
      ) : view.state === "empty" ? (
        <div
          role="status"
          className="flex max-w-reading flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
        >
          <p className="text-lg font-bold leading-tight">No boards yet</p>
          <p>
            A board appears here once it is claimed into this account, not once it connects. Switch the board on, claim
            it with its code, and this list checks again every 15 seconds.
          </p>
        </div>
      ) : (
        <section aria-labelledby="boards-heading" aria-busy={view.state === "loading"} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <GroupHeading id="boards-heading">
              {view.state === "loading"
                ? "Loading boards…"
                : `${view.boards.length} ${view.boards.length === 1 ? "board" : "boards"}`}
            </GroupHeading>
            <span className="text-sm text-muted">Checked every 15 seconds</span>
          </div>
          {view.state === "list" && view.refreshError && (
            <p className="text-sm text-danger">Could not check for changes: {view.refreshError}</p>
          )}
          <div
            className={`hidden border-b-(length:--line) border-border pb-2 text-sm font-semibold text-muted tablet:grid ${COLUMNS}`}
          >
            <span>Board</span>
            <span>Panel</span>
            <span>Connection</span>
            <span>Last applied</span>
          </div>
          <ul className="flex flex-col">
            {view.state === "loading" ? (
              <>
                <Placeholder />
                <Placeholder />
              </>
            ) : (
              view.boards.map((b) => <Row key={b.id} board={b} />)
            )}
          </ul>
        </section>
      )}
    </WideColumn>
  );
}
