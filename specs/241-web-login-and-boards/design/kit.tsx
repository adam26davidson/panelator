// Shared pieces of spec 241's design stories. Not a story file.
//
// `@panelator/web` is on main, so the buttons, the heading, the columns, the marks and the message box are the app's
// own components, imported from its source, and the classes are the app's Tailwind utilities (design.css loads the
// app's token set and adds this design's three tokens). The frame is drawn here rather than imported, because this
// spec gives it what it does not have yet: a slot at the band's end for the account control (AC-3). Everything else
// in the band is the app's `Frame` unchanged. flow.md maps every piece here to its slice.
import type { ReactNode } from "react";
import { WithProviders } from "../../../web/src/shared/lib/index.ts";
import { Button, Message } from "../../../web/src/shared/ui/index.ts";
import "./design.css";

/* ------------------------------------------------------------------ the frame with the account control */

// The brand mark of spec 112, as the app's Frame draws it.
const MARK_ROWS = ["##.", "#.#", "##.", "#..", "#.."];
const DOTS = MARK_ROWS.flatMap((row, y) => [...row].map((c, x) => ({ id: `${x}-${y}`, lit: c === "#", x, y })));

function Mark() {
  return (
    <svg viewBox="0 0 12 20" aria-hidden="true" focusable="false" className="h-6 w-auto flex-none">
      {DOTS.map((d) => (
        <circle key={d.id} className={d.lit ? "fill-accent" : "fill-border"} cx={2 + d.x * 4} cy={2 + d.y * 4} r={1.5} />
      ))}
    </svg>
  );
}

/** What the band's account control shows (AC-3). `none`: the account read is pending or failed otherwise. */
export type Account =
  | { kind: "session"; address: string; current?: "boards" | "account"; menuOpen?: boolean }
  | { kind: "signed-out"; current?: boolean }
  | { kind: "none" };

export const ADDRESS = "ada.lovelace@example.com";
export const SESSION: Extract<Account, { kind: "session" }> = { kind: "session", address: ADDRESS, current: "boards" };

const BAND_LINK =
  "inline-flex min-h-tap items-center rounded-sm px-2 font-semibold leading-tight text-text no-underline hover:text-accent-hover";
const CURRENT = "underline decoration-accent decoration-2 underline-offset-8";

function AccountControl({ account }: { account: Account }) {
  if (account.kind === "none") return null;
  if (account.kind === "signed-out")
    return (
      <nav aria-label="Account" className="ml-auto">
        <a href="/login" aria-current={account.current ? "page" : undefined} className={`${BAND_LINK} ${account.current ? CURRENT : ""}`}>
          Sign in
        </a>
      </nav>
    );
  return (
    <nav aria-label="Account" className="ml-auto flex min-w-0 items-center">
      {/* Tablet and desktop: both links in the band. */}
      <div className="hidden min-w-0 items-center gap-4 tablet:flex">
        <a
          href="/boards"
          aria-current={account.current === "boards" ? "page" : undefined}
          className={`${BAND_LINK} ${account.current === "boards" ? CURRENT : ""}`}
        >
          Boards
        </a>
        <a
          href="/account"
          aria-label={account.address}
          aria-current={account.current === "account" ? "page" : undefined}
          title={account.address}
          className={`${BAND_LINK} min-w-0 max-w-[280px] gap-2 font-normal ${account.current === "account" ? CURRENT : ""}`}
        >
          <Avatar address={account.address} />
          <span className="truncate">{account.address}</span>
        </a>
      </div>
      {/* Mobile: one menu control; the menu drops below the band over the page. */}
      <button
        type="button"
        aria-expanded={account.menuOpen ?? false}
        aria-controls="account-menu"
        aria-label={`Menu, signed in as ${account.address}`}
        className="inline-flex min-h-tap min-w-tap cursor-pointer items-center justify-center gap-2 rounded-sm border-(length:--line) border-border-strong bg-transparent px-3 font-semibold text-text tablet:hidden"
      >
        <Avatar address={account.address} />
        <span>Menu</span>
        <Chevron open={account.menuOpen ?? false} />
      </button>
      {account.menuOpen && (
        <div
          id="account-menu"
          className="absolute inset-x-[0px] top-band z-10 flex flex-col border-b-(length:--line) border-border bg-surface px-4 pb-3 shadow-[0_12px_24px_var(--color-drop)] tablet:hidden"
        >
          <p className="pt-3 pb-1 text-sm text-muted">Signed in as</p>
          <a href="/account" className="flex min-h-tap items-center gap-3 border-b-(length:--line) border-border font-semibold text-text no-underline">
            <Avatar address={account.address} />
            <span className="min-w-0 truncate">{account.address}</span>
          </a>
          <a
            href="/boards"
            aria-current={account.current === "boards" ? "page" : undefined}
            className="flex min-h-tap items-center font-semibold text-text no-underline"
          >
            Boards
          </a>
        </div>
      )}
    </nav>
  );
}

/** The address's first letter in a 28px ring; decorative, the address is the name. */
function Avatar({ address }: { address: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-[28px] flex-none items-center justify-center rounded-full border-(length:--line) border-border-strong bg-raised text-sm font-semibold text-text uppercase"
    >
      {address.charAt(0)}
    </span>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true" className={`size-3 fill-none stroke-current stroke-2 ${open ? "rotate-180" : ""}`}>
      <path d="M2 4l4 4 4-4" />
    </svg>
  );
}

/** The app's frame (spec 112) with the account control at the band's end, and the router the app's links need. */
export function Screen({ account, children }: { account: Account; children: ReactNode }) {
  return (
    <div className="design-root">
      <WithProviders>
        <div className="relative flex min-h-screen flex-col bg-bg font-sans text-base font-normal leading-normal text-text">
          <header className="relative flex h-band flex-none items-center gap-6 border-b-(length:--line) border-border bg-surface px-4 tablet:h-band-wide tablet:px-6 desktop:px-8">
            <a
              href="/"
              className="-ml-1 inline-flex min-h-tap flex-none items-center gap-2 rounded-sm px-1 text-lg font-bold leading-tight text-text no-underline"
            >
              <Mark />
              <span>panelator</span>
            </a>
            <AccountControl account={account} />
          </header>
          <main className="block min-w-0 flex-1">{children}</main>
        </div>
      </WithProviders>
    </div>
  );
}

/* ------------------------------------------------------------------ columns */

/** A form screen's column: the form width, centred, with the reading column's padding. */
export function FormColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[calc(var(--size-form)+2*var(--pad-x))] flex-col gap-8 px-(--pad-x) pt-8 pb-12 [--pad-x:var(--space-4)] tablet:pt-12 tablet:pb-16 tablet:[--pad-x:var(--space-6)] desktop:pt-16 desktop:[--pad-x:var(--space-8)]">
      {children}
    </div>
  );
}

/** A section's heading inside a page: 20px bold, as an `h2`. */
export function SectionHeading({ id, children, tone }: { id?: string; children: ReactNode; tone?: "danger" }) {
  return (
    <h2 id={id} className={`text-lg font-bold leading-tight ${tone === "danger" ? "text-danger" : "text-text"}`}>
      {children}
    </h2>
  );
}

/** An inline text link in the accent colour, 44px tall where it stands alone. */
export function TextLink({ href, children, label, alone }: { href: string; children: ReactNode; label?: string; alone?: boolean }) {
  return (
    <a
      href={href}
      aria-label={label}
      className={`text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover ${alone ? "inline-flex min-h-tap w-fit items-center" : ""}`}
    >
      {children}
    </a>
  );
}

/** The `‹ All boards` link above a board's page. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="-mb-4 inline-flex min-h-tap w-fit items-center gap-1 font-semibold text-accent no-underline hover:text-accent-hover"
    >
      <span aria-hidden="true">‹</span>
      {children}
    </a>
  );
}

/* ------------------------------------------------------------------ forms */

/**
 * A labelled text field. The label is above, the hint under the label, the field 44px tall; a refused value turns
 * the field's edge danger and shows the reason under it, joined to the field by `aria-describedby` with the hint.
 */
export function Field({
  id,
  label,
  hint,
  error,
  value = "",
  type = "text",
  mono,
  autoComplete,
  extra,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  value?: string;
  type?: "text" | "email";
  mono?: boolean;
  autoComplete?: string;
  extra?: Record<string, string>;
}) {
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold leading-tight">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="-mt-1 text-sm text-muted">
          {hint}
        </p>
      )}
      <input
        id={id}
        type={type}
        defaultValue={value}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...extra}
        className={`min-h-tap w-full rounded-sm border-(length:--line) bg-bg px-3 text-base text-text ${
          mono ? "font-mono tracking-wide" : ""
        } ${error ? "border-danger border-(length:--line-focus)" : "border-border-strong"}`}
      />
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-2 text-sm text-danger">
          <ErrorMark />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

/** A 16px ring with an exclamation mark before a field's error; decorative, the text carries the meaning. */
function ErrorMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="mt-[3px] size-4 flex-none">
      <circle cx="8" cy="8" r="7" className="fill-none stroke-danger" strokeWidth="1.5" />
      <path d="M8 4.5v4.5" className="stroke-danger" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="8" cy="11.6" r="1" className="fill-danger" />
    </svg>
  );
}

/** A full-width row of a form's actions on mobile; side by side from 720px. */
export function Actions({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3 tablet:flex-row tablet:flex-wrap">{children}</div>;
}

/* ------------------------------------------------------------------ states */

/** A page's `failed` state (AC-2): the backend unreachable or another failure, its message and `Load again`. */
export function Failed({ what, message }: { what: string; message: string }) {
  return (
    <div role="alert" className="flex max-w-reading flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold tracking-wide text-danger uppercase">Backend unreachable</h2>
        <p className="text-lg font-bold leading-tight">{what}</p>
      </div>
      <p>The app could not reach the backend. Check that it is running, then load the page again.</p>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">What the app was told</p>
        <p className="rounded-sm border-(length:--line) border-border bg-bg p-3 font-mono text-sm wrap-anywhere">{message}</p>
      </div>
      <div className="flex flex-col tablet:flex-row">
        <Button variant="primary">Load again</Button>
      </div>
    </div>
  );
}

export const UNREACHABLE = "unreachable: 502 Bad Gateway (the dev server could not reach http://127.0.0.1:8080)";

/** A notice that can be dismissed: the app's message box with a 44px close control at its top right. */
export function Notice({
  tone,
  title,
  children,
}: {
  tone: "ok" | "info" | "warn";
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="relative">
      <Message tone={tone} title={title}>
        <div className="pr-12">{children}</div>
      </Message>
      <button
        type="button"
        aria-label="Dismiss"
        className="absolute top-[0px] right-[0px] inline-flex size-tap cursor-pointer items-center justify-center rounded-sm bg-transparent text-muted hover:text-text"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 stroke-current" strokeWidth="2" strokeLinecap="round">
          <path d="M3 3l10 10M13 3L3 13" />
        </svg>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ the type-to-confirm dialog */

/**
 * The type-to-confirm dialog of AC-12 and AC-13 (`shared/ui/confirm-dialog`). The app opens a native `<dialog>` with
 * `showModal()`, so the page behind is inert and `::backdrop` takes `--color-backdrop`; the story draws the same
 * box over a backdrop that covers the whole page (absolute, so the full-page render shows it everywhere). Mobile: the full width, at the top (the on-screen keyboard rises from the bottom).
 * Tablet and desktop: `--size-dialog` wide, centred.
 */
export function ConfirmDialog({
  title,
  children,
  label,
  expected,
  typed,
  confirm,
  enabled,
  error,
}: {
  title: string;
  children: ReactNode;
  label: ReactNode;
  expected: string;
  typed: string;
  confirm: string;
  enabled: boolean;
  error?: string;
}) {
  return (
    <div className="absolute inset-[0px] z-20 flex items-start justify-center bg-backdrop tablet:items-center tablet:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-what"
        className="flex w-full flex-col gap-4 rounded-b-md border-b-(length:--line) border-border-strong bg-surface p-4 tablet:max-w-dialog tablet:rounded-md tablet:border-(length:--line) tablet:p-6"
      >
        <h2 id="confirm-title" className="text-lg font-bold leading-tight">
          {title}
        </h2>
        <div id="confirm-what" className="flex flex-col gap-3">
          {children}
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="confirm-text" className="font-semibold leading-tight">
            {label}
          </label>
          <input
            id="confirm-text"
            type="text"
            defaultValue={typed}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="confirm-state"
            className="min-h-tap w-full rounded-sm border-(length:--line-focus) border-focus bg-bg px-3 font-mono text-base text-text"
          />
          <p id="confirm-state" className="text-sm text-muted">
            {enabled ? "Matches. The button below is ready." : `Type ${expected} exactly to turn on the button.`}
          </p>
        </div>
        {error && (
          <Message tone="danger" title="It did not go through" role="alert">
            <p>{error}</p>
          </Message>
        )}
        <div className="flex flex-col-reverse gap-3 tablet:flex-row tablet:justify-end">
          <Button variant="secondary">Cancel</Button>
          <Button variant="danger" disabled={!enabled}>
            {confirm}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ a board's facts */

/** A term and its value: label above value on mobile, beside it (a fixed term column) from 720px. */
export function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b-(length:--line) border-border py-3 tablet:flex-row tablet:items-baseline tablet:gap-6">
      <dt className="text-sm font-semibold text-muted tablet:w-[176px] tablet:flex-none">{term}</dt>
      <dd className="m-[0px] min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}
