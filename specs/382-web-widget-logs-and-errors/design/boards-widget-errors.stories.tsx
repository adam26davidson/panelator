// The boards list when a board stopped a widget (spec 382 AC-14; section 7): spec 379's `boards-images-link` screen
// (spec 241's `boards`, state `list`) drawn again (ADR 0037). Only one thing is new: under a board's name, on a row of its own, the line
// that says how many widgets the board stopped. Everything else is the app's `BoardsView` markup as spec 379's design
// has it, restated because the view does not take the line as a part; the kit, the links and the tokens are the
// app's. The one state is `default`: three boards in the API's order.
import type { ReactNode } from "react";
import { ButtonLink, Connection, GroupHeading, ImagesLink, PageHeading, SettingsLink, WideColumn } from "../../../web/src/shared/ui/index.ts";
import { Screen, StoppedMark } from "./kit.tsx";

export default { title: "boards-widget-errors" };

interface BoardRow {
  id: string;
  name: string;
  width: number;
  height: number;
  connected: boolean;
  firmware: string;
  lastHello: string;
  applied: string | null;
  /** How many errors the board's reports hold (AC-14); 0 also stands for a read not answered or failed. */
  stopped: number;
}

const BOARDS: BoardRow[] = [
  { id: "b0", name: "hallway", width: 64, height: 32, connected: false, firmware: "0.4.0", lastHello: "11 Dec 2026, 22:40", applied: "10 Dec 2026, 18:27", stopped: 3 },
  { id: "b1", name: "kitchen", width: 128, height: 64, connected: true, firmware: "0.4.1", lastHello: "13 Dec 2026, 06:02", applied: "12 Dec 2026, 09:14", stopped: 1 },
  { id: "b2", name: "office", width: 64, height: 64, connected: true, firmware: "0.4.1", lastHello: "13 Dec 2026, 07:15", applied: "9 Dec 2026, 20:03", stopped: 0 },
];

const LEAD = "The boards in this account. Open one to lay out its screen, or its settings to see its details or reset it.";
const COLUMNS =
  "desktop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_var(--size-entry-links)] desktop:gap-6";

function Cell({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-w-[0px] flex-col gap-1 desktop:block">
      <span className="text-sm text-muted desktop:sr-only">{term}</span>
      <span className="min-w-[0px]">{children}</span>
    </div>
  );
}

function Row({ board }: { board: BoardRow }) {
  return (
    <li className={`grid gap-3 border-b-(length:--line) border-border py-4 desktop:items-center ${COLUMNS} desktop:gap-y-1`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 desktop:contents">
        <a
          href={`/boards/${board.id}`}
          className="-my-2 inline-flex min-h-tap w-fit min-w-[0px] items-center font-mono text-lg font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover desktop:order-1"
        >
          {board.name}
        </a>
        {/*
          AC-14's line, read after the name. It has a row of its own under the name at every viewport: below 1200px
          the full width under the name and the links, from 1200px a second grid row under the entry's cells.
        */}
        {board.stopped > 0 && (
          <p className="order-3 w-full desktop:order-7 desktop:col-span-full">
            <StoppedMark>{board.stopped === 1 ? "Stopped 1 widget" : `Stopped ${board.stopped} widgets`}</StoppedMark>
          </p>
        )}
        <div className="order-2 -mr-2 ml-auto flex items-center gap-2 desktop:order-6 desktop:justify-self-end">
          <ImagesLink id={board.id} name={board.name} />
          <SettingsLink id={board.id} name={board.name} />
        </div>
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
              {!board.connected && <span className="text-sm text-muted tabular-nums">Last connected {board.lastHello}</span>}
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
            {board.applied ? <span className="tabular-nums">{board.applied}</span> : <span className="text-muted">Nothing applied</span>}
          </Cell>
        </div>
      </div>
    </li>
  );
}

/** `default`: a connected board with one stopped widget, an offline one with three, and one with none. */
export const Default = () => (
  <Screen>
    <WideColumn>
      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-end desktop:justify-between desktop:gap-8">
        <div className="max-w-reading">
          <PageHeading eyebrow="Your panels" title="Boards" lead={LEAD} />
        </div>
        <div className="flex flex-col tablet:flex-row desktop:flex-none">
          <ButtonLink variant="primary" to="/">
            Claim a board
          </ButtonLink>
        </div>
      </div>
      <section aria-labelledby="boards-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <GroupHeading id="boards-heading">{BOARDS.length} boards</GroupHeading>
          <span className="text-sm text-muted">Checked every 15 seconds</span>
        </div>
        <div>
          <div className={`hidden border-b-(length:--line) border-border pb-2 text-sm font-semibold text-muted desktop:grid ${COLUMNS}`}>
            <span>Board</span>
            <span>Panel</span>
            <span>Connection</span>
            <span>Firmware</span>
            <span>Last applied</span>
            <span className="sr-only">Images and settings</span>
          </div>
          <ul className="m-[0px] flex list-none flex-col p-[0px]">
            {BOARDS.map((b) => (
              <Row key={b.id} board={b} />
            ))}
          </ul>
        </div>
      </section>
    </WideColumn>
  </Screen>
);
