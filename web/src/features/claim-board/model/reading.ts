/** The Crockford alphabet of spec 232 (no I, L, O or U). */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const WRONG = "The code is 8 letters and digits, as the panel shows it.";

export type CodeReading = { ok: true; code: string } | { ok: false; message: string };

/**
 * Reads a typed code as the backend does (spec 232 AC-8): spaces and `-` out, upper-cased, `O` as `0`, `I` and `L`
 * as `1`; 8 symbols of the alphabet are left, sent as two groups of four.
 */
export function readCode(typed: string): CodeReading {
  const symbols = [...typed.replace(/[\s-]/g, "").toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1")];
  const outside = symbols.find((c) => !ALPHABET.includes(c));
  if (outside !== undefined) return { ok: false, message: `${WRONG} ${outside} is not one of them.` };
  if (symbols.length !== 8) return { ok: false, message: `${WRONG} This one has ${symbols.length}.` };
  return { ok: true, code: `${symbols.slice(0, 4).join("")}-${symbols.slice(4).join("")}` };
}

/** The rule of a board name (spec 232 AC-2): 1 to 32 bytes, each 0x20 to 0x7e, no space at either end. Null: fine. */
export function nameProblem(name: string): string | null {
  if (name === "") return "Give the board a name.";
  const bad = [...name].find((c) => c < " " || c > "~");
  if (bad !== undefined) return `The name can only hold letters, digits, spaces and common punctuation (not ${bad}).`;
  if (name.length > 32) return `The name is longer than 32 characters (${name.length}).`;
  if (name.startsWith(" ") || name.endsWith(" ")) return "The name cannot start or end with a space.";
  return null;
}
