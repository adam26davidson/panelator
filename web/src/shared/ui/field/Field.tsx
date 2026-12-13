import type { InputHTMLAttributes, Ref } from "react";

/** A 16px ring with an exclamation mark before a field's error; decorative, the text carries the meaning. */
function ErrorMark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="mt-[3px] size-4 flex-none">
      <circle cx="8" cy="8" r="7" className="fill-none stroke-danger" strokeWidth="1.5" />
      <path d="M8 4.5v4.5" className="stroke-danger" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="8" cy="11.6" r="1" className="fill-danger" />
    </svg>
  );
}

/**
 * A labelled text field: the label above, the hint under it, the input 44px tall. A refused value turns the edge
 * danger and shows the reason under the input, joined to it by `aria-describedby` with the hint (spec 241 flow.md).
 */
export function Field({
  id,
  label,
  hint,
  error,
  mono,
  inputRef,
  ...input
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  mono?: boolean;
  inputRef?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className" | "aria-invalid" | "aria-describedby">) {
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold leading-tight">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="-mt-1 text-sm text-muted">
          {hint}
        </p>
      )}
      <input
        {...input}
        id={id}
        ref={inputRef}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        className={`min-h-tap w-full rounded-sm border-(length:--line) bg-bg px-3 text-base text-text ${
          mono ? "font-mono tracking-wide" : ""
        } ${error ? "border-danger border-(length:--line-focus)" : "border-border-strong"}`}
      />
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-2 text-sm text-danger">
          <ErrorMark />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
