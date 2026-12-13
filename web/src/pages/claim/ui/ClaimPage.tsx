import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { Guarded } from "@/entities/session";
import { ClaimForm } from "@/features/claim-board";
import { CLAIM_HEADING, ClaimFailed, ClaimView } from "./ClaimView";

/** `/boards/claim`: the code the panel shows and a name (spec 241 AC-8). */
export function ClaimPage() {
  const navigate = useNavigate();
  useEffect(() => {
    document.title = "Claim a board · panelator";
  }, []);
  return (
    <Guarded heading={CLAIM_HEADING} failed={(message, reload) => <ClaimFailed message={message} onReload={reload} />}>
      <ClaimView
        form={
          <ClaimForm onClaimed={(board) => void navigate({ to: "/boards", search: { claimed: board.id } as never })} />
        }
      />
    </Guarded>
  );
}
