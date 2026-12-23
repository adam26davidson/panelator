/** The copy for a widget the board stopped, for both pages (spec 382 AC-11); the words of the design's flow.md. */

export type ErrorCopy = {
  fact: string;
  /** The board's own word, drawn by the caller as a text node in the monospaced face. */
  word?: string;
  remedy?: string;
};

export function errorCopy(error: string, firmwareVersion?: string): ErrorCopy {
  switch (error) {
    case "overruns":
      return {
        fact: "This widget kept taking longer than the board allows for one update, so the board stopped it. Its layer is blank; the other widgets keep running.",
        remedy:
          "Apply the screen again to start it again. If the board stops it again, give it lighter settings or remove it.",
      };
    case "trap":
      return {
        fact: "This widget's code failed, so the board stopped it.",
        remedy:
          "Apply the screen again to start it again. If it fails again, remove it: the fault is in the widget, not in your layout.",
      };
    case "load":
      return {
        fact: "The board could not load or start this widget.",
        remedy: "Apply the screen again to try again. If it fails again, remove it.",
      };
    case "missing":
      return {
        fact: firmwareVersion
          ? `The board's firmware, version ${firmwareVersion}, does not hold this widget at this version.`
          : "The board's firmware does not hold this widget at this version.",
        remedy: "Remove the widget, or update the board's firmware. Applying again does not help until then.",
      };
    default:
      return { fact: "The board stopped this widget. The board's own word for why:", word: error };
  }
}

export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("<n>", String(n)));

export const summaryHeading = (n: number) => plural(n, "The board stopped 1 widget", "The board stopped <n> widgets");
export const entryLine = (n: number) => plural(n, "Stopped 1 widget", "Stopped <n> widgets");
export const statusSentence = (n: number) =>
  `The board has this screen and ${plural(n, "stopped 1 widget", "stopped <n> widgets")}. Apply sends the screen again.`;
export const announcement = (id: string) => `The board stopped ${id}.`;
export const ROW_MARK = "Stopped by the board";
export const CHIP = "stopped";
export const NOT_IN_DRAFT = "This placement is on the board and not in this draft.";
