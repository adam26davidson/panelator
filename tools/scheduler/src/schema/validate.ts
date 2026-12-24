import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
const addFormats = addFormatsModule.default;

export type SchemaName = string;

export const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "schemas", "scheduler");

/** Spec 187: the registry is the directory. Every `*.json` file in `dir` is registered under its file name. */
export function loadSchemas(dir: string): Ajv2020 {
  const instance = new Ajv2020({ allErrors: true, strict: true });
  addFormats(instance);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    instance.addSchema(JSON.parse(readFileSync(join(dir, file), "utf8")), file);
  }
  return instance;
}

const ajv = loadSchemas(schemaDir);

export type Validation = { ok: true } | { ok: false; errors: string[] };

export function validate(name: SchemaName, data: unknown, fragment?: string): Validation {
  const fn = ajv.getSchema(`${name}.json${fragment ? `#/$defs/${fragment}` : ""}`);
  if (!fn) throw new Error(`unknown schema: ${name}`);
  if (fn(data)) return { ok: true };
  const errors = (fn.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? ""}${Object.keys(e.params ?? {}).length ? " " + JSON.stringify(e.params) : ""}`.trim());
  return { ok: false, errors };
}

/**
 * Spec 423: removes from `data` (in place) every property that the registered schema `name` does not name, in each object
 * the schema closes with `additionalProperties: false`, and returns what was removed as paths (`/board/free_stack`; the
 * index of an array entry is left out), each once, sorted by code unit. `validate` itself stays closed.
 */
export function dropUnnamed(name: SchemaName, data: unknown): string[] {
  const root = ajv.getSchema(`${name}.json`)?.schema;
  if (!root) throw new Error(`unknown schema: ${name}`);
  const dropped = new Set<string>();
  const walk = (schema: any, value: unknown, path: string): void => {
    if (!schema || typeof schema !== "object") return;
    if (Array.isArray(value)) {
      if (schema.items && typeof schema.items === "object") for (const v of value) walk(schema.items, v, path);
      return;
    }
    if (value === null || typeof value !== "object" || !schema.properties) return;
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (!Object.hasOwn(schema.properties, key)) {
        if (schema.additionalProperties === false) { delete obj[key]; dropped.add(`${path}/${key}`); }
        continue;
      }
      walk(schema.properties[key], obj[key], `${path}/${key}`);
    }
  };
  walk(root, data, "");
  return [...dropped].sort();
}
