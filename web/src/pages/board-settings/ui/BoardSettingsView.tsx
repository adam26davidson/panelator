import type { ReactNode } from "react";
import type { Board } from "@/shared/api";
import {
  BackLink,
  ButtonLink,
  Connection,
  Fact,
  FactList,
  FailedState,
  PageHeading,
  ReadingColumn,
  SectionHeading,
} from "@/shared/ui";

export type SettingsState =
  | { state: "loading" }
  | { state: "ready"; board: Board; refreshError?: string; timezone: ReactNode; reset: ReactNode }
  | { state: "not-found" }
  | { state: "failed"; message: string };

const LEAD = "This board's details, checked every 15 seconds, and what you can change about it.";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Details({ board, refreshError }: { board: Board; refreshError?: string | undefined }) {
  return (
    <section aria-labelledby="details-heading" className="flex flex-col gap-2">
      <SectionHeading id="details-heading">Details</SectionHeading>
      <FactList>
        <Fact term="Panel">
          <span className="tabular-nums">
            {board.panel.width} × {board.panel.height} LEDs
          </span>
        </Fact>
        <Fact term="Firmware">
          <span className="font-mono">{board.firmware_version}</span>
        </Fact>
        <Fact term="Connection">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Connection connected={board.connected} unknown={refreshError !== undefined} />
            {!board.connected && refreshError === undefined && (
              <span className="text-muted tabular-nums">
                {board.last_hello_at ? `last connected ${time(board.last_hello_at)}` : "never connected"}
              </span>
            )}
          </span>
        </Fact>
        <Fact term="Applied screen">
          {board.applied ? (
            <span className="tabular-nums">Applied {time(board.applied.applied_at)}</span>
          ) : (
            <span className="text-muted">Nothing applied</span>
          )}
        </Fact>
      </FactList>
      {refreshError !== undefined && <p className="text-sm text-danger">Could not check for changes: {refreshError}</p>}
    </section>
  );
}

/** A board's settings page in its states (spec 241 AC-10, section 7). */
export function BoardSettingsView({ view, onReload }: { view: SettingsState; onReload: () => void }) {
  if (view.state === "not-found")
    return (
      <ReadingColumn>
        <PageHeading
          eyebrow="Not found"
          tone="danger"
          title="This board is not in your account"
          lead="It may have been factory reset, or the address is wrong. Your boards are listed on the boards page."
        />
        <div className="flex flex-col tablet:flex-row">
          <ButtonLink variant="primary" to="/boards">
            All boards
          </ButtonLink>
        </div>
      </ReadingColumn>
    );
  if (view.state === "failed" || view.state === "loading")
    return (
      <ReadingColumn>
        <BackLink to="/boards">All boards</BackLink>
        <PageHeading eyebrow="Board settings" title="Board settings" lead="This board's details and settings." />
        {view.state === "failed" ? (
          <FailedState what="This board could not be loaded" message={view.message} onReload={onReload} />
        ) : (
          <div aria-busy="true" className="flex flex-col gap-3">
            <span className="h-6 w-[240px] rounded-sm bg-raised" />
            <span className="h-6 w-[160px] rounded-sm bg-raised" />
          </div>
        )}
      </ReadingColumn>
    );
  const { board } = view;
  return (
    <ReadingColumn>
      <BackLink to="/boards">All boards</BackLink>
      <div className="flex flex-col gap-4">
        <PageHeading eyebrow="Board settings" title={board.name} lead={LEAD} />
        <div className="flex flex-col tablet:flex-row">
          <ButtonLink variant="primary" to="/boards/$board" params={{ board: board.id }}>
            Open editor
          </ButtonLink>
        </div>
      </div>
      <Details board={board} refreshError={view.refreshError} />
      {view.timezone}
      {view.reset}
    </ReadingColumn>
  );
}
