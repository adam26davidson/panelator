import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Account } from "@/shared/api";
import { ApiFailure, apiRequest } from "@/shared/lib";
import { type LoginEmailState, LoginEmailView } from "./LoginEmailView";

/**
 * `/login/email#token=…`: the token leaves the address and the history at once, then one verify call is sent per page
 * load, also under `StrictMode`, which mounts the effect twice on one instance (spec 241 AC-7). The token is held in
 * memory only, for `Try again`.
 */
export function LoginEmailPage() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [view, setView] = useState<LoginEmailState>({ state: "verifying" });
  const started = useRef(false);
  const token = useRef<string | null>(null);

  const verify = useCallback(async () => {
    if (token.current === null) return;
    setView({ state: "verifying" });
    try {
      const account = await apiRequest<Account>("POST", "/api/v0/auth/email/verify", { token: token.current });
      client.setQueryData(["account"], account);
      await navigate({ to: "/boards", replace: true });
    } catch (error) {
      const code = error instanceof ApiFailure ? error.code : "other";
      if (code === "invalid_token" || code === "expired") setView({ state: "expired" });
      else
        setView({
          state: "failed",
          message: `${code}: ${(error as Error).message}`,
          unreachable: code === "unreachable",
        });
    }
  }, [client, navigate]);

  useEffect(() => {
    document.title = "Signing in · panelator";
    if (started.current) return;
    started.current = true;
    token.current = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") || null;
    window.history.replaceState(window.history.state, "", "/login/email");
    if (token.current === null) setView({ state: "expired" });
    else void verify();
  }, [verify]);

  return <LoginEmailView view={view} onRetry={() => void verify()} />;
}
