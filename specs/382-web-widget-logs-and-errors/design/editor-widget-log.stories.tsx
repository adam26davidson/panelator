// The editor's log panel (spec 382 AC-6 to AC-9; section 7): the editor of spec 379's design drawn again with one new
// region, `Log`, after the inspector. The selected placement is image-1, which shows the gif `aurora`. Nothing runs in
// a story: the lines are fixed, and each list is left where it would stand (at its end, or scrolled away in
// `long-lines`). flow.md has the copy, the reading order and how the two sources share the panel at each viewport.
import { AURORA_GIF, ImageField, UNREACHABLE } from "../../379-web-assets-and-pickers/design/kit.tsx";
import { CLOCK_1, Editor, type Entry, IMAGE_1 } from "./kit.tsx";

export default { title: "editor-widget-log" };

const FORM = <ImageField value={{ kind: "chosen", asset: AURORA_GIF, fit: "cover", at: [64, 32] }} />;
const BOTH = [CLOCK_1, IMAGE_1];

const line = (time: string, level: "debug" | "info" | "warn" | "error", text: string): Entry => ({ kind: "line", level, time, text });

/** The preview's entries: the four levels, and a restart entry where an edit built the scene again (AC-5, AC-9). */
const PREVIEW: Entry[] = [
  line("10:02:11", "info", "aurora: 100 frames"),
  line("10:02:11", "debug", "fit cover, 64 x 32"),
  { kind: "restart", time: "10:03:48" },
  line("10:03:48", "info", "aurora: 100 frames"),
  line("10:03:48", "debug", "fit cover, 64 x 32"),
  line("10:03:52", "warn", "frame 37 is 12 ms late"),
  line("10:04:05", "error", "store: last_frame not written, storage full"),
];

/** The board's lines since the screen was applied on 12 Dec 2026, 09:14; today is 13 Dec 2026. */
const BOARD: Entry[] = [
  { kind: "day", date: "12 Dec 2026" },
  line("09:14:07", "info", "aurora: 100 frames"),
  line("09:14:07", "debug", "fit cover, 64 x 32"),
  line("21:40:13", "warn", "frame 12 is 41 ms late"),
  { kind: "day", date: "13 Dec 2026" },
  line("06:02:31", "info", "aurora: 100 frames"),
  line("09:58:40", "warn", "frame 37 is 38 ms late"),
  line("10:01:16", "info", "loop 212 done"),
];

/** `default`: image-1 selected; `Preview` with the four levels and a restart entry, `Board` followed live. */
export const Default = () => (
  <Editor placements={BOTH} selected="image-1" form={FORM} status="Unsaved changes" log={{ preview: PREVIEW, board: { kind: "lines", entries: BOARD } }} />
);

/** `none-selected`: nothing is selected in `Draft`; the panel is its one sentence. The `Applied` view reads the same. */
export const NoneSelected = () => <Editor placements={BOTH} status="Applied" />;

/** `not-on-board` (AC-8 case 3): image-1 was added to the draft and the screen has not been applied since. */
export const NotOnBoard = () => (
  <Editor
    placements={BOTH}
    applied={[CLOCK_1]}
    selected="image-1"
    form={FORM}
    status="Unsaved changes"
    log={{ preview: PREVIEW.slice(3), board: { kind: "not-on-board" } }}
  />
);

/** `board-offline`: the board is not connected; the lines are those received before, and the sentence says so. */
export const BoardOffline = () => (
  <Editor
    placements={BOTH}
    selected="image-1"
    form={FORM}
    status="Applied"
    connected={false}
    log={{ preview: PREVIEW.slice(0, 2), board: { kind: "lines", entries: BOARD.slice(0, 4), offline: true } }}
  />
);

/** `unread` (AC-8 case 2): no stream and no read has answered, and the last read failed. */
export const Unread = () => (
  <Editor
    placements={BOTH}
    selected="image-1"
    form={FORM}
    status="Applied"
    log={{ preview: PREVIEW.slice(0, 2), board: { kind: "unread", failure: UNREACHABLE } }}
  />
);

/** A line of 256 characters with no space, the longest a line is. */
const LONG = `frames:${"9f8e7d6c5b4a3c2d".repeat(16)}`.slice(0, 256);
const late = (n: number, minute: number): Entry =>
  line(`10:${String(minute).padStart(2, "0")}:${String((n * 7) % 60).padStart(2, "0")}`, n % 5 === 0 ? "warn" : "debug", `frame ${n} is ${n % 5 === 0 ? 31 + n : 2 + (n % 4)} ms late`);
const FULL: Entry[] = [
  ...Array.from({ length: 9 }, (_, i) => late(i + 1, 4 + i)),
  { kind: "line", level: "info", time: "10:13:20", text: LONG, show: true },
  ...Array.from({ length: 24 }, (_, i) => late(i + 10, 14 + i)),
];

/**
 * `long-lines`: both lists are full and scrolled away from their ends, so each source shows `Newest line`; the
 * 256-character line wraps inside its list and the page does not scroll sideways.
 */
export const LongLines = () => (
  <Editor
    placements={BOTH}
    selected="image-1"
    form={FORM}
    status="Unsaved changes"
    log={{ preview: FULL, board: { kind: "lines", entries: FULL }, away: true }}
  />
);
