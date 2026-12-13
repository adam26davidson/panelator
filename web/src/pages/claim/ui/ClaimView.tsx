import type { ReactNode } from "react";
import { BackLink, FailedState, PageHeading } from "@/shared/ui";

export const CLAIM_HEADING = {
  eyebrow: "Boards",
  title: "Claim a board",
  lead: "Claiming puts a board in this account, so you can lay out its screen. You need the code its panel shows.",
};

const STEPS: { title: string; body: string }[] = [
  {
    title: "Set the board up",
    body: "Switch it on. Until it is set up, its panel shows a WiFi name and a QR code: join that network with your phone and give the board your WiFi.",
  },
  {
    title: "Wait for the code",
    body: "Once the board is online, its panel shows an eight-character code. The code changes each time the board reconnects.",
  },
  {
    title: "Enter it here",
    body: "Type the code and a name for the board. The panel then shows the name and a tick.",
  },
];

/** The panel as it looks while it shows its code (spec 235: white text, centred, on black). Decorative. */
function PanelWithCode() {
  return (
    <figure className="m-[0px] flex flex-col gap-2">
      <div
        aria-hidden="true"
        className="flex aspect-[2/1] w-full max-w-[320px] items-center justify-center rounded-sm border-(length:--line) border-border-strong bg-panel-off"
      >
        <span className="font-mono text-xl font-bold tracking-wide text-focus">7KQ2-M9XD</span>
      </div>
      <figcaption className="text-sm text-muted">A panel showing its code. Yours shows its own.</figcaption>
    </figure>
  );
}

function HowTo() {
  return (
    <section aria-labelledby="howto-heading" className="flex flex-col gap-4">
      <h2 id="howto-heading" className="text-sm font-semibold tracking-wide text-muted uppercase">
        Where the code comes from
      </h2>
      <ol className="m-[0px] flex list-none flex-col gap-4 p-[0px]">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span
              aria-hidden="true"
              className="inline-flex size-[28px] flex-none items-center justify-center rounded-full border-(length:--line) border-border-strong text-sm font-semibold tabular-nums"
            >
              {i + 1}
            </span>
            <div className="flex flex-col gap-1">
              <p className="font-semibold leading-tight">{s.title}</p>
              <p className="text-muted">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <PanelWithCode />
    </section>
  );
}

const COLUMN =
  "mx-auto flex w-full max-w-[calc(1040px+2*var(--pad-x))] flex-col px-(--pad-x) pt-6 pb-12 [--pad-x:var(--space-4)] tablet:pt-8 tablet:[--pad-x:var(--space-6)] desktop:[--pad-x:var(--space-8)]";

/** The claim page's `failed` state: the account read failed (AC-2); the heading and the failed box in its column. */
export function ClaimFailed({ message, onReload }: { message: string; onReload: () => void }) {
  return (
    <div className={`${COLUMN} gap-6`}>
      <div className="max-w-reading">
        <PageHeading
          eyebrow={CLAIM_HEADING.eyebrow}
          title={CLAIM_HEADING.title}
          lead="Claiming puts a board in this account."
        />
      </div>
      <FailedState what="This page could not be loaded" message={message} onReload={onReload} />
    </div>
  );
}

/** The claim page: the how-to and the form (below 1200px the box first; from 1200px two columns). */
export function ClaimView({ form }: { form: ReactNode }) {
  return (
    <div className={`${COLUMN} gap-8`}>
      <BackLink to="/boards">All boards</BackLink>
      <div className="max-w-reading">
        <PageHeading {...CLAIM_HEADING} />
      </div>
      <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-form)] desktop:gap-16">
        <div className="rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6">
          <HowTo />
        </div>
        {form}
      </div>
    </div>
  );
}
