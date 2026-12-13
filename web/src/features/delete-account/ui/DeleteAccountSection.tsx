import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ApiFailure, apiRequest, useSingleFlight } from "@/shared/lib";
import { Button, ConfirmDialog, SectionHeading, SignedOutMessage } from "@/shared/ui";

const boards = (n: number | undefined) => (n === 1 ? "1 board" : `${n} boards`);

/**
 * The `Delete account` section and its confirmation dialog (spec 241 AC-13): the confirming button is on only once
 * the address is typed (compared after trimming and lower-casing); on 204 every cached query is cleared.
 */
export function DeleteAccountSection({
  address,
  boardCount,
  initialOpen = false,
  initialTyped,
}: {
  address: string;
  /** Undefined while the board list loads. */
  boardCount: number | undefined;
  initialOpen?: boolean;
  initialTyped?: string;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(initialOpen);
  const [failure, setFailure] = useState<Error>();
  const del = useSingleFlight(async () => {
    setFailure(undefined);
    try {
      await apiRequest<undefined>("DELETE", "/api/v0/account");
    } catch (error) {
      setFailure(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    client.clear();
    await navigate({ to: "/login", search: { notice: "deleted" } as never });
  });
  const signedOut = failure instanceof ApiFailure && failure.code === "unauthenticated";
  return (
    <section
      aria-labelledby="delete-heading"
      className="flex flex-col gap-4 rounded-md border-(length:--line) border-danger p-4 tablet:p-6"
    >
      <SectionHeading id="delete-heading" tone="danger">
        Delete account
      </SectionHeading>
      <p>Deleting the account deletes it and every session it has.</p>
      <p>
        {boardCount === 0 ? (
          "It has no boards."
        ) : (
          <>
            Each of its {boardCount !== undefined && <strong className="font-semibold">{boards(boardCount)}</strong>}
            {boardCount === undefined && "boards"} is factory reset: its screens are deleted, it leaves the account, and
            the board wipes itself and starts again as new.
          </>
        )}
      </p>
      <p>Nothing can be recovered.</p>
      <div className="flex flex-col tablet:flex-row">
        <Button variant="danger" onClick={() => setOpen(true)}>
          Delete account…
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setFailure(undefined);
        }}
        title="Delete your account?"
        label="Type your email address to confirm"
        expected="your email address"
        matches={(typed) => typed.trim().toLowerCase() === address.toLowerCase()}
        confirmLabel="Delete account"
        busyLabel="Deleting…"
        busy={del.pending}
        onConfirm={() => void del.run()}
        error={failure && (signedOut ? <SignedOutMessage /> : <p className="wrap-anywhere">{failure.message}</p>)}
        {...(initialTyped === undefined ? {} : { initialTyped })}
      >
        <p>
          The account <span className="font-semibold wrap-anywhere">{address}</span> and its sessions are deleted
          {boardCount === undefined
            ? ", and its boards are factory reset"
            : boardCount === 0
              ? ""
              : `, and its ${boards(boardCount)} ${boardCount === 1 ? "is" : "are"} factory reset`}
          . This cannot be undone.
        </p>
      </ConfirmDialog>
    </section>
  );
}
