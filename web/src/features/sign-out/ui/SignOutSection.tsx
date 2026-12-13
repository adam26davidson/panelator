import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { apiRequest, useSingleFlight } from "@/shared/lib";
import { Button, SectionHeading } from "@/shared/ui";

/** `Sign out` (spec 241 AC-4): on 204 every cached query is cleared and the app goes to `/login?notice=signed-out`. */
export function SignOutSection() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string>();
  const out = useSingleFlight(async () => {
    setFailure(undefined);
    try {
      await apiRequest<undefined>("POST", "/api/v0/auth/logout");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      return;
    }
    client.clear();
    await navigate({ to: "/login", search: { notice: "signed-out" } as never });
  });
  return (
    <section aria-labelledby="signout-heading" className="flex flex-col gap-3">
      <SectionHeading id="signout-heading">Sign out</SectionHeading>
      <p>Ends this session in this browser. Your boards keep running what they show.</p>
      <div className="flex flex-col tablet:flex-row">
        <Button variant="secondary" disabled={out.pending} onClick={() => void out.run()}>
          {out.pending ? "Signing out…" : "Sign out"}
        </Button>
      </div>
      {failure && (
        <p role="alert" className="text-sm text-danger">
          Could not sign out: {failure}
        </p>
      )}
    </section>
  );
}
