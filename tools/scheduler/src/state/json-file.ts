import { readFile } from "node:fs/promises";

/** A state file that exists and cannot be read as a JSON object (spec 132 AC-1); the message starts with its path. */
export class StateFileError extends Error {
  readonly file: string;
  constructor(file: string, reason: string, options?: ErrorOptions) {
    super(`${file}: ${reason}`, options);
    this.name = "StateFileError";
    this.file = file;
  }
}

/**
 * The reader of a state file that is written whole (temporary file, then rename). A missing file is `null`; anything else that
 * is no JSON object throws. No recovery: a lost write leaves such a file empty or all NUL, not a NUL prefix before a document.
 */
export async function readJsonFile<T>(path: string): Promise<T | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new StateFileError(path, (e as Error).message, { cause: e });
  }
  if (text.trim() === "") throw new StateFileError(path, "empty file");
  let nuls = 0;
  while (text.charCodeAt(nuls) === 0) nuls++;
  if (nuls) throw new StateFileError(path, `${nuls} leading NUL bytes`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new StateFileError(path, (e as Error).message, { cause: e });
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new StateFileError(path, "not a JSON object");
  return value as T;
}
