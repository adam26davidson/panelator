import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PixelSegments } from "../pixel/controls";
import { PixelLogo } from "../pixel/PixelLogo";
import type { PixelTheme } from "../pixel/theme";
import "./frame.css";

const THEMES = [
  {
    label: "Wave",
    value: "wave",
    icon: (
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 12 12" fill="currentColor">
        <path d="M0 5h2V3h3v2h2v2h3V5h2v3h-2v1H7V8H5V6H2v1H0z" />
      </svg>
    ),
  },
  {
    label: "Loop",
    value: "loop",
    icon: (
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 12 12" fill="currentColor">
        <path fillRule="evenodd" d="M2 3h8v1h1v4h-1v1H2V8H1V4h1zm1 2v2h6V5z" />
      </svg>
    ),
  },
] as const;

// The brand mark: a dot-matrix "p", five rows of three dots. It is a logo, not a panel: it has no relation to any
// board's geometry.
const MARK_ROWS = ["##.", "#.#", "##.", "#..", "#.."];

const DOTS = MARK_ROWS.flatMap((row, y) => [...row].map((c, x) => ({ id: `${x}-${y}`, lit: c === "#", x, y })));

function Mark() {
  return (
    <svg viewBox="0 0 12 20" aria-hidden="true" focusable="false" className="h-6 w-auto flex-none">
      {DOTS.map((d) => (
        <circle
          key={d.id}
          className={d.lit ? "fill-accent group-hover:fill-accent-hover" : "fill-border"}
          cx={2 + d.x * 4}
          cy={2 + d.y * 4}
          r={1.5}
        />
      ))}
    </svg>
  );
}

/**
 * The frame every screen is shown inside: a banner with the product's name as the link home, and the main region.
 * The slot at the band's end holds the account control (spec 241 AC-3); the band keeps its height when it is empty.
 */
export function Frame({
  children,
  accountControl,
  pixel,
}: {
  children: ReactNode;
  accountControl?: ReactNode;
  pixel?: readonly [PixelTheme, (theme: PixelTheme) => void];
}) {
  if (pixel)
    return (
      <div data-pixel-theme={pixel[0]} className="pixel-frame">
        <header className="pixel-banner">
          <div className="pixel-bar">
            <Link to="/" aria-label="panelator" className="pixel-home">
              <PixelLogo />
            </Link>
            <PixelSegments label="Theme" options={THEMES} value={pixel[0]} onChange={pixel[1]} />
            {accountControl}
          </div>
        </header>
        <main>{children}</main>
      </div>
    );
  return (
    <div className="relative flex min-h-screen flex-col bg-bg font-sans text-base font-normal leading-normal text-text">
      <header className="relative flex h-band flex-none items-center gap-6 border-b-(length:--line) border-border bg-surface px-4 tablet:h-band-wide tablet:px-6 desktop:px-8">
        <Link
          to="/"
          className="group -ml-1 inline-flex min-h-tap items-center gap-2 rounded-sm px-1 text-lg font-bold leading-tight text-text no-underline"
        >
          <Mark />
          <span>panelator</span>
        </Link>
        {accountControl}
      </header>
      <main className="block min-w-[0px] flex-1">{children}</main>
    </div>
  );
}
