import { type FormEvent, type Ref, useEffect, useRef } from "react";
import { Button, Field, Message } from "@/shared/ui";

export type EmailBanner = { title: string; body: string };

/** The email form, or the `sent` box in its place, with the message an answer leaves above them (AC-5). */
export function EmailLoginView({
  step,
  address,
  fieldError,
  banner,
  pending = false,
  onAddress = () => undefined,
  onSubmit = () => undefined,
  onAgain = () => undefined,
  onOther = () => undefined,
  inputRef,
}: {
  step: "form" | "sent";
  address: string;
  fieldError?: string | undefined;
  banner?: EmailBanner | undefined;
  pending?: boolean;
  onAddress?: (v: string) => void;
  onSubmit?: () => void;
  onAgain?: () => void;
  onOther?: () => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step === "sent") heading.current?.focus();
  }, [step]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <>
      {banner && (
        <Message tone="danger" title={banner.title} role="alert">
          <p>{banner.body}</p>
        </Message>
      )}
      {step === "sent" ? (
        <section
          role="status"
          aria-labelledby="sent-heading"
          className="flex flex-col gap-4 rounded-md border-(length:--line) border-border bg-surface p-4 tablet:p-6"
        >
          <h2 id="sent-heading" ref={heading} tabIndex={-1} className="text-lg font-bold leading-tight outline-none">
            Check your email
          </h2>
          <p>
            We sent a sign-in link to <strong className="font-semibold wrap-anywhere">{address}</strong>. It works once,
            within 15 minutes. The mail may take a minute to arrive.
          </p>
          <div className="flex flex-col gap-3 tablet:flex-row">
            <Button variant="secondary" disabled={pending} onClick={onAgain}>
              {pending ? "Sending…" : "Send again"}
            </Button>
            <Button variant="secondary" onClick={onOther}>
              Use another address
            </Button>
          </div>
          <p className="border-t-(length:--line) border-border pt-4 text-sm text-muted">
            Running your own backend without mail set up? The link is in the backend's log.
          </p>
        </section>
      ) : (
        <form noValidate aria-labelledby="email-heading" onSubmit={submit} className="flex flex-col gap-4">
          <h2 id="email-heading" className="sr-only">
            Sign in with an email link
          </h2>
          <Field
            id="email"
            label="Email address"
            hint="We email you a link that signs you in. No password."
            type="email"
            autoComplete="email"
            value={address}
            onChange={(e) => onAddress(e.target.value)}
            error={fieldError}
            inputRef={inputRef}
          />
          <button
            type="submit"
            disabled={pending}
            className="inline-flex min-h-tap w-full cursor-pointer items-center justify-center rounded-sm border-(length:--line) border-transparent bg-accent px-6 font-semibold leading-tight text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:border-border disabled:bg-transparent disabled:text-muted"
          >
            {pending ? "Sending…" : "Email me a sign-in link"}
          </button>
        </form>
      )}
    </>
  );
}
