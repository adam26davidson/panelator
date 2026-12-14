import type { ReactNode } from "react";
import type { Board } from "@/shared/api";
import {
  Button,
  ButtonLink,
  Connection,
  GroupHeading,
  LedPanel,
  PageHeading,
  ReadingColumn,
  WideColumn,
} from "@/shared/ui";

/** The failed region: the title, what the app was told, and the control that loads again. */
export function FailedRegion({ message, onReload }: { message: string; onReload: () => void }) {
  return (
    <WideColumn>
      <div
        role="alert"
        className="flex max-w-reading flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
      >
        <div className="flex flex-col gap-2">
          <h1 tabIndex={-1} className="text-sm font-semibold tracking-wide text-danger uppercase">
            Backend unreachable
          </h1>
          <p className="text-lg font-bold leading-tight">The editor could not be loaded</p>
        </div>
        <p>
          The app could not reach the backend, so it cannot show this board's screen. Check that the backend is running,
          then load again.
        </p>
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted">What the app was told</p>
          <p className="rounded-sm border-(length:--line) border-border bg-bg p-3 font-mono text-sm wrap-anywhere">
            {message}
          </p>
        </div>
        <div className="flex flex-col tablet:flex-row">
          <Button variant="primary" onClick={onReload}>
            Load again
          </Button>
        </div>
      </div>
    </WideColumn>
  );
}

/** An unknown board or screen. */
export function NotFoundRegion() {
  return (
    <ReadingColumn>
      <PageHeading
        eyebrow="Not found"
        title="There is no such board or screen"
        lead="This backend does not know the board or the screen this address names. It may have been deleted, or the link may be incomplete."
      />
      <div className="flex flex-col tablet:flex-row">
        <ButtonLink variant="primary" to="/boards">
          All boards
        </ButtonLink>
      </div>
    </ReadingColumn>
  );
}

function Bar({ w }: { w: string }) {
  return <span aria-hidden="true" className={`block h-6 rounded-sm bg-raised ${w}`} />;
}

/** The loading state: the board is known first; the panel's place is held at its size, unlit. */
export function LoadingEditor({ board }: { board?: Board }): ReactNode {
  const panel = board?.panel ?? { width: 128, height: 64 };
  return (
    <WideColumn>
      <div aria-busy="true" className="flex flex-col gap-3">
        {board && (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono font-semibold text-accent">{board.name}</span>
            <Connection connected={board.connected} />
          </p>
        )}
        <h1 tabIndex={-1} className="text-xl font-bold leading-tight text-muted tablet:text-2xl">
          Loading screen…
        </h1>
      </div>
      <div className="grid gap-8 desktop:grid-cols-[1fr_var(--size-inspector)]">
        <div className="flex min-w-[0px] flex-col gap-3">
          <LedPanel panel={panel} look="raw" label={`Unlit panel, ${panel.width} by ${panel.height} LEDs`} />
          <p className="text-sm text-muted">Loading the screen and its widgets…</p>
        </div>
        <div className="flex flex-col gap-3">
          <GroupHeading>Layers</GroupHeading>
          <Bar w="w-full" />
          <Bar w="w-2/3" />
        </div>
      </div>
    </WideColumn>
  );
}
