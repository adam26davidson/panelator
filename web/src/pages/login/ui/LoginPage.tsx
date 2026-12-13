import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { useLoginMethods, useSession } from "@/entities/session";
import { EmailLogin } from "@/features/email-login";
import { bannersFor, type LoginBanner, LoginView } from "./LoginView";

/** `/login`: the email form and the providers the backend has on; with a session it goes to `/boards` (AC-2, AC-5). */
export function LoginPage() {
  const search = useSearch({ strict: false }) as { error?: string; notice?: string };
  const methods = useLoginMethods();
  const { session, settled } = useSession({ fresh: true });
  const navigate = useNavigate();
  useEffect(() => {
    document.title = "Sign in · panelator";
  }, []);
  useEffect(() => {
    if (session.state === "in" && settled) void navigate({ to: "/boards", replace: true });
  }, [session.state, settled, navigate]);

  const banners: LoginBanner[] = bannersFor(search);
  if (methods.isError)
    banners.push({
      tone: "danger",
      title: "Only the email link is available",
      body: `The app could not ask the backend which ways to sign in are on: ${methods.error.message}.`,
    });
  return (
    <LoginView
      banners={banners}
      email={<EmailLogin />}
      google={methods.data?.google ?? false}
      github={methods.data?.github ?? false}
    />
  );
}
