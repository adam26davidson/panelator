import type { ReactNode } from "react";

/** A message region: a bordered box on the surface with a 4px bar in its tone at the start. */
export function Message({
  tone,
  title,
  children,
  role = "status",
  onDismiss,
}: {
  tone: "ok" | "warn" | "danger" | "info";
  title: string;
  children?: ReactNode;
  role?: "status" | "alert";
  /** Shows a 44px `Dismiss` control at the top right. */
  onDismiss?: () => void;
}) {
  const bar = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", info: "bg-accent" }[tone];
  return (
    <div
      role={role}
      className="relative flex flex-col gap-2 overflow-hidden rounded-md border-(length:--line) border-border bg-surface py-3 pr-4 pl-6"
    >
      <span aria-hidden="true" className={`absolute inset-y-[0px] left-[0px] w-1 ${bar}`} />
      <p className={`font-semibold leading-tight ${onDismiss ? "pr-12" : ""}`}>{title}</p>
      {children}
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="absolute top-[0px] right-[0px] inline-flex size-tap cursor-pointer items-center justify-center rounded-sm bg-transparent text-muted hover:text-text"
        >
          <svg
            viewBox="0 0 16 16"
            aria-hidden="true"
            className="size-4 stroke-current"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
      )}
    </div>
  );
}
