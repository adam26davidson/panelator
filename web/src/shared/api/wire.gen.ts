// Generated from schemas/product/ by tools/schema-types: do not edit. Regenerate with `pnpm -F @panelator/schema-types generate`.

/**
 * What a board did with an asset (spec 349 AC-3).
 */
export type AssetOutcome = "stored" | "no_space" | "corrupt" | "failed";
/**
 * How much a log line matters.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
/**
 * Why a widget is not running.
 */
export type WidgetErrorKind = "overruns" | "trap" | "load" | "missing";
/**
 * A message from a board to the backend.
 */
export type BoardMessage =
  | {
      /**
       * The assets the board holds (spec 349 AC-3): at most 64 entries with distinct names. Absent
       * for a board that knows no assets: the backend then never sends an asset message.
       *
       * @maxItems 64
       */
      assets?: HeldAsset[] | null;
      /**
       * The firmware's version: 1 to 64 bytes, each 0x20 to 0x7e.
       */
      firmware_version: string;
      panel: Panel;
      type: "hello";
    }
  | {
      /**
       * The 65 bytes of the SEC1 uncompressed P-256 point, first byte `0x04`, as canonical
       * base64url (87 characters).
       */
      public_key: string;
      /**
       * `r` then `s`, 32 bytes each, as canonical base64url (86 characters).
       */
      signature: string;
      type: "auth";
    }
  | {
      /**
       * 1 to 16 lines, oldest first.
       *
       * @minItems 1
       * @maxItems 16
       *
       * Items: One line a widget wrote.
       */
      lines: [
        {
          level: LogLevel;
          /**
           * The placement's id.
           */
          placement: string;
          /**
           * The line: 0 to 256 bytes of UTF-8.
           */
          text: string;
        },
        ...{
          level: LogLevel;
          /**
           * The placement's id.
           */
          placement: string;
          /**
           * The line: 0 to 256 bytes of UTF-8.
           */
          text: string;
        }[],
      ];
      /**
       * The SHA-256 of the config push frame of the running screen, 64 lower-case hex digits.
       */
      screen: string;
      type: "widget_logs";
    }
  | {
      /**
       * The firmware's own word for the cause, empty when there is none: 0 to 64 bytes, each 0x20
       * to 0x7e.
       */
      detail: string;
      error: WidgetErrorKind;
      /**
       * The placement's id.
       */
      placement: string;
      /**
       * The SHA-256 of the config push frame of the running screen, 64 lower-case hex digits.
       */
      screen: string;
      type: "widget_error";
    }
  | {
      /**
       * The asset's name.
       */
      name: string;
      result: AssetOutcome;
      type: "asset_result";
    };
/**
 * A message from the backend to a board.
 */
export type BackendMessage =
  | {
      screen: BoardScreen;
      type: "config_push";
    }
  | {
      /**
       * 32 bytes as canonical base64url (43 characters).
       */
      nonce: string;
      type: "challenge";
    }
  | {
      /**
       * Two groups of four symbols of `0123456789ABCDEFGHJKMNPQRSTVWXYZ` joined by `-`.
       */
      code: string;
      type: "claim_code";
    }
  | {
      /**
       * A board name: 1 to 32 bytes, each 0x20 to 0x7e, the first and last not a space.
       */
      name: string;
      type: "claimed";
    }
  | {
      type: "factory_reset";
    }
  | {
      /**
       * The zone's POSIX TZ rule: 1 to 64 bytes, each 0x21 to 0x7e.
       */
      rule: string;
      /**
       * The board's timezone as an IANA zone name: 1 to 64 bytes of `[A-Za-z0-9/_+-]`.
       */
      timezone: string;
      type: "time";
      /**
       * Milliseconds since 1970-01-01T00:00:00Z, leap seconds not counted: 0 to 2^53 - 1.
       */
      unix_ms: number;
    }
  | {
      /**
       * All the frames' bytes: `width * height * 3 * frames`, at most 3000000.
       */
      bytes: number;
      /**
       * The number of frames: 1 to 512.
       */
      frames: number;
      /**
       * A frame's height in pixels: 1 to 4096.
       */
      height: number;
      /**
       * The asset's name.
       */
      name: string;
      /**
       * The SHA-256 of all the frames' bytes: canonical base64url, 43 characters.
       */
      sha256: string;
      type: "asset_begin";
      /**
       * A frame's width in pixels: 1 to 4096.
       */
      width: number;
    }
  | {
      /**
       * 1 to 16384 bytes: a CBOR byte string in a message, canonical base64url in JSON.
       */
      data: string;
      /**
       * The offset of `data` in the asset's bytes.
       */
      offset: number;
      type: "asset_chunk";
    }
  | {
      /**
       * The names: 1 to 64 distinct asset names.
       *
       * @minItems 1
       * @maxItems 64
       */
      names: [string, ...string[]];
      type: "asset_drop";
    };
/**
 * How an account can sign in (spec 231 AC-13).
 */
export type LoginKind = "email" | "google" | "github";
/**
 * The data of one event of `GET /api/v0/boards/{board}/live` (spec 348 AC-8, ADR 0034).
 */
export type BoardLiveEvent =
  | {
      reports: BoardReports;
      type: "reports";
    }
  | {
      /**
       * The lines, oldest first.
       */
      lines: WidgetLogLine[];
      type: "widget_logs";
    }
  | {
      /**
       * All of the board's errors now, ordered by placement id in byte order.
       */
      errors: WidgetErrorReport[];
      type: "widget_errors";
    };
/**
 * How a picture fills a placement.
 */
export type Fit = "contain" | "cover" | "stretch";

/**
 * A screen: the panel it is laid out for and its placements, in order.
 */
export interface ScreenConfig {
  panel: Panel;
  /**
   * At most 16 placements, in order.
   *
   * @maxItems 16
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
 * One asset a board holds, as its hello lists it.
 */
export interface HeldAsset {
  /**
   * The size of its frames in bytes: 1 to 3000000.
   */
  bytes: number;
  /**
   * The asset's name: 1 to 64 bytes matching `^[a-z0-9][a-z0-9-]{0,63}$`.
   */
  name: string;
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
   * At most 16 placements, in order.
   *
   * @maxItems 16
   */
  placements: BoardPlacement[];
}
/**
 * A board as its latest hello describes it, and its applied screen.
 */
export interface Board {
  /**
   * Its applied screen, null when none was ever applied.
   */
  applied?: BoardApplied | null;
  /**
   * Whether a connection that completed its hello is open now.
   */
  connected: boolean;
  /**
   * The firmware version of its latest hello.
   */
  firmware_version: string;
  /**
   * The board's id, a UUID.
   */
  id: string;
  /**
   * When its latest hello arrived, RFC 3339 in UTC.
   */
  last_hello_at: string;
  /**
   * The name the account gave the board when it claimed it (spec 232 AC-9).
   */
  name: string;
  panel: Panel;
}
/**
 * Which screen a board was last given, and when.
 */
export interface BoardApplied {
  /**
   * When it was applied, RFC 3339 in UTC.
   */
  applied_at: string;
  /**
   * The applied screen's id, null when that screen was deleted since.
   */
  screen_id?: string | null;
}
/**
 * `GET /api/v0/boards`: every board, ordered by name.
 */
export interface BoardList {
  /**
   * The boards, ordered by name.
   */
  boards: Board[];
}
/**
 * A screen without its config.
 */
export interface ScreenSummary {
  /**
   * Whether it is the board's applied screen.
   */
  applied: boolean;
  /**
   * The screen's id, a UUID.
   */
  id: string;
  /**
   * Its name, unique within the board.
   */
  name: string;
  /**
   * Its revision: 1 when created, one more on every write.
   */
  revision: number;
  /**
   * When it was last written, RFC 3339 in UTC.
   */
  updated_at: string;
}
/**
 * `GET /api/v0/boards/{board}/screens`: a board's screens, ordered by name.
 */
export interface ScreenList {
  /**
   * The screens, ordered by name.
   */
  screens: ScreenSummary[];
}
/**
 * A screen: a saved draft of a board's layout.
 */
export interface Screen {
  /**
   * The id of the board it belongs to.
   */
  board_id: string;
  config: ScreenConfig;
  /**
   * When it was created, RFC 3339 in UTC.
   */
  created_at: string;
  /**
   * The screen's id, a UUID.
   */
  id: string;
  /**
   * Its name: 1 to 64 characters, none a control character, unique within the board.
   */
  name: string;
  /**
   * Its revision: 1 when created, one more on every write.
   */
  revision: number;
  /**
   * When it was last written, RFC 3339 in UTC.
   */
  updated_at: string;
}
/**
 * The body of a screen's creation (`POST`, no `revision`) or replacement (`PUT`, with the
 * `revision` the writer read).
 */
export interface ScreenWrite {
  config: ScreenConfig;
  /**
   * The screen's name: 1 to 64 characters, none a control character.
   */
  name: string;
  /**
   * The revision the writer read; required by `PUT`.
   */
  revision?: number | null;
}
/**
 * The body of an apply: the revision of the screen the caller means.
 */
export interface ApplyRequest {
  /**
   * The screen's revision.
   */
  revision: number;
}
/**
 * The answer to an apply.
 */
export interface ApplyResult {
  /**
   * When it was applied, RFC 3339 in UTC.
   */
  applied_at: string;
  /**
   * Whether the push was handed to an open connection; false when the board is not connected,
   * in which case it receives the screen when it next connects.
   */
  pushed: boolean;
}
/**
 * `GET /api/v0/boards/{board}/applied`: the config the board was sent.
 */
export interface AppliedScreen {
  /**
   * When it was applied, RFC 3339 in UTC.
   */
  applied_at: string;
  config: ScreenConfig;
  /**
   * The applied screen's id, null when that screen was deleted since.
   */
  screen_id?: string | null;
}
/**
 * `GET /api/v0/widgets`: the catalogue, ordered by namespace, name and version.
 */
export interface WidgetList {
  /**
   * The manifests.
   */
  widgets: WidgetManifest[];
}
/**
 * One entry of a list of validation failures. A validation that fails returns every problem it
 * finds, not only the first.
 */
export interface Problem {
  /**
   * What is wrong, naming the rule.
   */
  message: string;
  /**
   * The JSON Pointer (RFC 6901) to the offending value, `""` for the whole value.
   */
  pointer: string;
}
/**
 * The body of every failure.
 */
export interface ApiError {
  /**
   * The code: `bad_request`, `forbidden_origin`, `not_found`, `method_not_allowed`, `stale`,
   * `name_taken`, `too_many`, `payload_too_large`, `unsupported_media_type`, `invalid`,
   * `unavailable`, `unauthenticated`, `invalid_token`, `too_many_requests`, `library_full`,
   * `in_use` or `busy`.
   */
  error: string;
  /**
   * What went wrong, for a person.
   */
  message: string;
  /**
   * Every problem found, for `invalid`.
   */
  problems?: Problem[] | null;
  /**
   * The current revision, for `stale`.
   */
  revision?: number | null;
}
/**
 * `POST /api/v0/auth/email`: the address a sign-in link is asked for (spec 231 AC-5).
 */
export interface EmailLoginRequest {
  /**
   * The address, at most 254 bytes; trimmed and lower-cased by the backend.
   */
  email: string;
}
/**
 * `POST /api/v0/auth/email/verify`: the token of a mailed link (spec 231 AC-7).
 */
export interface EmailVerifyRequest {
  /**
   * The token from the link's fragment.
   */
  token: string;
}
/**
 * `GET /api/v0/auth/methods`: which login methods the backend offers (spec 231 AC-13).
 */
export interface LoginMethods {
  /**
   * Email links; always true.
   */
  email: boolean;
  /**
   * GitHub login is on.
   */
  github: boolean;
  /**
   * Google login is on.
   */
  google: boolean;
}
/**
 * The signed-in account (spec 231 AC-13).
 */
export interface Account {
  /**
   * When it was created, RFC 3339 in UTC.
   */
  created_at: string;
  /**
   * Its address, lower-cased.
   */
  email: string;
  /**
   * The account's id, a UUID.
   */
  id: string;
  /**
   * `email` and the providers it has an identity for, in that order.
   */
  logins: LoginKind[];
}
/**
 * `POST /api/v0/boards/claim`: the code a board shows and the name the account gives it (spec 232
 * AC-8).
 */
export interface ClaimRequest {
  /**
   * The code as typed: spaces and `-` are ignored, case is ignored, `O` reads as `0`, `I` and
   * `L` as `1`; what is left must be 8 symbols of the Crockford alphabet.
   */
  code: string;
  /**
   * The board's name: 1 to 32 bytes, each 0x20 to 0x7e, the first and last not a space.
   */
  name: string;
}
/**
 * The answer to `POST /api/v0/boards/{board}/factory-reset` (spec 232 AC-10).
 */
export interface FactoryResetResult {
  /**
   * True when the reset was handed to an open connection; false when the board gets it on its
   * next connection.
   */
  sent: boolean;
}
/**
 * A board's timezone, as `GET` answers and `PUT` takes it (spec 233 AC-6, AC-7).
 */
export interface BoardTimezone {
  /**
   * An IANA zone name of the backend's tz database: 1 to 64 bytes of `[A-Za-z0-9/_+-]`.
   */
  timezone: string;
}
/**
 * The answer to `PUT /api/v0/boards/{board}/timezone` (spec 233 AC-7).
 */
export interface TimezoneResult {
  /**
   * True when `time` was handed to an open connection; false when the board gets it when it
   * next connects.
   */
  sent: boolean;
  /**
   * The timezone now set.
   */
  timezone: string;
}
/**
 * A zone and its offset from UTC at the time of the request.
 */
export interface TimezoneZone {
  /**
   * The zone name.
   */
  name: string;
  /**
   * The offset from UTC in seconds, east positive.
   */
  utc_offset_s: number;
}
/**
 * `GET /api/v0/timezones`: every zone name the backend accepts, in byte order.
 */
export interface TimezoneList {
  /**
   * The zones.
   */
  zones: TimezoneZone[];
}
/**
 * A widget of a board that has failed, until the next apply.
 */
export interface WidgetErrorReport {
  /**
   * The firmware's own word for the cause, empty when there is none.
   */
  detail: string;
  error: WidgetErrorKind;
  /**
   * The placement's id.
   */
  placement: string;
  /**
   * When the backend received it, RFC 3339 in UTC.
   */
  reported_at: string;
}
/**
 * One log line of a board's widget.
 */
export interface WidgetLogLine {
  level: LogLevel;
  /**
   * The placement's id.
   */
  placement: string;
  /**
   * When the backend received it, RFC 3339 in UTC.
   */
  received_at: string;
  /**
   * The line.
   */
  text: string;
}
/**
 * `GET /api/v0/boards/{board}/reports`: what a board's widgets reported (spec 348 AC-7). Kept in
 * the backend's memory only.
 */
export interface BoardReports {
  /**
   * The widgets that are not running, ordered by placement id in byte order.
   */
  errors: WidgetErrorReport[];
  /**
   * The recent log lines, oldest first.
   */
  logs: WidgetLogLine[];
}
/**
 * An upload as the API lists it (spec 349 AC-20).
 */
export interface Asset {
  /**
   * Whether the board's applied screen names it.
   */
  applied: boolean;
  /**
   * When it was uploaded, RFC 3339 in UTC.
   */
  created_at: string;
  /**
   * The frames' delays, as in `ImageFrames`: empty for one frame.
   */
  delays_ms: number[];
  /**
   * The number of frames; 1 for a still image.
   */
  frames: number;
  /**
   * The picture's height in pixels.
   */
  height: number;
  /**
   * The upload's id, a UUID.
   */
  id: string;
  /**
   * The name the owner gave it: 1 to 64 characters, no control character.
   */
  name: string;
  /**
   * The picture's width in pixels, after any EXIF orientation.
   */
  width: number;
}
/**
 * A board's asset budget (spec 349 AC-10).
 */
export interface AssetBudget {
  /**
   * The cap of one asset's frames, in bytes.
   */
  asset_bytes: number;
  /**
   * The budget of a board's applied frames together, in bytes.
   */
  board_bytes: number;
  /**
   * What the applied frames use now, in bytes.
   */
  used_bytes: number;
}
/**
 * `GET /api/v0/boards/{board}/assets`: the board's uploads and its budget.
 */
export interface AssetList {
  /**
   * The assets by name, then by creation.
   */
  assets: Asset[];
  budget: AssetBudget;
}
/**
 * The value an image property of a stored config holds: an upload and how to fit it.
 */
export interface ImageAsset {
  /**
   * The upload's id: a UUID in its hyphenated lower-case form.
   */
  asset: string;
  fit?: Fit;
}
/**
 * The value the board's config holds in place of an [`ImageAsset`].
 */
export interface ImageFrames {
  /**
   * Empty for one frame; otherwise the shortest list such that frame `i` shows for
   * `delays_ms[i mod length]` milliseconds, each 20 to 60000.
   *
   * @maxItems 512
   */
  delays_ms: number[];
  /**
   * The number of frames: 1 to 512.
   */
  frames: number;
  /**
   * A frame's height in pixels: 1 to 4096.
   */
  height: number;
  /**
   * The frames' name, `<asset>-<width>x<height>-<fit>`.
   */
  name: string;
  /**
   * A frame's width in pixels: 1 to 4096.
   */
  width: number;
}
