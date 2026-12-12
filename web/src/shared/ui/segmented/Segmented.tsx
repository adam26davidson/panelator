/** A two-way segmented switch: a radio group drawn as one bar of 44px segments. A disabled option cannot be chosen. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly [T, T];
  value: T;
  onChange?: (value: T) => void;
  disabled?: T;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid grid-cols-2 overflow-hidden rounded-sm border-(length:--line) border-border-strong tablet:inline-grid"
    >
      {options.map((o) => {
        const on = o === value;
        const off = disabled === o;
        return (
          // biome-ignore lint/a11y/useSemanticElements: the design draws a radio group as one bar of buttons
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={on}
            aria-disabled={off || undefined}
            onClick={() => {
              if (!off) onChange?.(o);
            }}
            className={`min-h-tap px-4 text-base font-semibold whitespace-nowrap ${
              on
                ? "cursor-pointer bg-accent text-on-accent"
                : off
                  ? "cursor-not-allowed text-muted"
                  : "cursor-pointer text-text hover:bg-raised"
            }`}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}
