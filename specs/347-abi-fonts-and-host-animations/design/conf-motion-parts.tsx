// Tables shared by the conf-scroll and conf-fade stories: what conf-motion draws, and a scene's placements.
// Not a story file.
import { Color, Mono, Name, Note } from "./conf-kit.tsx";
import { CONF_MOTION, jsonText, type Scene } from "./conf-pixels.ts";

const T = CONF_MOTION.text;

export const MOTION_ELEMENTS = [
  [
    <Name name="1. Content"><Mono>layer_content</Mono> in pn_init</Name>,
    <>
      <Mono>the config's content [w, h]</Mono>
      <Note>The layer's own size when the config has none.</Note>
    </>,
    <Note>Every pixel 0x00000000, then filled.</Note>,
  ],
  [
    <Name name="2. Background"><Mono>draw_fill</Mono></Name>,
    <Mono>the whole content</Mono>,
    <Color color={CONF_MOTION.background} name="navy, opaque" />,
  ],
  [
    <Name name="3. Text"><Mono>draw_text</Mono>, font 3 (Unifont), the config's <Mono>text</Mono></Name>,
    <Mono>first cell at ({T.x}, {T.y})</Mono>,
    <Color color={T.color} name="white, 16.5 to 1 on navy" />,
  ],
  [
    <Name name="4. Border"><Mono>draw_rect</Mono>, not filled</Name>,
    <>
      <Mono>(0, 0), the content's width × height</Mono>
      <Note>Drawn after the text; every content here is at least 18 high, so it touches no glyph cell.</Note>
    </>,
    <Color color={CONF_MOTION.border.color} name="cyan, 9.9 to 1 on navy" />,
  ],
  [
    <Name name="5. Motion"><Mono>layer_scroll</Mono>, then <Mono>layer_fade</Mono></Name>,
    <>
      <Mono>scroll: [vx, vy], one call</Mono>
      <Mono>fade: [[level, ticks], …], one call each, in order</Mono>
    </>,
    <Note>Each when the config has it. Nothing else is drawn, in pn_init or after.</Note>,
  ],
  [
    <Name name="6. Update at tick 60">rate 1, so updates at 0, 60, 120, …</Name>,
    <Mono>scroll_at_60, then fade_at_60</Mono>,
    <Note>The same calls, from these two keys, in the update whose tick is 60 only. Every other update does nothing.</Note>,
  ],
];

export function placementRows(scene: Scene, what: Record<string, string>) {
  return scene.placements.map((p) => [
    <Name name={p.id}>{what[p.id]}</Name>,
    <>
      <Mono>{p.module}</Mono>
      <Mono>
        x {p.x}, y {p.y}, {p.w} × {p.h}, z {p.z}
      </Mono>
    </>,
    <>
      <Mono>opacity {p.opacity}, seed {p.seed}</Mono>
      <Mono>{jsonText(p.config)}</Mono>
    </>,
  ]);
}
