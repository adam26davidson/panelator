import { useEffect, useRef, useState } from "react";
import { useClaimBoard } from "@/entities/board";
import type { Board } from "@/shared/api";
import { ApiFailure } from "@/shared/lib";
import { nameProblem, readCode } from "../model/reading";
import { type ClaimBanner, ClaimFormView } from "./ClaimFormView";

const UNREACHABLE: ClaimBanner = {
  title: "Backend unreachable",
  body: "The app could not reach the backend. Check that it is running, then try again.",
};

/** The banner, field problems or sign-out an answer of the claim route leaves (AC-8, AC-6). */
type Answer = {
  code?: string | undefined;
  name?: string | undefined;
  banner?: ClaimBanner | undefined;
  signedOut?: boolean;
};

function answer(error: unknown, name: string): Answer {
  const none = {};
  if (!(error instanceof ApiFailure))
    return { ...none, banner: { title: "The board could not be claimed", body: String(error) } };
  switch (error.code) {
    case "unauthenticated":
      return { ...none, signedOut: true };
    case "not_found":
      return {
        ...none,
        banner: {
          title: "No board is showing that code",
          body: "Check the panel again: the code changes each time the board reconnects, so an older code no longer works.",
        },
      };
    case "name_taken":
      return { ...none, name: `Another of your boards is called ${name}. Choose another name.` };
    case "too_many_requests":
      return {
        ...none,
        banner: {
          title: "Too many codes matched no board",
          body: "Too many codes matched no board in the last hour, so claiming is paused for now. Try again later.",
        },
      };
    case "invalid": {
      const problems = error.error.problems ?? [];
      const at = (pointer: string) => problems.find((p) => p.pointer === pointer)?.message;
      const rest = problems.filter((p) => p.pointer !== "/code" && p.pointer !== "/name");
      const code = at("/code");
      const nameMessage = at("/name");
      const banner =
        rest.length > 0 || (!code && !nameMessage)
          ? {
              title: "The board could not be claimed",
              body: rest.length > 0 ? rest.map((p) => p.message).join(" ") : error.message,
            }
          : undefined;
      return { code, name: nameMessage, ...(banner ? { banner } : {}) };
    }
    case "unreachable":
      return { ...none, banner: UNREACHABLE };
    default:
      return { ...none, banner: { title: "The board could not be claimed", body: error.message } };
  }
}

/** The claim form (spec 241 AC-8): both fields checked on submit, one call per press, every answer shown. */
export function ClaimForm({ onClaimed }: { onClaimed: (board: Board) => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [codeError, setCodeError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const [banner, setBanner] = useState<ClaimBanner>();
  const [signedOut, setSignedOut] = useState(false);
  const claim = useClaimBoard();
  const codeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const [focusFor, setFocusFor] = useState(0);
  // Focus goes to the message above the form when there is one, else to the first refused field.
  useEffect(() => {
    if (focusFor === 0) return;
    if (bannerRef.current) bannerRef.current.focus();
    else if (codeError) codeRef.current?.focus();
    else if (nameError) nameRef.current?.focus();
  }, [focusFor, codeError, nameError]);

  const submit = async () => {
    const read = readCode(code);
    const nameMessage = nameProblem(name);
    setBanner(undefined);
    setSignedOut(false);
    setCodeError(read.ok ? undefined : read.message);
    setNameError(nameMessage ?? undefined);
    if (!read.ok || nameMessage) {
      setFocusFor((n) => n + 1);
      return;
    }
    try {
      const board = await claim.run({ code: read.code, name });
      if (board) onClaimed(board);
    } catch (error) {
      const a = answer(error, name);
      setCodeError(a.code);
      setNameError(a.name);
      setBanner(a.banner);
      setSignedOut(a.signedOut ?? false);
      setFocusFor((n) => n + 1);
    }
  };
  return (
    <ClaimFormView
      code={code}
      name={name}
      codeError={codeError}
      nameError={nameError}
      banner={banner}
      signedOut={signedOut}
      pending={claim.pending}
      onCode={setCode}
      onName={setName}
      onSubmit={() => void submit()}
      codeRef={codeRef}
      nameRef={nameRef}
      bannerRef={bannerRef}
    />
  );
}
