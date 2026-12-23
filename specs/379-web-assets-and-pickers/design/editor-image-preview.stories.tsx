// The editor's panel with an image placement (spec 379 AC-14, AC-15; section 7). Default is the ready state: the
// frames have arrived and the image is drawn, here as a still of fixed pixels since the engine does not run in a
// story. `loading` and `failed` are AC-15's notes: the placement runs with the key left out, so it draws nothing, and
// its outline carries the note; the rest of the screen (the clock) runs.
import { Button } from "../../../web/src/shared/ui/index.ts";
import { CLOCK_1, Editor, IMAGE, ImageField, type Placed, SUNRISE_PNG } from "./kit.tsx";

export default { title: "editor-image-preview" };

const IMAGE_1: Placed = { id: "image-1", widget: IMAGE, x: 64, y: 0, width: 64, height: 32, z: 1, draw: { kind: "nothing" } };
const FORM = <ImageField value={{ kind: "chosen", asset: SUNRISE_PNG, fit: "contain", at: [64, 32] }} />;

/** The ready state: sunrise drawn in image-1 from the frames the backend would send the board. */
export const Default = () => (
  <Editor placements={[CLOCK_1, { ...IMAGE_1, draw: { kind: "art", art: SUNRISE_PNG.art } }]} selected="image-1" form={FORM} />
);

/** `loading`: the frames are asked for and have not arrived; the note is `loading image`. */
export const Loading = () => (
  <Editor placements={[CLOCK_1, { ...IMAGE_1, note: "loading image" }]} selected="image-1" form={FORM} />
);

/**
 * `failed`: the frames' request failed. The note is `image failed`; the backend's message is where the preview's
 * failure is shown, under the caption, with `Run again`, which asks for the frames again.
 */
export const Failed = () => (
  <Editor
    placements={[CLOCK_1, { ...IMAGE_1, note: "image failed" }]}
    selected="image-1"
    form={FORM}
    previewError={
      <div role="alert" className="flex flex-col gap-2 rounded-md border-(length:--line) border-danger p-4">
        <p className="font-semibold text-danger">An image could not be loaded</p>
        <p className="text-sm">
          The rest of the screen runs. <span className="font-mono">image-1</span> is shown without its image,{" "}
          <span className="font-mono">sunrise</span>.
        </p>
        <p className="text-sm font-semibold">What the backend reported</p>
        <pre className="overflow-x-auto rounded-sm bg-surface p-2 font-mono text-sm whitespace-pre-wrap">
          busy: the server is transcoding other images; try again
        </pre>
        <div>
          <Button variant="secondary">Run again</Button>
        </div>
      </div>
    }
  />
);
