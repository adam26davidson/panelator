import type { ReactNode } from "react";

/** A list of terms and their values (`dl`); put `Fact`s inside. */
export function FactList({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col border-t-(length:--line) border-border">{children}</dl>;
}

/** A term and its value: the term above the value on mobile, a fixed term column beside it from 720px. */
export function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b-(length:--line) border-border py-3 tablet:flex-row tablet:items-baseline tablet:gap-6">
      <dt className="text-sm font-semibold text-muted tablet:w-[176px] tablet:flex-none">{term}</dt>
      <dd className="m-[0px] min-w-[0px] wrap-anywhere">{children}</dd>
    </div>
  );
}
