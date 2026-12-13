import { Button } from "../button";

/** A page's `failed` state: its heading, the app's message and `Load again` (spec 230 AC-5, spec 241 AC-2). */
export function FailedState({ what, message, onReload }: { what: string; message: string; onReload: () => void }) {
  return (
    <div
      role="alert"
      className="flex max-w-reading flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
    >
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold tracking-wide text-danger uppercase">Backend unreachable</h2>
        <p className="text-lg font-bold leading-tight">{what}</p>
      </div>
      <p>The app could not reach the backend. Check that it is running, then load the page again.</p>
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
  );
}
