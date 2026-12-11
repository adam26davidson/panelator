// clock-default (spec 216 section 7): the 64 by 32 layer, the manifest's default size. States: default
// (config {}), twelve-hour and twelve-hour-seconds. Every frame is tick 0 of scene `clock-default` or of a
// placement of `clock-formats` (AC-12), so each can be laid beside its golden frame.
import { ELEMENTS, RULE, Section, Sheet, Shot, type StateSpec, Table } from "./clock-kit.tsx";
import { DEFAULTS } from "./clock-pixels.ts";

export default { title: "clock-default" };

const STATES = {
  default: { name: "default", w: 64, h: 32, config: "{}", settings: DEFAULTS },
  "twelve-hour": {
    name: "twelve-hour",
    w: 64,
    h: 32,
    config: '{"date_format":"mdy","hour_format":"12h","show_seconds":false}',
    settings: { ...DEFAULTS, hourFormat: "12h", showSeconds: false, dateFormat: "mdy" },
  },
  "twelve-hour-seconds": {
    name: "twelve-hour-seconds",
    w: 64,
    h: 32,
    config: '{"date_format":"dmy","hour_format":"12h"}',
    settings: { ...DEFAULTS, hourFormat: "12h", dateFormat: "dmy" },
  },
} satisfies Record<string, StateSpec>;
type State = keyof typeof STATES;

const LEAD: Record<State, string> = {
  default:
    "The 64 by 32 layer with the default config. The time fills the layer's width in font 2, the date sits centred under it in font 1, and the block is centred in the layer's height: four rows stay free above and below, three of them transparent.",
  "twelve-hour":
    "The 64 by 32 layer in 12-hour time without seconds. The time with its marker is eight characters, so it takes font 2 and the same places as the default; only the texts differ.",
  "twelve-hour-seconds":
    "The 64 by 32 layer in 12-hour time with seconds. Eleven characters do not fit in font 2, so AC-3 gives both lines in font 1: the block is 55 by 18 with two rows between the lines, centred in the layer.",
};

function Screen({ state }: { state: State }) {
  return (
    <Sheet screen="clock-default" state={state} lead={LEAD[state]} shots={<Shot spec={STATES[state]} />}>
      <Section title="What a draw draws, in order">
        <Table head={["Element", "Layer pixels", "Colour"]} rows={ELEMENTS} />
      </Section>
      <Section title="Where the block sits in a W by H layer">
        <Table head={["Rule", "Value", "Why"]} rows={RULE} />
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen state="default" />;
export const TwelveHour = () => <Screen state="twelve-hour" />;
export const TwelveHourSeconds = () => <Screen state="twelve-hour-seconds" />;
