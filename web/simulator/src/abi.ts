// The ABI 0.3 tables of docs/widget-abi.md ("Exports", "Imports"), written once.
export type ValType = "i32" | "i64";

export interface Signature {
  params: readonly ValType[];
  results: readonly ValType[];
}

const i32 = "i32" as const;
const i64 = "i64" as const;
const sig = (params: readonly ValType[], results: readonly ValType[] = []): Signature => ({ params, results });

/** An import's signature and `Since`: the minor of the ABI in which it was added. */
export interface ImportSignature extends Signature {
  since: number;
}
const row = (since: number, params: readonly ValType[], results: readonly ValType[] = []): ImportSignature => ({
  ...sig(params, results),
  since,
});

export const IMPORT_MODULE = "panelator";

export const IMPORT_TABLE: Readonly<Record<string, ImportSignature>> = {
  layer_width: row(1, [], [i32]),
  layer_height: row(1, [], [i32]),
  draw_fill: row(1, [i32]),
  draw_pixel: row(1, [i32, i32, i32]),
  draw_line: row(1, [i32, i32, i32, i32, i32]),
  draw_rect: row(1, [i32, i32, i32, i32, i32, i32]),
  draw_circle: row(1, [i32, i32, i32, i32, i32]),
  draw_text: row(1, [i32, i32, i32, i32, i32, i32], [i32]),
  text_width: row(1, [i32, i32, i32], [i32]),
  font_height: row(1, [i32], [i32]),
  draw_image: row(1, [i32, i32, i32, i32, i32], [i32]),
  config_len: row(1, [], [i32]),
  config_read: row(1, [i32, i32], [i32]),
  time_unix_ms: row(1, [], [i64]),
  time_utc_offset_s: row(1, [], [i32]),
  random_u32: row(1, [], [i32]),
  layer_content: row(2, [i32, i32], [i32]),
  layer_scroll: row(2, [i32, i32]),
  layer_fade: row(2, [i32, i32]),
  kv_get: row(3, [i32, i32, i32, i32], [i32]),
  kv_set: row(3, [i32, i32, i32, i32], [i32]),
  kv_delete: row(3, [i32, i32], [i32]),
  log: row(3, [i32, i32, i32], [i32]),
};

export const EXPORT_TABLE: Readonly<Record<string, Signature>> = {
  pn_abi_version: sig([], [i32]),
  pn_update_hz: sig([], [i32]),
  pn_width: sig([], [i32]),
  pn_height: sig([], [i32]),
  pn_init: sig([]),
  pn_update: sig([i64]),
};

export const DECLARATIONS = ["pn_abi_version", "pn_update_hz", "pn_width", "pn_height"] as const;

export const ABI_MAJOR = 0;
export const ABI_MINOR = 3;
export const MAX_PAGES = 4;
