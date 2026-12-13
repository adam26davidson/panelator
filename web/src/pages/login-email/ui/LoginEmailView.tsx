import { useEffect } from "react";
import { Button, ButtonLink, FormColumn, PageHeading } from "@/shared/ui";

export type LoginEmailState =
  | { state: "verifying" }
  | { state: "expired" }
  | { state: "failed"; message: string; unreachable: boolean };

function Spinner() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 flex-none">
      <circle cx="12" cy="12" r="9" className="fill-none stroke-border" strokeWidth="3" />
      <path d="M12 3a9 9 0 0 1 9 9" className="fill-none stroke-accent" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** The page a mailed link opens, in its three states (spec 241 AC-7, section 7). It never shows the token. */
export function LoginEmailView({ view, onRetry }: { view: LoginEmailState; onRetry: () => void }) {
  const state = view.state;
  // `expired` and `failed` move focus to the heading.
  useEffect(() => {
    if (state !== "verifying") document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [state]);
  return (
    <FormColumn>
      {view.state === "verifying" && (
        <>
          <PageHeading eyebrow="Sign-in link" title="Signing you in" lead="Checking the link from your email." />
          <p role="status" className="flex items-center gap-3 text-muted">
            <Spinner />
            <span>This takes a moment.</span>
          </p>
        </>
      )}
      {view.state === "expired" && (
        <>
          <PageHeading
            eyebrow="Sign-in link"
            title="This link has expired or was already used"
            lead="A sign-in link works once, within 15 minutes of being sent. Ask for a new one and use the newest mail."
          />
          <div className="flex flex-col tablet:flex-row">
            <ButtonLink variant="primary" to="/login">
              Ask for a new link
            </ButtonLink>
          </div>
        </>
      )}
      {view.state === "failed" && (
        <>
          <PageHeading
            eyebrow="Sign-in link"
            tone="danger"
            title="The sign-in could not be finished"
            lead={
              view.unreachable
                ? "The app could not reach the backend, so your link has not been used yet. Try again in a moment."
                : "The app could not reach the backend. Try again in a moment."
            }
          />
          <div role="alert" className="flex flex-col gap-1">
            <p className="text-sm text-muted">What the app was told</p>
            <p className="rounded-sm border-(length:--line) border-border bg-surface p-3 font-mono text-sm wrap-anywhere">
              {view.message}
            </p>
          </div>
          <div className="flex flex-col gap-3 tablet:flex-row">
            <Button variant="primary" onClick={onRetry}>
              Try again
            </Button>
            <ButtonLink variant="secondary" to="/login">
              Back to sign in
            </ButtonLink>
          </div>
        </>
      )}
    </FormColumn>
  );
}
