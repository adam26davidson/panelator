// The generated TypeScript and the fixtures of schemas/product/ (spec 210 AC-12). Reads the committed files only; it
// does not run cargo (the committed schemas are checked against Rust by the crate's test `committed`, AC-10).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { generate, outputFile, productDir, readSchemas, regenerateCommand, schemaFiles } from "../src/generate.ts";

const fixturesDir = join(productDir, "fixtures");

type Entry = {
  file: string;
  schema: string;
  expect: "accept" | "reject";
  error?: string;
  value?: string;
  encoding?: string;
  message_type?: unknown;
};
const index = JSON.parse(readFileSync(join(fixturesDir, "index.json"), "utf8")) as { fixtures: Entry[] };

/** Validate classification independently of protocol validity or firmware capabilities (spec 410 AC-4). */
function validateMessageMetadata(entries: Entry[], readValue: (file: string) => Record<string, unknown>): void {
  const relay = (entry: Entry) => ["backend-message.schema.json", "board-message.schema.json"].includes(entry.schema);
  const byFile = new Map(entries.map((entry) => [entry.file, entry]));
  for (const entry of entries) {
    if (relay(entry)) {
      if (typeof entry.message_type !== "string" || entry.message_type.length === 0) {
        throw new Error(`${entry.file}: message_type must be a nonempty string`);
      }
    } else if (Object.hasOwn(entry, "message_type")) {
      throw new Error(`${entry.file}: message_type must be absent on non-relay entries`);
    }
  }
  for (const entry of entries) {
    if (!relay(entry) || entry.expect !== "accept") continue;
    if (entry.file.endsWith(".json")) {
      if (readValue(entry.file).type !== entry.message_type) {
        throw new Error(`${entry.file}: message_type mismatch with JSON type`);
      }
    } else if (entry.file.endsWith(".cbor")) {
      for (const field of ["value", "encoding"] as const) {
        const name = entry[field];
        const related = name === undefined ? undefined : byFile.get(name);
        if (related === undefined) throw new Error(`${entry.file}: missing ${field} entry ${name}`);
        if (related.message_type !== entry.message_type || related.schema !== entry.schema || related.expect !== "accept") {
          throw new Error(`${entry.file}: message_type mismatch with ${field} entry ${name}`);
        }
      }
      if (readValue(entry.value!).type !== entry.message_type) {
        throw new Error(`${entry.file}: message_type mismatch with value ${entry.value} type`);
      }
    }
  }
}

/** Every file under `dir`, relative to it, with `/` between components. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split("\\").join("/"))
    .sort();
}

describe("the generated TypeScript (AC-12 a)", () => {
  it("is what the committed schemas generate", async () => {
    const generated = await generate(readSchemas());
    const committed = existsSync(outputFile) ? readFileSync(outputFile, "utf8") : "";
    if (generated !== committed) {
      throw new Error(
        `web/src/shared/api/wire.gen.ts differs from what schemas/product/ generates: run \`${regenerateCommand}\` and commit the result.`,
      );
    }
  });

  it("exports one type per root type", async () => {
    const generated = await generate(readSchemas());
    for (const name of Object.keys(schemaFiles)) {
      expect(generated).toMatch(new RegExp(`^export (type|interface) ${name}\\b`, "m"));
    }
  });

  it("is generated from every committed schema of the directory (spec 217 AC-13)", () => {
    const onDisk = readdirSync(productDir).filter((file) => file.endsWith(".schema.json"));
    expect(new Set(Object.values(schemaFiles))).toEqual(new Set(onDisk));
    expect(onDisk.filter((file) => file.startsWith("api-"))).toHaveLength(23);
  });

  it("exports a type several schemas hold once, root type or definition", async () => {
    const generated = await generate(readSchemas());
    for (const name of ["Panel", "Board", "BoardReports", "ScreenConfig", "WidgetManifest", "Problem"]) {
      expect(generated.match(new RegExp(`^export (type|interface) ${name}\\b`, "gm"))).toHaveLength(1);
    }
  });

  it("refuses a root type that differs from a definition of the same name", async () => {
    const schemas = readSchemas();
    const list = structuredClone(schemas.BoardList) as { $defs: Record<string, Record<string, unknown>> };
    list.$defs.Board = { ...list.$defs.Board, description: "another" };
    await expect(generate({ ...schemas, BoardList: list })).rejects.toThrow(/Board/);
  });
});

describe("the fixtures against their schemas (AC-12 b)", () => {
  // The integer formats schemars writes for Rust's integer types; the ranges they imply are in the schemas too.
  const ajv = new Ajv2020({
    allErrors: true,
    formats: { uint8: true, uint16: true, uint32: true, int16: true },
  });
  const validators = new Map(
    Object.values(schemaFiles).map((file: string) => [
      file,
      ajv.compile(JSON.parse(readFileSync(join(productDir, file), "utf8")) as object),
    ]),
  );
  // Every JSON fixture: the accepted ones, the .json twins of accepted CBOR, and the ones only a type's `validate`
  // refuses, which have the schema's shape.
  const jsonEntries = index.fixtures.filter((entry) => entry.file.endsWith(".json"));

  it("has JSON fixtures of every schema", () => {
    expect(new Set(jsonEntries.map((entry) => entry.schema))).toEqual(new Set(Object.values(schemaFiles)));
  });

  it.each(jsonEntries.map((entry) => [entry.file, entry] as const))("%s validates against its schema", (_, entry) => {
    const validate = validators.get(entry.schema);
    if (validate === undefined) throw new Error(`${entry.file}: no schema ${entry.schema}`);
    const value: unknown = JSON.parse(readFileSync(join(fixturesDir, entry.file), "utf8"));
    if (!validate(value)) {
      throw new Error(`${entry.file} does not validate against ${entry.schema}: ${ajv.errorsText(validate.errors)}`);
    }
  });

  it("refuses a value outside a schema's limits", () => {
    const validate = validators.get(schemaFiles.ScreenConfig);
    expect(validate?.({ panel: { width: 0, height: 1 }, placements: [] })).toBe(false);
    expect(validate?.({ panel: { width: 1, height: 1 }, placements: [], extra: 1 })).toBe(false);
  });
});

describe("fixture message metadata (spec 410 AC-4)", () => {
  const backend = "backend-message.schema.json";
  const board = "board-message.schema.json";
  const sample = (): Entry[] => [
    { file: "a.json", schema: backend, expect: "accept", message_type: "future_message" },
    { file: "a.cbor", schema: backend, expect: "accept", message_type: "future_message", value: "a.json", encoding: "a.cbor" },
    { file: "z.cbor", schema: backend, expect: "accept", message_type: "future_message", value: "a.json", encoding: "a.cbor" },
    { file: "bad.cbor", schema: backend, expect: "reject", message_type: "future_message", error: "shape" },
    { file: "b.json", schema: board, expect: "accept", message_type: "future_board" },
    { file: "api.json", schema: "api-board-live-event.schema.json", expect: "accept" },
  ];
  const value = (file: string): Record<string, unknown> => ({ type: file === "b.json" ? "future_board" : "future_message" });

  it("validates every real relay entry and its accepted relationships", () => {
    validateMessageMetadata(index.fixtures, (file) => JSON.parse(readFileSync(join(fixturesDir, file), "utf8")) as Record<string, unknown>);
  });

  it("accepts unfamiliar tags without an allowlist and ignores non-relay type members", () => {
    expect(() => validateMessageMetadata(sample(), value)).not.toThrow();
  });

  it.each([undefined, null, false, 42, "", []])("refuses invalid message_type %j naming the field and file", (bad) => {
    for (const schema of [backend, board]) {
      const entries = sample();
      entries[3] = { file: "bad.cbor", schema, expect: "reject", error: "limit", message_type: bad };
      if (bad === undefined) delete entries[3].message_type;
      expect(() => validateMessageMetadata(entries, value)).toThrow(/bad.cbor.*message_type/);
    }
  });

  it("refuses even a null message_type on a non-relay entry", () => {
    const entries = sample();
    entries[5].message_type = null;
    expect(() => validateMessageMetadata(entries, value)).toThrow(/api.json.*message_type/);
  });

  it("refuses metadata that differs from the accepted JSON value", () => {
    expect(() => validateMessageMetadata(sample(), () => ({ type: "other" }))).toThrow(/a.json.*message_type.*mismatch/);
  });

  it.each(["value", "encoding"] as const)("refuses a reordered CBOR %s mismatch", (field) => {
    const entries = sample();
    const other: Entry = { file: "other.json", schema: backend, expect: "accept", message_type: "other" };
    if (field === "encoding") {
      entries.push(other);
      entries.push({ file: "other.cbor", schema: backend, expect: "accept", message_type: "other", value: other.file, encoding: "other.cbor" });
      entries[2].encoding = "other.cbor";
    } else {
      entries.push(other);
      entries[2].value = other.file;
    }
    expect(() => validateMessageMetadata(entries, (file) => file === other.file ? { type: "other" } : value(file)))
      .toThrow(new RegExp(`z.cbor.*message_type.*mismatch.*${field}`));
  });

  it("refuses a CBOR tag that differs from its named twin even for an unfamiliar type", () => {
    const entries = sample();
    entries[2].message_type = "another_future_type";
    expect(() => validateMessageMetadata(entries, value)).toThrow(/z.cbor.*message_type.*mismatch.*value/);
  });
});

describe("the fixture index (AC-12 c)", () => {
  it("lists every fixture file and names only files that exist", () => {
    const onDisk = filesUnder(fixturesDir).filter((file) => file !== "index.json");
    const listed = new Set(index.fixtures.map((entry) => entry.file));
    const named = index.fixtures.flatMap((entry) => [entry.file, ...(entry.value === undefined ? [] : [entry.value])]);
    const unlisted = onDisk.filter((file) => !listed.has(file));
    const missing = [...new Set(named)].filter((file) => !existsSync(join(fixturesDir, file)));
    expect({ unlisted, missing }).toEqual({ unlisted: [], missing: [] });
  });

  it("gives each entry a known schema and expectation", () => {
    const schemas = new Set<string>(Object.values(schemaFiles));
    for (const entry of index.fixtures) {
      expect(schemas.has(entry.schema), entry.file).toBe(true);
      if (entry.expect === "reject") {
        expect(["malformed", "trailing-bytes", "unknown-type", "shape", "limit", "validate"], entry.file).toContain(
          entry.error,
        );
      } else {
        expect(entry.expect, entry.file).toBe("accept");
      }
    }
  });
});
