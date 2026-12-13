// The mailed link's page (spec 241 AC-7, section 7): `/login/email`, opened from the link as
// `/login/email#token=…`; the token is out of the address before anything is drawn. Default is the state
// `verifying`; the other stories are `expired` (also: no token in the fragment) and `failed`. The band shows nothing
// while the account read is pending (`verifying`) and `Sign in` once it answers signed out.
import type { ReactNode } from "react";
import { Button, ButtonLink, PageHeading } from "../../../web/src/shared/ui/index.ts";
import { type Account, FormColumn, Screen, UNREACHABLE } from "./kit.tsx";

export default { title: "login-email" };

function Spinner() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 flex-none">
      <circle cx="12" cy="12" r="9" className="fill-none stroke-border" strokeWidth="3" />
      <path d="M12 3a9 9 0 0 1 9 9" className="fill-none stroke-accent" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function Page({ account, children }: { account: Account; children: ReactNode }) {
  return (
    <Screen account={account}>
      <FormColumn>{children}</FormColumn>
    </Screen>
  );
}

/** `verifying`: the one verify call is in flight. */
export const Default = () => (
  <Page account={{ kind: "none" }}>
    <PageHeading eyebrow="Sign-in link" title="Signing you in" lead="Checking the link from your email." />
    <p role="status" className="flex items-center gap-3 text-muted">
      <Spinner />
      <span>This takes a moment.</span>
    </p>
  </Page>
);

/** `expired`: `invalid_token` or `expired`, or a page opened without a token. */
export const Expired = () => (
  <Page account={{ kind: "signed-out" }}>
    <PageHeading
      eyebrow="Sign-in link"
      title="This link has expired or was already used"
      lead="A sign-in link works once, within 15 minutes of being sent. Ask for a new one and use the newest mail."
    />
    <div className="flex flex-col tablet:flex-row">
      <ButtonLink variant="primary" to="/">
        Ask for a new link
      </ButtonLink>
    </div>
  </Page>
);

/** `failed`: the backend unreachable or another failure; `Try again` sends the same token, held in memory only. */
export const Failed = () => (
  <Page account={{ kind: "none" }}>
    <PageHeading
      eyebrow="Sign-in link"
      tone="danger"
      title="The sign-in could not be finished"
      lead="The app could not reach the backend, so your link has not been used yet. Try again in a moment."
    />
    <div role="alert" className="flex flex-col gap-1">
      <p className="text-sm text-muted">What the app was told</p>
      <p className="rounded-sm border-(length:--line) border-border bg-surface p-3 font-mono text-sm wrap-anywhere">
        {UNREACHABLE}
      </p>
    </div>
    <div className="flex flex-col gap-3 tablet:flex-row">
      <Button variant="primary">Try again</Button>
      <ButtonLink variant="secondary" to="/">
        Back to sign in
      </ButtonLink>
    </div>
  </Page>
);
