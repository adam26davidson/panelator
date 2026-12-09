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
