// Shared pieces of spec 379's design stories. Not a story file.
//
// `@panelator/web` is on main, so the frame, the columns, the buttons, the marks, the switches and the message box are
// the app's own components, imported from its source, and the classes are the app's Tailwind utilities (design.css
// loads the app's token set and adds this design's three sizes). What is drawn here is what this spec adds (the
// library's pieces, the upload, the chooser, the three picker fields, the notes on the panel) and what the landed
// story files do not export (the editor's regions, restated from spec 378's story as that design restates spec
// 249's). The band's account control is drawn here because the app's reads the session; it is spec 241's, unchanged.
// The engine does not run in a story: the panel is a still, and every image is a still of fixed pixels (`ART`).
// flow.md maps every piece here to its slice.
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import clockTick0 from "../../../sdk/conformance/golden/clock-default/tick-0.png";
import { WithProviders } from "../../../web/src/shared/lib/index.ts";
import {
  Button,
  Connection,
  Dot,
  Frame,
  GroupHeading,
  Message,
  Segmented,
  SettingsLink,
  Tag,
  WideColumn,
} from "../../../web/src/shared/ui/index.ts";
import "./design.css";

/* ------------------------------------------------------------------ the frame */

const ADDRESS = "ada.lovelace@example.com";
const BAND_LINK =
  "inline-flex min-h-tap items-center rounded-sm px-2 font-semibold leading-tight text-text no-underline hover:text-accent-hover";

function Avatar() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-[28px] flex-none items-center justify-center rounded-full border-(length:--line) border-border-strong bg-raised text-sm font-semibold text-text uppercase"
    >
      {ADDRESS.charAt(0)}
    </span>
  );
}

/** Spec 241's account control as landed: both links from 720px, one menu control below it. */
function AccountControl() {
  return (
    <nav aria-label="Account" className="ml-auto flex min-w-[0px] items-center">
      <div className="hidden min-w-[0px] items-center gap-4 tablet:flex">
        <a href="/boards" className={BAND_LINK}>
          Boards
        </a>
        <a href="/account" aria-label={ADDRESS} className={`${BAND_LINK} min-w-[0px] max-w-[280px] gap-2 font-normal`}>
          <Avatar />
          <span className="truncate">{ADDRESS}</span>
        </a>
      </div>
      <button
        type="button"
        aria-expanded={false}
        aria-label={`Menu, signed in as ${ADDRESS}`}
        className="inline-flex min-h-tap min-w-tap cursor-pointer items-center justify-center gap-2 rounded-sm border-(length:--line) border-border-strong bg-transparent px-3 font-semibold text-text tablet:hidden"
      >
        <Avatar />
        <span>Menu</span>
      </button>
    </nav>
  );
}

/** The app's frame with the account control and the router it needs. Every story renders inside it. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="design-root">
      <WithProviders>
        <Frame accountControl={<AccountControl />}>{children}</Frame>
      </WithProviders>
    </div>
  );
}

/* ------------------------------------------------------------------ stills of fixed pixels */

/** A still: `at` gives a pixel's colour, or null where nothing is drawn. */
export interface Art {
  w: number;
  h: number;
  at: (x: number, y: number) => string | null;
}

/** A still drawn as square pixels (one rect per run of a row), never smoothed; it fills the box it is given. */
export function Pixels({ art, style }: { art: Art; style?: CSSProperties }) {
  const runs: { x: number; y: number; n: number; c: string }[] = [];
  for (let y = 0; y < art.h; y++) {
    let x = 0;
    while (x < art.w) {
      const c = art.at(x, y);
      let n = 1;
      while (x + n < art.w && art.at(x + n, y) === c) n++;
      if (c) runs.push({ x, y, n, c });
      x += n;
    }
  }
  return (
    <svg
      viewBox={`0 0 ${art.w} ${art.h}`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className="block"
      style={style}
    >
      {runs.map((r) => (
        <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.n} height={1} fill={r.c} />
      ))}
    </svg>
  );
}

const pick = (bands: string[], t: number) => bands[Math.max(0, Math.min(bands.length - 1, Math.floor(t * bands.length)))] ?? null;

/** `sunrise`, 64 × 32: a banded sky, the sun on the horizon, the sea with its reflection. */
const SUNRISE: Art = {
  w: 64,
  h: 32,
  at: (x, y) => {
    if (y >= 22) return (x + y) % 5 === 0 && Math.abs(x - 32) < 14 - (y - 22) ? "#ffb347" : y % 3 === 0 ? "#12305c" : "#0b2244";
    if ((x - 32) ** 2 + (y - 22) ** 2 <= 81) return "#ffe066";
    return pick(["#1b2a6b", "#3b3a8a", "#7a4a9a", "#c2557f", "#f0744f", "#ff9a3d"], y / 22);
  },
};

/** `aurora`'s first frame at its thumbnail's size, 96 × 48: waving bands over a night sky. */
const AURORA: Art = {
  w: 96,
  h: 48,
  at: (x, y) => {
    if (y >= 40) return x % 7 < 4 && y < 43 ? "#0c1a14" : "#050a08";
    const v = y + 5 * Math.sin(x / 8) + 3 * Math.sin(x / 3);
    if (v < 6 || v > 30) return (x * 7 + y * 13) % 53 === 0 ? "#e9edf2" : "#070b1c";
    return pick(["#3a1f6e", "#2a6f8f", "#2fd08a", "#7dffb0", "#2fd08a", "#1b6f5a"], (v - 6) / 24);
  },
};

/** `family-photo`'s thumbnail, 96 × 72 of its 1024 × 768: sky, two hills, a field. */
const PHOTO: Art = {
  w: 96,
  h: 72,
  at: (x, y) => {
    if ((x - 74) ** 2 + (y - 14) ** 2 <= 36) return "#fff3b0";
    if (y > 52) return (x + y * 3) % 6 < 3 ? "#4f8f3a" : "#5fa044";
    if (y > 50 - 26 * Math.max(0, 1 - Math.abs(x - 30) / 34)) return "#4b5f7a";
    if (y > 50 - 18 * Math.max(0, 1 - Math.abs(x - 70) / 30)) return "#6b7f96";
    return pick(["#4a90d9", "#6aa8e6", "#8fc1f0", "#b7daf7"], y / 52);
  },
};

/** `fireworks`' first frame, 128 × 64: three bursts on black. */
const FIREWORKS: Art = {
  w: 128,
  h: 64,
  at: (x, y) => {
    for (const [cx, cy, r, c] of [
      [30, 22, 14, "#ff5a5a"],
      [92, 26, 18, "#ffd166"],
      [62, 46, 10, "#6cb6ff"],
    ] as const) {
      const d = Math.hypot(x - cx, y - cy);
      const spoke = Math.round((Math.atan2(y - cy, x - cx) / Math.PI) * 8 + 8) % 2 === 0;
      if (d < 2 || (spoke && d < r && Math.round(d) % 3 !== 0)) return c;
    }
    return "#000000";
  },
};

// A 5 × 8 cell stand-in for the host fonts' glyphs (the engine's own glyphs are not in a story): H, E, L, O.
const GLYPHS: Record<string, string[]> = {
  H: ["#..#.", "#..#.", "#..#.", "####.", "#..#.", "#..#.", "#..#.", "....."],
  E: ["####.", "#....", "#....", "###..", "#....", "#....", "####.", "....."],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "####.", "....."],
  O: [".##..", "#..#.", "#..#.", "#..#.", "#..#.", "#..#.", ".##..", "....."],
};

function textArt(text: string, color: string): Art {
  return {
    w: text.length * 5,
    h: 8,
    at: (x, y) => (GLYPHS[text.charAt(Math.floor(x / 5))]?.[y]?.charAt(x % 5) === "#" ? color : null),
  };
}

/* ------------------------------------------------------------------ fixtures */

/** An image of the list (spec 349's `Asset`), with the still the stories draw for it. */
export interface Asset {
  id: string;
  name: string;
  width: number;
  height: number;
  frames: number;
  /** A gif's length in seconds, the sum of its frames' delays. */
  seconds?: number;
  uploaded: string;
  applied?: boolean;
  art: Art;
}

export const AURORA_GIF: Asset = {
  id: "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31",
  name: "aurora",
  width: 160,
  height: 80,
  frames: 100,
  seconds: 10,
  uploaded: "12 Dec 2026",
  applied: true,
  art: AURORA,
};
export const FAMILY_PHOTO: Asset = {
  id: "5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55",
  name: "family-photo",
  width: 1024,
  height: 768,
  frames: 1,
  uploaded: "14 Dec 2026",
  art: PHOTO,
};
export const SUNRISE_PNG: Asset = {
  id: "c2a4e6f8-1b3d-4e5f-a7c9-0d2f4b6a8c10",
  name: "sunrise",
  width: 64,
  height: 32,
  frames: 1,
  uploaded: "20 Dec 2026",
  art: SUNRISE,
};
export const FIREWORKS_GIF: Asset = {
  id: "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f",
  name: "fireworks",
  width: 128,
  height: 64,
  frames: 150,
  seconds: 12,
  uploaded: "21 Dec 2026",
  art: FIREWORKS,
};

/** The list of the stories, in the backend's order: three images, one a gif, which is on the board's screen. */
export const ASSETS: Asset[] = [AURORA_GIF, FAMILY_PHOTO, SUNRISE_PNG];

/** The list's `budget`: aurora is on the board at 96 × 48, 100 frames, 1382400 bytes. */
export const BUDGET = { used_bytes: 1382400, board_bytes: 3500000, asset_bytes: 3000000 };
export const NO_BUDGET = { ...BUDGET, used_bytes: 0 };

export const UNREACHABLE = "unreachable: 502 Bad Gateway (the dev server could not reach http://127.0.0.1:8080)";

/** A size as text (spec 379 section 3): MB of 1000000 bytes with one decimal, whole kB below 0.1 MB. */
export function size(bytes: number): string {
  return bytes < 100000 ? `${Math.round(bytes / 1000)} kB` : `${Math.round(bytes / 100000) / 10} MB`;
}

/* ------------------------------------------------------------------ the library's pieces (entities/asset, widgets/asset-library) */

/**
 * A thumbnail (AC-4): the first frame in a square box on the unlit colour, scaled to fit it without smoothing.
 * `art` null is the placeholder of a request that failed or an image that is gone. Decorative: the name is beside it.
 */
export function Thumb({ asset, small }: { asset: Asset | null; small?: boolean }) {
  const box = small ? 64 : 96;
  const art = asset?.art;
  const k = art ? Math.min((box - 2) / art.w, (box - 2) / art.h) : 0;
  return (
    <span
      aria-hidden="true"
      className={`inline-flex flex-none items-center justify-center overflow-hidden rounded-sm border-(length:--line) ${
        small ? "size-16" : "size-thumb"
      } ${art ? "border-border-strong bg-panel-off" : "border-dashed border-border-strong bg-raised"}`}
    >
      {art ? (
        <Pixels art={art} style={{ width: Math.round(art.w * k), height: Math.round(art.h * k) }} />
      ) : (
        <svg viewBox="0 0 24 24" className="size-6 fill-none stroke-muted" strokeWidth="1.5" strokeLinecap="round">
          <rect x="3" y="5" width="18" height="14" rx="1.5" />
          <path d="M4 20L20 4" />
        </svg>
      )}
    </span>
  );
}

/** What an image is, as one line: its size in pixels, then `Still` or its frames and length. */
export function facts(a: Asset): string {
  const kind = a.frames === 1 ? "Still" : `${a.frames} frames, ${(a.seconds ?? 0).toFixed(1)} s`;
  return `${a.width} × ${a.height} px · ${kind}`;
}

/**
 * An image's entry (AC-2). The thumbnail, then the name, the facts, the upload day and the mark of the image on the
 * board's screen; the entry's one action after them: at the row's end from 720px, under the text below it.
 */
export function AssetRow({ asset, action, noThumb }: { asset: Asset; action: ReactNode; noThumb?: boolean }) {
  return (
    <li className="grid grid-cols-[var(--size-thumb)_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b-(length:--line) border-border py-3 tablet:grid-cols-[var(--size-thumb)_minmax(0,1fr)_auto]">
      <Thumb asset={noThumb ? null : asset} />
      <div className="flex min-w-[0px] flex-col gap-1">
        <p className="font-mono font-semibold leading-tight wrap-anywhere">{asset.name}</p>
        <p className="text-sm text-muted tabular-nums">{facts(asset)}</p>
        <p className="text-sm text-muted tabular-nums">Uploaded {asset.uploaded}</p>
        {asset.applied && (
          <p className="flex items-center gap-2 text-sm text-text">
            <Dot look="ok" />
            On the board now
          </p>
        )}
      </div>
      <div className="col-start-2 flex tablet:col-start-3">{action}</div>
    </li>
  );
}

function RowPlaceholder() {
  return (
    <li aria-hidden="true" className="flex items-center gap-4 border-b-(length:--line) border-border py-3">
      <span className="size-thumb flex-none rounded-sm bg-raised" />
      <span className="flex flex-col gap-2">
        <span className="h-6 w-[144px] rounded-sm bg-raised" />
        <span className="h-4 w-[112px] rounded-sm bg-raised" />
      </span>
    </li>
  );
}

/** A meter's or a progress bar's track with its fill; the values are always written as text beside it. */
function Track({ part, tone = "accent", ...aria }: { part: number; tone?: "accent" | "ok" } & Record<string, string | number>) {
  return (
    <div {...aria} className="h-meter overflow-hidden rounded-full border-(length:--line) border-border-strong bg-raised">
      <div className={`h-full ${tone === "ok" ? "bg-ok" : "bg-accent"}`} style={{ width: `${Math.round(part * 100)}%` }} />
    </div>
  );
}

/** The board's budget (AC-3): the meter, its three values as text, and what `used` counts. */
export function Budget({ budget }: { budget: typeof BUDGET | null }) {
  if (!budget)
    return (
      <section aria-busy="true" aria-label="Board budget" className="flex flex-col gap-2">
        <GroupHeading>Board budget</GroupHeading>
        <span className="h-meter rounded-full bg-raised" />
        <span className="h-6 w-[240px] rounded-sm bg-raised" />
      </section>
    );
  const used = size(budget.used_bytes);
  const free = size(Math.max(0, budget.board_bytes - budget.used_bytes));
  const whole = size(budget.board_bytes);
  return (
    <section aria-labelledby="budget-heading" className="flex flex-col gap-2">
      <GroupHeading id="budget-heading">Board budget</GroupHeading>
      <Track
        part={Math.min(1, budget.used_bytes / budget.board_bytes)}
        role="meter"
        aria-labelledby="budget-heading"
        aria-valuemin={0}
        aria-valuemax={budget.board_bytes}
        aria-valuenow={budget.used_bytes}
        aria-valuetext={`${used} used, ${free} free, of ${whole}`}
      />
      <p className="flex flex-wrap gap-x-6 gap-y-1 tabular-nums">
        <span>
          <strong className="font-semibold">{used}</strong> used
        </span>
        <span>
          <strong className="font-semibold">{free}</strong> free
        </span>
        <span className="text-muted">of {whole}</span>
      </p>
      <p className="text-sm text-muted">
        Used counts the images of the screen now on the board, at the sizes that screen shows them. One image may take
        at most {size(budget.asset_bytes)} there.
      </p>
    </section>
  );
}

/** The list under its heading (AC-2), or its `loading` and `empty` states. `action` gives each entry's one control. */
export function AssetList({
  assets,
  action,
  empty,
  failedThumb,
}: {
  /** null while the list loads. */
  assets: Asset[] | null;
  action: (a: Asset) => ReactNode;
  empty: ReactNode;
  /** The id of an image whose thumbnail request failed. */
  failedThumb?: string;
}) {
  if (assets && assets.length === 0) return <>{empty}</>;
  return (
    <section aria-labelledby="images-heading" aria-busy={assets === null} className="flex flex-col gap-2">
      <GroupHeading id="images-heading" focusable>
        {assets === null ? "Loading images…" : `${assets.length} ${assets.length === 1 ? "image" : "images"}`}
      </GroupHeading>
      <ul className="m-[0px] flex list-none flex-col border-t-(length:--line) border-border p-[0px]">
        {assets === null ? (
          <>
            <RowPlaceholder />
            <RowPlaceholder />
          </>
        ) : (
          assets.map((a) => <AssetRow key={a.id} asset={a} action={action(a)} noThumb={a.id === failedThumb} />)
        )}
      </ul>
    </section>
  );
}

/** The `empty` state's box (AC-2): what an image is for, and the upload. */
export function EmptyBox({ onSurface }: { onSurface?: boolean }) {
  return (
    <div
      className={`flex max-w-reading flex-col gap-3 rounded-md border-(length:--line) border-border p-4 tablet:p-6 ${onSurface ? "bg-bg" : "bg-surface"}`}
    >
      <p className="text-lg font-bold leading-tight">No images on this board yet</p>
      <p>
        An image is a picture or a gif that a widget shows on the panel. Upload one here, then choose it in a widget's
        config in the editor.
      </p>
      <UploadControl variant="primary" />
    </div>
  );
}

/* ------------------------------------------------------------------ the upload (features/asset-upload) */

export const UPLOAD_HINT = "PNG, JPEG or GIF, up to 10 MB each.";

/** `Upload images` (AC-5): a button that opens the browser's file chooser, and the rule beside it. */
export function UploadControl({ variant, disabled }: { variant: "primary" | "secondary"; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-4">
      <Button variant={variant} disabled={disabled} aria-describedby="upload-hint">
        Upload images
      </Button>
      <p id="upload-hint" className="text-sm text-muted">
        {UPLOAD_HINT}
      </p>
    </div>
  );
}

/** A file of the queue: being sent (`sent` of `bytes`), being checked (all sent, no answer yet), or waiting. */
export type Queued = { name: string; bytes: number; sent?: number };

/** The upload in progress (AC-5): the file's bar with its bytes as text, the files waiting, and the cancel. */
export function UploadQueue({ files, onSurface }: { files: Queued[]; onSurface?: boolean }) {
  const waiting = files.length - 1;
  return (
    <section
      aria-label="Uploading"
      className={`flex flex-col gap-3 rounded-md border-(length:--line) border-border p-4 ${onSurface ? "bg-bg" : "bg-surface"}`}
    >
      <ul className="m-[0px] flex list-none flex-col gap-3 p-[0px]">
        {files.map((f) => {
          const now = f.sent !== undefined;
          const checking = f.sent === f.bytes;
          const text = checking
            ? `All ${size(f.bytes)} sent. Checking the image…`
            : `${size(f.sent ?? 0)} of ${size(f.bytes)} sent`;
          return (
            <li key={f.name} className="flex flex-col gap-1">
              <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-mono font-semibold wrap-anywhere">{f.name}</span>
                {!now && <span className="text-sm text-muted">Waiting · {size(f.bytes)}</span>}
              </p>
              {now && (
                <>
                  <Track
                    part={(f.sent ?? 0) / f.bytes}
                    tone={checking ? "ok" : "accent"}
                    role="progressbar"
                    aria-label={`Uploading ${f.name}`}
                    aria-valuemin={0}
                    aria-valuemax={f.bytes}
                    aria-valuenow={f.sent ?? 0}
                    aria-valuetext={text}
                  />
                  <p className="flex justify-between gap-4 text-sm tabular-nums">
                    <span>{text}</span>
                    <span className="text-muted">{Math.round(((f.sent ?? 0) / f.bytes) * 100)}%</span>
                  </p>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col tablet:flex-row">
        <Button variant="secondary">{waiting > 0 ? `Cancel ${files.length} uploads` : "Cancel upload"}</Button>
      </div>
    </section>
  );
}

/** A failed file's message (AC-6): it keeps the file's name and stays until dismissed. */
export function UploadFailure({ file, children }: { file: string; children: ReactNode }) {
  return (
    <Message tone="danger" title={`${file} was not uploaded`} role="alert" onDismiss={() => undefined}>
      {children}
    </Message>
  );
}

/** The status region's visible line: the last upload's or delete's result (AC-5, AC-7, AC-16). */
export function StatusLine({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2">
      <Dot look="ok" />
      <span>{children}</span>
    </p>
  );
}

/* ------------------------------------------------------------------ dialogs */

const CLOSE = (
  <button
    type="button"
    aria-label="Close"
    className="-my-2 -mr-2 inline-flex size-tap flex-none cursor-pointer items-center justify-center rounded-sm bg-transparent text-muted hover:text-text"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 stroke-current" strokeWidth="2" strokeLinecap="round">
      <path d="M3 3l10 10M13 3L3 13" />
    </svg>
  </button>
);

/**
 * The app's confirm dialog (`shared/ui/confirm-dialog`) without its type-to-confirm field: the same box, backdrop and
 * focus rules. The app opens a native `<dialog>` with `showModal()`; the story draws the same box over a backdrop that
 * covers the whole page. Mobile: the full width, at the top. From 720px: `--size-dialog` wide, centred.
 */
export function PlainConfirm({ title, children, confirm }: { title: string; children: ReactNode; confirm: string }) {
  return (
    <div className="absolute inset-[0px] z-20 flex items-start justify-center bg-backdrop tablet:p-6 tablet:pt-[240px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-what"
        className="flex w-full flex-col gap-4 rounded-b-md border-b-(length:--line) border-border-strong bg-surface p-4 tablet:max-w-dialog tablet:rounded-md tablet:border-(length:--line) tablet:p-6"
      >
        <h2 id="confirm-title" className="text-lg font-bold leading-tight wrap-anywhere">
          {title}
        </h2>
        <div id="confirm-what" className="flex flex-col gap-3">
          {children}
        </div>
        <div className="flex flex-col-reverse gap-3 tablet:flex-row tablet:justify-end">
          <Button variant="secondary">Cancel</Button>
          <Button variant="danger">{confirm}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The image chooser (AC-9): a modal dialog over the editor. Mobile: a sheet that fills the viewport, its body
 * scrolling under the title. From 720px: `--size-chooser` wide, 48px from the top, at most the viewport's height less
 * 96px, the body scrolling. The story draws it at its content's height over a backdrop that covers the whole page.
 */
export function Chooser({ placement, children }: { placement: string; children: ReactNode }) {
  return (
    <div className="absolute inset-[0px] z-20 flex items-start justify-center bg-backdrop tablet:px-6 tablet:pt-12">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="chooser-title"
        className="flex min-h-screen w-full flex-col bg-surface tablet:min-h-[0px] tablet:max-w-chooser tablet:rounded-md tablet:border-(length:--line) tablet:border-border-strong"
      >
        <div className="flex items-start justify-between gap-4 border-b-(length:--line) border-border p-4 tablet:px-6">
          <div className="flex min-w-[0px] flex-col gap-1">
            <h2 id="chooser-title" tabIndex={-1} className="text-lg font-bold leading-tight">
              Choose an image
            </h2>
            <p className="text-sm text-muted">
              For <span className="font-mono text-text">{placement}</span>, from the images of{" "}
              <span className="font-mono text-text">kitchen</span>.
            </p>
          </div>
          {CLOSE}
        </div>
        <div className="flex flex-col gap-6 p-4 tablet:p-6">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the panel's still */

export interface Panel {
  width: number;
  height: number;
}

/** What the still draws in a placement: the clock's golden frame, a still, or nothing (the key left out, AC-14). */
type Draw = { kind: "clock" } | { kind: "art"; art: Art } | { kind: "text"; text: string; color: string; cell: 8 | 16 } | { kind: "nothing" };

export interface Placed {
  id: string;
  widget: { namespace: string; name: string; version: string };
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  draw: Draw;
  /** AC-15's note on the placement's outline. */
  note?: "loading image" | "image failed";
}

const drawOrder = (placements: Placed[]): Placed[] =>
  placements
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.z - b.p.z || a.i - b.i)
    .map((e) => e.p);

// The clock's default config at 64 × 32 draws its ground at x 0, y 3, 64 × 26 (spec 216's design).
const GROUND = { x: 0, y: 3, width: 64, height: 26 };

function FrameLayer({ placements, scale }: { placements: Placed[]; scale: number }) {
  return (
    <>
      {drawOrder(placements).map((p) => {
        const d = p.draw;
        if (d.kind === "nothing") return null;
        if (d.kind === "clock")
          return (
            <div
              key={p.id}
              className="absolute overflow-hidden"
              style={{ left: (p.x + GROUND.x) * scale, top: (p.y + GROUND.y) * scale, width: GROUND.width * scale, height: GROUND.height * scale }}
            >
              <img
                src={clockTick0}
                alt=""
                width={64}
                height={32}
                className="block max-w-none [image-rendering:pixelated]"
                style={{ width: 64 * scale, height: 32 * scale, marginLeft: -GROUND.x * scale, marginTop: -GROUND.y * scale }}
              />
            </div>
          );
        const box = { left: p.x * scale, top: p.y * scale, width: p.width * scale, height: p.height * scale };
        if (d.kind === "art")
          return (
            <div key={p.id} className="absolute overflow-hidden" style={box}>
              <Pixels art={d.art} style={{ width: box.width, height: box.height }} />
            </div>
          );
        const art = textArt(d.text, d.color);
        const k = (d.cell / 8) * scale;
        return (
          <div key={p.id} className="absolute overflow-hidden" style={box}>
            <Pixels art={art} style={{ width: art.w * k, height: art.h * k, marginLeft: 2 * scale, marginTop: 2 * scale }} />
          </div>
        );
      })}
    </>
  );
}

const DISCS: CSSProperties = {
  maskImage:
    "radial-gradient(circle at center, #000 calc(var(--led) * 0.375 - 0.5px), transparent calc(var(--led) * 0.375 + 0.5px))",
  maskSize: "var(--led) var(--led)",
  maskRepeat: "repeat",
};

/**
 * The panel view of the editor as spec 230's design draws it (the well, the whole-number scale, the outlines and the
 * handle), with what this spec adds: an image placement's still, and AC-15's note on a placement's outline, a chip in
 * the look of spec 230's `no preview` chip, centred on the placement, with a mark before its words.
 */
function LedPanel({ panel, placements, selected, label }: { panel: Panel; placements: Placed[]; selected?: string; label: string }) {
  const well = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = well.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const room = el.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight) - 2;
      setScale(Math.max(1, Math.floor(room / panel.width)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [panel.width]);
  const led = scale >= 3;
  const size = { width: panel.width * scale, height: panel.height * scale, "--led": `${scale}px` } as CSSProperties;
  const order = drawOrder(placements);
  const sel = placements.find((p) => p.id === selected);
  const box = (p: Placed) => ({ left: p.x * scale, top: p.y * scale, width: p.width * scale, height: p.height * scale });
  return (
    <div
      ref={well}
      className="-mx-4 overflow-x-auto border-y-(length:--line) border-border bg-surface py-3 tablet:mx-[0px] tablet:rounded-md tablet:border-(length:--line) tablet:p-4"
    >
      <div className="mx-auto w-fit border-(length:--line) border-border-strong bg-panel-off">
        <div role="img" aria-label={label} tabIndex={0} className="relative isolate" style={size}>
          <div className="absolute inset-[0px] overflow-hidden" style={led ? DISCS : undefined}>
            <FrameLayer placements={placements} scale={scale} />
          </div>
          {led && (
            <div aria-hidden="true" className="led-glow absolute inset-[0px] overflow-hidden">
              <FrameLayer placements={placements} scale={scale} />
            </div>
          )}
          {order
            .filter((p) => p.id !== selected)
            .map((p) => (
              <div
                key={p.id}
                aria-hidden="true"
                className="pointer-events-none absolute border-(length:--line) border-dashed border-placement shadow-[0_0_0_1px_var(--color-panel-off)]"
                style={box(p)}
              />
            ))}
          {sel && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute border-(length:--line-focus) border-select shadow-[0_0_0_1px_var(--color-panel-off),inset_0_0_0_1px_var(--color-panel-off)]"
              style={box(sel)}
            >
              <span className="absolute right-[-9px] bottom-[-9px] size-[14px] border-(length:--line) border-panel-off bg-select" />
            </div>
          )}
          {order
            .filter((p) => p.note)
            .map((p) => (
              <div key={`note-${p.id}`} className="pointer-events-none absolute flex items-center justify-center" style={box(p)}>
                <span className="inline-flex items-center gap-2 rounded-sm bg-surface px-2 text-sm font-semibold whitespace-nowrap text-text">
                  <Dot look={p.note === "image failed" ? "danger" : "ring"} />
                  {p.note}
                </span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the editor's regions (specs 230, 249 and 378, as landed) */

export const PANEL: Panel = { width: 128, height: 64 };
export const CLOCK = { namespace: "panelator", name: "clock", version: "0.1.0" };
/** The stories' image widget and text widget: their mocked manifests name the pickers (no catalogue widget does yet). */
export const IMAGE = { namespace: "panelator", name: "image", version: "0.1.0" };
export const TEXT = { namespace: "panelator", name: "text", version: "0.1.0" };

export const CLOCK_1: Placed = { id: "clock-1", widget: CLOCK, x: 0, y: 0, width: 64, height: 32, z: 0, draw: { kind: "clock" } };

function Head() {
  return (
    <div className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between tablet:gap-6">
      <div className="flex min-w-[0px] flex-col gap-2">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a
            href="/boards"
            className="-ml-1 inline-flex min-h-tap items-center gap-1 rounded-sm px-1 font-mono text-base font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            <span aria-hidden="true" className="font-sans text-xl leading-none">
              ‹
            </span>
            kitchen
            <span className="sr-only">, all boards</span>
          </a>
          <Connection connected />
          <SettingsLink id="b1" name="kitchen" />
        </p>
        <h1 tabIndex={-1} className="text-xl font-bold leading-tight tablet:text-2xl">
          Morning
        </h1>
      </div>
      <label className="flex flex-col gap-1 tablet:w-[240px]">
        <span className="text-sm text-muted">Screen</span>
        <select defaultValue="Morning" className="min-h-tap rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text">
          <option>Evening</option>
          <option>Morning</option>
        </select>
      </label>
    </div>
  );
}

type Status = "Unsaved changes" | "Saved, not applied";
const SENTENCE: Record<Status, string> = {
  "Unsaved changes": "Only this tab has these changes. Save keeps them; Apply also sends them to the board.",
  "Saved, not applied": "Saved. The board still shows the screen last applied.",
};

function StatusBar({ status }: { status: Status }) {
  return (
    <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-3 tablet:flex-row tablet:items-center tablet:gap-6 tablet:p-4">
      <div className="flex min-w-[0px] flex-1 flex-col gap-1">
        <p role="status" className="flex items-center gap-2 font-semibold">
          <Dot look={status === "Unsaved changes" ? "warn" : "ring"} />
          {status}
        </p>
        <p className="text-sm text-muted">{SENTENCE[status]}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 tablet:flex tablet:flex-none">
        <Button variant="secondary" disabled={status !== "Unsaved changes"}>
          Save
        </Button>
        <Button variant="primary">Apply</Button>
      </div>
    </div>
  );
}

function ViewControls() {
  return (
    <div className="flex flex-col gap-3 tablet:grid tablet:grid-cols-[auto_minmax(0,1fr)_auto] tablet:items-center tablet:gap-x-6 tablet:gap-y-2">
      <Segmented label="Show on the panel" options={["Draft", "Applied"] as const} value="Draft" />
      <p className="min-w-[0px] text-sm text-muted">
        Board timezone: <span className="font-mono font-semibold text-text">Europe/Berlin</span>
      </p>
      <div className="tablet:col-start-3 tablet:row-start-1">
        <Segmented label="Look" options={["LED look", "Raw pixels"] as const} value="LED look" />
      </div>
      <p className="text-sm text-muted tablet:col-span-3">
        The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still
        runs here.
      </p>
    </div>
  );
}

function Layers({ placements, selected, problems }: { placements: Placed[]; selected: string; problems?: Record<string, number> }) {
  return (
    <section aria-labelledby="layers" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <GroupHeading id="layers">Layers</GroupHeading>
        <p className="text-sm text-muted">Front first</p>
      </div>
      <ul role="listbox" aria-label="Layers, front first" className="m-[0px] flex list-none flex-col border-t-(length:--line) border-border p-[0px]">
        {drawOrder(placements)
          .reverse()
          .map((p) => {
            const on = p.id === selected;
            const count = problems?.[p.id] ?? 0;
            return (
              <li
                key={p.id}
                role="option"
                aria-selected={on}
                className={`relative flex min-h-tap flex-col justify-center gap-1 border-b-(length:--line) border-border py-2 pr-2 pl-4 ${
                  on ? "bg-accent-soft" : "cursor-pointer hover:bg-raised"
                }`}
              >
                {on && <span aria-hidden="true" className="absolute inset-y-[0px] left-[0px] w-1 bg-select" />}
                <p className="flex flex-wrap items-center gap-2 font-mono font-semibold">
                  {p.id}
                  {count > 0 && <Tag tone="danger">{count === 1 ? "1 problem" : `${count} problems`}</Tag>}
                </p>
                <p className="text-sm text-muted">
                  <span className="font-mono">
                    {p.widget.name} {p.widget.version}
                  </span>{" "}
                  · <span className="tabular-nums">{`${p.width} × ${p.height}`}</span>
                </p>
              </li>
            );
          })}
      </ul>
    </section>
  );
}

function Inspector({ p, children }: { p: Placed; children: ReactNode }) {
  return (
    <section aria-labelledby="inspector" className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <GroupHeading id="inspector">Selected widget</GroupHeading>
        <p className="font-mono text-lg font-semibold leading-tight">{p.id}</p>
        <p className="font-mono text-sm text-muted">
          {p.widget.namespace}/{p.widget.name} {p.widget.version}
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Position and size, in LEDs</legend>
        <div className="grid grid-cols-4 gap-3">
          {(
            [
              ["X", p.x],
              ["Y", p.y],
              ["Width", p.width],
              ["Height", p.height],
            ] as const
          ).map(([label, value]) => (
            <label key={label} className="flex min-w-[0px] flex-col gap-1">
              <span className="text-sm text-muted">{label}</span>
              <input
                type="number"
                defaultValue={value}
                className="min-h-tap w-full min-w-[0px] rounded-sm border-(length:--line) border-border-strong bg-bg px-3 font-mono text-base text-text tabular-nums"
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-2">
        <GroupHeading>Config</GroupHeading>
        <div role="tablist" aria-label="Config editor" className="flex">
          {["Form", "JSON"].map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === "Form"}
              className={`min-h-tap flex-1 cursor-pointer border-b-(length:--line-focus) font-semibold ${
                t === "Form" ? "border-accent text-text" : "border-border text-muted"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="flex flex-col">
          {children}
        </div>
      </div>
    </section>
  );
}

/**
 * The editor with one placement selected and its config form given as `form`. `message` is the save or apply
 * message's place (spec 230), `previewError` the place of the preview's failure under the caption (spec 230 AC-13),
 * `overlay` a dialog over the page.
 */
export function Editor({
  placements,
  selected,
  form,
  status = "Unsaved changes",
  message,
  previewError,
  problems,
  overlay,
}: {
  placements: Placed[];
  selected: string;
  form: ReactNode;
  status?: Status;
  message?: ReactNode;
  previewError?: ReactNode;
  problems?: Record<string, number>;
  overlay?: ReactNode;
}) {
  const sel = placements.find((p) => p.id === selected);
  const n = placements.length;
  return (
    <Screen>
      <WideColumn>
        <Head />
        <StatusBar status={status} />
        {message}
        <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-inspector)]">
          <div className="flex min-w-[0px] flex-col gap-3">
            <ViewControls />
            <LedPanel
              panel={PANEL}
              placements={placements}
              selected={selected}
              label={`Draft of Morning, ${PANEL.width} by ${PANEL.height} LEDs, ${n} widgets`}
            />
            <p className="text-sm text-muted">
              <span className="tabular-nums">
                {PANEL.width} × {PANEL.height} LEDs.
              </span>{" "}
              Drag a widget to move it, drag its corner handle to resize. On the panel: arrow keys move by 1 LED, Shift
              + arrow by 8; Alt + arrow resizes.
            </p>
            {previewError}
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" aria-expanded={false}>
                + Add widget
              </Button>
              <p className="text-sm text-muted">{n} of 16 widgets</p>
            </div>
          </div>
          <div className="grid min-w-[0px] content-start gap-8 tablet:grid-cols-[var(--size-side)_minmax(0,1fr)] desktop:grid-cols-1">
            <Layers placements={placements} selected={selected} problems={problems} />
            {sel && <Inspector p={sel}>{form}</Inspector>}
          </div>
        </div>
      </WideColumn>
      {overlay}
    </Screen>
  );
}

/* ------------------------------------------------------------------ the form's fields (features/config-form) */

/** The control at a field's label, as the app's form has it: `default`, or the control that removes the key. */
type Mark = { tag: string } | { remove: string; name: string };

/**
 * A field of the generated form as the app's `ConfigForm` draws it: the label and its mark on one 44px line, the
 * control, the help text, and the field's message in danger when there is one.
 */
export function FormField({
  label,
  mark,
  help,
  error,
  children,
}: {
  label: string;
  mark: Mark;
  help: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-b-(length:--line) border-border py-3">
      <div className="flex min-h-tap items-center justify-between gap-3">
        <span className="font-semibold">{label}</span>
        {"tag" in mark ? (
          <Tag>{mark.tag}</Tag>
        ) : (
          <button
            type="button"
            aria-label={mark.name}
            className="-my-2 min-h-tap cursor-pointer rounded-sm px-2 text-sm font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            {mark.remove}
          </button>
        )}
      </div>
      {children}
      <p className="text-sm text-muted">{help}</p>
      {error && (
        <p className="flex items-start gap-2 text-sm text-danger">
          <span className="flex h-[1lh] flex-none items-center">
            <Dot look="danger" />
          </span>
          <span className="wrap-anywhere">{error}</span>
        </p>
      )}
    </div>
  );
}

const INPUT = "min-h-tap w-full rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text";

/** A plain text field of the form, as today. */
export function TextField({ value }: { value: string }) {
  return (
    <FormField label="Text" mark={{ remove: "Use default", name: "Use default for Text" }} help="What the widget shows.">
      <input type="text" defaultValue={value} className={INPUT} />
    </FormField>
  );
}

/** One choice of a single-choice group: a native radio (arrow keys move the choice), its name and a few words. */
function Choice({
  group,
  name,
  words,
  checked,
  tag,
}: {
  group: string;
  name: string;
  words: string;
  checked: boolean;
  tag?: string;
}) {
  return (
    <label
      className={`flex min-h-tap cursor-pointer items-center gap-3 rounded-sm border-(length:--line) px-3 py-2 ${
        checked ? "border-accent bg-accent-soft" : "border-border hover:bg-raised"
      }`}
    >
      <input type="radio" name={group} defaultChecked={checked} className="size-6 flex-none accent-accent" />
      <span className="flex min-w-[0px] flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-x-2 font-semibold">
          {name}
          {tag && <Tag tone="warn">{tag}</Tag>}
        </span>
        <span className="text-sm text-muted">{words}</span>
      </span>
    </label>
  );
}

/** A warning inside a field: the warn mark, then the words; never colour alone. */
function Warning({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex gap-2 rounded-sm border-(length:--line) border-warn p-3 text-sm">
      <span className="flex h-[1lh] flex-none items-center">
        <Dot look="warn" />
      </span>
      <div className="flex min-w-[0px] flex-col gap-1">{children}</div>
    </div>
  );
}

/* ---- the image field (AC-9) */

export type Fit = "contain" | "cover" | "stretch";
const FITS: [Fit, string][] = [
  ["contain", "The whole image, with unlit bars where it does not fill the widget."],
  ["cover", "Fills the widget; the image's edges are cut off."],
  ["stretch", "Fills the widget; the image's shape is not kept."],
];

export type ImageValue =
  | { kind: "none" }
  | {
      kind: "chosen";
      asset: Asset;
      fit: Fit;
      /** The placement's width and height. */
      at: [number, number];
      /** The draft's distinct frames together, when they are over the board's budget or more than 32. */
      draft?: { bytes: number; names: number };
      /** The backend's problem at this property (AC-12). */
      problem?: string;
    }
  | { kind: "deleted" }
  | { kind: "list-failed"; message: string };

const IMAGE_HELP = "The picture or gif this widget shows.";

/** The image field in its states. `Choose image` opens the chooser; focus comes back to it when the chooser closes. */
export function ImageField({ value }: { value: ImageValue }) {
  const remove: Mark = { remove: "Remove", name: "Remove Image" };
  if (value.kind === "none")
    return (
      <FormField label="Image" mark={{ tag: "none" }} help={IMAGE_HELP}>
        <div className="flex items-center gap-3">
          <Thumb asset={null} small />
          <p className="text-muted">No image chosen.</p>
        </div>
        <Button variant="secondary">Choose image</Button>
      </FormField>
    );
  if (value.kind === "deleted")
    return (
      <FormField label="Image" mark={remove} help={IMAGE_HELP}>
        <div className="flex items-center gap-3">
          <Thumb asset={null} small />
          <p className="min-w-[0px] font-semibold">This image was deleted.</p>
        </div>
        <Warning>
          <p>It is no longer among the board's images, so the widget shows nothing in its place. Choose another, or remove it.</p>
        </Warning>
        <Button variant="secondary">Choose image</Button>
      </FormField>
    );
  if (value.kind === "list-failed")
    return (
      <FormField label="Image" mark={remove} help={IMAGE_HELP}>
        <div role="alert" className="flex flex-col gap-2 rounded-sm border-(length:--line) border-danger p-3">
          <p className="font-semibold text-danger">The board's images could not be loaded</p>
          <p className="text-sm">The image this widget names is kept. It can be shown and changed here once the images load.</p>
          <p className="rounded-sm bg-surface p-2 font-mono text-sm wrap-anywhere">{value.message}</p>
          <Button variant="secondary">Load again</Button>
        </div>
      </FormField>
    );
  const { asset, fit, at, draft, problem } = value;
  const frame = at[0] * at[1] * 3;
  const bytes = frame * asset.frames;
  const over = bytes > BUDGET.asset_bytes;
  return (
    <FormField label="Image" mark={remove} help={IMAGE_HELP} error={problem}>
      <div className="flex items-center gap-3">
        <Thumb asset={asset} small />
        <div className="flex min-w-[0px] flex-col">
          <p className="font-mono font-semibold wrap-anywhere">{asset.name}</p>
          <p className="text-sm text-muted tabular-nums">{facts(asset)}</p>
        </div>
      </div>
      <Button variant="secondary">Choose image</Button>
      <fieldset className="m-[0px] flex min-w-[0px] flex-col gap-2 border-none p-[0px]">
        <legend className="mb-2 p-[0px] text-sm font-semibold">Fit</legend>
        {FITS.map(([f, words]) => (
          <Choice key={f} group="fit" name={f} words={words} checked={f === fit} />
        ))}
      </fieldset>
      <p className="text-sm tabular-nums">
        On the board at {at[0]} × {at[1]}: <strong className="font-semibold">{size(bytes)}</strong>
        <span className="text-muted"> of the {size(BUDGET.asset_bytes)} one image may take.</span>
      </p>
      {over && (
        <Warning>
          <p className="font-semibold">Too large at this size</p>
          <p>
            At most {Math.floor(BUDGET.asset_bytes / frame)} of its {asset.frames} frames fit at {at[0]} × {at[1]}. The
            screen cannot be applied like this: make the widget smaller or choose another image. The preview leaves the
            image out.
          </p>
        </Warning>
      )}
      {draft && (
        <Warning>
          <p className="font-semibold">The draft's images are over the board's budget</p>
          <p>
            Together they take {size(draft.bytes)} of the board's {size(BUDGET.board_bytes)}, as {draft.names} of at
            most 32 different images and sizes. The screen cannot be applied like this.
          </p>
        </Warning>
      )}
    </FormField>
  );
}

/* ---- the font field (AC-10) */

/** AC-10's table: the host fonts. */
export const FONTS: { id: number; name: string; cell: 8 | 16; since: string }[] = [
  { id: 1, name: "Spleen 5×8", cell: 8, since: "0.1" },
  { id: 2, name: "Spleen 8×16", cell: 16, since: "0.1" },
  { id: 3, name: "Unifont", cell: 16, since: "0.2" },
  { id: 4, name: "Unscii-8", cell: 8, since: "0.2" },
];

/** The font field: one choice among the fonts offered; a value not offered is shown as `Font <id>` until changed. */
export function FontField({ value, offered = [1, 2, 3, 4], written }: { value: number; offered?: number[]; written?: boolean }) {
  const known = offered.includes(value);
  return (
    <FormField
      label="Font"
      mark={written ? { remove: "Use default", name: "Use default for Font" } : { tag: "default" }}
      help="The font of the text. The preview shows it."
      error={known ? undefined : `Font ${value} is not available to this widget. Choose another.`}
    >
      <div role="radiogroup" aria-label="Font" className="flex flex-col gap-2">
        {!known && <Choice group="font" name={`Font ${value}`} words="Kept until you choose another." checked tag="not available" />}
        {FONTS.filter((f) => offered.includes(f.id)).map((f) => (
          <Choice key={f.id} group="font" name={f.name} words={`${f.cell} px tall`} checked={f.id === value} />
        ))}
      </div>
    </FormField>
  );
}

/* ---- the colour field (AC-11) */

/** AC-11's presets with the names their controls have. */
export const PRESETS: [string, string][] = [
  ["#ffffff", "White"],
  ["#ff0000", "Red"],
  ["#ff8000", "Orange"],
  ["#ffff00", "Yellow"],
  ["#00ff00", "Green"],
  ["#00ffff", "Cyan"],
  ["#0000ff", "Blue"],
  ["#ff00ff", "Magenta"],
];

/**
 * The colour field. `value` is the config's (or the schema's default); `text` is what stands in the text field, which
 * differs from the value while it is not six hexadecimal digits (`invalid`) or is typed in another spelling.
 */
export function ColorField({ value, written, text, invalid }: { value: string; written?: boolean; text?: string; invalid?: boolean }) {
  const preset = PRESETS.find(([hex]) => hex === value);
  return (
    <FormField
      label="Colour"
      mark={written ? { remove: "Use default", name: "Use default for Colour" } : { tag: "default" }}
      help="The colour of the text."
    >
      <p className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="size-tap flex-none rounded-sm border-(length:--line) border-border-strong"
          style={{ background: value }}
        />
        <span className="flex flex-col">
          <span className="font-mono font-semibold">{value}</span>
          <span className="text-sm text-muted">{preset ? preset[1] : "Custom colour"}</span>
        </span>
      </p>
      <fieldset className="m-[0px] grid min-w-[0px] grid-cols-4 gap-2 border-none p-[0px]">
        <legend className="mb-2 p-[0px] text-sm font-semibold">Presets</legend>
        {PRESETS.map(([hex, name]) => {
          const on = hex === value;
          return (
            <button
              key={hex}
              type="button"
              aria-pressed={on}
              className={`flex min-h-tap min-w-[0px] cursor-pointer flex-col items-center gap-1 rounded-sm border-(length:--line-focus) bg-transparent p-1 text-sm ${
                on ? "border-focus font-semibold text-text" : "border-transparent text-muted hover:bg-raised"
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-6 w-full items-center justify-center rounded-sm border-(length:--line) border-border-strong"
                style={{ background: hex }}
              >
                {on && (
                  <svg viewBox="0 0 16 16" className="size-4 fill-none stroke-panel-off" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M3 8.5l3.5 3.5L13 4.5" />
                  </svg>
                )}
              </span>
              {name}
            </button>
          );
        })}
      </fieldset>
      <div className="flex items-end gap-3">
        <label className="flex min-w-[0px] flex-1 flex-col gap-1">
          <span className="text-sm font-semibold">Hex</span>
          <input
            type="text"
            defaultValue={text ?? value}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={invalid || undefined}
            aria-describedby="hex-hint"
            className={`${INPUT} font-mono ${invalid ? "border-(length:--line-focus) border-danger" : ""}`}
          />
        </label>
        <label className="flex flex-none flex-col gap-1">
          <span className="text-sm font-semibold">Pick</span>
          <input
            type="color"
            defaultValue={value}
            aria-label="Pick a colour"
            className="size-tap cursor-pointer rounded-sm border-(length:--line) border-border-strong bg-bg p-1"
          />
        </label>
      </div>
      {invalid ? (
        <p id="hex-hint" className="flex items-start gap-2 text-sm text-danger">
          <span className="flex h-[1lh] flex-none items-center">
            <Dot look="danger" />
          </span>
          <span>
            Type six hex digits, such as <span className="font-mono">ff8000</span>. The colour is still{" "}
            <span className="font-mono">{value}</span>.
          </span>
        </p>
      ) : (
        <p id="hex-hint" className="text-sm text-muted">
          Six hex digits, upper or lower case, with or without <span className="font-mono">#</span>.
        </p>
      )}
    </FormField>
  );
}

/** The text widget's placement of the font and colour stories, drawn in the font's cell height and the colour. */
export function textPlaced(color: string, cell: 8 | 16 | null): Placed {
  return {
    id: "text-1",
    widget: TEXT,
    x: 64,
    y: 34,
    width: 60,
    height: 20,
    z: 1,
    draw: cell ? { kind: "text", text: "HELLO", color, cell } : { kind: "nothing" },
  };
}
