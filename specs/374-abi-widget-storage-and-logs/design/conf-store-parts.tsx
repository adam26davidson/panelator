// The tables the two conf-store screens share. Not a story file.
import { Color, Mono, Name, Note, Table } from "./conf-kit.tsx";
import { CAPS, CONF_STORE, type Drawn, type Op, type Placement, opJson } from "./conf-pixels.ts";

function opName(op: Op): string {
  if (op.op === "fill") return `fill ${op.count}`;
  const key = op.key === "" ? "(empty key)" : op.key.length > 8 ? `(key of ${op.key.length} bytes)` : op.key;
  if (op.op === "get") return `get ${key}, cap ${op.cap}`;
  if (op.op === "delete") return `delete ${key}`;
  return "text" in op ? `set ${key} = "${op.text}"` : `set ${key}, ${op.len} bytes of 0x${op.byte.toString(16).toUpperCase()}`;
}

/** A swatch of the LED colour, what is drawn in it, and the colour's name. */
function Drew({ color, name, children }: { color: number; name: string; children: string }) {
  const c = color >>> 0;
  const css = `rgb(${c >>> 24} ${(c >>> 16) & 255} ${(c >>> 8) & 255})`;
  return (
    <span className="s-drew">
      <span className="s-swatch" aria-hidden="true">
        <span style={{ background: css }} />
      </span>
      <span className="s-drew-what">
        <span className="s-name s-mono">{children}</span>
        <span className="s-sm s-muted">{name}</span>
      </span>
    </span>
  );
}

function at(col: number, row: number): string {
  return `column ${col}, row ${row}: (${col * CONF_STORE.cell.w}, ${row * CONF_STORE.cell.h})`;
}

/** One row for each op: what it asks, what the frame shows for it and where, and the store after it. */
export function OpsTable({ drawn, why }: { drawn: Drawn[]; why: string[] }) {
  const rows = drawn.map((d, i) => [
    <Name name={`${i + 1}. ${opName(d.op)}`}>{why[i]}</Name>,
    <>
      <Drew color={d.result < 0 ? CONF_STORE.refused : CONF_STORE.ok} name={d.result < 0 ? "amber" : "cyan"}>
        {String(d.result).replace("-", "−")}
      </Drew>
      {d.text ? (
        <Drew color={CONF_STORE.text} name="white">
          {d.text.s}
        </Drew>
      ) : null}
    </>,
    <>
      <Mono>{at(d.col, d.row)}</Mono>
      {d.text ? (
        <Mono>
          text at {at(d.text.col, d.text.row)}, {d.text.cells} {d.text.cells === 1 ? "cell" : "cells"}
        </Mono>
      ) : null}
    </>,
    <Mono>
      {d.bytes} bytes, {d.entries} {d.entries === 1 ? "entry" : "entries"}
    </Mono>,
    <Mono>{opJson(d.op)}</Mono>,
  ]);
  return (
    <Table
      head={["Op", "Drawn", "Cell and layer pixel", "Store after", "In the config"]}
      rows={rows}
      widths={[1.5, 1, 1.3, 0.9, 1.5]}
    />
  );
}

export function PlacementsTable({ placements, what }: { placements: Placement[]; what: Record<string, string> }) {
  const rows = placements.map((p, n) => [
    <Name name={`${n}: ${p.id}`}>{what[p.id]}</Name>,
    <>
      <Mono>
        x {p.x}, y {p.y}, {p.w} × {p.h}
      </Mono>
      <Note>
        {Math.trunc(p.w / CONF_STORE.cell.w)} {Math.trunc(p.w / CONF_STORE.cell.w) === 1 ? "column" : "columns"} of{" "}
        {CONF_STORE.cell.w}, rows of {CONF_STORE.cell.h}. z {p.z}, opacity {p.opacity}, seed {p.seed}.
      </Note>
    </>,
    <Mono>{JSON.stringify(p.store)}</Mono>,
  ]);
  return <Table head={["Placement", "Position and layer", "store at pn_init"]} rows={rows} widths={[1.4, 1.2, 1]} />;
}

const ELEMENTS = [
  [
    <Name name="A result of 0 or more">
      <Mono>draw_text</Mono>, font 1, the import's <Mono>i32</Mono> in decimal. A fill's count is drawn the same way.
    </Name>,
    <Mono>the cell's top-left</Mono>,
    <Color color={CONF_STORE.ok} name="cyan" />,
  ],
  [
    <Name name="A negative result">
      <Mono>draw_text</Mono>, font 1, with its minus sign: −1 no entry, −2 key, −3 value too long, −4 full
    </Name>,
    <Mono>the cell's top-left</Mono>,
    <Color color={CONF_STORE.refused} name="amber" />,
  ],
  [
    <Name name="The bytes a get copied">
      <Mono>draw_text</Mono>, font 1, the first min(cap, length) bytes, when there is at least one
    </Name>,
    <>
      <Mono>the top-left of the cell after the number's</Mono>
      <Note>It takes ceil(text_width / {CONF_STORE.cell.w}) cells, at most a row.</Note>
    </>,
    <Color color={CONF_STORE.text} name="white" />,
  ],
];

/** The module's drawing rules, the same on both screens. */
export function Elements() {
  return (
    <>
      <Table head={["Element", "Layer pixels", "Colour"]} rows={ELEMENTS} widths={[1.5, 1.2, 1]} />
      <p className="s-sm">
        The grid: cells {CONF_STORE.cell.w} wide and {CONF_STORE.cell.h} high from the layer's top-left, floor(width /{" "}
        {CONF_STORE.cell.w}) to a row, filled left to right and then down. A glyph of font 1 is 5 by 8, so a cell holds
        four characters with 4 columns to spare and 2 rows under them. A number and the text after it stay on one row:
        when the cells they need do not remain in the row, both start the next row; a text that needs a whole row
        starts the row after its number. Nothing else is drawn: the layer is otherwise transparent, and{" "}
        <Mono>pn_update</Mono> draws nothing. The caps of AC-2: a key of 1 to {CAPS.keyBytes} bytes, a value of at most{" "}
        {CAPS.valueBytes}, {CAPS.entries} entries, {CAPS.bytes} bytes.
      </p>
    </>
  );
}
