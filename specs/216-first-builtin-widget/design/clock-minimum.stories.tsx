// clock-minimum (spec 216 section 7): the smallest layers. States: minimum (25 by 8, the manifest's minimum
// size, tick 0 of scene `clock-minimum`) and one-line (40 by 8). Both are exact fits: the cells fill the layer.
import { ELEMENTS, RULE, Section, Sheet, Shot, type StateSpec, Table } from "./clock-kit.tsx";
import { DEFAULTS } from "./clock-pixels.ts";

export default { title: "clock-minimum" };

const STATES = {
  minimum: { name: "minimum", w: 25, h: 8, config: "{}", settings: DEFAULTS },
  "one-line": { name: "one-line", w: 40, h: 8, config: "{}", settings: DEFAULTS },
} satisfies Record<string, StateSpec>;
type State = keyof typeof STATES;

const LEAD =
  "The smallest layers, with the default config. At 25 by 8 AC-3 leaves the date and the seconds out; at 40 by 8 the seconds fit. In both the time's cells fill the layer exactly, so the ground is the whole layer and the layer is opaque: white digits on black, whatever lies under it. Every digit keeps a black pixel above, below and to its right inside its own cell.";

function Screen({ states, state }: { states: State[]; state?: State }) {
  return (
    <Sheet
      screen="clock-minimum"
      state={state}
      lead={LEAD}
      shots={states.map((s) => (
        <Shot key={s} spec={STATES[s]} />
      ))}
    >
      <Section title="What a draw draws, in order">
        <Table head={["Element", "Layer pixels", "Colour"]} rows={ELEMENTS} />
      </Section>
      <Section title="Where the block sits in a W by H layer">
        <Table head={["Rule", "Value", "Why"]} rows={RULE} />
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen states={["minimum", "one-line"]} />;
export const Minimum = () => <Screen states={["minimum"]} state="minimum" />;
export const OneLine = () => <Screen states={["one-line"]} state="one-line" />;
