import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

/**
 * The image chooser (spec 379 AC-9): a modal dialog, a native `<dialog>` opened with `showModal()` so the page behind
 * is inert and focus is held inside. Mobile: a sheet that fills the viewport. From 720px: `--size-chooser` wide, 48px
 * from the top. Focus goes to the title on opening; the field returns it to its `Choose image` on closing.
 */
export function Chooser({
  open,
  onClose,
  placement,
  board,
  children,
}: {
  open: boolean;
  onClose: () => void;
  placement: string;
  board: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      // jsdom has no showModal; the plain `open` attribute is the same box without the inert page.
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    } else if (!open && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
    }
  }, [open]);
  useEffect(() => {
    if (open) title.current?.focus();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="chooser-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="fixed top-[0px] left-[0px] m-[0px] h-full max-h-none w-full max-w-none overflow-hidden bg-transparent p-[0px] text-text backdrop:bg-backdrop tablet:inset-[0px] tablet:mx-auto tablet:mt-12 tablet:mb-auto tablet:h-fit tablet:max-h-[calc(100vh-2*var(--space-12))] tablet:max-w-chooser"
    >
      {open && (
        <div className="flex h-full max-h-[inherit] min-h-screen w-full flex-col bg-surface tablet:min-h-[0px] tablet:rounded-md tablet:border-(length:--line) tablet:border-border-strong">
          <div className="flex flex-none items-start justify-between gap-4 border-b-(length:--line) border-border p-4 tablet:px-6">
            <div className="flex min-w-[0px] flex-col gap-1">
              <h2 id="chooser-title" ref={title} tabIndex={-1} className="text-lg font-bold leading-tight">
                Choose an image
              </h2>
              <p className="text-sm text-muted">
                For <span className="font-mono text-text">{placement}</span>, from the images of{" "}
                <span className="font-mono text-text">{board}</span>.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="-my-2 -mr-2 inline-flex size-tap flex-none cursor-pointer items-center justify-center rounded-sm bg-transparent text-muted hover:text-text"
            >
              <svg
                viewBox="0 0 16 16"
                aria-hidden="true"
                className="size-4 stroke-current"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M3 3l10 10M13 3L3 13" />
              </svg>
            </button>
          </div>
          <div className="flex min-h-[0px] flex-1 flex-col gap-6 overflow-y-auto p-4 tablet:p-6">{children}</div>
        </div>
      )}
    </dialog>
  );
}
