import { Link, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useSession } from "@/entities/session";

const BAND_LINK =
  "inline-flex min-h-tap items-center rounded-sm px-2 font-semibold leading-tight text-text no-underline hover:text-accent-hover aria-[current=page]:underline aria-[current=page]:decoration-accent aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8";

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
    <svg
      viewBox="0 0 12 12"
      aria-hidden="true"
      className={`size-3 fill-none stroke-current stroke-2 ${open ? "rotate-180" : ""}`}
    >
      <path d="M2 4l4 4 4-4" />
    </svg>
  );
}

/** What the control shows (spec 241 AC-3); stories pass it directly, the app derives it from the account read. */
export type AccountView =
  | { kind: "session"; address: string; menuOpen?: boolean }
  | { kind: "signed-out" }
  | { kind: "none" };

export function AccountControlView({ view }: { view: AccountView }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(view.kind === "session" && (view.menuOpen ?? false));
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  // A story may start with the menu open; that open moves no focus.
  const initiallyOpen = useRef(open);
  const lastPath = useRef(pathname);

  // A route change closes the menu.
  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      setOpen(false);
    }
  }, [pathname]);
  // Open: focus the first link; Escape and a click outside close it and return focus to `Menu`.
  useEffect(() => {
    if (!open) {
      if (opened.current) button.current?.focus();
      return;
    }
    if (!initiallyOpen.current) panel.current?.querySelector("a")?.focus();
    initiallyOpen.current = false;
    opened.current = true;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const outside = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (!panel.current?.contains(e.target) && !button.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", outside);
    };
  }, [open]);

  if (view.kind === "none") return null;
  if (view.kind === "signed-out")
    return (
      <nav aria-label="Account" className="ml-auto">
        <Link to="/login" className={BAND_LINK}>
          Sign in
        </Link>
      </nav>
    );
  const { address } = view;
  const menu: ReactNode = open && (
    <div
      ref={panel}
      id="account-menu"
      className="absolute inset-x-[0px] top-band z-10 flex flex-col border-b-(length:--line) border-border bg-surface px-4 pb-3 shadow-[0_12px_24px_var(--color-drop)] tablet:hidden"
    >
      <p className="pt-3 pb-1 text-sm text-muted">Signed in as</p>
      <Link
        to="/account"
        className="flex min-h-tap items-center gap-3 border-b-(length:--line) border-border font-semibold text-text no-underline"
      >
        <Avatar address={address} />
        <span className="min-w-[0px] truncate">{address}</span>
      </Link>
      <Link to="/boards" className="flex min-h-tap items-center font-semibold text-text no-underline">
        Boards
      </Link>
    </div>
  );
  return (
    <nav aria-label="Account" className="ml-auto flex min-w-[0px] items-center">
      <div className="hidden min-w-[0px] items-center gap-4 tablet:flex">
        <Link to="/boards" className={BAND_LINK}>
          Boards
        </Link>
        <Link
          to="/account"
          aria-label={address}
          title={address}
          className={`${BAND_LINK} min-w-[0px] max-w-[280px] gap-2 font-normal`}
        >
          <Avatar address={address} />
          <span className="truncate">{address}</span>
        </Link>
      </div>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label={`Menu, signed in as ${address}`}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-tap min-w-tap cursor-pointer items-center justify-center gap-2 rounded-sm border-(length:--line) border-border-strong bg-transparent px-3 font-semibold text-text tablet:hidden"
      >
        <Avatar address={address} />
        <span>Menu</span>
        <Chevron open={open} />
      </button>
      {menu}
    </nav>
  );
}

/** The band's account control (AC-3): a session shows `Boards` and the address, signed out `Sign in`, else nothing. */
export function AccountControl() {
  const { session } = useSession();
  if (session.state === "in") return <AccountControlView view={{ kind: "session", address: session.account.email }} />;
  if (session.state === "out") return <AccountControlView view={{ kind: "signed-out" }} />;
  return null;
}
