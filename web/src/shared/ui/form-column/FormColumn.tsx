import type { ReactNode } from "react";

/** A form screen's column: the form width, centred, with the reading column's padding. */
export function FormColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[calc(var(--size-form)+2*var(--pad-x))] flex-col gap-8 px-(--pad-x) pt-8 pb-12 [--pad-x:var(--space-4)] tablet:pt-12 tablet:pb-16 tablet:[--pad-x:var(--space-6)] desktop:pt-16 desktop:[--pad-x:var(--space-8)]">
      {children}
    </div>
  );
}
