import { type ReactNode, useId } from "react";
import { errorCopy, NOT_IN_DRAFT, summaryHeading } from "@/entities/board";
import type { AppliedScreen, WidgetErrorReport } from "@/shared/api";
import { Dot } from "@/shared/ui";

export const reportedAt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

/** What an error says: the fact, the remedy, the board's own word and when it was reported (spec 382 AC-10, AC-11). */
export function ErrorBody({
  error,
  firmware,
  between,
}: {
  error: WidgetErrorReport;
  firmware: string | undefined;
  /** A sentence between the remedy and the board's own word. */
  between?: ReactNode;
}) {
  const copy = errorCopy(error.error, firmware);
  return (
    <>
      <p>
        {copy.fact}
        {copy.word !== undefined && (
          <>
            {" "}
            <span className="font-mono wrap-anywhere">{copy.word}</span>
          </>
        )}
      </p>
      {copy.remedy && <p>{copy.remedy}</p>}
      {between}
      {error.detail !== "" && (
        <p className="text-sm text-muted">
          The board's own word: <span className="font-mono text-text wrap-anywhere">{error.detail}</span>
        </p>
      )}
      <p className="text-sm text-muted tabular-nums">Reported {reportedAt(error.reported_at)}</p>
    </>
  );
}

/**
 * The summary of the widgets the board stopped (AC-10): a labelled region in the box of `Message`'s danger tone, but not
 * `Message`, whose root is a live region. No dismissal.
 */
export function StoppedSummary({
  errors,
  applied,
  shown,
  firmware,
}: {
  errors: WidgetErrorReport[];
  applied: AppliedScreen | null;
  shown: ReadonlySet<string>;
  firmware: string | undefined;
}) {
  const heading = useId();
  const many = errors.length > 1;
  return (
    <section
      aria-labelledby={heading}
      data-summary=""
      className="relative flex flex-col gap-3 overflow-hidden rounded-md border-(length:--line) border-border bg-surface py-3 pr-4 pl-6"
    >
      <span aria-hidden="true" className="absolute inset-y-[0px] left-[0px] w-1 bg-danger" />
      <h2 id={heading} className="flex items-center gap-2 font-semibold leading-tight">
        <Dot look="danger" />
        {summaryHeading(errors.length)}
      </h2>
      <ul
        className={`m-[0px] flex list-none flex-col gap-4 p-[0px] ${many ? "desktop:grid desktop:grid-cols-2 desktop:gap-x-8" : ""}`}
      >
        {errors.map((e) => {
          const on = applied?.config.placements.find((p) => p.id === e.placement);
          return (
            <li
              key={e.placement}
              className={`flex flex-col gap-1 ${many ? "border-t-(length:--line) border-border pt-3" : "max-w-reading"}`}
            >
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-mono font-semibold wrap-anywhere">{e.placement}</span>
                {on && (
                  <span className="font-mono text-sm text-muted">
                    {on.widget.name} {on.widget.version}
                  </span>
                )}
              </p>
              <ErrorBody
                error={e}
                firmware={firmware}
                between={!shown.has(e.placement) ? <p>{NOT_IN_DRAFT}</p> : undefined}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
