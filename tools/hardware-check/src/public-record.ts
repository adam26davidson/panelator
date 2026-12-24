// Reader of the public hardware record (spec 425 AC-17). Reads one file,
// writes nothing, returns no parser message.
import { readFileSync } from "node:fs";
import { parseAllDocuments } from "yaml";
import type { RecordInput } from "./evidence-summary.ts";

export const MAX_RECORD_BYTES = 65536;

const MALFORMED: RecordInput = { ok: false, reason: "source-malformed" };

export function parsePublicRecord(text: string): RecordInput {
  try {
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_RECORD_BYTES) return MALFORMED;
    const docs = parseAllDocuments(text, { logLevel: "silent" });
    const list = Array.isArray(docs) ? docs : [docs];
    if (list.length !== 1) return MALFORMED;
    const doc = list[0]!;
    if (doc.errors.length > 0) return MALFORMED;
    return { ok: true, value: doc.toJS() as unknown };
  } catch {
    return MALFORMED;
  }
}

export function loadPublicRecord(root: string): RecordInput {
  let text: string;
  try {
    text = readFileSync(`${root}/hardware/status.yaml`, "utf8");
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { ok: false, reason: code === "ENOENT" ? "source-missing" : "source-unreadable" };
  }
  return parsePublicRecord(text);
}
