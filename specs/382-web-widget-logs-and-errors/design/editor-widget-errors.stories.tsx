// The editor when the board stopped a widget (spec 382 AC-10 to AC-13; section 7): the summary above the panel, the
// mark on the placement's row and on its outline, the `Board` source headed by the error, and `Apply` enabled at the
// status `Applied`. The editor is spec 379's design drawn again; nothing runs in a story. flow.md has the copy.
import { AURORA_GIF, CLOCK, ImageField } from "../../379-web-assets-and-pickers/design/kit.tsx";
import { CLOCK_1, CLOCK_2, Editor, type Entry, IMAGE_1, IMAGE_2, type Stopped } from "./kit.tsx";

export default { title: "editor-widget-errors" };

const FORM = <ImageField value={{ kind: "chosen", asset: AURORA_GIF, fit: "cover", at: [64, 32] }} />;
const BOTH = [CLOCK_1, IMAGE_1];
const OVERRUNS: Stopped = { placement: "image-1", error: "overruns", detail: "", reported: "13 Dec 2026, 09:58:44" };

const line = (time: string, level: "debug" | "info" | "warn" | "error", text: string): Entry => ({ kind: "line", level, time, text });
const PREVIEW: Entry[] = [
  line("10:02:11", "info", "aurora: 100 frames"),
  line("10:02:11", "debug", "fit cover, 64 x 32"),
];
const BOARD: Entry[] = [
  line("06:02:31", "info", "aurora: 100 frames"),
  line("09:58:40", "warn", "frame 37 is 38 ms late"),
  line("09:58:41", "warn", "frame 38 is 44 ms late"),
  line("09:58:43", "warn", "frame 39 is 52 ms late"),
];

/**
 * `default`: one `overruns` error for image-1, which is selected. The summary, the mark on the row and on the
 * outline, the `Board` source headed by the error, and the status `Applied` with `Apply` enabled.
 */
export const Default = () => (
  <Editor
    placements={BOTH}
    selected="image-1"
    form={FORM}
    status="Applied"
    errors={[OVERRUNS]}
    log={{ preview: PREVIEW, board: { kind: "lines", entries: BOARD, error: OVERRUNS } }}
  />
);

/**
 * `each-kind`: four errors in the state's order (by placement id), one of each `error`; the `load` error has a
 * `detail`. clock-2 is the clock at a version the board's firmware does not hold. Nothing is selected.
 */
export const EachKind = () => (
  <Editor
    placements={[CLOCK_1, IMAGE_1, { ...CLOCK_2, widget: { ...CLOCK, version: "0.2.0" } }, IMAGE_2]}
    status="Applied"
    errors={[
      { placement: "clock-1", error: "trap", detail: "", reported: "13 Dec 2026, 06:02:35" },
      { placement: "clock-2", error: "missing", detail: "", reported: "13 Dec 2026, 06:02:33" },
      OVERRUNS,
      { placement: "image-2", error: "load", detail: "out of memory: 187 KB needed, 96 KB free", reported: "13 Dec 2026, 06:02:34" },
    ]}
  />
);

/**
 * `not-in-draft`: the draft no longer has image-1, which the board stopped. The error is in the summary only, which
 * says so; no row and no outline carries a mark, since the draft has no such placement.
 */
export const NotInDraft = () => <Editor placements={[CLOCK_1]} applied={BOTH} status="Saved, not applied" errors={[OVERRUNS]} />;

/**
 * `applied-view`: the switch on `Applied`. The view is read-only and has no outlines (spec 230 AC-14) but the stopped
 * placement's, which is drawn with its mark; its row carries the mark too. The log panel is its sentence.
 */
export const AppliedView = () => <Editor view="Applied" placements={BOTH} status="Applied" errors={[OVERRUNS]} />;
