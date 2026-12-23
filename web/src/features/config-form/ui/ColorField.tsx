import { useId, useState } from "react";
import { Dot } from "@/shared/ui";
import { COLOR, type Schema } from "../model/checks";
import { FieldFrame } from "./Pickers";

/** AC-11's presets with the names their controls have. */
const PRESETS: readonly (readonly [string, string])[] = [
  ["#ffffff", "White"],
  ["#ff0000", "Red"],
  ["#ff8000", "Orange"],
  ["#ffff00", "Yellow"],
  ["#00ff00", "Green"],
  ["#00ffff", "Cyan"],
  ["#0000ff", "Blue"],
  ["#ff00ff", "Magenta"],
];

/** Six hexadecimal digits in either case, with or without `#`, as lower-case `#rrggbb`; else null. */
function parseColor(text: string): string | null {
  const t = text.trim().replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(t) ? `#${t.toLowerCase()}` : null;
}

const INPUT =
  "min-h-tap w-full rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text aria-invalid:border-(length:--line-focus) aria-invalid:border-danger";

/** The colour field (spec 379 AC-11): the swatch, eight presets, a hex text field and the browser's colour input. */
export function ColorField({
  name,
  prop,
  config,
  problem,
  onChange,
}: {
  name: string;
  prop: Schema;
  config: Record<string, unknown>;
  problem: string | undefined;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const id = useId();
  const written = name in config && config[name] !== undefined;
  const raw = written ? config[name] : prop.default;
  const value = typeof raw === "string" && COLOR.test(raw) ? raw : null;
  const label = typeof prop.title === "string" ? prop.title : name;
  // What was typed is kept while it is the colour that was written from it; a colour written another way replaces it.
  const [typed, setTyped] = useState<{ text: string; for: string | null } | null>(null);
  const shown = typed && typed.for === value ? typed.text : (value ?? "");
  const invalid = typed !== null && typed.for === value && parseColor(typed.text) === null;
  const write = (hex: string) => onChange({ ...config, [name]: hex });
  const preset = PRESETS.find(([hex]) => hex === value);
  return (
    <FieldFrame
      label={label}
      mark={
        written
          ? {
              remove: "Use default",
              name: `Use default for ${label}`,
              onRemove: () => {
                const { [name]: _removed, ...rest } = config;
                setTyped(null);
                onChange(rest);
              },
            }
          : { tag: "default" }
      }
      help={typeof prop.description === "string" ? prop.description : ""}
      error={problem}
    >
      <p className="flex items-center gap-3">
        <span
          aria-hidden="true"
          data-swatch={value ?? ""}
          className="size-tap flex-none rounded-sm border-(length:--line) border-border-strong"
          style={{ background: value ?? "transparent" }}
        />
        <span className="flex flex-col">
          <span className="font-mono font-semibold">{value ?? "No colour"}</span>
          <span className="text-sm text-muted">
            {value ? (preset ? preset[1] : "Custom colour") : "Choose one below."}
          </span>
        </span>
      </p>
      <fieldset className="m-[0px] grid min-w-[0px] grid-cols-4 gap-2 border-none p-[0px]">
        <legend className="mb-2 p-[0px] text-sm font-semibold">Presets</legend>
        {PRESETS.map(([hex, pname]) => {
          const on = hex === value;
          return (
            <button
              key={hex}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setTyped(null);
                write(hex);
              }}
              className={`flex min-h-tap min-w-[0px] cursor-pointer flex-col items-center gap-1 rounded-sm border-(length:--line-focus) bg-transparent p-1 text-sm ${
                on ? "border-focus font-semibold text-text" : "border-transparent text-muted hover:bg-raised"
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-6 w-full items-center justify-center rounded-sm border-(length:--line) border-border-strong"
                style={{ background: hex }}
              >
                {on && (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    className="size-4 fill-none stroke-panel-off"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  >
                    <path d="M3 8.5l3.5 3.5L13 4.5" />
                  </svg>
                )}
              </span>
              {pname}
            </button>
          );
        })}
      </fieldset>
      <div className="flex items-end gap-3">
        <label className="flex min-w-[0px] flex-1 flex-col gap-1">
          <span className="text-sm font-semibold">Hex</span>
          <input
            type="text"
            value={shown}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={invalid || undefined}
            aria-describedby={`${id}-hint`}
            className={`${INPUT} font-mono`}
            onChange={(e) => {
              const text = e.target.value;
              const hex = parseColor(text);
              if (hex) {
                setTyped({ text, for: hex });
                if (hex !== value) write(hex);
              } else setTyped({ text, for: value });
            }}
          />
        </label>
        <label className="flex flex-none flex-col gap-1">
          <span className="text-sm font-semibold">Pick</span>
          <input
            type="color"
            value={value ?? "#000000"}
            aria-label="Pick a colour"
            onChange={(e) => {
              setTyped(null);
              write(e.target.value.toLowerCase());
            }}
            className="size-tap cursor-pointer rounded-sm border-(length:--line) border-border-strong bg-bg p-1"
          />
        </label>
      </div>
      {invalid ? (
        <p id={`${id}-hint`} className="flex items-start gap-2 text-sm text-danger">
          <span className="flex h-[1lh] flex-none items-center">
            <Dot look="danger" />
          </span>
          <span>
            Type six hex digits, such as <span className="font-mono">ff8000</span>.
            {value && (
              <>
                {" "}
                The colour is still <span className="font-mono">{value}</span>.
              </>
            )}
          </span>
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-sm text-muted">
          Six hex digits, upper or lower case, with or without <span className="font-mono">#</span>.
        </p>
      )}
    </FieldFrame>
  );
}
