import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJsonFile, StateFileError } from "../src/state/json-file.ts";

const dir = () => mkdtempSync(join(tmpdir(), "json-file-"));
const file = (content: string) => {
  const p = join(dir(), "state.json");
  writeFileSync(p, content);
  return p;
};
const failure = async (path: string): Promise<StateFileError> => {
  const e = await readJsonFile(path).then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(StateFileError);
  return e as StateFileError;
};

describe("readJsonFile (spec 132 AC-1)", () => {
  it("returns null for a missing file", async () => {
    expect(await readJsonFile(join(dir(), "absent.json"))).toBeNull();
  });

  it("returns a JSON object, parsed", async () => {
    expect(await readJsonFile(file('{"a":1}\n'))).toEqual({ a: 1 });
  });

  it.each([
    ["an empty file", "", "empty file"],
    ["a whitespace-only file", "  \n\t\n", "empty file"],
    ["a NUL-filled file", "\u0000".repeat(64), "64 leading NUL bytes"],
    ["a NUL prefix before a document", '\u0000\u0000\u0000{"a":1}', "3 leading NUL bytes"],
    ["a JSON array", "[1]", "not a JSON object"],
    ["a JSON number", "7", "not a JSON object"],
    ["a JSON null", "null", "not a JSON object"],
    ["a JSON string", '"x"', "not a JSON object"],
  ])("names the file and the reason for %s", async (_what, content, reason) => {
    const p = file(content);
    const e = await failure(p);
    expect(e.file).toBe(p);
    expect(e.message).toBe(`${p}: ${reason}`);
  });

  it("gives the parse error of a truncated document", async () => {
    const p = file('{"a":');
    let parse = "";
    try {
      JSON.parse('{"a":');
    } catch (e) {
      parse = (e as Error).message;
    }
    const e = await failure(p);
    expect(e.file).toBe(p);
    expect(e.message).toBe(`${p}: ${parse}`);
  });

  it("names the path of another read error and keeps the cause", async () => {
    const p = join(dir(), "state.json");
    mkdirSync(p);
    const e = await failure(p);
    expect(e.file).toBe(p);
    expect((e.cause as NodeJS.ErrnoException).code).toBe("EISDIR");
    expect(e.message).toBe(`${p}: ${(e.cause as Error).message}`);
  });
});
