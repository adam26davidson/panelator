import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useMemo, useRef, useState } from "react";
import type { TimezoneZone } from "@/shared/api";
import { PixelButton, SignedOutMessage } from "@/shared/ui";
import { formatOffset, localTime, type ZoneOption, zoneOptions } from "../model";

const ANNOUNCE_MS = 250;

/** A zone's name that breaks only after a `/`, never inside a word. */
function ZoneName({ name }: { name: string }) {
  const parts = name.split("/");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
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

/** What the clock will show once the choice is saved: beside the input from 720px, under it on mobile. */
function Choice({ zone, now }: { zone: TimezoneZone; now: number }) {
  return (
    <div
      data-testid="timezone-choice"
      className="flex flex-col gap-1 rounded-md border-(length:--line) border-accent bg-accent-soft px-4 py-3 tablet:w-[248px] tablet:flex-none"
    >
      <p className="text-sm font-semibold text-muted">Once saved, the clock shows</p>
      <p className="text-lg font-bold leading-tight tabular-nums">{localTime(now, zone.utc_offset_s)}</p>
      <p className="text-sm">
        <ZoneName name={zone.name} />{" "}
        <span className="text-muted tabular-nums">· {formatOffset(zone.utc_offset_s)}</span>
      </p>
    </div>
  );
}

function ErrorMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="mt-[3px] size-4 flex-none">
      <circle cx="8" cy="8" r="7" className="fill-none stroke-danger" strokeWidth="1.5" />
      <path d="M8 4.5v4.5" className="stroke-danger" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="8" cy="11.6" r="1" className="fill-danger" />
    </svg>
  );
}

/** A failure at the picker (spec 248 AC-6), joined to the input by `aria-describedby`. */
export interface PickerFailure {
  content: ReactNode;
  /** Spec 241 AC-6's message in place of the line. */
  signedOut?: boolean;
  /** `Load again` beside the message, reading the zone list again. */
  onReload?: () => void;
}

function Option({
  id,
  option,
  active,
  onChoose,
}: {
  id: string;
  option: ZoneOption;
  active: boolean;
  onChoose: () => void;
}) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard works on the combobox input (aria-activedescendant)
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      onClick={onChoose}
      className={`flex min-h-[48px] cursor-pointer items-center gap-3 px-3 py-1 hover:bg-raised ${
        active ? "bg-accent-soft shadow-[inset_4px_0_0_var(--color-accent)] hover:bg-accent-soft" : ""
      } ${option.browser ? "border-b-(length:--line) border-border" : ""}`}
    >
      <span className="flex min-w-[0px] flex-1 flex-col">
        <span className="leading-tight">
          <ZoneName name={option.zone.name} />
        </span>
        {option.browser && <span className="text-sm leading-tight text-accent">Your browser's zone</span>}
      </span>
      <span className="flex-none text-sm text-muted tabular-nums">{formatOffset(option.zone.utc_offset_s)}</span>
    </div>
  );
}

/**
 * The picker of one zone (spec 248 AC-4): the WAI-ARIA editable combobox with list autocomplete. Focus stays on the
 * input; the active option is `aria-activedescendant`. `value` is the last choice, which the input goes back to when
 * it is left with any other text.
 */
export function ZonePicker({
  zones,
  browser,
  value,
  chosen,
  now,
  onChoose,
  failure,
  initial,
  inputRef,
}: {
  zones: readonly TimezoneZone[];
  browser: TimezoneZone | undefined;
  value: string;
  /** The zone chosen when it is not the board's: shown beside the input with its local time. */
  chosen: TimezoneZone | undefined;
  now: number;
  onChoose: (name: string) => void;
  failure?: PickerFailure | undefined;
  inputRef?: Ref<HTMLInputElement>;
  /** Stories: the list already open with this text typed. */
  initial?: { text?: string; open?: boolean; typed?: boolean; focused?: boolean };
}) {
  const id = useId();
  const inputId = `${id}-input`;
  const listId = `${id}-list`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const optionId = (i: number) => `${id}-option-${i}`;
  const [text, setText] = useState(initial?.text ?? value);
  // `null`: the text is a choice, not a search, so the open list shows every zone.
  const [query, setQuery] = useState<string | null>(initial?.typed ? (initial.text ?? "") : null);
  const [open, setOpen] = useState(initial?.open ?? false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const options = useMemo(() => zoneOptions(zones, browser, query ?? ""), [zones, browser, query]);

  // The input follows the choice when it changes from outside (Cancel, a saved zone).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setText(value);
    setQuery(null);
    setOpen(false);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  // The count is announced once typing pauses, not on each key.
  const [announced, setAnnounced] = useState("");
  const count =
    options.length === 0
      ? "No zone matches."
      : `${options.length} ${options.length === 1 ? "zone matches" : "zones match"}.`;
  useEffect(() => {
    if (!open) {
      setAnnounced("");
      return;
    }
    const timer = setTimeout(() => setAnnounced(count), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [open, count]);

  const choose = (option: ZoneOption | undefined) => {
    if (!option) return;
    setText(option.zone.name);
    setQuery(null);
    setOpen(false);
    onChoose(option.zone.name);
  };
  const openAt = (index: number) => {
    setOpen(true);
    setActive(Math.max(0, Math.min(index, options.length - 1)));
  };
  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = options.length - 1;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (open) setActive((a) => Math.min(a + 1, last));
        else openAt(0);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (open) setActive((a) => Math.max(a - 1, 0));
        else openAt(last);
        break;
      case "Home":
        if (open) {
          e.preventDefault();
          setActive(0);
        }
        break;
      case "End":
        if (open) {
          e.preventDefault();
          setActive(Math.max(last, 0));
        }
        break;
      case "Enter":
        if (open) {
          e.preventDefault();
          choose(options[active]);
        }
        break;
      case "Escape":
        e.preventDefault();
        if (open) setOpen(false);
        else {
          setText("");
          setQuery("");
        }
        break;
      default:
    }
  };
  const leave = () => {
    setOpen(false);
    setText(value);
    setQuery(null);
  };
  const described = [hintId, failure ? errorId : ""].filter(Boolean).join(" ");

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className="font-semibold leading-tight">
        Timezone
      </label>
      <p id={hintId} className="-mt-1 text-sm text-muted">
        To change it, search by city or region, like new york or berlin.
      </p>
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-start tablet:gap-4">
        <div className="relative min-w-[0px] flex-1">
          <div className="px-field-frame">
            <input
              id={inputId}
              ref={inputRef}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={listId}
              aria-activedescendant={open && options.length > 0 ? optionId(active) : undefined}
              aria-describedby={described}
              aria-invalid={failure ? true : undefined}
              // biome-ignore lint/a11y/noAutofocus: a story shows the focused ring
              autoFocus={initial?.focused}
              value={text}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setText(e.target.value);
                setQuery(e.target.value);
                setOpen(true);
                setActive(0);
              }}
              onKeyDown={keyDown}
              onBlur={leave}
              className="px-field-input"
              style={{ paddingInlineEnd: "var(--px-control)" }}
            />
            <button
              type="button"
              tabIndex={-1}
              aria-label="Show every zone"
              aria-expanded={open}
              aria-controls={listId}
              // The press must not take focus from the input, or leaving it would close the list first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (open) setOpen(false);
                else {
                  setQuery(null);
                  setOpen(true);
                  setActive(0);
                  document.getElementById(inputId)?.focus();
                }
              }}
              className="absolute top-(length:--px-vp) right-(length:--px-vp) inline-flex size-tap cursor-pointer items-center justify-center bg-transparent text-muted hover:text-text"
            >
              <svg viewBox="0 0 12 12" aria-hidden="true" className={`size-6 fill-current ${open ? "rotate-180" : ""}`}>
                <path d="M2 4h2v1h1v1h2V5h1V4h2v2H9v1H8v1H7v1H5V8H4V7H3V6H2z" />
              </svg>
            </button>
          </div>
          {/* The listbox is always in the document, so `aria-controls` names an element; it is hidden when closed. */}
          <div
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label="Timezones"
            hidden={!open}
            onMouseDown={(e) => e.preventDefault()}
            className="mt-1 max-h-listbox overflow-y-auto rounded-md border-(length:--line) border-border-strong bg-surface p-[0px] py-1"
          >
            {options.length === 0 ? (
              <p className="m-[0px] flex min-h-[48px] items-center px-3 text-muted">No zone matches.</p>
            ) : (
              options.map((option, i) => (
                <Option
                  key={option.zone.name}
                  id={optionId(i)}
                  option={option}
                  active={i === active}
                  onChoose={() => choose(option)}
                />
              ))
            )}
          </div>
          <p role="status" className="sr-only">
            {announced}
          </p>
        </div>
        {chosen && <Choice zone={chosen} now={now} />}
      </div>
      {failure && (
        <div id={errorId} className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-4">
          {failure.signedOut ? (
            <SignedOutMessage />
          ) : (
            <p role="alert" className="flex items-start gap-2 text-sm text-danger">
              <ErrorMark />
              <span className="wrap-anywhere">{failure.content}</span>
            </p>
          )}
          {failure.onReload && (
            <div className="flex flex-col tablet:flex-none">
              <PixelButton variant="secondary" onClick={failure.onReload}>
                Load again
              </PixelButton>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
