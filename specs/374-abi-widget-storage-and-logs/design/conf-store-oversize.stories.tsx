// conf-store-oversize (spec 374 section 6, AC-14): scene `conf-store-oversize` at tick 0, one placement of
// `conf-store` over the whole panel. State: results.
import { Pre, Section, Sheet, Shot } from "./conf-kit.tsx";
import { CONF_STORE_OVERSIZE, logJson, runScene, sceneJson } from "./conf-pixels.ts";
import { Elements, OpsTable, PlacementsTable } from "./conf-store-parts.tsx";

export default { title: "conf-store-oversize" };

const WHAT: Record<string, string> = {
  caps: "The whole panel. Its ops try each cap of a key and of a value from both sides.",
};

const WHY = [
  "A value of exactly 1024 bytes is taken.",
  "One byte over: refused, and the 1024 bytes stay.",
  "cap 0 returns the length: 1024, the earlier value.",
  "Too long under a new key: no entry is made.",
  "So there is none.",
  "A key of exactly 32 bytes is valid.",
  "33 bytes: not valid.",
  "A space (0x20) is outside 0x21 to 0x7E.",
  "é is the bytes 0xC3 0xA9, both outside.",
  "The key is judged first: −2, not −3.",
  "A get judges the key the same way.",
  "Nine bytes of text.",
  "A buffer too small: the whole length, 9, and the first 4 bytes.",
  "A buffer large enough: 9 and all of it.",
  "An empty key, which JSON's \"\" gives.",
];

function Screen({ state }: { state?: "results" }) {
  const { frame, drawn } = runScene(CONF_STORE_OVERSIZE, 0);
  return (
    <Sheet
      screen="conf-store-oversize"
      state={state}
      lead="The module conf-store, placed once over the whole panel with an empty store. Its fifteen ops meet the caps on a value and on a key from both sides, and each result is drawn in the next cell of a grid: cyan for 0 or more, amber with its minus sign for a negative one, and in white the bytes a get copied."
      shots={
        <Shot
          title="results, tick 0"
          meta="Five cells to a row. The third row ends with 9 and pane, then one empty cell: 9 and panelator need three cells, so both start the fourth row."
          frame={frame}
          alt="Four rows of small cyan and amber numbers on black, with the white words pane and panelator after two cyan nines"
        />
      }
    >
      <Section title="The placement">
        <PlacementsTable placements={CONF_STORE_OVERSIZE.placements} what={WHAT} />
      </Section>
      <Section title="Ops and results">
        <OpsTable drawn={drawn[0]} why={WHY} />
      </Section>
      <Section title="What conf-store draws">
        <Elements />
      </Section>
      <Section title="The scene file">
        <Pre>{sceneJson(CONF_STORE_OVERSIZE)}</Pre>
      </Section>
      <Section title="The scene's log.json">
        <Pre>{logJson(CONF_STORE_OVERSIZE)}</Pre>
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen />;
export const Results = () => <Screen state="results" />;
