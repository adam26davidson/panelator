import { Message as Box, Button, SignedOutMessage } from "@/shared/ui";
import { pointerName, splitProblems } from "../model/problems";
import type { Message } from "../model/useSaveApply";

const date = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleTimeString(undefined, { timeStyle: "short" })} on ${d.toLocaleDateString(undefined, { dateStyle: "medium" })}`;
};

const KEPT = "Your draft is kept.";

/** The message a save or an apply leaves between the status bar and the body (spec 230 AC-17, AC-18). */
export function SaveMessage({
  message,
  boardName,
  onLoadSaved,
}: {
  message: Message;
  boardName: string;
  onLoadSaved: () => void;
}) {
  switch (message.kind) {
    case "sent":
      return (
        <Box tone="ok" title="Sent to the board">
          <p className="text-sm text-muted">
            {boardName} was sent this screen at {date(message.at)}.
          </p>
        </Box>
      );
    case "offline":
      return (
        <Box tone="info" title="Applied; the board is offline">
          <p className="text-sm text-muted">
            {boardName} is not connected. It will receive this screen when it next connects.
          </p>
        </Box>
      );
    case "invalid": {
      const { placements, others } = splitProblems(message.problems);
      const n = message.problems.length;
      return (
        <Box tone="danger" role="alert" title={`Not ${message.verb}: ${n} ${n === 1 ? "problem" : "problems"}`}>
          <p className="text-sm text-muted">
            {placements.length > 0 && "The problem at a widget is shown at its layer and in its config. "}
            {KEPT}
            {others.length > 0 && " The other:"}
          </p>
          {others.length > 0 && (
            <ul className="list-disc pl-6 text-sm">
              {others.map((p) => (
                <li key={`${p.pointer}-${p.message}`}>
                  {pointerName(p.pointer)}: {p.message}
                </li>
              ))}
            </ul>
          )}
        </Box>
      );
    }
    case "stale":
      return (
        <Box tone="warn" role="alert" title="This screen was changed elsewhere">
          <p className="text-sm text-muted">
            It was saved from another tab or browser after you opened it, so your changes were not saved. {KEPT} Loading
            the saved screen shows that version and discards your draft (you are asked first).
          </p>
          <div>
            <Button variant="secondary" onClick={onLoadSaved}>
              Load the saved screen
            </Button>
          </div>
        </Box>
      );
    case "signed_out":
      return <SignedOutMessage />;
    case "name_taken":
      return (
        <Box tone="danger" role="alert" title="Not saved: the name is taken">
          <p className="text-sm text-muted">
            Another screen of this board is called {message.name}. {KEPT}
          </p>
        </Box>
      );
    case "too_many":
      return (
        <Box tone="danger" role="alert" title="Not saved: too many screens">
          <p className="text-sm text-muted">This board has the most screens it can hold. {KEPT}</p>
        </Box>
      );
    case "payload_too_large":
      return (
        <Box tone="danger" role="alert" title="Not saved: the screen is too large">
          <p className="text-sm text-muted">
            The board accepts a screen of at most 64 KiB once encoded; remove a widget or shorten its config. {KEPT}
          </p>
        </Box>
      );
    case "unreachable":
      return (
        <Box tone="danger" role="alert" title={`Not ${message.verb}: the backend is unreachable`}>
          <p className="text-sm text-muted">
            {message.message}. {KEPT} Try again.
          </p>
        </Box>
      );
    case "other":
      return (
        <Box tone="danger" role="alert" title={`Not ${message.verb}`}>
          <p className="text-sm text-muted">
            {message.message} {KEPT}
          </p>
        </Box>
      );
  }
}
