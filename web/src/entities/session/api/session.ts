import { useQuery } from "@tanstack/react-query";
import type { Account, LoginMethods } from "@/shared/api";
import { ApiFailure, apiRequest } from "@/shared/lib";

/** `GET /api/v0/account`: the one source of whether a session exists (spec 241 AC-1). */
function useAccount(fresh: boolean) {
  return useQuery({
    queryKey: ["account"],
    retry: false,
    staleTime: 30_000,
    // The login page asks again whatever the cache holds, so it never takes an old answer for a session.
    refetchOnMount: fresh ? "always" : true,
    queryFn: () => apiRequest<Account>("GET", "/api/v0/account"),
  });
}

/** `GET /api/v0/auth/methods`: which ways to sign in the backend offers (AC-5). */
export function useLoginMethods() {
  return useQuery({
    queryKey: ["login-methods"],
    retry: false,
    queryFn: () => apiRequest<LoginMethods>("GET", "/api/v0/auth/methods"),
  });
}

export type Session =
  | { state: "pending" }
  | { state: "in"; account: Account }
  | { state: "out"; ended: boolean }
  | { state: "failed"; message: string };

/**
 * The session as the guard and the band read it. `ended`: it answered `unauthenticated` after a session existed in
 * this page load (AC-6). `settled`: the answer is from a read made since this component mounted.
 */
export function useSession(options: { fresh?: boolean } = {}): {
  session: Session;
  reload: () => void;
  settled: boolean;
} {
  const query = useAccount(options.fresh ?? false);
  let session: Session;
  if (query.error instanceof ApiFailure && query.error.code === "unauthenticated")
    session = { state: "out", ended: query.data !== undefined };
  else if (query.data) session = { state: "in", account: query.data };
  else if (query.error)
    session = {
      state: "failed",
      message: `${query.error instanceof ApiFailure ? query.error.code : "error"}: ${query.error.message}`,
    };
  else session = { state: "pending" };
  return { session, reload: () => void query.refetch(), settled: query.isFetchedAfterMount };
}
