import { useEffect, useRef, useState } from "react";
import { ApiFailure, apiRequest, useSingleFlight } from "@/shared/lib";
import { type EmailBanner, EmailLoginView } from "./EmailLoginView";

/** One `@` with a character on each side (spec 241 AC-5). */
const looksLikeAddress = (a: string) => /^[^@]+@[^@]+$/.test(a);

const CHECK = "Enter an address with an @ and a part on each side, like name@example.com.";

/** Sends the link and shows what became of it (spec 241 AC-5): `sent`, a refused field or a message. */
export function EmailLogin() {
  const [address, setAddress] = useState("");
  const [step, setStep] = useState<"form" | "sent">("form");
  const [fieldError, setFieldError] = useState<string>();
  const [banner, setBanner] = useState<EmailBanner>();
  const input = useRef<HTMLInputElement>(null);
  const [focusField, setFocusField] = useState(0);
  useEffect(() => {
    if (focusField > 0) input.current?.focus();
  }, [focusField]);

  const send = useSingleFlight(async (to: string) => {
    setBanner(undefined);
    setFieldError(undefined);
    try {
      await apiRequest("POST", "/api/v0/auth/email", { email: to });
      setStep("sent");
    } catch (error) {
      const code = error instanceof ApiFailure ? error.code : "other";
      if (code === "invalid") {
        const problem =
          error instanceof ApiFailure ? error.error.problems?.find((p) => p.pointer === "/email") : undefined;
        setStep("form");
        setFieldError(problem?.message ?? (error as Error).message);
        setFocusField((n) => n + 1);
      } else if (code === "too_many_requests")
        setBanner({
          title: "Too many sign-in links for this address",
          body: "Too many links were asked for this address in the last hour. Use the last link we sent, wait a while and ask again, or sign in another way.",
        });
      else if (code === "unavailable")
        setBanner({
          title: "The email could not be sent",
          body: "The backend could not send mail just now. Try again later, or sign in another way.",
        });
      else if (code === "unreachable")
        setBanner({
          title: "Backend unreachable",
          body: "The app could not reach the backend. Check that it is running, then try again.",
        });
      else setBanner({ title: "The sign-in link could not be sent", body: (error as Error).message });
    }
  });

  const submit = () => {
    const trimmed = address.trim();
    if (!looksLikeAddress(trimmed)) {
      setBanner(undefined);
      setFieldError(CHECK);
      setFocusField((n) => n + 1);
      return;
    }
    void send.run(trimmed);
  };
  return (
    <EmailLoginView
      step={step}
      address={address.trim()}
      fieldError={fieldError}
      banner={banner}
      pending={send.pending}
      onAddress={setAddress}
      onSubmit={submit}
      onAgain={() => void send.run(address.trim())}
      onOther={() => {
        setStep("form");
        setFocusField((n) => n + 1);
      }}
      inputRef={input}
    />
  );
}
