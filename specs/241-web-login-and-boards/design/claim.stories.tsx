// Claim (spec 241 AC-8, section 7): `/boards/claim`. How to get a code beside the form of two fields. Default is
// the state `default` (fields empty); the others are `problems` (both fields refused by the client checks),
// `not-found`, `name-taken`, `limited` and `failed` (the account read failed, AC-2). From 1200px the how-to is a
// column at the start and the form a column beside it; below, the how-to comes first and the form under it.
import { Message, PageHeading } from "../../../web/src/shared/ui/index.ts";
import { Actions, BackLink, Failed as FailedCard, Field, SESSION, Screen, UNREACHABLE } from "./kit.tsx";

export default { title: "claim" };

interface ClaimView {
  code?: string;
  name?: string;
  codeError?: string;
  nameError?: string;
  banner?: { title: string; body: string };
}

/** The panel as it looks while it shows its code (spec 235 AC-11: white text, centred, on black). Decorative. */
function PanelWithCode() {
  return (
    <figure className="m-[0px] flex flex-col gap-2">
      <div
        aria-hidden="true"
        className="flex aspect-[2/1] w-full max-w-[320px] items-center justify-center rounded-sm border-(length:--line) border-border-strong bg-panel-off"
      >
        <span className="font-mono text-xl font-bold tracking-wide text-[#ffffff]">7KQ2-M9XD</span>
      </div>
      <figcaption className="text-sm text-muted">A panel showing its code. Yours shows its own.</figcaption>
    </figure>
  );
}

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

function ClaimForm({ view }: { view: ClaimView }) {
  return (
    <form noValidate aria-labelledby="claim-form-heading" className="flex flex-col gap-6">
      <h2 id="claim-form-heading" className="text-lg font-bold leading-tight">
        The board's code and name
      </h2>
      {view.banner && (
        <Message tone="danger" title={view.banner.title} role="alert">
          <p>{view.banner.body}</p>
        </Message>
      )}
      <Field
        id="code"
        label="Code"
        hint="The 8 letters and digits on the panel. Case, spaces and the dash do not matter."
        value={view.code}
        error={view.codeError}
        mono
        autoComplete="off"
        extra={{ autoCapitalize: "characters", spellCheck: "false" }}
      />
      <Field
        id="name"
        label="Name"
        hint="Up to 32 characters, shown on the panel and in your list. Each of your boards has its own name."
        value={view.name}
        error={view.nameError}
        autoComplete="off"
      />
      <Actions>
        <button
          type="submit"
          className="inline-flex min-h-tap cursor-pointer items-center justify-center rounded-sm border-(length:--line) border-transparent bg-accent px-6 font-semibold leading-tight text-on-accent hover:bg-accent-hover"
        >
          Claim board
        </button>
        <a
          href="/boards"
          className="inline-flex min-h-tap items-center justify-center rounded-sm border-(length:--line) border-border-strong px-6 font-semibold leading-tight text-text no-underline hover:bg-raised"
        >
          Cancel
        </a>
      </Actions>
    </form>
  );
}

function Claim({ view }: { view: ClaimView }) {
  return (
    <Screen account={SESSION}>
      <div className="mx-auto flex w-full max-w-[calc(1040px+2*var(--pad-x))] flex-col gap-8 px-(--pad-x) pt-6 pb-12 [--pad-x:var(--space-4)] tablet:pt-8 tablet:[--pad-x:var(--space-6)] desktop:[--pad-x:var(--space-8)]">
        <BackLink href="/boards">All boards</BackLink>
        <div className="max-w-reading">
          <PageHeading
            eyebrow="Boards"
            title="Claim a board"
            lead="Claiming puts a board in this account, so you can lay out its screen. You need the code its panel shows."
          />
        </div>
        <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-form)] desktop:gap-16">
          <div className="rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6">
            <HowTo />
          </div>
          <ClaimForm view={view} />
        </div>
      </div>
    </Screen>
  );
}

/** `default`: the how-to and the empty form. */
export const Default = () => <Claim view={{}} />;

/** `problems`: both fields refused by the client checks on submit; no call was sent. */
export const Problems = () => (
  <Claim
    view={{
      code: "7KQ2 M9X",
      codeError: "The code is 8 letters and digits, as the panel shows it. This one has 7.",
      name: "Kitchen panel beside the fridge door",
      nameError: "The name is longer than 32 characters (36).",
    }}
  />
);

/** `not-found`: no board is showing that code; the fields are kept. */
export const NotFound = () => (
  <Claim
    view={{
      code: "7KQ2-M9XD",
      name: "kitchen",
      banner: {
        title: "No board is showing that code",
        body: "Check the panel again: the code changes each time the board reconnects, so an older code no longer works.",
      },
    }}
  />
);

/** `name-taken`: `name_taken`, at the name field. */
export const NameTaken = () => (
  <Claim
    view={{
      code: "7KQ2-M9XD",
      name: "kitchen",
      nameError: "Another of your boards is called kitchen. Choose another name.",
    }}
  />
);

/** `limited`: `too_many_requests`; the fields are kept. */
export const Limited = () => (
  <Claim
    view={{
      code: "7KQ2-M9XD",
      name: "kitchen",
      banner: {
        title: "Too many codes matched no board",
        body: "Too many codes matched no board in the last hour, so claiming is paused for now. Try again later.",
      },
    }}
  />
);

/** `failed`: the account read failed with something other than `unauthenticated` (AC-2); the band shows nothing. */
export const Failed = () => (
  <Screen account={{ kind: "none" }}>
    <div className="mx-auto flex w-full max-w-[calc(1040px+2*var(--pad-x))] flex-col gap-6 px-(--pad-x) pt-6 pb-12 [--pad-x:var(--space-4)] tablet:pt-8 tablet:[--pad-x:var(--space-6)] desktop:[--pad-x:var(--space-8)]">
      <div className="max-w-reading">
        <PageHeading eyebrow="Boards" title="Claim a board" lead="Claiming puts a board in this account." />
      </div>
      <FailedCard what="This page could not be loaded" message={UNREACHABLE} />
    </div>
  </Screen>
);
