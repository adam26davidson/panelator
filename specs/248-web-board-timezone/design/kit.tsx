// The page around spec 248's section: spec 241's board settings screen, as the app draws it. Not a story file.
//
// `@panelator/web` is on main, so the frame, the column, the heading, the facts, the buttons and the message box are
// the app's own components, imported from its source, and the classes are the app's Tailwind utilities (design.css
// loads the app's token set and adds this design's one token). Two pieces are redrawn here because their app versions
// read the session and the board through the app's queries, which a story has no backend for: the band's account
// control (spec 241's `widgets/account-control`, signed in, the menu closed) and the `Factory reset` section (spec
// 241's `features/factory-reset`, closed). Both are drawn exactly as spec 241's design and the app draw them.
import type { ReactNode } from "react";
import { WithProviders } from "../../../web/src/shared/lib/index.ts";
import {
  BackLink,
  Button,
  ButtonLink,
  Connection,
  Fact,
  FactList,
  Frame,
  PageHeading,
  ReadingColumn,
  SectionHeading,
} from "../../../web/src/shared/ui/index.ts";
import "./design.css";

export const ADDRESS = "ada.lovelace@example.com";

const BAND_LINK =
  "inline-flex min-h-tap items-center rounded-sm px-2 font-semibold leading-tight text-text no-underline hover:text-accent-hover";

function Avatar() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-[28px] flex-none items-center justify-center rounded-full border-(length:--line) border-border-strong bg-raised text-sm font-semibold text-text uppercase"
    >
      {ADDRESS.charAt(0)}
    </span>
  );
}

/** Spec 241's account control, signed in, on a page that is neither `/boards` nor `/account`. */
function AccountControl() {
  return (
    <nav aria-label="Account" className="ml-auto flex min-w-0 items-center">
      <div className="hidden min-w-0 items-center gap-4 tablet:flex">
        <a href="/boards" className={BAND_LINK}>
          Boards
        </a>
        <a href="/account" aria-label={ADDRESS} className={`${BAND_LINK} min-w-0 max-w-[280px] gap-2 font-normal`}>
          <Avatar />
          <span className="truncate">{ADDRESS}</span>
        </a>
      </div>
      <button
        type="button"
        aria-expanded={false}
        aria-label={`Menu, signed in as ${ADDRESS}`}
        className="inline-flex min-h-tap min-w-tap cursor-pointer items-center justify-center gap-2 rounded-sm border-(length:--line) border-border-strong bg-transparent px-3 font-semibold text-text tablet:hidden"
      >
        <Avatar />
        <span>Menu</span>
        <svg viewBox="0 0 12 12" aria-hidden="true" className="size-3 fill-none stroke-current stroke-2">
          <path d="M2 4l4 4 4-4" />
        </svg>
      </button>
    </nav>
  );
}

/** A board as the settings page's board read gives it (spec 241 AC-10), with the fields this screen shows. */
export interface BoardFacts {
  name: string;
  width: number;
  height: number;
  firmware: string;
  connected: boolean;
  lastHello: string;
  applied: string | null;
}

export const KITCHEN: BoardFacts = {
  name: "kitchen",
  width: 128,
  height: 64,
  firmware: "0.4.1",
  connected: true,
  lastHello: "13 Dec 2026, 14:02",
  applied: "12 Dec 2026, 09:14",
};

export const HALLWAY: BoardFacts = {
  name: "hallway",
  width: 64,
  height: 32,
  firmware: "0.4.0",
  connected: false,
  lastHello: "11 Dec 2026, 22:40",
  applied: null,
};

function Details({ board }: { board: BoardFacts }) {
  return (
    <section aria-labelledby="details-heading" className="flex flex-col gap-2">
      <SectionHeading id="details-heading">Details</SectionHeading>
      <FactList>
        <Fact term="Panel">
          <span className="tabular-nums">
            {board.width} × {board.height} LEDs
          </span>
        </Fact>
        <Fact term="Firmware">
          <span className="font-mono">{board.firmware}</span>
        </Fact>
        <Fact term="Connection">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Connection connected={board.connected} />
            {!board.connected && <span className="text-muted tabular-nums">last connected {board.lastHello}</span>}
          </span>
        </Fact>
        <Fact term="Applied screen">
          {board.applied ? (
            <span className="tabular-nums">Applied {board.applied}</span>
          ) : (
            <span className="text-muted">Nothing applied</span>
          )}
        </Fact>
      </FactList>
    </section>
  );
}

/** Spec 241's `Factory reset` section, its dialog closed. */
function FactoryReset({ board }: { board: BoardFacts }) {
  return (
    <section
      aria-labelledby="reset-heading"
      className="flex flex-col gap-4 rounded-md border-(length:--line) border-danger p-4 tablet:p-6"
    >
      <SectionHeading id="reset-heading" tone="danger">
        Factory reset
      </SectionHeading>
      <p>
        Deletes this board's screens and removes it from this account. The board wipes its key, its WiFi and its stored
        screen and starts again as new: at once while it is connected, otherwise when it next connects. To use it again,
        set it up and claim it again.
      </p>
      {!board.connected && (
        <p className="text-muted">This board is offline now, so it will wipe itself when it next connects.</p>
      )}
      <div className="flex flex-col tablet:flex-row">
        <Button variant="danger">Factory reset…</Button>
      </div>
    </section>
  );
}

/**
 * The board settings screen of spec 241 (`/boards/<id>/settings`, state `ready`) with this spec's slot filled: the
 * `Timezone` section between `Details` and `Factory reset` (spec 248 section 4, `BoardSettingsView`'s new slot).
 */
export function SettingsScreen({ board, timezone }: { board: BoardFacts; timezone: ReactNode }) {
  return (
    <div className="design-root">
      <WithProviders>
        <Frame accountControl={<AccountControl />}>
          <ReadingColumn>
            <BackLink to="/">All boards</BackLink>
            <div className="flex flex-col gap-4">
              <PageHeading
                eyebrow="Board settings"
                title={board.name}
                lead="This board's details, checked every 15 seconds, and what you can change about it."
              />
              <div className="flex flex-col tablet:flex-row">
                <ButtonLink variant="primary" to="/">
                  Open editor
                </ButtonLink>
              </div>
            </div>
            <Details board={board} />
            {timezone}
            <FactoryReset board={board} />
          </ReadingColumn>
        </Frame>
      </WithProviders>
    </div>
  );
}
