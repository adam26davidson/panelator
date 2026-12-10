// Generated from schemas/product/ by tools/schema-types: do not edit. Regenerate with `pnpm -F @panelator/schema-types generate`.

/**
 * A message from a board to the backend.
 */
export type BoardMessage = {
  /**
   * The firmware's version: 1 to 64 bytes, each 0x20 to 0x7e.
   */
  firmware_version: string;
  panel: Panel;
  type: "hello";
};
/**
 * A message from the backend to a board.
 */
export type BackendMessage = {
  screen: BoardScreen;
  type: "config_push";
};

/**
 * A screen: the panel it is laid out for and its placements, in order.
 */
export interface ScreenConfig {
  panel: Panel;
  /**
   * At most 64 placements, in order.
   *
   * @maxItems 64
   */
  placements: Placement[];
}
/**
 * A panel's geometry in LEDs.
 */
export interface Panel {
  /**
   * Height in LEDs, 1 to 16384.
   */
  height: number;
  /**
   * Width in LEDs, 1 to 16384.
   */
  width: number;
}
/**
 * One widget on a screen, at LED granularity.
 */
export interface Placement {
  /**
   * The placement's config values.
   */
  config: {
    [k: string]: unknown | undefined;
  };
  /**
   * Its height in LEDs, 1 to 4096.
   */
  height: number;
  /**
   * The placement's identity across edits, unique within the screen.
   */
  id: string;
  widget: WidgetRef;
  /**
   * Its width in LEDs, 1 to 4096.
   */
  width: number;
  /**
   * The column of its top-left LED, 0 to 16383.
   */
  x: number;
  /**
   * The row of its top-left LED, 0 to 16383.
   */
  y: number;
  /**
   * Its order: a higher `z` draws over a lower one, equal `z` in array order (later over earlier).
   */
  z: number;
}
/**
 * Which widget a placement shows: its namespace, name and version.
 */
export interface WidgetRef {
  /**
   * The widget's name within its namespace.
   */
  name: string;
  /**
   * The widget's namespace.
   */
  namespace: string;
  /**
   * The widget's version.
   */
  version: string;
}
/**
 * An event the widget emits.
 */
export interface EventDeclaration {
  /**
   * The event's name.
   */
  name: string;
}
/**
 * A data feed the widget declares.
 */
export interface FeedDeclaration {
  /**
   * The feed's name.
   */
  name: string;
}
/**
 * A size in LEDs, each side 1 to 4096.
 */
export interface Size {
  /**
   * Height in LEDs, 1 to 4096.
   */
  height: number;
  /**
   * Width in LEDs, 1 to 4096.
   */
  width: number;
}
/**
 * The sizes a widget can be placed at.
 */
export interface SizeConstraints {
  default: Size;
  max: Size;
  min: Size;
  /**
   * Whether a placement may have another size than `default`.
   */
  resizable: boolean;
}
/**
 * A widget's manifest (product spec 10).
 */
export interface WidgetManifest {
  /**
   * The ABI version the widget is built for, as spec 107 AC-2 writes it (`0.1`).
   */
  abi: string;
  /**
   * The JSON Schema of its config.
   */
  config_schema: {
    [k: string]: unknown | undefined;
  };
  /**
   * Reserved for custom config UI (product spec 7.4): absent or `null` in v0.
   */
  config_ui?: null;
  /**
   * The events it emits, at most 16; empty when it emits none.
   *
   * @maxItems 16
   */
  events: EventDeclaration[];
  /**
   * The data feeds it declares, at most 16.
   *
   * @maxItems 16
   */
  feeds: FeedDeclaration[];
  /**
   * The licence's SPDX expression, 1 to 64 bytes.
   */
  license: string;
  /**
   * The widget's name within its namespace.
   */
  name: string;
  /**
   * The widget's namespace.
   */
  namespace: string;
  size: SizeConstraints;
  /**
   * The key-value storage it uses, in bytes.
   */
  storage_bytes: number;
  /**
   * Updates per second, 0 to 60: 0 for "on data change only".
   */
  update_hz: number;
  /**
   * The widget's version.
   */
  version: string;
}
/**
 * A placement as the board runs it.
 */
export interface BoardPlacement {
  /**
   * The RFC 8785 text of its config, at most 8192 bytes: the bytes the widget reads through
   * `config_read`.
   */
  config: string;
  /**
   * Its height in LEDs, 1 to 4096.
   */
  height: number;
  /**
   * The placement's identity, unique within the screen.
   */
  id: string;
  widget: WidgetRef;
  /**
   * Its width in LEDs, 1 to 4096.
   */
  width: number;
  /**
   * The column of its top-left LED, 0 to 16383.
   */
  x: number;
  /**
   * The row of its top-left LED, 0 to 16383.
   */
  y: number;
  /**
   * Its order, as in the screen config.
   */
  z: number;
}
/**
 * A screen as the board runs it: each placement's config is its RFC 8785 text.
 */
export interface BoardScreen {
  panel: Panel;
  /**
   * At most 64 placements, in order.
   *
   * @maxItems 64
   */
  placements: BoardPlacement[];
}
