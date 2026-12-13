// A board's timezone (spec 248, section 7): the `Timezone` section of the board settings screen, between `Details`
// and `Factory reset`. Only the section varies between the states. The browser's clock in every state is
// 2026-12-13 13:05 UTC, so UTC shows 13:05, Europe/Berlin 14:05 and America/New_York 08:05, each on Sun 13 Dec.
//
// States (section 7): `default`, `utc-hint`, `searching`, `chosen`, `saved`, `saved-offline`, `save-failed`,
// `loading`, `load-failed`, `not-in-list`; and `browsing`, which shows the list opened with no text (every zone, the
// list at its tallest and scrolling), the layout section 7 asks of mobile. flow.md has the copy of every state, the
// keyboard, what a screen reader is told and the component mapping.
import type { ReactNode } from "react";
import { Button, Fact, FactList, Message, SectionHeading } from "../../../web/src/shared/ui/index.ts";
import { type BoardFacts, HALLWAY, KITCHEN, SettingsScreen } from "./kit.tsx";

export default { title: "board-timezone" };

/* ------------------------------------------------------------------ the zones */

/** A zone of the zone list (spec 233 AC-8) as the section shows it: its name, its offset and its local time. */
interface Zone {
  name: string;
  offset: string;
  local: string;
}

const UTC: Zone = { name: "UTC", offset: "UTC", local: "13:05, Sun 13 Dec" };
const BERLIN: Zone = { name: "Europe/Berlin", offset: "UTC+01:00", local: "14:05, Sun 13 Dec" };
const NEW_YORK: Zone = { name: "America/New_York", offset: "UTC−05:00", local: "08:05, Sun 13 Dec" };
const NEW_SALEM: Zone = { name: "America/North_Dakota/New_Salem", offset: "UTC−06:00", local: "07:05, Sun 13 Dec" };
const NEWFOUNDLAND: Zone = { name: "Canada/Newfoundland", offset: "UTC−03:30", local: "09:35, Sun 13 Dec" };

/** The head of the zone list in byte order (the backend's list, links included). */
const LIST_HEAD: Zone[] = [
  { name: "Africa/Abidjan", offset: "UTC", local: "" },
  { name: "Africa/Accra", offset: "UTC", local: "" },
  { name: "Africa/Addis_Ababa", offset: "UTC+03:00", local: "" },
  { name: "Africa/Algiers", offset: "UTC+01:00", local: "" },
  { name: "Africa/Asmara", offset: "UTC+03:00", local: "" },
  { name: "Africa/Asmera", offset: "UTC+03:00", local: "" },
  { name: "Africa/Bamako", offset: "UTC", local: "" },
  { name: "Africa/Bangui", offset: "UTC+01:00", local: "" },
];

/* ------------------------------------------------------------------ the pieces */

const INPUT_ID = "timezone-input";
const LIST_ID = "timezone-list";

/** A zone's name that breaks only after a `/` (`America/North_Dakota/` then `New_Salem`), never inside a word. */
function ZoneName({ name }: { name: string }) {
  const parts = name.split("/");
  return (
    <>
      {parts.map((part, i) => (
        <span key={part}>
          {part}
          {i < parts.length - 1 && (
            <>
              /<wbr />
            </>
          )}
        </span>
      ))}
    </>
  );
}

/** One option of the picker's list: the name (and the browser's mark) at the start, the offset at the end. */
function Option({ zone, index, active, browser }: { zone: Zone; index: number; active: boolean; browser?: boolean }) {
  return (
    <div
      id={`timezone-option-${index}`}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      className={`flex min-h-[48px] cursor-pointer items-center gap-3 px-3 py-1 hover:bg-raised ${
        active ? "bg-accent-soft shadow-[inset_4px_0_0_var(--color-accent)] hover:bg-accent-soft" : ""
      } ${browser ? "border-b-(length:--line) border-border" : ""}`}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="leading-tight">
          <ZoneName name={zone.name} />
        </span>
        {browser && <span className="text-sm leading-tight text-accent">Your browser's zone</span>}
      </span>
      <span className="flex-none text-sm text-muted tabular-nums">{zone.offset}</span>
    </div>
  );
}

/** The list open under the input: the options kept, the browser's zone first when it is one of them. */
interface Open {
  options: Zone[];
  browserFirst: boolean;
  active: number;
}

/** The input's edge and the open list; the chevron at the end opens the list by pointer (not a tab stop). */
function Combobox({
  text,
  open,
  invalid,
  focused,
}: {
  text: string;
  open?: Open;
  invalid?: boolean;
  focused?: boolean;
}) {
  const described = ["timezone-hint", invalid ? "timezone-error" : ""].filter(Boolean).join(" ");
  return (
    <div className="relative min-w-0 flex-1">
      <input
        id={INPUT_ID}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open !== undefined}
        aria-controls={LIST_ID}
        aria-activedescendant={open ? `timezone-option-${open.active}` : undefined}
        aria-describedby={described}
        aria-invalid={invalid ? true : undefined}
        defaultValue={text}
        autoComplete="off"
        spellCheck={false}
        className={`min-h-tap w-full rounded-sm bg-bg pr-12 pl-3 text-base text-text ${
          invalid ? "border-(length:--line-focus) border-danger" : "border-(length:--line) border-border-strong"
        } ${focused ? "outline-[2px] outline-offset-[2px] outline-focus outline-solid" : ""}`}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Show every zone"
        aria-expanded={open !== undefined}
        aria-controls={LIST_ID}
        className="absolute top-[0px] right-[0px] inline-flex size-tap cursor-pointer items-center justify-center bg-transparent text-muted hover:text-text"
      >
        <svg
          viewBox="0 0 12 12"
          aria-hidden="true"
          className={`size-3 fill-none stroke-current stroke-2 ${open ? "rotate-180" : ""}`}
        >
          <path d="M2 4l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div
          id={LIST_ID}
          role="listbox"
          aria-label="Timezones"
          className="mt-1 max-h-listbox overflow-y-auto rounded-md border-(length:--line) border-border-strong bg-surface p-[0px] py-1"
        >
          {open.options.length === 0 ? (
            <p className="m-[0px] flex min-h-[48px] items-center px-3 text-muted">No zone matches.</p>
          ) : (
            open.options.map((zone, i) => (
              <Option
                key={zone.name}
                zone={zone}
                index={i}
                active={i === open.active}
                browser={open.browserFirst && i === 0}
              />
            ))
          )}
        </div>
      )}
      {open && (
        <p role="status" className="sr-only">
          {open.options.length === 0
            ? "No zone matches."
            : `${open.options.length} ${open.options.length === 1 ? "zone matches" : "zones match"}.`}
        </p>
      )}
    </div>
  );
}

/** What the clock will show once the choice is saved: beside the input from 720px, under it on mobile. */
function Choice({ zone }: { zone: Zone }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border-(length:--line) border-accent bg-accent-soft px-4 py-3 tablet:w-[248px] tablet:flex-none">
      <p className="text-sm font-semibold text-muted">Once saved, the clock shows</p>
      <p className="text-lg font-bold leading-tight tabular-nums">{zone.local}</p>
      <p className="text-sm">
        <ZoneName name={zone.name} /> <span className="text-muted tabular-nums">· {zone.offset}</span>
      </p>
    </div>
  );
}

/** A failure at the picker, joined to the input by `aria-describedby`; `reload` adds `Load again` for the list. */
function PickerError({ children, reload }: { children: ReactNode; reload?: boolean }) {
  return (
    <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-4">
      <p id="timezone-error" role="alert" className="flex items-start gap-2 text-sm text-danger">
        <svg viewBox="0 0 16 16" aria-hidden="true" className="mt-[3px] size-4 flex-none">
          <circle cx="8" cy="8" r="7" className="fill-none stroke-danger" strokeWidth="1.5" />
          <path d="M8 4.5v4.5" className="stroke-danger" strokeWidth="1.75" strokeLinecap="round" />
          <circle cx="8" cy="11.6" r="1" className="fill-danger" />
        </svg>
        <span>{children}</span>
      </p>
      {reload && (
        <div className="flex flex-col tablet:flex-none">
          <Button variant="secondary">Load again</Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ the section */

interface SectionProps {
  board: BoardFacts;
  /** The board's timezone; `null` offset and local time: the name is not in the zone list. */
  current: Zone | { name: string; offset: null; local: null };
  /** The hint's browser's zone (AC-3): shown only with the board on `UTC`. */
  hint?: Zone;
  /** The input's text. */
  text: string;
  open?: Open;
  focused?: boolean;
  /** The zone chosen, when it differs from the board's. */
  chosen?: Zone;
  error?: ReactNode;
  reloadList?: boolean;
  notice?: { sent: boolean; zone: string };
}

function TimezoneSection({
  board,
  current,
  hint,
  text,
  open,
  focused,
  chosen,
  error,
  reloadList,
  notice,
}: SectionProps) {
  return (
    <section aria-labelledby="timezone-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <SectionHeading id="timezone-heading">Timezone</SectionHeading>
        <FactList>
          <Fact term="Board's timezone">
            {current.offset === null ? (
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-semibold">{current.name}</span>
                <span className="text-warn">not in this backend's list</span>
              </span>
            ) : (
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-semibold">{current.name}</span>
                {/* `UTC` is its own offset: it is written once. */}
                {current.offset !== current.name && <span className="text-muted tabular-nums">{current.offset}</span>}
              </span>
            )}
          </Fact>
          {current.local !== null && (
            <Fact term="Its clock shows now">
              <span className="tabular-nums">{current.local}</span>
            </Fact>
          )}
        </FactList>
        {current.offset === null && (
          <p className="text-muted">
            The tz database this backend uses has no zone of that name. Choose one below to set the board's clock.
          </p>
        )}
        {!board.connected && (
          <p className="text-muted">This board is offline now, so it takes a new timezone when it next connects.</p>
        )}
      </div>

      {hint && (
        <Message tone="info" title="This board shows UTC">
          <p>
            Your browser is in <span className="font-semibold">{hint.name}</span>{" "}
            <span className="tabular-nums">({hint.offset})</span>, where it is{" "}
            <span className="tabular-nums">{hint.local}</span> now. Set the board's clock to it?
          </p>
          <div className="flex flex-col pt-1 tablet:flex-row">
            <Button variant="primary">Use {hint.name}</Button>
          </div>
        </Message>
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor={INPUT_ID} className="font-semibold leading-tight">
          Timezone
        </label>
        <p id="timezone-hint" className="-mt-1 text-sm text-muted">
          To change it, search by city or region, like new york or berlin.
        </p>
        <div className="flex flex-col gap-3 tablet:flex-row tablet:items-start tablet:gap-4">
          <Combobox text={text} invalid={error !== undefined} {...(open ? { open } : {})} focused={focused ?? false} />
          {chosen && <Choice zone={chosen} />}
        </div>
        {error !== undefined && <PickerError reload={reloadList ?? false}>{error}</PickerError>}
      </div>

      <div className="flex flex-col gap-3 tablet:flex-row">
        <Button variant="primary" disabled={chosen === undefined}>
          Save timezone
        </Button>
        {chosen && <Button variant="secondary">Cancel</Button>}
      </div>

      {notice && (
        <div tabIndex={-1} className="rounded-md">
          {notice.sent ? (
            <Message tone="ok" title="Timezone saved">
              <p>
                {board.name} was sent the time and its new zone. Its clock now shows {notice.zone} time.
              </p>
            </Message>
          ) : (
            <Message tone="info" title="Timezone saved">
              <p>
                {board.name} is offline now, so it takes {notice.zone} when it next connects.
              </p>
            </Message>
          )}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ the states */

/** `default`: a connected board on `Europe/Berlin`; the input holds its name, `Save timezone` is off. */
export const Default = () => (
  <SettingsScreen board={KITCHEN} timezone={<TimezoneSection board={KITCHEN} current={BERLIN} text={BERLIN.name} />} />
);

/** `utc-hint`: the board on `UTC`, the browser in `Europe/Berlin`: the hint offers it with one button. */
export const UtcHint = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={<TimezoneSection board={KITCHEN} current={UTC} hint={BERLIN} text={UTC.name} />}
  />
);

/**
 * `searching`: `new` typed; the browser (here in `America/New_York`) has its zone first and marked, the active option.
 * The board is on `Europe/Berlin`.
 */
export const Searching = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <TimezoneSection
        board={KITCHEN}
        current={BERLIN}
        text="new"
        focused
        open={{ options: [NEW_YORK, NEW_SALEM, NEWFOUNDLAND], browserFirst: true, active: 0 }}
      />
    }
  />
);

/** `browsing`: Down on the input opened the list with no text: every zone, the browser's first, the list scrolls. */
export const Browsing = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <TimezoneSection
        board={KITCHEN}
        current={BERLIN}
        text=""
        focused
        open={{ options: [NEW_YORK, ...LIST_HEAD], browserFirst: true, active: 0 }}
      />
    }
  />
);

/** `chosen`: `America/New_York` chosen; its local time beside the picker, `Save timezone` on, `Cancel` shown. */
export const Chosen = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={<TimezoneSection board={KITCHEN} current={BERLIN} text={NEW_YORK.name} chosen={NEW_YORK} />}
  />
);

/** `saved`: `Use Europe/Berlin` saved a connected board that was on `UTC`; the `sent` notice, the hint gone. */
export const Saved = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <TimezoneSection board={KITCHEN} current={BERLIN} text={BERLIN.name} notice={{ sent: true, zone: BERLIN.name }} />
    }
  />
);

/** `saved-offline`: an offline board saved on `America/New_York`; the offline notice. */
export const SavedOffline = () => (
  <SettingsScreen
    board={HALLWAY}
    timezone={
      <TimezoneSection
        board={HALLWAY}
        current={NEW_YORK}
        text={NEW_YORK.name}
        notice={{ sent: false, zone: NEW_YORK.name }}
      />
    }
  />
);

/** `save-failed`: the save answered `unavailable`; the message at the picker, the choice kept. */
export const SaveFailed = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <TimezoneSection
        board={KITCHEN}
        current={BERLIN}
        text={NEW_YORK.name}
        chosen={NEW_YORK}
        error={
          <>
            Not saved: the database is not answering. Press <span className="font-semibold">Save timezone</span> to try
            again.
          </>
        }
      />
    }
  />
);

/** `loading`: the timezone and zone list reads pending; a placeholder of the section's height. */
export const Loading = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <section aria-labelledby="timezone-heading" aria-busy="true" className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <SectionHeading id="timezone-heading">Timezone</SectionHeading>
          <div className="flex flex-col gap-3 border-y-(length:--line) border-border py-3">
            <span className="h-6 w-[240px] max-w-full rounded-sm bg-raised" />
            <span className="h-6 w-[200px] max-w-full rounded-sm bg-raised" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="h-4 w-[96px] rounded-sm bg-raised" />
          <span className="h-tap w-full rounded-sm bg-raised" />
        </div>
        <span className="h-tap w-full rounded-sm bg-raised tablet:w-[168px]" />
      </section>
    }
  />
);

/** `load-failed`: the zone list read failed (not `unauthenticated`); its message and `Load again`. */
export const LoadFailed = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <section aria-labelledby="timezone-heading" className="flex flex-col gap-4">
        <SectionHeading id="timezone-heading">Timezone</SectionHeading>
        <Message tone="danger" role="alert" title="The list of timezones could not be loaded">
          <p>The board's timezone is kept as it is. Check that the backend is running, then load it again.</p>
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted">What the app was told</p>
            <p className="rounded-sm border-(length:--line) border-border bg-bg p-3 font-mono text-sm wrap-anywhere">
              unreachable: 502 Bad Gateway (the dev server could not reach http://127.0.0.1:8080)
            </p>
          </div>
          <div className="flex flex-col pt-1 tablet:flex-row">
            <Button variant="primary">Load again</Button>
          </div>
        </Message>
      </section>
    }
  />
);

/** `not-in-list`: the board's zone (`America/Godthab`) is not in this backend's list; the picker still works. */
export const NotInList = () => (
  <SettingsScreen
    board={KITCHEN}
    timezone={
      <TimezoneSection
        board={KITCHEN}
        current={{ name: "America/Godthab", offset: null, local: null }}
        text="America/Godthab"
      />
    }
  />
);
