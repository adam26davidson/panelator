import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { ApiFailure } from "@/shared/lib";

/**
 * AC-6 for reads: when a session existed in this page load and a read of a guarded page answers `unauthenticated`, the
 * app goes to `/login?notice=expired` through the router, so the editor's unsaved-changes blocker asks first. (The
 * account's own read is the guard's: it does the same for a page that is open.)
 */
export function useSessionEnd() {
  const client = useQueryClient();
  const router = useRouter();
  useEffect(() => {
    const cache = client.getQueryCache();
    let leaving = false;
    return cache.subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error" || leaving) return;
      const error = event.action.error;
      if (!(error instanceof ApiFailure) || error.code !== "unauthenticated") return;
      if (event.query.queryKey[0] === "account") return;
      // A session existed only if the account read had answered.
      if (client.getQueryData(["account"]) === undefined) return;
      if (router.state.location.pathname === "/login") return;
      leaving = true;
      void router.navigate({ to: "/login", search: { notice: "expired" } as never, replace: true }).finally(() => {
        leaving = false;
      });
    });
  }, [client, router]);
}
