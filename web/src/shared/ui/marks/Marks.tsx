import type { ReactNode } from "react";

/** A 12px state mark before a word; decorative, the word carries the meaning. */
export function Dot({ look }: { look: "ok" | "warn" | "ring" | "muted" | "danger" }) {
  const cls = {
    ok: "border-ok bg-ok",
    warn: "border-warn bg-warn",
    ring: "border-border-strong",
    muted: "border-border bg-border",
    danger: "border-danger bg-danger",
  }[look];
  return <span aria-hidden="true" className={`size-3 flex-none rounded-full border-(length:--line-focus) ${cls}`} />;
}

/** The connection state, by word and mark: a filled green dot for Connected, a hollow ring for Offline. */
export function Connection({ connected, unknown }: { connected: boolean; unknown?: boolean }) {
  const word = unknown ? "Connection unknown" : connected ? "Connected" : "Offline";
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <Dot look={connected && !unknown ? "ok" : "ring"} />
      <span className={connected && !unknown ? "text-text" : "text-muted"}>{word}</span>
    </span>
  );
}

/** A small outlined tag: `default`, `no preview`, `not in catalogue`, a problem count. 14px. */
export function Tag({ children, tone }: { children: ReactNode; tone?: "danger" | "warn" }) {
  const cls =
    tone === "danger"
      ? "border-danger text-danger"
      : tone === "warn"
        ? "border-warn text-warn"
        : "border-border-strong text-muted";
  return (
    <span
      className={`inline-flex items-center rounded-sm border-(length:--line) px-2 text-sm leading-normal whitespace-nowrap ${cls}`}
    >
      {children}
    </span>
  );
}
