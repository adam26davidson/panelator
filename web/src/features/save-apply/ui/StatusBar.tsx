import { statusSentence } from "@/entities/board";
import type { Status } from "@/entities/screen";
import { Button, Dot } from "@/shared/ui";

const SENTENCE: Record<Status, string> = {
  "Unsaved changes": "Only this tab has these changes. Save keeps them; Apply also sends them to the board.",
  "Saved, not applied": "Saved. The board still shows the screen last applied.",
  Applied: "The board shows this screen.",
};
const NEW_SENTENCE = "This screen is not saved yet. Save creates it; Apply also sends it to the board.";

/** The status of the draft with its save and apply controls (spec 230 AC-16). */
export function StatusBar({
  status,
  isNew,
  busy,
  stopped = 0,
  onSave,
  onApply,
}: {
  status: Status;
  isNew: boolean;
  busy: "save" | "apply" | null;
  /** How many widgets the board reports stopped: at `Applied`, `Apply` sends the screen again (spec 382 AC-13). */
  stopped?: number;
  onSave: () => void;
  onApply: () => void;
}) {
  const again = status === "Applied" && stopped > 0;
  const dot = status === "Unsaved changes" ? "warn" : status === "Applied" ? "ok" : "ring";
  return (
    <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-3 tablet:flex-row tablet:items-center tablet:gap-6 tablet:p-4">
      <div className="flex min-w-[0px] flex-1 flex-col gap-1">
        <p role="status" className="flex items-center gap-2 font-semibold">
          <Dot look={dot} />
          {status}
        </p>
        <p className="text-sm text-muted">
          {again ? statusSentence(stopped) : status === "Unsaved changes" && isNew ? NEW_SENTENCE : SENTENCE[status]}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 tablet:flex tablet:flex-none">
        <Button variant="secondary" disabled={status !== "Unsaved changes" || busy !== null} onClick={onSave}>
          {busy === "save" ? "Saving…" : "Save"}
        </Button>
        <Button variant="primary" disabled={(status === "Applied" && !again) || busy !== null} onClick={onApply}>
          {busy === "apply" ? "Applying…" : "Apply"}
        </Button>
      </div>
    </div>
  );
}
