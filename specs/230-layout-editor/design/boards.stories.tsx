// Boards (spec 230 AC-5, section 7): the frame, the heading, and the boards the backend knows, each with its name (a
// link to its editor), its panel's size, whether it is connected (by word and mark, not by colour alone) and its
// applied time or `nothing applied`. Default is the state `list` (two boards, one offline); Loading, Empty and Failed
// are the other three. The view takes its state as properties, as the page's view does.
import { Button, PageHeading } from "../../../web/src/shared/ui/index.ts";
import { Connection, GroupHeading, Screen, WideColumn } from "./editor-kit.tsx";

export default { title: "boards" };

interface BoardRow {
  id: string;
  name: string;
  width: number;
  height: number;
  connected: boolean;
  /** The applied time as the browser's locale writes it (`dateStyle: "medium"`, `timeStyle: "short"`). */
  applied: string | null;
}

type ViewState =
  | { state: "loading" }
  | { state: "list"; boards: BoardRow[] }
  | { state: "empty" }
  | { state: "failed"; message: string };

const BOARDS: BoardRow[] = [
  {
    id: "5b7f0c1e-0b8f-4c55-9d1a-2f4a7e3b9c10",
    name: "hallway",
    width: 64,
    height: 32,
    connected: false,
    applied: null,
  },
  {
    id: "9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40",
    name: "kitchen",
    width: 128,
    height: 64,
    connected: true,
    applied: "12 Dec 2026, 09:14",
  },
];

const LEAD = "The boards that have connected to this backend. Open one to lay out its screen and send it to the board.";

/** One board: a row of four cells from 720px, a stacked card on mobile. The name is the row's one link. */
function Row({ board }: { board: BoardRow }) {
  return (
    <li className="grid gap-2 border-b-(length:--line) border-border py-4 tablet:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] tablet:items-center tablet:gap-6">
      <a
        href={`/boards/${board.id}`}
        className="-my-2 inline-flex min-h-tap w-fit items-center font-mono text-lg font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
      >
        {board.name}
      </a>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm text-muted tablet:sr-only">Panel</span>
        <span className="tabular-nums">
          {board.width} × {board.height} LEDs
        </span>
      </p>
      <p>
        <Connection connected={board.connected} />
      </p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        {board.applied ? (
          <>
            <span className="text-sm text-muted">Applied</span>
            <span className="tabular-nums">{board.applied}</span>
          </>
        ) : (
          <span className="text-muted">Nothing applied</span>
        )}
      </p>
    </li>
  );
}

function Head() {
  return (
    <div className="hidden border-b-(length:--line) border-border pb-2 text-sm font-semibold text-muted tablet:grid tablet:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] tablet:gap-6">
      <span>Board</span>
      <span>Panel</span>
      <span>Connection</span>
      <span>Last applied</span>
    </div>
  );
}

function Placeholder() {
  return (
    <li aria-hidden="true" className="grid gap-3 border-b-(length:--line) border-border py-4 tablet:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] tablet:gap-6">
      <span className="h-6 w-[128px] rounded-sm bg-raised" />
      <span className="h-6 w-[96px] rounded-sm bg-raised" />
      <span className="h-6 w-[96px] rounded-sm bg-raised" />
      <span className="h-6 w-[160px] rounded-sm bg-raised" />
    </li>
  );
}

function BoardsView({ view }: { view: ViewState }) {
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
            <Button variant="primary">Load again</Button>
          </div>
        </div>
      ) : view.state === "empty" ? (
        <div role="status" className="flex max-w-reading flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6">
          <p className="text-lg font-bold leading-tight">No boards yet</p>
          <p>
            A board appears here once it is claimed into this account, not once it connects. Switch the board on, claim
            it with its code, and this list checks again every 15 seconds.
          </p>
        </div>
      ) : (
        <section aria-labelledby="boards-list" aria-busy={view.state === "loading"} className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <GroupHeading id="boards-list">
              {view.state === "loading" ? "Loading boards…" : `${view.boards.length} boards`}
            </GroupHeading>
            <p className="text-sm text-muted">Checked every 15 seconds</p>
          </div>
          <div>
            <Head />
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
          </div>
        </section>
      )}
    </WideColumn>
  );
}

const render = (view: ViewState) => (
  <Screen>
    <BoardsView view={view} />
  </Screen>
);

/** `list`: two boards in the API's order (by name), one offline with nothing applied. */
export const Default = () => render({ state: "list", boards: BOARDS });

/** `loading`: the list's place, two placeholder rows; the heading says what is loading. */
export const Loading = () => render({ state: "loading" });

/** `empty`: no board has been claimed into this account. */
export const Empty = () => render({ state: "empty" });

/** `failed`: the backend unreachable, the error's message, the control that loads again. */
export const Failed = () =>
  render({
    state: "failed",
    message: "unreachable: 502 Bad Gateway (the dev server could not reach http://127.0.0.1:8080)",
  });
