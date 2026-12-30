import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../button";
import { Message } from "../message";
import { PixelButton } from "../pixel/controls";

type Props = {
  open: boolean;
  /** Opt in only within the themed Board Settings frame. */
  pixel?: boolean;
  /** Called by `Cancel`, Escape and a click on the backdrop; they send nothing. */
  onClose: () => void;
  title: string;
  /** What the act does, read as the dialog's description. */
  children: ReactNode;
  /** The field's label. Without `label`, `expected` and `matches` the dialog has no field (spec 379). */
  label?: ReactNode;
  /** The text to type, as the line under the field names it. */
  expected?: string;
  /** Whether what was typed confirms: exact for a board's name, normalised for an address. */
  matches?: (typed: string) => boolean;
  confirmLabel: string;
  busyLabel: string;
  busy?: boolean;
  /** A failure of the confirmed act, shown above the buttons. */
  error?: ReactNode;
  onConfirm: () => void;
  /** Stories: the text already typed. */
  initialTyped?: string;
};

function Body({ id, ...props }: Props & { id: string }) {
  const [typed, setTyped] = useState(props.initialTyped ?? "");
  const Action = props.pixel ? PixelButton : Button;
  const typedField = props.matches !== undefined;
  const ready = props.matches ? props.matches(typed) : true;
  const field = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => (typedField ? field.current : cancel.current)?.focus(), [typedField]);
  return (
    <div
      className={
        props.pixel
          ? "px-card flex flex-col gap-4"
          : "flex flex-col gap-4 rounded-b-md border-b-(length:--line) border-border-strong bg-surface p-4 tablet:rounded-md tablet:border-(length:--line) tablet:p-6"
      }
    >
      <h2 id={`${id}-title`} className="text-lg font-bold leading-tight">
        {props.title}
      </h2>
      <div id={`${id}-what`} className="flex flex-col gap-3">
        {props.children}
      </div>
      {typedField && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-text`} className="font-semibold leading-tight">
            {props.label}
          </label>
          <div className={props.pixel ? "px-field-frame" : undefined}>
            <input
              ref={field}
              id={`${id}-text`}
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${id}-state`}
              className={
                props.pixel
                  ? "px-field-input"
                  : "min-h-tap w-full rounded-sm border-(length:--line) border-border-strong bg-bg px-3 font-mono text-base text-text focus:border-(length:--line-focus) focus:border-focus"
              }
            />
          </div>
          <p id={`${id}-state`} aria-live="polite" className="text-sm text-muted">
            {ready ? "Matches. The button below is ready." : `Type ${props.expected} exactly to turn on the button.`}
          </p>
        </div>
      )}
      {props.error && (
        <Message tone="danger" title="It did not go through" role="alert">
          {props.error}
        </Message>
      )}
      <div className="flex flex-col-reverse gap-3 tablet:flex-row tablet:justify-end">
        <Action ref={cancel} variant="secondary" onClick={props.onClose}>
          Cancel
        </Action>
        <Action variant="danger" disabled={!ready || props.busy} onClick={props.onConfirm}>
          {props.busy ? props.busyLabel : props.confirmLabel}
        </Action>
      </div>
    </div>
  );
}

/**
 * The confirm dialog: a native `<dialog>` opened with `showModal()`, so the page behind is inert.
 * With a field (given `label`, `expected` and `matches`: the type-to-confirm dialog of spec 241 AC-12 and AC-13),
 * focus goes to the field on opening. Without a field (none of the three given, spec 379), the confirm button is
 * ready at once and focus goes to `Cancel` on opening. On closing, focus goes back to the element that opened it.
 */
export function ConfirmDialog(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const id = useId();
  const { open, onClose } = props;
  // A layout effect runs before the field's own focus, so the opener is still the focused element here.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // jsdom has no showModal; the plain `open` attribute is the same box without the inert page.
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    } else if (!open && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
      opener.current?.focus();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-what`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className={
        props.pixel
          ? "fixed inset-[0px] m-auto h-fit max-h-full w-full max-w-(length:--px-dialog-max) overflow-y-auto bg-transparent p-[0px] text-text backdrop:bg-(--px-backdrop)"
          : "fixed top-[0px] left-[0px] max-h-full w-full max-w-none overflow-y-auto bg-transparent p-[0px] text-text backdrop:bg-backdrop tablet:inset-[0px] tablet:m-auto tablet:h-fit tablet:max-w-dialog"
      }
    >
      {open && <Body {...props} id={id} />}
    </dialog>
  );
}
