// conf-fade (spec 347 section 7, AC-12): scene `conf-fade`, three conf-motion layers the host fades over spike-image.
// States: half (tick 22, the image showing through) and gone (tick 45).
import { Mono, Name, Note, Pre, Section, Sheet, Shot, Table } from "./conf-kit.tsx";
import { MOTION_ELEMENTS, placementRows } from "./conf-motion-parts.tsx";
import { CONF_FADE, levelAt, positionAt, runScene, sceneJson } from "./conf-pixels.ts";

export default { title: "conf-fade" };

const STATES = { half: 22, gone: 45 } as const;
type State = keyof typeof STATES;

const META: Record<State, string> = {
  half: "out-in at level 131, about half: the image shows through its navy. in at level 62 and opacity 128, so 31 of 255: faint. scrolling at level 193, its line moved 11 to the left.",
  gone: "out-in at level 0: only the image is left in its rows. in at level 127, 64 of 255. scrolling at level 128.",
};

function FadeShot({ state }: { state: State }) {
  const tick = STATES[state];
  const { frame } = runScene(CONF_FADE, tick);
  return (
    <Shot
      title={`${state}, tick ${tick}`}
      meta={META[state]}
      frame={frame}
      alt={`Scene conf-fade at tick ${tick}: three navy bands with white text over the moving gradient image, each at its own level`}
    />
  );
}

const WHAT: Record<string, string> = {
  image: "spike-image of spec 107, unchanged (ABI 0.1), 30 Hz: the moving ground every fade is seen against.",
  "out-in": "Fades out in 45 ticks from pn_init, and back in over 30 from the update at tick 60.",
  in: "Set to level 0 at once (ticks 0), then faded in over 90, both calls in pn_init; composed at opacity 128.",
  scrolling: "The scrolling line of conf-scroll, fading out over 90 ticks while it moves: scroll and fade together.",
};

const motion = CONF_FADE.placements.map((p, i) => ({ p, i })).filter(({ p }) => p.module === "conf-motion");

const LEVELS = CONF_FADE.ticks.map((t) => {
  const { layers } = runScene(CONF_FADE, t);
  return [
    <Name name={`tick ${t}`}>{Object.entries(STATES).find(([, v]) => v === t)?.[0] ?? ""}</Name>,
    ...motion.map(({ p, i }) => {
      const level = levelAt(layers[i], t);
      const o = Math.trunc((p.opacity * level + 127) / 255);
      const pos = positionAt(layers[i], t);
      return (
        <>
          <Mono>level {level}, o {o}</Mono>
          {p.id === "scrolling" ? <Note>position ({pos.px}, {pos.py})</Note> : null}
        </>
      );
    }),
  ];
});

function Screen({ states, state }: { states: State[]; state?: State }) {
  return (
    <Sheet
      screen="conf-fade"
      state={state}
      lead="Three layers of the module conf-motion over the moving spike-image. Each draws once, in pn_init, and asks the host to fade it; the compositor applies the level of each tick as part of the layer's opacity, with no widget call. The navy content hides the image at level 255 and lets it through as the level falls."
      shots={states.map((s) => <FadeShot key={s} state={s} />)}
    >
      <Section title="Placements">
        <Table head={["Placement", "Module and panel pixels", "Layer and config"]} rows={placementRows(CONF_FADE, WHAT)} widths={[1.4, 1, 1.3]} />
      </Section>
      <Section title="What conf-motion does">
        <Table head={["Element", "Content pixels or call", "Colour"]} rows={MOTION_ELEMENTS} widths={[1.25, 1.35, 1]} />
      </Section>
      <Section title="Level and effective opacity at each captured tick">
        <Table head={["Tick", "out-in", "in", "scrolling"]} rows={LEVELS} widths={[1, 1, 1, 1]} />
        <Note>
          AC-6: with k = t − T, the level is F + ((level − F) × k) / ticks until k reaches ticks, the division
          truncating toward zero. AC-7: o = (opacity × level + 127) / 255 takes the place of the placement's opacity.
        </Note>
      </Section>
      <Section title="The scene file">
        <Pre>{sceneJson(CONF_FADE)}</Pre>
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen states={["half", "gone"]} />;
export const Half = () => <Screen states={["half"]} state="half" />;
export const Gone = () => <Screen states={["gone"]} state="gone" />;
