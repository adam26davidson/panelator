// image-default (spec 384 section 7): the 64 by 32 layer, the manifest's default size. States: still, gif
// and no-image. The pictures are AC-8's 64 by 32 files and the gif's frames are labelled with the ticks at
// which scene `image-default` (AC-9) shows them, so each can be laid beside its golden frame.
import { GifStage, NoImageStage, RULE, Section, Sheet, StillStage, Table, draws } from "./image-kit.tsx";
import { ASSETS } from "./image-pixels.ts";

export default { title: "image-default" };

const W = 64;
const H = 32;
type State = "still" | "gif" | "no-image";

const LEAD: Record<State | "all", string> = {
  all: "The 64 by 32 layer in its three states. A still and a gif are their frames alone, edge to edge. A placement with no image shows a small picture mark at its centre and is transparent everywhere else.",
  still:
    "The 64 by 32 layer showing a still. The picture fills the layer to its edge; the widget adds no border, no ground and no mark.",
  gif: "The 64 by 32 layer showing a gif of three frames. Each frame fills the layer and replaces the one before whole; the frame is the tick's, so two placements of one gif stay in step.",
  "no-image":
    "The 64 by 32 layer with no image: before the picker has a value, after the asset was deleted, and when the board could not store the frames. The large mark sits at the layer's centre on its black ground, and the rest of the layer is transparent.",
};

const STAGES: Record<State, () => React.ReactNode> = {
  still: () => <StillStage key="still" asset={ASSETS.still64} formula="(x × 4, y × 8, 255 − x × 4)" />,
  gif: () => (
    <GifStage
      key="gif"
      asset={ASSETS.gif64}
      formula="the still's, its channels rotated left f places"
      delays="[100, 200]"
      note="Frame 0 lasts 100 ms, frame 1 200 ms and frame 2 100 ms, so the loop is 400 ms, 24 ticks."
      shown={[
        { frame: 0, ticks: "ticks 0, 5 and 24" },
        { frame: 1, ticks: "ticks 6 and 17" },
        { frame: 2, ticks: "tick 18" },
      ]}
    />
  ),
  "no-image": () => <NoImageStage key="no-image" w={W} h={H} />,
};

function Screen({ states, state }: { states: State[]; state?: State }) {
  return (
    <Sheet
      screen="image-default"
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
