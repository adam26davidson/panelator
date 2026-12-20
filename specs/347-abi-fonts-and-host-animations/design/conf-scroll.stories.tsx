// conf-scroll (spec 347 section 7, AC-12): scene `conf-scroll`, three conf-motion layers the host scrolls.
// States: start (tick 0), moving (tick 90, the line partly out on the left), wrapped (tick 600).
import { Mono, Name, Note, Pre, Section, Sheet, Shot, Table } from "./conf-kit.tsx";
import { MOTION_ELEMENTS, placementRows } from "./conf-motion-parts.tsx";
import { CONF_SCROLL, positionAt, runScene, SCROLL_LINE, sceneJson } from "./conf-pixels.ts";

export default { title: "conf-scroll" };

const STATES = { start: 0, moving: 90, wrapped: 600 } as const;
type State = keyof typeof STATES;

const META: Record<State, string> = {
  start: "Every content at position (0, 0): the line from its first cell, the tall content's top 42 rows, the square content as drawn.",
  moving:
    "The line has moved 45 to the left: its first 41 pixels are out, and the next copy's border and G come in at the right. The tall content has moved up 10. The third, reversed at tick 60, is at (10, 5).",
  wrapped:
    "The line has moved 300 to the left, once round its 160 columns and 140 more, so its start is at panel x 24. The tall content has moved up 70, past its 64 rows. The third is at (20, 4).",
};

function ScrollShot({ state }: { state: State }) {
  const tick = STATES[state];
  const { frame } = runScene(CONF_SCROLL, tick);
  return (
    <Shot
      title={`${state}, tick ${tick}`}
      meta={META[state]}
      frame={frame}
      alt={`Scene conf-scroll at tick ${tick}: the Unifont line in a navy band at the top, two navy boxes with cyan borders below`}
    />
  );
}

const WHAT: Record<string, string> = {
  line: `The Unifont line "${SCROLL_LINE}", 136 wide, in a 160 by 18 content: wider than its layer, moving left at 30 a second. The border's two columns meet at the wrap.`,
  tall: "A 60 by 64 content in a 60 by 42 layer, moving up at 7 a second. The border's top and bottom rows meet at the wrap.",
  both: "A layer-sized content (60 by 42) moving right and down at (20, 10), reversed to (−20, −10) by the update at tick 60. Its border, wrapped, shows as a cross.",
};

const POSITIONS = (() => {
  const runs = CONF_SCROLL.ticks.map((t) => ({ t, layers: runScene(CONF_SCROLL, t).layers }));
  return runs.map(({ t, layers }) => [
    <Name name={`tick ${t}`}>{Object.entries(STATES).find(([, v]) => v === t)?.[0] ?? ""}</Name>,
    ...layers.map((l) => {
      const p = positionAt(l, t);
      return <Mono>({p.px}, {p.py})</Mono>;
    }),
  ]);
})();

function Screen({ states, state }: { states: State[]; state?: State }) {
  return (
    <Sheet
      screen="conf-scroll"
      state={state}
      lead="Three layers of the module conf-motion. Each draws its content once, in pn_init, and asks the host to scroll it; from then on the compositor moves the content every frame and wraps it at its edges, with no further draw. The content is navy with a white Unifont text and a cyan border, so the wrap seam is visible."
      shots={states.map((s) => <ScrollShot key={s} state={s} />)}
    >
      <Section title="Placements">
        <Table head={["Placement", "Module and panel pixels", "Layer and config"]} rows={placementRows(CONF_SCROLL, WHAT)} widths={[1.4, 1, 1.3]} />
      </Section>
      <Section title="What conf-motion does">
        <Table head={["Element", "Content pixels or call", "Colour"]} rows={MOTION_ELEMENTS} widths={[1.25, 1.35, 1]} />
      </Section>
      <Section title="The content's position (px, py) at each captured tick">
        <Table head={["Tick", "line", "tall", "both"]} rows={POSITIONS} widths={[1, 1, 1, 1]} />
        <Note>
          AC-5: on each axis p = (P + sign(v) × ((|v| × (t − T)) / 60)) mod c, and layer pixel (i, j) shows content
          pixel ((i − px) mod cw, (j − py) mod ch). The line moves its first pixel at tick 2, as AC-5's example says.
        </Note>
      </Section>
      <Section title="The scene file">
        <Pre>{sceneJson(CONF_SCROLL)}</Pre>
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen states={["start", "moving", "wrapped"]} />;
export const Start = () => <Screen states={["start"]} state="start" />;
export const Moving = () => <Screen states={["moving"]} state="moving" />;
export const Wrapped = () => <Screen states={["wrapped"]} state="wrapped" />;
