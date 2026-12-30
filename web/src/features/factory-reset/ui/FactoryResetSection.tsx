import { useState } from "react";
import { useFactoryReset } from "@/entities/board";
import type { Board } from "@/shared/api";
import { ApiFailure } from "@/shared/lib";
import { ConfirmDialog, PixelButton, PixelCard, SignedOutMessage } from "@/shared/ui";

type ResetOutcome = "sent" | "offline" | "gone";

/**
 * The `Factory reset` section of a board's settings and its confirmation dialog (spec 241 AC-12): the confirming
 * button is on only once the board's name is typed exactly, and one call goes out per confirmation.
 */
export function FactoryResetSection({
  board,
  onDone,
  initialOpen = false,
  initialTyped,
}: {
  board: Pick<Board, "id" | "name" | "connected">;
  onDone: (outcome: ResetOutcome) => void;
  /** Stories: the dialog already open with this much typed. */
  initialOpen?: boolean;
  initialTyped?: string;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [failure, setFailure] = useState<ApiFailure | Error>();
  const reset = useFactoryReset();
  const confirm = async () => {
    setFailure(undefined);
    try {
      const result = await reset.run(board.id);
      if (result) onDone(result.sent ? "sent" : "offline");
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "not_found") onDone("gone");
      else setFailure(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const signedOut = failure instanceof ApiFailure && failure.code === "unauthenticated";
  return (
    <PixelCard
      aria-labelledby="reset-heading"
      className="flex flex-col gap-4 tablet:flex-row tablet:items-center tablet:gap-6"
    >
      <div className="flex flex-col gap-3">
        <h2 id="reset-heading" className="text-danger">
          <svg
            aria-hidden="true"
            width="24"
            height="24"
            viewBox="0 0 12 12"
            fill="currentColor"
            style={{ color: "inherit" }}
          >
            <path d="M5 0h4v1h2v2h1v6h-1v2H9v1H3v-1H1V9h2v1h6V9h1V3H9V2H5v1h2v2H1V0h2v2h1V1h1z" />
          </svg>
          Factory reset
        </h2>
        <p>
          Deletes this board's screens and removes it from this account. The board wipes its key, its WiFi and its
          stored screen and starts again as new: at once while it is connected, otherwise when it next connects. To use
          it again, set it up and claim it again.
        </p>
        {!board.connected && (
          <p className="text-muted">This board is offline now, so it will wipe itself when it next connects.</p>
        )}
      </div>
      <PixelButton variant="danger" className="flex-none" onClick={() => setOpen(true)}>
        Factory reset…
      </PixelButton>
      <ConfirmDialog
        pixel
        open={open}
        onClose={() => {
          setOpen(false);
          setFailure(undefined);
        }}
        title={`Factory reset ${board.name}?`}
        label={
          <>
            Type <span className="font-mono">{board.name}</span> to confirm
          </>
        }
        expected={board.name}
        matches={(typed) => typed === board.name}
        confirmLabel="Factory reset"
        busyLabel="Resetting…"
        busy={reset.pending}
        onConfirm={() => void confirm()}
        error={failure && (signedOut ? <SignedOutMessage /> : <p className="wrap-anywhere">{failure.message}</p>)}
        {...(initialTyped === undefined ? {} : { initialTyped })}
      >
        <p>
          <span className="font-mono font-semibold">{board.name}</span> leaves this account and its screens are deleted.
          The board wipes itself and starts again as new. This cannot be undone.
        </p>
      </ConfirmDialog>
    </PixelCard>
  );
}
