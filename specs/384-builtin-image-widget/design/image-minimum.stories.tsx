// image-minimum (spec 384 section 7): the 8 by 8 layer, the manifest's minimum size. States: still, gif
// and no-image. The pictures are AC-8's 8 by 8 files and the gif's frames are the three (0, 1 and 3) that
// the ticks of scene `image-minimum` (AC-9) show: a gif faster than the widget is updated drops frames.
import { GifStage, NoImageStage, RULE, Section, Sheet, StillStage, Table, draws } from "./image-kit.tsx";
import { ASSETS } from "./image-pixels.ts";

export default { title: "image-minimum" };

const W = 8;
const H = 8;
type State = "still" | "gif" | "no-image";

const LEAD: Record<State | "all", string> = {
  all: "The 8 by 8 layer, the smallest the manifest allows, in its three states. A still and a gif are their frames alone. With no image the small mark fills the layer exactly, so the layer is opaque: a white frame with peaks and an amber sun on black.",
  still:
    "The 8 by 8 layer showing a still. Sixty-four LEDs hold an icon; the picture fills them all and the widget adds nothing.",
  gif: "The 8 by 8 layer showing a gif of five frames at 20 ms each, faster than the widget is updated. The widget shows the frame the elapsed time falls in, so frames 2 and 4 are never drawn and the loop keeps its length.",
  "no-image":
    "The 8 by 8 layer with no image. The small mark is 8 by 8, so it fills the layer and its ground is clipped to the layer's own size: every pixel is opaque, and the mark tells the layer from a black picture.",
};

const STAGES: Record<State, () => React.ReactNode> = {
  still: () => <StillStage key="still" asset={ASSETS.still8} formula="(x × 32, y × 32, 255 − x × 32)" />,
  gif: () => (
    <GifStage
      key="gif"
      asset={ASSETS.gif8}
      formula="(f × 60, 255 − f × 60, (x + y) × 16)"
      delays="[20]"
      note="The loop is 100 ms, 6 ticks; the scene captures ticks 0, 2, 4 and 6, which show frames 0, 1, 3 and 0."
      shown={[
        { frame: 0, ticks: "ticks 0 and 6" },
        { frame: 1, ticks: "tick 2" },
        { frame: 3, ticks: "tick 4" },
      ]}
    />
  ),
  "no-image": () => <NoImageStage key="no-image" w={W} h={H} />,
};

function Screen({ states, state }: { states: State[]; state?: State }) {
  return (
    <Sheet
      screen="image-minimum"
      state={state}
      lead={LEAD[state ?? "all"]}
      shots={states.map((s) => STAGES[s]())}
    >
      <Section title="What the widget draws on this layer">
        <Table head={["Element", "Layer pixels", "Colour"]} rows={draws(W, H)} />
      </Section>
      <Section title="The no-image state in a W by H layer">
        <Table head={["Rule", "Value", "Why"]} rows={RULE} />
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen states={["still", "gif", "no-image"]} />;
export const Still = () => <Screen states={["still"]} state="still" />;
export const Gif = () => <Screen states={["gif"]} state="gif" />;
export const NoImage = () => <Screen states={["no-image"]} state="no-image" />;
