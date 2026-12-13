import { useQuery } from "@tanstack/react-query";
import type { Account, LoginMethods } from "@/shared/api";
import { ApiFailure, apiRequest } from "@/shared/lib";

/** `GET /api/v0/account`: the one source of whether a session exists (spec 241 AC-1). */
export function useAccount() {
  return useQuery({
    queryKey: ["account"],
    retry: false,
    staleTime: 30_000,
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
  | { state: "out" }
  | { state: "failed"; message: string };

/** The session as the guard and the band read it. */
export function useSession(): { session: Session; reload: () => void } {
  const query = useAccount();
  let session: Session;
  if (query.data) session = { state: "in", account: query.data };
  else if (query.error instanceof ApiFailure && query.error.code === "unauthenticated") session = { state: "out" };
  else if (query.error)
    session = {
      state: "failed",
      message: `${query.error instanceof ApiFailure ? query.error.code : "error"}: ${query.error.message}`,
    };
  else session = { state: "pending" };
  return { session, reload: () => void query.refetch() };
}
