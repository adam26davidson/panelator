// The boards list with the link to each board's images (spec 379 AC-1; section 7): spec 241's `boards` screen, state
// `list`, drawn again (ADR 0037). Only the entry's links change: `Images` stands before `Settings`, in the same look,
// named `Images for <board name>`. Everything else is the app's `BoardsView` markup, restated because it does not take
// the link as a part; the app's components and tokens are used unchanged, and the links' column gets a fixed width
// (`--size-entry-links`) in place of `auto`, so that the desktop header row and the entries share their columns. The one state is `list` (two boards).
import type { ReactNode } from "react";
import {
  ButtonLink,
  Connection,
  GroupHeading,
  PageHeading,
  SettingsLink,
  WideColumn,
} from "../../../web/src/shared/ui/index.ts";
import { Screen } from "./kit.tsx";

export default { title: "boards-images-link" };

interface BoardRow {
  id: string;
  name: string;
  width: number;
  height: number;
  connected: boolean;
  firmware: string;
  lastHello: string;
  applied: string | null;
}

const BOARDS: BoardRow[] = [
  { id: "b0", name: "hallway", width: 64, height: 32, connected: false, firmware: "0.4.0", lastHello: "11 Dec 2026, 22:40", applied: null },
  { id: "b1", name: "kitchen", width: 128, height: 64, connected: true, firmware: "0.4.1", lastHello: "13 Dec 2026, 06:02", applied: "12 Dec 2026, 09:14" },
];

const LEAD = "The boards in this account. Open one to lay out its screen, or its settings to see its details or reset it.";
// The header row and each entry are separate grids, so every track is a fraction or a fixed size and none is `auto`:
// the last, which holds the two links, is `--size-entry-links` wide in both, and each header stands over its column.
const COLUMNS =
  "desktop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_var(--size-entry-links)] desktop:gap-6";

/**
 * The new link (`shared/ui/images-link`, beside `settings-link`): a picture mark and the word, 44px tall, the look of
 * the `Settings` link, named `Images for <name>`, to `/boards/$board/assets`.
 */
function ImagesLink({ id, name }: { id: string; name: string }) {
  return (
    <a
      href={`/boards/${id}/assets`}
      aria-label={`Images for ${name}`}
      className="-my-2 inline-flex min-h-tap items-center gap-2 rounded-sm px-2 font-semibold text-accent no-underline hover:text-accent-hover"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 flex-none fill-none stroke-current" strokeWidth="1.5" strokeLinejoin="round">
        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
        <circle cx="5.5" cy="6.25" r="1.1" />
        <path d="M2 11.5l3.5-3 2.5 2 2.5-3 3.5 4" />
      </svg>
      Images
    </a>
  );
}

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
    <li className={`grid gap-3 border-b-(length:--line) border-border py-4 desktop:items-center ${COLUMNS}`}>
      {/* Below 1200px: the name, then the two links at the line's end; they wrap under a long name together. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 desktop:contents">
        <a
          href={`/boards/${board.id}`}
          className="-my-2 inline-flex min-h-tap w-fit min-w-[0px] items-center font-mono text-lg font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover desktop:order-1"
        >
          {board.name}
        </a>
        <div className="-mr-2 ml-auto flex items-center gap-2 desktop:order-6 desktop:justify-self-end">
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

/** `list`: two boards in the API's order, each entry with `Images` and `Settings`. */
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
