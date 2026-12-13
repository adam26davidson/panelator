import type { ReactNode } from "react";

/** A full-width screen's main region (spec 115's wide column): at most 1376px plus the frame's side padding. */
export function WideColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[calc(var(--size-wide)+2*var(--pad-x))] flex-col gap-6 px-(--pad-x) pt-6 pb-12 [--pad-x:var(--space-4)] tablet:pt-8 tablet:[--pad-x:var(--space-6)] desktop:[--pad-x:var(--space-8)]">
      {children}
    </div>
  );
}

/** A group's heading: the eyebrow look, as an `h2`. */
export function GroupHeading({ children, id, focusable }: { children: ReactNode; id?: string; focusable?: boolean }) {
  return (
    <h2
      id={id}
      tabIndex={focusable ? -1 : undefined}
      className="text-sm font-semibold tracking-wide text-muted uppercase"
    >
      {children}
    </h2>
  );
}
