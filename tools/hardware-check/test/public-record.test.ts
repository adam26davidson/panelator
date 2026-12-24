import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSummary, summarize } from "../src/evidence-summary.ts";
import { loadPublicRecord, MAX_RECORD_BYTES, parsePublicRecord } from "../src/public-record.ts";
import { CANARIES } from "./fixtures/records.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "panelator-test-hwcheck-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("AC-17 parsePublicRecord", () => {
  it("parses one document", () => {
    expect(parsePublicRecord("rig:\n  a: 1\n")).toEqual({ ok: true, value: { rig: { a: 1 } } });
  });
  it("refuses malformed text, several documents and oversize text", () => {
    const bad = { ok: false, reason: "source-malformed" };
    expect(parsePublicRecord("a: [1, 2")).toEqual(bad);
    expect(parsePublicRecord("a: 1\n---\nb: 2\n")).toEqual(bad);
    expect(parsePublicRecord("a: 1\n a: 2\n")).toEqual(bad);
    expect(parsePublicRecord(`a: "${"x".repeat(MAX_RECORD_BYTES)}"`)).toEqual(bad);
    expect(parsePublicRecord(`#${"é".repeat(MAX_RECORD_BYTES / 2)}`)).toEqual(bad);
  });
  it("returns no parser message and writes nothing for invalid text", () => {
    const spies = [
      vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"),
      vi.spyOn(process.stdout, "write").mockImplementation(() => true),
      vi.spyOn(process.stderr, "write").mockImplementation(() => true),
    ];
    for (const c of CANARIES) {
      const r = parsePublicRecord(`key: [${c}\n  - "${c}\n: ${c}`);
      expect(r).toEqual({ ok: false, reason: "source-malformed" });
      expect(JSON.stringify(r)).not.toContain("CANARY");
    }
    expect(parsePublicRecord(`a: *${CANARIES[0]}`).ok).toBe(false);
    expect(spies.flatMap((s) => s.mock.calls)).toEqual([]);
  });
});

describe("AC-17 loadPublicRecord", () => {
  it("reads the file under root", () => {
    const d = tmp();
    mkdirSync(join(d, "hardware"));
    writeFileSync(join(d, "hardware/status.yaml"), "rig: {}\n");
    expect(loadPublicRecord(d)).toEqual({ ok: true, value: { rig: {} } });
  });
  it("source-missing when the file does not exist", () => {
    expect(loadPublicRecord(tmp())).toEqual({ ok: false, reason: "source-missing" });
  });
  it("source-unreadable for another read failure", () => {
    const d = tmp();
    mkdirSync(join(d, "hardware/status.yaml"), { recursive: true });
    expect(loadPublicRecord(d)).toEqual({ ok: false, reason: "source-unreadable" });
  });
  it("source-malformed for a bad file, and throws nothing", () => {
    const d = tmp();
    mkdirSync(join(d, "hardware"));
    writeFileSync(join(d, "hardware/status.yaml"), "a: [");
    expect(loadPublicRecord(d)).toEqual({ ok: false, reason: "source-malformed" });
    expect(() => loadPublicRecord("\0bad")).not.toThrow();
  });
});

describe("AC-17 the repository's own record", () => {
  it("summarises with the sections of the Phase 1 record", () => {
    const record = loadPublicRecord(repo);
    expect(record.ok).toBe(true);
    const s = summarize({ now: new Date("2100-01-01T00:00:00.000Z"), record });
    expect(s.reported_wiring.status).toBe("available");
    expect(s.prototype.status).toBe("available");
    for (const k of ["actions", "units", "host_observation"] as const) expect(s[k]).toEqual({ status: "unavailable", reason: "no-producer" });
    expect(s.issues, "hardware/status.yaml uses a word or key the evidence summary does not list: extend the lists in tools/hardware-check/src/evidence-summary.ts and increment VERSION (AC-15)").toEqual([]);
    expect(readSummary(s).ok).toBe(true);
  });
});
