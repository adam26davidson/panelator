// conf-log-flood (spec 374 section 6, AC-8 and AC-14): scene `conf-log-flood`, two placements of `conf-log`.
// States: burst (tick 3), dropping (tick 59), later (tick 600).
import { Color, Mono, Name, Note, Pre, Section, Sheet, Shot, Table } from "./conf-kit.tsx";
import { CONF_LOG, CONF_LOG_FLOOD, LEVELS, LOG, PROBE_LINES, logJson, runScene, sceneJson } from "./conf-pixels.ts";

export default { title: "conf-log-flood" };

type State = "burst" | "dropping" | "later";

const STATES: Record<State, { tick: number; meta: string; alt: string }> = {
  burst: {
    tick: 3,
    meta: "Four updates, four lines each: the allowance of 16 is spent and nothing is dropped yet.",
    alt: "White labels and numbers on black: taken 16 in cyan, dropped 0 in amber, and lower down taken 7",
  },
  dropping: {
    tick: 59,
    meta: "56 more updates, every call returning −1: 224 dropped, still 16 taken.",
    alt: "White labels and numbers on black: taken 16 in cyan, dropped 224 in amber, and lower down taken 7",
  },
  later: {
    tick: 600,
    meta: "One line a second since tick 60: ten more taken, 2378 dropped.",
    alt: "White labels and numbers on black: taken 26 in cyan, dropped 2378 in amber, and lower down taken 7",
  },
};

function StateShot({ state }: { state: State }) {
  const s = STATES[state];
  return <Shot title={`${state}, tick ${s.tick}`} meta={s.meta} frame={runScene(CONF_LOG_FLOOD, s.tick).frame} alt={s.alt} />;
}

const WHAT: Record<string, string> = {
  burst: "Rows 0 to 31. Calls log::info four times in every update, with the text <tick>.<i>, i from 0 to 3.",
  probe: "Rows 48 to 63, after 16 black rows. Writes seven lines in pn_init and nothing after.",
};

const PLACEMENTS = CONF_LOG_FLOOD.placements.map((p, n) => [
  <Name name={`${n}: ${p.id}`}>{WHAT[p.id]}</Name>,
  <>
    <Mono>
      x {p.x}, y {p.y}, {p.w} × {p.h}
    </Mono>
    <Note>
      z {p.z}, opacity {p.opacity}, seed {p.seed}, store {JSON.stringify(p.store)}.
    </Note>
  </>,
  <Mono>{JSON.stringify(p.config)}</Mono>,
]);

const TICKS = CONF_LOG_FLOOD.ticks.map((t) => {
  const { counts, lines } = runScene(CONF_LOG_FLOOD, t);
  const state = (Object.keys(STATES) as State[]).find((s) => STATES[s].tick === t);
  return [
    <Name name={`tick ${t}`}>{state ? `state ${state}` : undefined}</Name>,
    <Mono>{counts[0].taken}</Mono>,
    <Mono>{counts[0].dropped}</Mono>,
    <Mono>{counts[1].taken}</Mono>,
    <Mono>{lines.length}</Mono>,
  ];
});

const ELEMENTS = [
  [
    <Name name="1. Label of the lines taken">
      <Mono>draw_text</Mono>, font 2, <Mono>{CONF_LOG.taken.text}</Mono>
    </Name>,
    <Mono>(0, {CONF_LOG.taken.y})</Mono>,
    <Color color={CONF_LOG.label} name="white" />,
  ],
  [
    <Name name="2. Lines taken">
      <Mono>draw_text</Mono>, font 2, the count of calls that returned 0, in decimal
    </Name>,
    <Mono>
      ({CONF_LOG.numberX}, {CONF_LOG.taken.y})
    </Mono>,
    <Color color={CONF_LOG.taken.color} name="cyan" />,
  ],
  [
    <Name name="3. Label of the lines dropped">
      <Mono>draw_text</Mono>, font 2, <Mono>{CONF_LOG.dropped.text}</Mono>. With burst only.
    </Name>,
    <Mono>(0, {CONF_LOG.dropped.y})</Mono>,
    <Color color={CONF_LOG.label} name="white" />,
  ],
  [
    <Name name="4. Lines dropped">
      <Mono>draw_text</Mono>, font 2, the count of calls that returned −1, in decimal. With burst only.
    </Name>,
    <Mono>
      ({CONF_LOG.numberX}, {CONF_LOG.dropped.y})
    </Mono>,
    <Color color={CONF_LOG.dropped.color} name="amber" />,
  ],
];

const PROBE = PROBE_LINES.map((l, i) => [
  <Name name={`${i + 1}. ${l.what}`} />,
  <Mono>log::{LEVELS[l.level]}</Mono>,
  <Mono>{l.text.length > 40 ? `"0123456789" 25 times, "01234", "é"` : JSON.stringify(l.text)}</Mono>,
]);

function Screen({ state }: { state?: State }) {
  const shown = state ? [state] : (Object.keys(STATES) as State[]);
  return (
    <Sheet
      screen="conf-log-flood"
      state={state}
      lead={`The module conf-log, placed twice. The upper placement writes four lines in every update at 60 Hz and draws how many the host took, in cyan, and how many it dropped, in amber. Each placement may write ${LOG.allowance} lines at once and gains one every ${LOG.gainEvery} ticks, so the first number stops at 16 and then climbs by one a second while the second runs away. The lower placement writes its seven probe lines in pn_init and shows 7 at every tick: the flood above takes nothing from it.`}
      shots={shown.map((s) => (
        <StateShot key={s} state={s} />
      ))}
    >
      <Section title="The two placements">
        <Table head={["Placement", "Position and layer", "Config"]} rows={PLACEMENTS} widths={[1.4, 1.2, 1]} />
      </Section>
      <Section title="The numbers at each captured tick">
        <Table
          head={["Tick", "burst: taken", "burst: dropped", "probe: taken", "Lines in the log so far"]}
          rows={TICKS}
          widths={[1.2, 1, 1, 1, 1.2]}
        />
      </Section>
      <Section title="What conf-log draws, in order">
        <Table head={["Element", "Layer pixels", "Colour"]} rows={ELEMENTS} widths={[1.5, 1, 1]} />
        <p className="s-sm">
          Font 2 is 8 by 16, so <Mono>dropped</Mono> and a space end at column 64, where both numbers start. With{" "}
          <Mono>burst</Mono> every update makes its calls, sets the whole layer transparent with <Mono>draw_fill</Mono>{" "}
          and draws the four elements; <Mono>pn_init</Mono> draws nothing. With <Mono>probe</Mono>, <Mono>pn_init</Mono>{" "}
          writes the seven lines and draws elements 1 and 2; its updates do nothing.
        </p>
      </Section>
      <Section title="The probe's seven lines, in order">
        <Table head={["Line", "Call", "Text handed to the SDK"]} rows={PROBE} widths={[1.6, 0.7, 1.4]} />
      </Section>
      <Section title="The scene file">
        <Pre>{sceneJson(CONF_LOG_FLOOD)}</Pre>
      </Section>
      <Section title="The scene's log.json: 33 lines">
        <Pre>{logJson(CONF_LOG_FLOOD)}</Pre>
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen />;
export const Burst = () => <Screen state="burst" />;
export const Dropping = () => <Screen state="dropping" />;
export const Later = () => <Screen state="later" />;
