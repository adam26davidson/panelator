// Login (spec 241 AC-5, section 7): `/login`. The email form above the provider links, in one form-wide column.
// Default is the state `default` (all three methods on); the other stories are `email-only`, `sent`, `invalid`,
// `limited`, `callback-error` and `notice`. The band shows `Sign in` (signed out, the current page).
import type { ReactNode } from "react";
import { Button, Message, PageHeading } from "../../../web/src/shared/ui/index.ts";
import { Field, FormColumn, Screen } from "./kit.tsx";

export default { title: "login" };

interface LoginView {
  google: boolean;
  github: boolean;
  /** The address in the field (kept after every answer). */
  address?: string;
  /** `form` shows the field and its button; `sent` shows where the link went instead. */
  step: "form" | "sent";
  /** A problem at the field (AC-5: the client check, or `invalid`'s problem at `/email`). */
  fieldError?: string;
  /** A message above the methods: a callback `error`, a `notice`, or an answer of the email route. */
  banner?: { tone: "ok" | "danger" | "info"; title: string; body?: string; alert?: boolean };
}

const LEAD = "Sign in to claim your boards and lay out their screens. The first sign-in with an address makes its account.";

function GoogleMark() {
  // Four quarter-arcs in the provider's colours would need four colours outside the token set; the mark is drawn
  // in the text colour instead, a ring with the bar of the G.
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="size-[20px] flex-none fill-none stroke-current" strokeWidth="2.2">
      <path d="M16.5 10A6.5 6.5 0 1 1 14.6 5.4" strokeLinecap="round" />
      <path d="M10.5 10h6" strokeLinecap="round" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-[20px] flex-none fill-current">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

/** A provider link: an ordinary navigation to the backend's `start` route, in the secondary button's look. */
function Provider({ href, children, mark }: { href: string; children: string; mark: ReactNode }) {
  return (
    <a
      href={href}
      className="inline-flex min-h-tap w-full items-center justify-center gap-3 rounded-sm border-(length:--line) border-border-strong bg-transparent px-6 font-semibold leading-tight text-text no-underline hover:bg-raised"
    >
      {mark}
      {children}
    </a>
  );
}

function EmailForm({ view }: { view: LoginView }) {
  return (
    <form noValidate aria-labelledby="email-heading" className="flex flex-col gap-4">
      <h2 id="email-heading" className="sr-only">
        Sign in with an email link
      </h2>
      <Field
        id="email"
        label="Email address"
        hint="We email you a link that signs you in. No password."
        type="email"
        autoComplete="email"
        value={view.address}
        error={view.fieldError}
      />
      <button
        type="submit"
        className="inline-flex min-h-tap w-full cursor-pointer items-center justify-center rounded-sm border-(length:--line) border-transparent bg-accent px-6 font-semibold leading-tight text-on-accent hover:bg-accent-hover"
      >
        Email me a sign-in link
      </button>
    </form>
  );
}

function SentBox({ address }: { address: string }) {
  return (
    <section
      role="status"
      aria-labelledby="sent-heading"
      className="flex flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
    >
      <h2 id="sent-heading" className="text-lg font-bold leading-tight">
        Check your email
      </h2>
      <p>
        We sent a sign-in link to <strong className="font-semibold wrap-anywhere">{address}</strong>. It works once,
        within 15 minutes. The mail may take a minute to arrive.
      </p>
      <div className="flex flex-col gap-3 tablet:flex-row">
        <Button variant="secondary">Send again</Button>
        <Button variant="secondary">Use another address</Button>
      </div>
      <p className="border-t-(length:--line) border-border pt-4 text-sm text-muted">
        Running your own backend without mail set up? The link is in the backend's log.
      </p>
    </section>
  );
}

function Login({ view }: { view: LoginView }) {
  const providers = view.google || view.github;
  return (
    <Screen account={{ kind: "signed-out", current: true }}>
      <FormColumn>
        <PageHeading eyebrow="Account" title="Sign in" lead={LEAD} />
        {view.banner && (
          <Message tone={view.banner.tone} title={view.banner.title} role={view.banner.alert ? "alert" : "status"}>
            {view.banner.body && <p>{view.banner.body}</p>}
          </Message>
        )}
        <div className="flex flex-col gap-6">
          {view.step === "sent" ? <SentBox address={view.address ?? ""} /> : <EmailForm view={view} />}
          {providers && (
            <>
              <div className="flex items-center gap-3 text-sm text-muted" role="separator" aria-label="or">
                <span className="h-[1px] flex-1 bg-border" />
                <span aria-hidden="true">or</span>
                <span className="h-[1px] flex-1 bg-border" />
              </div>
              <div className="flex flex-col gap-3" aria-label="Sign in with a provider" role="group">
                {view.google && (
                  <Provider href="/api/v0/auth/google/start" mark={<GoogleMark />}>
                    Continue with Google
                  </Provider>
                )}
                {view.github && (
                  <Provider href="/api/v0/auth/github/start" mark={<GitHubMark />}>
                    Continue with GitHub
                  </Provider>
                )}
              </div>
            </>
          )}
        </div>
      </FormColumn>
    </Screen>
  );
}

const ALL = { google: true, github: true } as const;
const ADA = "ada.lovelace@example.com";

/** `default`: all three methods on, the field empty. */
export const Default = () => <Login view={{ ...ALL, step: "form" }} />;

/** `email-only`: no provider is on, so no divider and no provider link. */
export const EmailOnly = () => <Login view={{ google: false, github: false, step: "form" }} />;

/** `sent`: the backend answered 202; the providers stay below. */
export const Sent = () => <Login view={{ ...ALL, step: "sent", address: ADA }} />;

/** `invalid`: the address refused at its field (here by the client check; `invalid`'s `/email` problem looks the same). */
export const Invalid = () => (
  <Login
    view={{
      ...ALL,
      step: "form",
      address: "ada.lovelace.example.com",
      fieldError: "Enter an address with an @ and a part on each side, like name@example.com.",
    }}
  />
);

/** `limited`: `too_many_requests`; the address is kept. */
export const Limited = () => (
  <Login
    view={{
      ...ALL,
      step: "form",
      address: ADA,
      banner: {
        tone: "danger",
        alert: true,
        title: "Too many sign-in links for this address",
        body: "Too many links were asked for this address in the last hour. Use the last link we sent, wait a while and ask again, or sign in another way.",
      },
    }}
  />
);

/** `callback-error`: `/login?error=no_verified_email`, shown above the methods. */
export const CallbackError = () => (
  <Login
    view={{
      ...ALL,
      step: "form",
      banner: {
        tone: "danger",
        alert: true,
        title: "The provider gave no verified email address",
        body: "Verify an email address with Google or GitHub, then try again, or sign in with an email link.",
      },
    }}
  />
);

/** `notice`: `/login?notice=signed-out`. */
export const Notice = () => (
  <Login view={{ ...ALL, step: "form", banner: { tone: "ok", title: "You are signed out." } }} />
);
