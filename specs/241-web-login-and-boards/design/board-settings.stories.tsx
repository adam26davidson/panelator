// Board settings (spec 241 AC-10 and AC-12; section 7): `/boards/<id>/settings`, one board's facts and settings,
// read again every 15 seconds. Default is the state `default` (connected); the others are `offline`, `confirm` (the
// factory-reset dialog, the name partly typed, its button disabled), `not-found` and `failed`. Later children add
// their settings as sections between `Details` and `Factory reset` (`web-board-timezone` its timezone).
import { Button, ButtonLink, Connection, PageHeading, ReadingColumn } from "../../../web/src/shared/ui/index.ts";
import { BackLink, ConfirmDialog, Fact, Failed as FailedCard, SESSION, Screen, SectionHeading, UNREACHABLE } from "./kit.tsx";

export default { title: "board-settings" };

interface BoardFacts {
  name: string;
  width: number;
  height: number;
  firmware: string;
  connected: boolean;
  lastHello: string;
  applied: string | null;
}

const KITCHEN: BoardFacts = {
  name: "kitchen",
  width: 128,
  height: 64,
  firmware: "0.4.1",
  connected: true,
  lastHello: "13 Dec 2026, 06:02",
  applied: "12 Dec 2026, 09:14",
};

const HALLWAY: BoardFacts = {
  name: "hallway",
  width: 64,
  height: 32,
  firmware: "0.4.0",
  connected: false,
  lastHello: "11 Dec 2026, 22:40",
  applied: null,
};

function Settings({ board, confirm }: { board: BoardFacts; confirm?: boolean }) {
  return (
    <Screen account={{ ...SESSION, current: undefined }}>
      <ReadingColumn>
        <BackLink href="/boards">All boards</BackLink>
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

        <section aria-labelledby="details-heading" className="flex flex-col gap-2">
          <SectionHeading id="details-heading">Details</SectionHeading>
          <dl className="m-[0px] flex flex-col border-t-(length:--line) border-border">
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
          </dl>
        </section>

        <section
          aria-labelledby="reset-heading"
          className="flex flex-col gap-4 rounded-md border-(length:--line) border-danger p-4 tablet:p-6"
        >
          <SectionHeading id="reset-heading" tone="danger">
            Factory reset
          </SectionHeading>
          <p>
            Deletes this board's screens and removes it from this account. The board wipes its key, its WiFi and its
            stored screen and starts again as new: at once while it is connected, otherwise when it next connects. To use
            it again, set it up and claim it again.
          </p>
          {!board.connected && (
            <p className="text-muted">This board is offline now, so it will wipe itself when it next connects.</p>
          )}
          <div className="flex flex-col tablet:flex-row">
            <Button variant="danger">Factory reset…</Button>
          </div>
        </section>
      </ReadingColumn>
      {confirm && (
        <ConfirmDialog
          title={`Factory reset ${board.name}?`}
          label={
            <>
              Type <span className="font-mono">{board.name}</span> to confirm
            </>
          }
          expected={board.name}
          typed="kitc"
          confirm="Factory reset"
          enabled={false}
        >
          <p>
            <span className="font-mono font-semibold">{board.name}</span> leaves this account and its screens are
            deleted. The board wipes itself and starts again as new. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </Screen>
  );
}

/** `default`: a connected board with an applied screen. */
export const Default = () => <Settings board={KITCHEN} />;

/** `offline`: the connection says when it last connected; the reset section says when the wipe will happen. */
export const Offline = () => <Settings board={HALLWAY} />;

/** `confirm`: `Factory reset…` opened the dialog; `kitc` is typed, so its button is still disabled. */
export const Confirm = () => <Settings board={KITCHEN} confirm />;

/** `not-found`: an id that is not one of this account's boards. */
export const NotFound = () => (
  <Screen account={{ ...SESSION, current: undefined }}>
    <ReadingColumn>
      <PageHeading
        eyebrow="Not found"
        tone="danger"
        title="This board is not in your account"
        lead="It may have been factory reset, or the address is wrong. Your boards are listed on the boards page."
      />
      <div className="flex flex-col tablet:flex-row">
        <ButtonLink variant="primary" to="/">
          All boards
        </ButtonLink>
      </div>
    </ReadingColumn>
  </Screen>
);

/** `failed`: the account read or the board read failed (not `unauthenticated`, not `not_found`). */
export const Failed = () => (
  <Screen account={{ kind: "none" }}>
    <ReadingColumn>
      <BackLink href="/boards">All boards</BackLink>
      <PageHeading eyebrow="Board settings" title="Board settings" lead="This board's details and settings." />
      <FailedCard what="This board could not be loaded" message={UNREACHABLE} />
    </ReadingColumn>
  </Screen>
);
