// conf-store-full (spec 374 section 6, AC-14): scene `conf-store-full` at tick 0, two placements of
// `conf-store` side by side. State: results.
import { Pre, Section, Sheet, Shot } from "./conf-kit.tsx";
import { CONF_STORE_FULL, logJson, runScene, sceneJson } from "./conf-pixels.ts";
import { Elements, OpsTable, PlacementsTable } from "./conf-store-parts.tsx";

export default { title: "conf-store-full" };

const WHAT: Record<string, string> = {
  kept: "The left 96 columns. Its store holds one value an earlier run left, and its ops fill the store to the byte.",
  empty: "The right 24 columns, after 8 black ones. The same module with an empty store: it sees none of the first placement's keys, and fills the count of entries.",
};

const WHY_KEPT = [
  "The value an earlier run left: its whole length, 18, and the 18 bytes copied.",
  "22 + 1 + 1024 = 1047.",
  "2072.",
  "3097.",
  "3097 + 1 + 998 = 4096: the store is full to the byte.",
  "A new key with an empty value is one byte more: full.",
  "The same key with a value one byte longer: full. The earlier value stays.",
  "cap 0 copies nothing and returns the length: still 998, the earlier value.",
  "A value of the same length replaces the old one in a full store.",
  "The entry's 1025 bytes are free at once: 3071.",
  "No entry any more.",
  "No entry.",
  "3071 + 1 + 1024 = 4096: the freed bytes are used.",
];

const WHY_EMPTY = [
  "The first placement's key is not in this store.",
  "Sets k00 to k63, each to an empty value, and draws how many returned 0: 64 entries, 192 bytes.",
  "The sixty-fifth entry: full by count, with 3904 bytes to spare.",
  "Replacing an entry adds none.",
  "Its place in the count is free at once.",
  "So the key refused above is now set.",
];

function Screen({ state }: { state?: "results" }) {
  const { frame, drawn } = runScene(CONF_STORE_FULL, 0);
  return (
    <Sheet
      screen="conf-store-full"
      state={state}
      lead="The module conf-store, placed twice. In pn_init it carries out the config's ops in order and draws what each store call returned as a decimal number in the next cell of a grid: cyan for 0 or more, amber with its minus sign for a negative result, and in white the bytes a get copied. The left placement starts from a value an earlier run left and fills its store to the 4096th byte; the right one starts empty and fills the 64 entries."
      shots={
        <Shot
          title="results, tick 0"
          meta="Left, 96 columns: 18 and the kept text, then twelve results in three rows of four. Right, 24 columns: six results in one column."
          frame={frame}
          alt="Small cyan and amber numbers in a grid on black, with one line of white text reading from the prior run; a single column of six numbers at the right"
        />
      }
    >
      <Section title="The two placements">
        <PlacementsTable placements={CONF_STORE_FULL.placements} what={WHAT} />
      </Section>
      <Section title="Placement 0, kept: ops and results">
        <OpsTable drawn={drawn[0]} why={WHY_KEPT} />
      </Section>
      <Section title="Placement 1, empty: ops and results">
        <OpsTable drawn={drawn[1]} why={WHY_EMPTY} />
      </Section>
      <Section title="What conf-store draws">
        <Elements />
      </Section>
      <Section title="The scene file">
        <Pre>{sceneJson(CONF_STORE_FULL)}</Pre>
      </Section>
      <Section title="The scene's log.json">
        <Pre>{logJson(CONF_STORE_FULL)}</Pre>
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen />;
export const Results = () => <Screen state="results" />;
