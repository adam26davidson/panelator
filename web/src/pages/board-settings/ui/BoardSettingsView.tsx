import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { Board } from "@/shared/api";
import { PixelButton, PixelCard } from "@/shared/ui";
import "./board-settings.css";

export type SettingsState =
  | { state: "loading" }
  | { state: "ready"; board: Board; refreshError?: string; timezone: ReactNode; reset: ReactNode }
  | { state: "not-found" }
  | { state: "failed"; message: string };

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Details({ board, refreshError }: { board: Board; refreshError?: string | undefined }) {
  return (
    <PixelCard aria-labelledby="details-heading" className="settings-details">
      <h2 id="details-heading">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 12 12" fill="currentColor">
          <path fillRule="evenodd" d="M1 1h10v1h1v7h-1v1H7v1H5v-1H1V9H0V2h1zm0 1v7h10V2z" />
          <path d="M2 3h2v2H2zm3 0h2v2H5zm3 0h2v2H8zM2 6h2v2H2zm3 0h2v2H5zm3 0h2v2H8z" />
        </svg>
        Details
      </h2>
      <dl>
        <div>
          <dt>Panel</dt>
          <dd>
            {board.panel.width} × {board.panel.height} LEDs
          </dd>
        </div>
        <div>
          <dt>Firmware</dt>
          <dd>{board.firmware_version}</dd>
        </div>
        {!board.connected && refreshError === undefined && (
          <div>
            <dt>Last connected</dt>
            <dd>{board.last_hello_at ? time(board.last_hello_at) : "Never connected"}</dd>
          </div>
        )}
        <div>
          <dt>Applied screen</dt>
          <dd>{board.applied ? `Applied ${time(board.applied.applied_at)}` : "Nothing applied"}</dd>
        </div>
      </dl>
      {refreshError !== undefined ? (
        <p role="alert" className="text-danger">
          Could not check for changes: {refreshError}
        </p>
      ) : (
        <p className="text-muted">Checked every 15 seconds.</p>
      )}
    </PixelCard>
  );
}

function BoardHeader({ board, unknown }: { board: Board; unknown: boolean }) {
  const connected = board.connected && !unknown;
  return (
    <div className="settings-header">
      <div className="settings-title">
        <h1 tabIndex={-1}>{board.name}</h1>
        <span className="settings-status" data-connected={connected}>
          {unknown ? "Connection unknown" : connected ? "Connected" : "Offline"}
        </span>
      </div>
      <Link className="px-button px-button-primary" to="/boards/$board" params={{ board: board.id }}>
        Open editor
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 12 12" fill="currentColor">
          <path d="M5 2h2v1h1v1h1v1h2v2H9v1H8v1H7v1H5V9h1V8h1V7H1V5h6V4H6V3H5z" />
        </svg>
      </Link>
    </div>
  );
}

/** A board's settings page in its states (spec 241 AC-10, section 7). */
export function BoardSettingsView({ view, onReload }: { view: SettingsState; onReload: () => void }) {
  return (
    <div className="board-settings">
      <div className="settings-path">
        <Link to="/boards" className="settings-back">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 12 12" fill="currentColor">
            <path d="M5 2h2v1H6v1H5v1h6v2H5v1h1v1h1v1H5V9H4V8H3V7H1V5h2V4h1V3h1z" />
          </svg>
          All boards
        </Link>
        {view.state === "ready" && <span>Board settings</span>}
      </div>
      {view.state === "ready" ? (
        <>
          <BoardHeader board={view.board} unknown={view.refreshError !== undefined} />
          <div className="settings-columns">
            <Details board={view.board} refreshError={view.refreshError} />
            {view.timezone}
          </div>
          {view.reset}
        </>
      ) : view.state === "not-found" ? (
        <div className="flex flex-col gap-3">
          <p className="text-danger">Not found</p>
          <h1 tabIndex={-1}>This board is not in your account</h1>
          <p>It may have been factory reset, or the address is wrong. Your boards are listed on the boards page.</p>
        </div>
      ) : (
        <>
          <h1 tabIndex={-1}>Board settings</h1>
          {view.state === "failed" ? (
            <PixelCard className="settings-failure" role="alert">
              <h2 className="text-danger">This board could not be loaded</h2>
              <p>The app could not reach the backend. Check that it is running, then load the page again.</p>
              <p className="text-muted">{view.message}</p>
              <PixelButton variant="primary" onClick={onReload}>
                Load again
              </PixelButton>
            </PixelCard>
          ) : (
            <div className="settings-columns" aria-busy="true">
              <PixelCard>Loading board details…</PixelCard>
              <PixelCard>Loading timezone…</PixelCard>
            </div>
          )}
        </>
      )}
    </div>
  );
}
