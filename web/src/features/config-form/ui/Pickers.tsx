import { type ReactNode, useId } from "react";
import { Dot, Tag } from "@/shared/ui";

/** The control at a field's label: the `default` mark, or the control that removes the key (the form's own). */
export type Mark = { tag: string } | { remove: string; name: string; onRemove: () => void };

/**
 * A field of the form around a picker: the label and its mark on one 44px line, the control, the help text, and the
 * field's message in danger when there is one (spec 379 AC-8, AC-12).
 */
export function FieldFrame({
  label,
  mark,
  help,
  error,
  children,
}: {
  label: string;
  mark: Mark;
  help: string;
  error?: string | null | undefined;
  children: ReactNode;
}) {
  return (
    <fieldset
      aria-label={label}
      className="m-[0px] flex min-w-[0px] flex-col gap-2 border-b-(length:--line) border-border px-[0px] py-3"
    >
      <div className="flex min-h-tap items-center justify-between gap-3">
        <span className="font-semibold">{label}</span>
        {"tag" in mark ? (
          <Tag>{mark.tag}</Tag>
        ) : (
          <button
            type="button"
            aria-label={mark.name}
            onClick={mark.onRemove}
            className="-my-2 min-h-tap cursor-pointer rounded-sm px-2 text-sm font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            {mark.remove}
          </button>
        )}
      </div>
      {children}
      {help !== "" && <p className="text-sm text-muted">{help}</p>}
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <span className="flex h-[1lh] flex-none items-center">
            <Dot look="danger" />
          </span>
          <span className="wrap-anywhere">{error}</span>
        </p>
      )}
    </fieldset>
  );
}

/** One choice of a single-choice group: a native radio (arrow keys move the choice), its name and a few words. */
export function Choice({
  group,
  name,
  words,
  checked,
  tag,
  onChoose,
}: {
  group: string;
  name: string;
  words: string;
  checked: boolean;
  tag?: string;
  onChoose: () => void;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={`flex min-h-tap cursor-pointer items-center gap-3 rounded-sm border-(length:--line) px-3 py-2 ${
        checked ? "border-accent bg-accent-soft" : "border-border hover:bg-raised"
      }`}
    >
      <input
        id={id}
        type="radio"
        name={group}
        checked={checked}
        onChange={onChoose}
        className="size-6 flex-none accent-accent"
      />
      <span className="flex min-w-[0px] flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-x-2 font-semibold">
          {name}
          {tag && <Tag tone="warn">{tag}</Tag>}
        </span>
        <span className="text-sm text-muted">{words}</span>
      </span>
    </label>
  );
}

/** A warning inside a field: the warn mark, then the words; never colour alone. */
export function Warning({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex gap-2 rounded-sm border-(length:--line) border-warn p-3 text-sm">
      <span className="flex h-[1lh] flex-none items-center">
        <Dot look="warn" />
      </span>
      <div className="flex min-w-[0px] flex-col gap-1">{children}</div>
    </div>
  );
}
