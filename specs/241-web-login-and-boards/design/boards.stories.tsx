// Boards (spec 241 AC-9, amending spec 230 AC-5; section 7): `/boards`, the account's boards. Each board shows its
// name (the link to its editor), its panel, its connection (and when offline, when it last connected), its firmware
// version, its applied time or `Nothing applied`, and a link `Settings`. The page has `Claim a board`. Default is
// the state `list` (two boards, one offline); the others are `claimed`, `loading`, `empty`, `failed`, and
// `menu-open`, the band's account menu opened on mobile (at tablet and desktop it is the same as `list`, since the
// band shows both links there). From 1200px each board is a row of a table-like grid under a header row; below
// 1200px each board is a card: its name and `Settings` on the first line and its facts in a grid under them.
import type { ReactNode } from "react";
import { ButtonLink, Connection, GroupHeading, PageHeading, WideColumn } from "../../../web/src/shared/ui/index.ts";
import { type Account, Failed as FailedCard, Notice, SESSION, Screen, TextLink, UNREACHABLE } from "./kit.tsx";

export default { title: "boards" };

interface BoardRow {
  id: string;
  name: string;
  width: number;
  height: number;
  connected: boolean;
  firmware: string;
  /** `last_hello_at` in the browser's locale (`dateStyle: "medium"`, `timeStyle: "short"`). */
  lastHello: string;
  applied: string | null;
}

type ViewState =
  | { state: "loading" }
  | { state: "list"; boards: BoardRow[]; claimed?: BoardRow }
  | { state: "empty" }
  | { state: "failed"; message: string };

const BOARDS: BoardRow[] = [
  {
    id: "5b7f0c1e-0b8f-4c55-9d1a-2f4a7e3b9c10",
    name: "hallway",
    width: 64,
    height: 32,
    connected: false,
    firmware: "0.4.0",
    lastHello: "11 Dec 2026, 22:40",
    applied: null,
  },
  {
    id: "9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40",
    name: "kitchen",
    width: 128,
    height: 64,
    connected: true,
    firmware: "0.4.1",
    lastHello: "13 Dec 2026, 06:02",
    applied: "12 Dec 2026, 09:14",
  },
];

const LEAD = "The boards in this account. Open one to lay out its screen, or its settings to see its details or reset it.";
const COLUMNS =
  "desktop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_auto] desktop:gap-6";

/** A fact of a card: its term above its value below 1200px; the term is the header row's from 1200px. */
function Cell({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 desktop:block">
      <span className="text-sm text-muted desktop:sr-only">{term}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

function Row({ board }: { board: BoardRow }) {
  return (
    <li className={`grid gap-3 border-b-(length:--line) border-border py-4 desktop:items-center ${COLUMNS}`}>
      <div className="flex items-center justify-between gap-4 desktop:contents">
        <a
          href={`/boards/${board.id}`}
          className="-my-2 inline-flex min-h-tap w-fit min-w-0 items-center font-mono text-lg font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover desktop:order-1"
        >
          {board.name}
        </a>
        <a
          href={`/boards/${board.id}/settings`}
          aria-label={`Settings for ${board.name}`}
          className="-my-2 inline-flex min-h-tap items-center gap-2 rounded-sm px-2 font-semibold text-accent no-underline hover:text-accent-hover desktop:order-6 desktop:justify-self-end"
        >
          <GearMark />
          Settings
        </a>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 tablet:grid-cols-4 desktop:contents">
        <div className="desktop:order-2">
          <Cell term="Panel">
            <span className="tabular-nums">
              {board.width} × {board.height} LEDs
            </span>
          </Cell>
        </div>
        <div className="desktop:order-3">
          <Cell term="Connection">
            <span className="flex flex-col">
              <Connection connected={board.connected} />
              {!board.connected && (
                <span className="text-sm text-muted tabular-nums">Last connected {board.lastHello}</span>
              )}
            </span>
          </Cell>
        </div>
        <div className="desktop:order-4">
          <Cell term="Firmware">
            <span className="font-mono tabular-nums">{board.firmware}</span>
          </Cell>
        </div>
        <div className="desktop:order-5">
          <Cell term="Last applied">
            {board.applied ? (
              <span className="tabular-nums">{board.applied}</span>
            ) : (
              <span className="text-muted">Nothing applied</span>
            )}
          </Cell>
        </div>
      </div>
    </li>
  );
}

function GearMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 flex-none fill-none stroke-current" strokeWidth="1.5">
      <circle cx="8" cy="8" r="2.25" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" strokeLinecap="round" />
    </svg>
  );
}

function Head() {
  return (
    <div className={`hidden border-b-(length:--line) border-border pb-2 text-sm font-semibold text-muted desktop:grid ${COLUMNS}`}>
      <span>Board</span>
      <span>Panel</span>
      <span>Connection</span>
      <span>Firmware</span>
      <span>Last applied</span>
      <span className="sr-only">Settings</span>
    </div>
  );
}

function Placeholder() {
  return (
    <li aria-hidden="true" className={`grid gap-3 border-b-(length:--line) border-border py-4 ${COLUMNS}`}>
      <span className="h-6 w-[128px] rounded-sm bg-raised" />
      <span className="h-6 w-[96px] rounded-sm bg-raised" />
      <span className="h-6 w-[112px] rounded-sm bg-raised" />
      <span className="h-6 w-[64px] rounded-sm bg-raised" />
      <span className="h-6 w-[144px] rounded-sm bg-raised" />
      <span className="hidden h-6 w-[88px] rounded-sm bg-raised desktop:block" />
    </li>
  );
}

const CLAIM = (
  <ButtonLink variant="primary" to="/">
    Claim a board
  </ButtonLink>
);

function BoardsView({ view }: { view: ViewState }) {
  return (
    <WideColumn>
      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-end desktop:justify-between desktop:gap-8">
        <div className="max-w-reading">
          <PageHeading eyebrow="Your panels" title="Boards" lead={LEAD} />
        </div>
        {view.state !== "empty" && <div className="flex flex-col tablet:flex-row desktop:flex-none">{CLAIM}</div>}
      </div>
      {view.state === "list" && view.claimed && (
        <div className="max-w-reading">
          <Notice tone="ok" title={`${view.claimed.name} is now in this account`}>
            <p>
              Its panel shows the name and a tick.{" "}
              <TextLink href={`/boards/${view.claimed.id}`}>Open its editor</TextLink>
            </p>
          </Notice>
        </div>
      )}
      {view.state === "failed" ? (
        <FailedCard what="The boards could not be loaded" message={view.message} />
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
          <div className="flex flex-col pt-1 tablet:flex-row">{CLAIM}</div>
        </div>
      ) : (
        <section aria-labelledby="boards-heading" aria-busy={view.state === "loading"} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <GroupHeading id="boards-heading">
              {view.state === "loading" ? "Loading boards…" : `${view.boards.length} boards`}
            </GroupHeading>
            <span className="text-sm text-muted">Checked every 15 seconds</span>
          </div>
          <div>
            <Head />
            <ul className="m-[0px] flex list-none flex-col p-[0px]">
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

const render = (view: ViewState, account: Account = SESSION) => (
  <Screen account={account}>
    <BoardsView view={view} />
  </Screen>
);

/** `list`: two boards in the API's order (by name), hallway offline with nothing applied. */
export const Default = () => render({ state: "list", boards: BOARDS });

/** `claimed`: `/boards?claimed=<kitchen's id>` after a claim; the notice can be dismissed. */
export const Claimed = () => render({ state: "list", boards: BOARDS, claimed: BOARDS[1] });

/** `loading`: two placeholder rows; the heading says what is loading. */
export const Loading = () => render({ state: "loading" });

/** `empty`: the account has no board yet. */
export const Empty = () => render({ state: "empty" });

/** `failed`: the backend unreachable; `Load again` reads the account and the list again. The band shows nothing. */
export const Failed = () => render({ state: "failed", message: UNREACHABLE }, { kind: "none" });

/** `menu-open`: the band's one menu control opened on mobile (tablet and desktop show both links, as in `list`). */
export const MenuOpen = () =>
  render({ state: "list", boards: BOARDS }, { kind: "session", address: "ada.lovelace@example.com", current: "boards", menuOpen: true });
