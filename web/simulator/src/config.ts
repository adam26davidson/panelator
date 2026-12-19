// A placement's config as a module reads it (the document's "Config"): the canonical form of RFC 8785. This file is part
// of the core and imports nothing of Node.
import { MAX_CONFIG_DEPTH, TOO_DEEP } from "./config-depth.ts";
import { SimulatorError } from "./errors.ts";
import { encodeUtf8 } from "./utf8.ts";

const refuse = (why: string): SimulatorError =>
  new SimulatorError(`config: ${why}, so it is not a config`, { rule: "config" });

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null) return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
};

// JSON.stringify writes strings and finite numbers as RFC 8785 does.
const string = (s: string): string => {
  if (!s.isWellFormed()) throw refuse("a string holds an unpaired surrogate");
  return JSON.stringify(s);
};

// Containers past the bound are refused before they are entered, so a cycle ends here too.
const enter = (depth: number): number => {
  if (depth >= MAX_CONFIG_DEPTH) throw refuse(TOO_DEEP);
  return depth + 1;
};

// The default sort compares UTF-16 code units. The text is built here: an object would move index-like names first.
// `depth` is that of the object itself.
const object = (o: Record<string, unknown>, depth: number): string =>
  `{${Object.keys(o)
    .sort()
    .map((k) => `${string(k)}:${value(o[k], depth)}`)
    .join(",")}}`;

// `depth` is that of the container around the value.
function value(v: unknown, depth: number): string {
  if (v === null || typeof v === "boolean") return String(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw refuse(`the number ${v} is not a finite double`);
    return JSON.stringify(v);
  }
  if (typeof v === "string") return string(v);
  if (Array.isArray(v)) {
    const inside = enter(depth);
    // Array.from visits holes too, as undefined, which is refused.
    return `[${Array.from(v, (item) => value(item, inside)).join(",")}]`;
  }
  if (isPlainObject(v)) return object(v, enter(depth));
  throw refuse(`a value of type ${typeof v} is not JSON data`);
}

/**
 * The bytes `config_len` counts and `config_read` copies. Throws a `SimulatorError` for anything that is not a plain
 * object of JSON data.
 */
export function canonicalConfig(config: unknown): Uint8Array {
  if (!isPlainObject(config)) throw refuse("the top level is not a plain object");
  return encodeUtf8(object(config, 1));
}
