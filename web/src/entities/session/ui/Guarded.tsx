import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { FailedState, PageHeading, WideColumn } from "@/shared/ui";
import { useSession } from "../api/session";

/**
 * A guarded page (spec 241 AC-2): the account is read before the page's own reads, because `children` mounts, and so
 * reads, only with a session. Signed out goes to `/login`, replacing the history entry; another failure shows the
 * page's `failed` state, whose `Load again` reads the account again. A page whose design draws its own `failed` state
 * passes it as `failed`; the others get the heading above the shared failed box.
 */
export function Guarded({
  heading,
  failed,
  children,
}: {
  /** The page's heading, kept in the failed state. */
  heading: { eyebrow: string; title: string; lead: string };
  /** The page's own failed state, given the failure's message and the account's reload. */
  failed?: (message: string, reload: () => void) => ReactNode;
  children: ReactNode;
}) {
  const { session, reload } = useSession();
  const navigate = useNavigate();
  const out = session.state === "out";
  const ended = session.state === "out" && session.ended;
  useEffect(() => {
    if (!out) return;
    // A session that ended goes through the router with its notice, so the editor's blocker asks first (AC-6).
    if (ended) void navigate({ to: "/login", search: { notice: "expired" } as never, replace: true });
    else void navigate({ to: "/login", replace: true });
  }, [out, ended, navigate]);
  if (session.state === "in") return <>{children}</>;
  if (session.state === "failed" && failed) return <>{failed(session.message, reload)}</>;
  if (session.state === "failed")
    return (
      <WideColumn>
        <div className="max-w-reading">
          <PageHeading {...heading} />
        </div>
        <FailedState what="This page could not be loaded" message={session.message} onReload={reload} />
      </WideColumn>
    );
  return null;
}
