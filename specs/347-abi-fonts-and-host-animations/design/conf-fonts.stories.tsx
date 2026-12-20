// conf-fonts (spec 347 section 7, AC-12): scene `conf-fonts` at tick 0, four 128 by 16 rows of `conf-text`.
// State: rows.
import { Color, Mono, Name, Note, Pre, Section, Sheet, Shot, Table } from "./conf-kit.tsx";
import { CONF_FONTS, CONF_TEXT, FONTS, jsonText, runScene, sceneJson, textCells, textWidth } from "./conf-pixels.ts";

export default { title: "conf-fonts" };

const WHAT: Record<string, string> = {
  "unifont-scripts": "Latin with ü and ß, hiragana, Han: 8-wide and 16-wide glyphs on one line.",
  "unifont-specials":
    "A tab (U+0009, Unifont's 16-wide picture of it), a lone combining acute (U+0301, its own 8-wide cell, not over anything) and an emoji (U+1F600, beyond the BMP: nothing drawn, advance 16). The brackets show each cell's extent.",
  unscii: "Unscii-8: letters, digits, an arrow (U+2192) and box drawing (U+2554, U+2550, U+2557), 8 by 8 cells in the top half of the row.",
  spleen: "Spleen 8x16 with the first row's text: the kana and Han have no glyph, so each draws nothing and advances 8.",
};

function FontsShot() {
  const { frame } = runScene(CONF_FONTS, 0);
  return (
    <Shot
      title="rows, tick 0"
      meta="Top to bottom: Unifont scripts, Unifont specials, Unscii-8, Spleen 8x16. The amber line in each row is the column of the returned advance."
      frame={frame}
      alt="Four rows of white text on black, each followed by a short amber vertical line at its advance"
    />
  );
}

const ROWS = CONF_FONTS.placements.map((p) => {
  if (p.module !== "conf-text") throw new Error("conf-fonts holds conf-text only");
  const font = FONTS[p.config.font];
  const adv = textWidth(font, p.config.text);
  const { glyphs, cells } = textCells(font, p.config.text);
  return [
    <Name name={`y ${p.y}: ${p.id}`}>{WHAT[p.id]}</Name>,
    <>
      <Mono>font {p.config.font}, {font.name}</Mono>
      <Mono>{jsonText(p.config.text)}</Mono>
    </>,
    <>
      <Mono>advance {adv}</Mono>
      <Note>
        Marker at x {adv}, rows 0 to {font.h - 1}. {glyphs} glyphs drawn, {cells} cell pixels.
      </Note>
    </>,
  ];
});

const ELEMENTS = [
  [
    <Name name="1. Text"><Mono>draw_text</Mono>, the config's <Mono>font</Mono> and <Mono>text</Mono></Name>,
    <Mono>first cell at (0, 0)</Mono>,
    <Color color={CONF_TEXT.text.color} name="white" />,
  ],
  [
    <Name name="2. Advance marker"><Mono>draw_line</Mono>, after the text</Name>,
    <>
      <Mono>(adv, 0) to (adv, font_height − 1)</Mono>
      <Note>adv is draw_text's result. Nothing is drawn when it is −1 (an unknown font).</Note>
    </>,
    <Color color={CONF_TEXT.marker.color} name="amber" />,
  ],
];

function Screen({ state }: { state?: "rows" }) {
  return (
    <Sheet
      screen="conf-fonts"
      state={state}
      lead="The module conf-text, placed four times. Its only update, at tick 0, draws the config's text in the config's font at the layer's top-left and then a one-pixel line the font's height at the advance draw_text returned, so a golden frame checks both the glyphs and the width. The layers are otherwise transparent."
      shots={<FontsShot />}
    >
      <Section title="The four rows">
        <Table head={["Placement (128 × 16 at x 0)", "Font and text", "Advance"]} rows={ROWS} widths={[1.4, 1.2, 1]} />
      </Section>
      <Section title="What conf-text draws, in order">
        <Table head={["Element", "Layer pixels", "Colour"]} rows={ELEMENTS} widths={[1.25, 1.35, 1]} />
      </Section>
      <Section title="The scene file">
        <Pre>{sceneJson(CONF_FONTS)}</Pre>
      </Section>
    </Sheet>
  );
}

export const Default = () => <Screen />;
export const Rows = () => <Screen state="rows" />;
