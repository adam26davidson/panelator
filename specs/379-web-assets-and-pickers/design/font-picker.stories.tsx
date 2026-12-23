// The font field in the editor's form (spec 379 AC-8, AC-10; section 7): the editor with a text widget selected, whose
// mocked manifest has a `font` and a `color` property. The field is one choice among the fonts the widget may use,
// each with its name and cell height; it draws no glyph, the preview beside it shows the font (here a still with
// stand-in glyphs at the font's cell height). Default is the state `default`.
import { CLOCK_1, ColorField, Editor, FontField, TextField, textPlaced } from "./kit.tsx";

export default { title: "font-picker" };

const editor = (cell: 8 | 16 | null, font: Parameters<typeof FontField>[0]) => (
  <Editor
    placements={[CLOCK_1, textPlaced("#ffffff", cell)]}
    selected="text-1"
    form={
      <>
        <TextField value="HELLO" />
        <FontField {...font} />
        <ColorField value="#ffffff" />
      </>
    }
  />
);

/** `default`: no value written; the schema's default, font 1, is marked; the manifest's ABI 0.2 has all four fonts. */
export const Default = () => editor(8, { value: 1 });

/** `chosen`: Spleen 8×16 chosen and written; `Use default` removes the key. */
export const Chosen = () => editor(16, { value: 2, written: true });

/** `limited`: the property's `enum` is `[1, 2]`, so two fonts are offered. */
export const Limited = () => editor(8, { value: 1, offered: [1, 2] });

/**
 * `not-available`: the config holds font 3 and the widget's manifest is of ABI 0.1, which has fonts 1 and 2. The value
 * is shown as `Font 3`, marked, until another is chosen.
 */
export const NotAvailable = () => editor(null, { value: 3, offered: [1, 2], written: true });
