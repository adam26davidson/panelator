// The image field in the editor's form (spec 379 AC-8, AC-9, AC-12; section 7): spec 230's `editor` screen as specs
// 249 and 378 amended it, with a widget whose mocked manifest has an `image-asset` property selected. Default is the
// state `chosen`; the others are the states section 7 names. The panel is a still: an image is drawn from fixed
// pixels, and where the preview leaves the key out (no image, deleted, over the cap, the list not read) the placement
// draws nothing. flow.md has the copy, the focus rules of the chooser and the component mapping.
import { Button, Message } from "../../../web/src/shared/ui/index.ts";
import {
  ASSETS,
  AssetList,
  BUDGET,
  Budget,
  CLOCK_1,
  Chooser as ChooserDialog,
  Editor,
  EmptyBox,
  FIREWORKS_GIF,
  IMAGE,
  ImageField,
  type ImageValue,
  NO_BUDGET,
  type Placed,
  SUNRISE_PNG,
  UNREACHABLE,
  UploadControl,
} from "./kit.tsx";

export default { title: "image-picker" };

/** image-1 beside the clock, at sunrise's own size, drawing nothing until an image is ready. */
const EMPTY: Placed = { id: "image-1", widget: IMAGE, x: 64, y: 0, width: 64, height: 32, z: 1, draw: { kind: "nothing" } };
const WITH_SUNRISE: Placed = { ...EMPTY, draw: { kind: "art", art: SUNRISE_PNG.art } };
/** image-1 over the whole panel, behind the clock: 128 × 64 × 3 × 150 frames of fireworks is 3.7 MB, over the cap. */
const WHOLE_PANEL: Placed = { ...EMPTY, x: 0, y: 0, width: 128, height: 64, z: 0 };

const CHOSEN: ImageValue = { kind: "chosen", asset: SUNRISE_PNG, fit: "contain", at: [64, 32] };
const OVER_CAP: ImageValue = { kind: "chosen", asset: FIREWORKS_GIF, fit: "cover", at: [128, 64] };

const editor = (image: Placed, value: ImageValue, rest: Partial<Parameters<typeof Editor>[0]> = {}) => (
  <Editor placements={[CLOCK_1, image]} selected="image-1" form={<ImageField value={value} />} {...rest} />
);

/** `chosen`: the thumbnail and name, `Choose image` to change it, the fit, and what it takes at the placement's size. */
export const Default = () => editor(WITH_SUNRISE, CHOSEN);

/** `none`: no value. The field offers `Choose image`; its mark reads `none`, since an image has no default. */
export const None = () => editor(EMPTY, { kind: "none" });

/** `chooser`: the dialog over the editor, opened from `none`: the upload, the budget and the list, `Choose` on each. */
export const Chooser = () =>
  editor(
    EMPTY,
    { kind: "none" },
    {
      overlay: (
        <ChooserDialog placement="image-1">
          <UploadControl variant="secondary" />
          <Budget budget={BUDGET} />
          <AssetList
            assets={ASSETS}
            empty={null}
            action={(a) => (
              <Button variant="secondary" aria-label={`Choose ${a.name}`}>
                Choose
              </Button>
            )}
          />
        </ChooserDialog>
      ),
    },
  );

/** `chooser-empty`: the board has no image yet; the dialog says what an image is for and has the upload. */
export const ChooserEmpty = () =>
  editor(
    EMPTY,
    { kind: "none" },
    {
      overlay: (
        <ChooserDialog placement="image-1">
          <Budget budget={NO_BUDGET} />
          <EmptyBox onSurface />
        </ChooserDialog>
      ),
    },
  );

/** `deleted`: the value's image is not in the list. The field says so and offers another; the value stays. */
export const Deleted = () => editor(EMPTY, { kind: "deleted" });

/** `over-cap`: fireworks over the whole panel takes 3.7 MB, over the 3 MB one image may take; 122 frames would fit. */
export const OverCap = () => (
  <Editor placements={[WHOLE_PANEL, { ...CLOCK_1, z: 1 }]} selected="image-1" form={<ImageField value={OVER_CAP} />} />
);

/** `over-budget`: two sizes of fireworks, each under the cap, together 3.7 MB of the board's 3.5 MB. */
export const OverBudget = () => (
  <Editor
    placements={[
      { ...EMPTY, x: 0, y: 0, width: 112, height: 56, z: 0, draw: { kind: "art", art: FIREWORKS_GIF.art } },
      { ...EMPTY, id: "image-2", x: 64, y: 32, width: 64, height: 32, z: 1, draw: { kind: "art", art: FIREWORKS_GIF.art } },
    ]}
    selected="image-1"
    form={
      <ImageField
        value={{ kind: "chosen", asset: FIREWORKS_GIF, fit: "stretch", at: [112, 56], draft: { bytes: 3744000, names: 2 } }}
      />
    }
  />
);

/**
 * `refused`: an apply of the `over-cap` draft. The save went through, the apply answered with the cap's problem at
 * `/config/placements/0/config/image`: the message is at the field, the layer carries its count, and the apply
 * message says where to look.
 */
export const Refused = () => (
  <Editor
    placements={[WHOLE_PANEL, { ...CLOCK_1, z: 1 }]}
    selected="image-1"
    status="Saved, not applied"
    problems={{ "image-1": 1 }}
    message={
      <Message tone="danger" title="Not applied: 1 problem" role="alert">
        <p>The problem at a widget is shown at its layer and in its config. Your draft is kept.</p>
      </Message>
    }
    form={
      <ImageField
        value={{
          ...OVER_CAP,
          kind: "chosen",
          asset: FIREWORKS_GIF,
          fit: "cover",
          at: [128, 64],
          problem: "the image takes 3686400 bytes at 128 by 64, over 3000000; at most 122 frames fit",
        }}
      />
    }
  />
);

/** `list-failed`: the list could not be read. The field says so with the backend's message and `Load again`. */
export const ListFailed = () => editor(EMPTY, { kind: "list-failed", message: UNREACHABLE });
