import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { ApiFailure } from "@/shared/lib";

/**
 * AC-6 for reads: when a session existed in this page load and any read answers `unauthenticated`, the app goes to
 * `/login?notice=expired` through the router, so the editor's unsaved-changes blocker asks first. The account is
 * forgotten once there, so the login page does not take the old answer for a session.
 */
export function useSessionEnd() {
  const client = useQueryClient();
  const router = useRouter();
  useEffect(() => {
    const cache = client.getQueryCache();
    let leaving = false;
    return cache.subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error") return;
      const error = event.action.error;
      if (!(error instanceof ApiFailure) || error.code !== "unauthenticated" || leaving) return;
      // The account read of someone who was never signed in has no data; a session existed only if it did.
      if (client.getQueryData(["account"]) === undefined) return;
      leaving = true;
      void (async () => {
        await router.navigate({ to: "/login", search: { notice: "expired" } as never, replace: true });
        if (router.state.location.pathname === "/login") client.removeQueries({ queryKey: ["account"] });
        leaving = false;
      })();
    });
  }, [client, router]);
}
