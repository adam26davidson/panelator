// The colour field in the editor's form (spec 379 AC-8, AC-11; section 7): the editor with a text widget selected. The
// field shows the value as a bordered swatch with its `#rrggbb`, and three ways to set it: eight presets, a text
// field, and the browser's colour input. Default is the state `default`. The preview's still draws the text in the
// value.
import { CLOCK_1, ColorField, Editor, FontField, TextField, textPlaced } from "./kit.tsx";

export default { title: "color-picker" };

const editor = (color: Parameters<typeof ColorField>[0]) => (
  <Editor
    placements={[CLOCK_1, textPlaced(color.value, 8)]}
    selected="text-1"
    form={
      <>
        <TextField value="HELLO" />
        <FontField value={1} />
        <ColorField {...color} />
      </>
    }
  />
);

/** `default`: no value written; the schema's default `#ffffff` is shown, and its preset is marked. */
export const Default = () => editor({ value: "#ffffff" });

/** `chosen`: the preset Orange, one tap: `#ff8000` is written, the preset carries the mark. */
export const Chosen = () => editor({ value: "#ff8000", written: true });

/** `typed`: `3FA9F5` typed without `#` in upper case; `#3fa9f5` is written, and no preset is marked. */
export const Typed = () => editor({ value: "#3fa9f5", written: true, text: "3FA9F5" });

/** `invalid`: `#12zz` is no colour: the field shows its message and the config keeps `#ff8000`. */
export const Invalid = () => editor({ value: "#ff8000", written: true, text: "#12zz", invalid: true });
