import type { FormEvent, Ref } from "react";
import { Button, ButtonLink, Field, Message, SignedOutMessage } from "@/shared/ui";

export type ClaimBanner = { title: string; body: string };

/** The claim form (spec 241 AC-8, flow.md "claim"): two fields, the message above them, and the actions. */
export function ClaimFormView({
  code,
  name,
  codeError,
  nameError,
  banner,
  signedOut,
  pending = false,
  onCode = () => undefined,
  onName = () => undefined,
  onSubmit = () => undefined,
  codeRef,
  nameRef,
  bannerRef,
}: {
  code: string;
  name: string;
  codeError?: string | undefined;
  nameError?: string | undefined;
  banner?: ClaimBanner | undefined;
  signedOut?: boolean;
  pending?: boolean;
  onCode?: (v: string) => void;
  onName?: (v: string) => void;
  onSubmit?: () => void;
  codeRef?: Ref<HTMLInputElement>;
  nameRef?: Ref<HTMLInputElement>;
  bannerRef?: Ref<HTMLDivElement>;
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <form noValidate aria-labelledby="claim-form-heading" onSubmit={submit} className="flex flex-col gap-6">
      <h2 id="claim-form-heading" className="text-lg font-bold leading-tight">
        The board's code and name
      </h2>
      {(banner || signedOut) && (
        <div ref={bannerRef} tabIndex={-1} className="outline-none">
          {signedOut ? (
            <SignedOutMessage />
          ) : (
            banner && (
              <Message tone="danger" title={banner.title} role="alert">
                <p>{banner.body}</p>
              </Message>
            )
          )}
        </div>
      )}
      <Field
        id="code"
        label="Code"
        hint="The 8 letters and digits on the panel. Case, spaces and the dash do not matter."
        value={code}
        onChange={(e) => onCode(e.target.value)}
        error={codeError}
        inputRef={codeRef}
        mono
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
      />
      <Field
        id="name"
        label="Name"
        hint="Up to 32 characters, shown on the panel and in your list. Each of your boards has its own name."
        value={name}
        onChange={(e) => onName(e.target.value)}
        error={nameError}
        inputRef={nameRef}
        autoComplete="off"
      />
      <div className="flex flex-col gap-3 tablet:flex-row tablet:flex-wrap">
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? "Claiming…" : "Claim board"}
        </Button>
        <ButtonLink variant="secondary" to="/boards">
          Cancel
        </ButtonLink>
      </div>
    </form>
  );
}
