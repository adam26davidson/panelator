// The keyword checks of the generated form (spec 230 AC-11) as a pure module: the keywords the form renders are the
// ones it checks. Anything else the schema says is checked by the backend on save.
export type Schema = Record<string, unknown>;
export type Kind = "enum" | "boolean" | "integer" | "number" | "string";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The properties of a schema whose root is an object with properties, in the schema's order, else null. */
export function rootProperties(schema: Schema | undefined): [string, Schema][] | null {
  if (!schema || schema.type !== "object" || !isObject(schema.properties)) return null;
  return Object.entries(schema.properties).map(([k, v]) => [k, isObject(v) ? v : {}]);
}

const UNSUPPORTED = ["$ref", "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "const", "format"];

/** The kind of field a property becomes, or null when the form cannot edit it (it is edited as JSON). */
export function kindOf(prop: Schema): Kind | null {
  if (UNSUPPORTED.some((k) => k in prop)) return null;
  if (Array.isArray(prop.enum))
    return prop.type === "string" && prop.enum.every((e) => typeof e === "string") ? "enum" : null;
  if (prop.type === "boolean") return "boolean";
  if (prop.type === "integer") return "integer";
  if (prop.type === "number") return "number";
  if (prop.type === "string") return "string";
  return null;
}

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

/** A message for the first keyword `value` breaks in `prop`, or null when it breaks none the form honours. */
export function checkValue(prop: Schema, value: unknown): string | null {
  const kind = kindOf(prop);
  if (kind === null) return null;
  if (kind === "boolean") return typeof value === "boolean" ? null : "Must be true or false.";
  if (kind === "enum") {
    const values = prop.enum as string[];
    return typeof value === "string" && values.includes(value) ? null : `Must be one of: ${values.join(", ")}.`;
  }
  if (kind === "string") {
    if (typeof value !== "string") return "Must be text.";
    const min = num(prop.minLength);
    const max = num(prop.maxLength);
    // Length is counted in code points, as JSON Schema does.
    const length = [...value].length;
    if (min !== undefined && length < min) return `Must be at least ${min} characters.`;
    if (max !== undefined && length > max) return `At most ${max} characters.`;
    if (typeof prop.pattern === "string") {
      try {
        if (!new RegExp(prop.pattern, "u").test(value)) return `Must match ${prop.pattern}.`;
      } catch {
        // a pattern this browser cannot compile is left to the backend
      }
    }
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return "Must be a number.";
  if (kind === "integer" && !Number.isInteger(value)) return "Must be a whole number.";
  const min = num(prop.minimum);
  const max = num(prop.maximum);
  const exMin = num(prop.exclusiveMinimum);
  const exMax = num(prop.exclusiveMaximum);
  if (min !== undefined && value < min) return `Must be at least ${min}.`;
  if (max !== undefined && value > max) return `Must be at most ${max}.`;
  if (exMin !== undefined && value <= exMin) return `Must be greater than ${exMin}.`;
  if (exMax !== undefined && value >= exMax) return `Must be less than ${exMax}.`;
  return null;
}

/** The failed properties of `config` among those the form covers (a key the schema does not name is never checked). */
export function checkConfig(
  schema: Schema | undefined,
  config: Record<string, unknown>,
): { key: string; message: string }[] {
  const props = rootProperties(schema) ?? [];
  const failed: { key: string; message: string }[] = [];
  for (const [key, prop] of props) {
    if (!(key in config) || config[key] === undefined) continue;
    const message = checkValue(prop, config[key]);
    if (message) failed.push({ key, message });
  }
  return failed;
}
