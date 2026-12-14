import type { ReactNode } from "react";
import { FormColumn, Message, PageHeading } from "@/shared/ui";

const LEAD =
  "Sign in to claim your boards and lay out their screens. The first sign-in with an address makes its account.";

/** A message above the methods: a callback `error`, a `notice` or the methods read's failure (flow.md table). */
export type LoginBanner = { tone: "ok" | "warn" | "danger"; title: string; body?: string };

const ERRORS: Record<string, LoginBanner> = {
  state: {
    tone: "danger",
    title: "The sign-in took too long",
    body: "It took too long or was started in another tab. Try again.",
  },
  denied: {
    tone: "danger",
    title: "The sign-in was cancelled",
    body: "It was cancelled at the provider. Try again, or sign in another way.",
  },
  provider: {
    tone: "danger",
    title: "The provider could not be reached",
    body: "Try again, or sign in another way.",
  },
  no_verified_email: {
    tone: "danger",
    title: "The provider gave no verified email address",
    body: "Verify an email address with Google or GitHub, then try again, or sign in with an email link.",
  },
};
const OTHER_ERROR: LoginBanner = {
  tone: "danger",
  title: "The sign-in failed",
  body: "Try again, or sign in another way.",
};

const NOTICES: Record<string, LoginBanner> = {
  "signed-out": { tone: "ok", title: "You are signed out." },
  deleted: {
    tone: "ok",
    title: "Your account was deleted.",
    body: "Its boards were factory reset. You can make a new account by signing in.",
  },
  expired: { tone: "warn", title: "Your session ended. Sign in again." },
};

/** The message the address's `error` and `notice` parameters ask for, errors first. */
export function bannersFor(search: { error?: string; notice?: string }): LoginBanner[] {
  const out: LoginBanner[] = [];
  if (search.error !== undefined) out.push(ERRORS[search.error] ?? OTHER_ERROR);
  const notice = search.notice === undefined ? undefined : NOTICES[search.notice];
  if (notice) out.push(notice);
  return out;
}

function GoogleMark() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="size-[20px] flex-none fill-none stroke-current"
      strokeWidth="2.2"
    >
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

/** The login page: banners, the email form (a slot) and the providers that are on (spec 241 AC-5). */
export function LoginView({
  banners = [],
  email,
  google,
  github,
}: {
  banners?: LoginBanner[];
  email: ReactNode;
  google: boolean;
  github: boolean;
}) {
  return (
    <FormColumn>
      <PageHeading eyebrow="Account" title="Sign in" lead={LEAD} />
      {banners.map((b) => (
        <Message key={b.title} tone={b.tone} title={b.title} role={b.tone === "danger" ? "alert" : "status"}>
          {b.body && <p>{b.body}</p>}
        </Message>
      ))}
      <div className="flex flex-col gap-6">
        {email}
        {(google || github) && (
          <>
            <div aria-hidden="true" className="flex items-center gap-3 text-sm text-muted">
              <span className="h-[1px] flex-1 bg-border" />
              <span>or</span>
              <span className="h-[1px] flex-1 bg-border" />
            </div>
            <fieldset className="m-[0px] flex min-w-[0px] flex-col gap-3 border-0 p-[0px]">
              <legend className="sr-only">Sign in with a provider</legend>
              {google && (
                <Provider href="/api/v0/auth/google/start" mark={<GoogleMark />}>
                  Continue with Google
                </Provider>
              )}
              {github && (
                <Provider href="/api/v0/auth/github/start" mark={<GitHubMark />}>
                  Continue with GitHub
                </Provider>
              )}
            </fieldset>
          </>
        )}
      </div>
    </FormColumn>
  );
}
