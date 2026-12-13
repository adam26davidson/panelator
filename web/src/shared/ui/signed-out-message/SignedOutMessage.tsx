import { Message } from "../message";

/** A write answered `unauthenticated` (spec 241 AC-6): the input is kept; signing in again in another tab fixes it. */
export function SignedOutMessage() {
  return (
    <Message tone="warn" role="alert" title="You have been signed out.">
      <p>
        Sign in again in another tab, then try again.{" "}
        <a
          href="/login"
          target="_blank"
          rel="noopener"
          className="text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
        >
          Sign in in a new tab
        </a>
      </p>
    </Message>
  );
}
