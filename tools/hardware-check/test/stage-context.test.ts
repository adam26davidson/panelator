import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readSummary, summarize, CONFLICTS, ISSUE_CODES, type HardwareEvidenceSummary } from "../src/evidence-summary.ts";
import { LIMITS_LINE, MAX_RIG_TEXT_BYTES, OPTICAL_SENTENCES, RIG_HEADING, renderRigContext } from "../src/stage-context.ts";
import { baseRecord, canaryRecord, NOW, obs } from "./fixtures/records.ts";

const ok = (v: unknown) => ({ ok: true as const, value: v });
const CHARS = /^[A-Za-z0-9 .,:;()'/_\n-]*$/;
const run = (record: unknown, host?: unknown[]) =>
  summarize({ now: NOW, record: ok(record), host_observations: host });
const recordWith = (rig: Record<string, unknown>) => {
  const r = baseRecord() as { rig: Record<string, unknown> };
  Object.assign(r.rig, rig);
  return r;
};
const lines = (s: HardwareEvidenceSummary) => renderRigContext(s).split("\n");

describe("renderRigContext", () => {
  it("renders the lines in order for the usb-only record", () => {
    const l = lines(run(baseRecord(), [obs("2026-12-24T11:59:00.000Z")]));
    expect(l).toHaveLength(6);
    expect(l[0]).toMatch(new RegExp("^" + RIG_HEADING.replace(/[()]/g, "\\$&")));
    expect(l[0]).toContain("generated_at 2026-12-24T12:00:00.000Z");
    expect(l[0]).toContain("reported and observed facts are separate");
    expect(l[1]).toMatch(/^- Reported wiring: source maintainer, reported_on 2026-12-15, age_days 9, freshness current, devkit ESP32-S3-N16R8, connection usb-only, carrier_attached no, panel_attached no/);
    expect(l[2]).toBe(`- Optical checks: unavailable; ${OPTICAL_SENTENCES.unavailable}.`);
    expect(l[3]).toMatch(/^- Rig host observation: serial candidate, latest candidate at 2026-12-24T11:59:00.000Z \(age_s 60\), freshness current, last_candidate/);
    expect(l[4]).toBe("- Conflicts: none.");
    expect(l[5]).toBe(LIMITS_LINE);
    expect(renderRigContext(run(baseRecord()))).not.toContain("reported-available");
  });

  it("states each optical sentence", () => {
    const avail = lines(run(recordWith({ connection: "external-power", carrier_attached: true, panel_attached: true, reported_on: "2026-12-24" })));
    expect(avail[2]).toContain("reported-available");
    expect(avail[2]).toContain(OPTICAL_SENTENCES["reported-available"]);
    const unk = lines(run(recordWith({ panel_attached: null })));
    expect(unk[2]).toContain(OPTICAL_SENTENCES.unknown);
  });

  it("gives an unavailable wiring section and optical unknown", () => {
    const s = summarize({ now: NOW, record: { ok: false, reason: "source-missing" } });
    const l = lines(s);
    expect(l[1]).toBe("- Reported wiring: unavailable (source-missing); this is not evidence of any wiring.");
    expect(l[2]).toContain("Optical checks: unknown;");
  });

  it("marks a stale report as history", () => {
    const l = lines(run(recordWith({ reported_on: "2026-11-23", panel_attached: true, carrier_attached: true, connection: "external-power" })));
    expect(l[1]).toContain("freshness stale");
    expect(l[1]).toContain("history");
    expect(l[1]).toContain("attaches and detaches nothing");
    expect(l[2]).toContain("Optical checks: unknown;");
  });

  it("says no observation is at hand, with and without cloud runner entries", () => {
    const a = lines(run(baseRecord(), []))[3]!;
    expect(a).toContain("no observation from the rig host is at hand");
    expect(a).toContain("says nothing about what is connected");
    expect(a).not.toContain("cloud runner");
    const b = lines(run(baseRecord(), [obs("2026-12-24T11:59:00.000Z", "unknown", "cloud-runner")]))[3]!;
    expect(b).toContain("A cloud runner cannot observe the rig.");
  });

  it("describes stale, absent and ambiguous observations", () => {
    expect(lines(run(baseRecord(), [obs("2026-12-24T11:40:00.000Z")]))[3]).toContain("past and the present state unknown");
    expect(lines(run(baseRecord(), [obs("2026-12-24T11:59:00.000Z", "absent")]))[3]).toContain("not evidence about a panel or a carrier");
    expect(lines(run(baseRecord(), [obs("2026-12-24T11:59:00.000Z", "ambiguous")]))[3]).toContain("No port is chosen, opened or reset");
    expect(lines(run(baseRecord(), [obs("2026-12-24T11:00:00.000Z"), obs("2026-12-24T11:59:00.000Z", "unknown")]))[3]).toContain("last_candidate 2026-12-24T11:00:00.000Z");
  });

  it("lists conflicts and the unread-input sum", () => {
    const l = lines(run(baseRecord(), [obs("2026-12-24T11:59:00.000Z", "absent"), "junk", { host: "rig-host" }]));
    expect(l).toContain("- Conflicts: reported-usb-observed-absent; both values stand as given and the wiring is asked about, not inferred.");
    expect(l.some((x) => x === "- Unread input: 2 entries or fields could not be read.")).toBe(true);
    expect(l[l.length - 1]).toBe(LIMITS_LINE);
  });

  it("holds the character set and the byte bound for the longest case", () => {
    const worst = (): HardwareEvidenceSummary => {
      const s = run(recordWith({ reported_on: "2026-01-01", connection: "usb-only", carrier_attached: false, panel_attached: false }), [
        obs("2026-12-24T11:59:00.000Z", "absent"),
        obs("2026-12-24T11:00:00.000Z"),
        obs("2026-12-24T11:00:00.000Z", "absent", "cloud-runner"),
        ...Array.from({ length: 5 }, () => "junk"),
      ]);
      return {
        ...s,
        conflicts: [...CONFLICTS],
        issues: (["record", "reported_wiring", "host_observation"] as const).flatMap((section) => ISSUE_CODES.map((code) => ({ section, code, count: 999 }))),
      };
    };
    const w = worst();
    expect(readSummary(w).ok).toBe(true);
    expect(w.reported_wiring).toMatchObject({ freshness: "stale", optical_checks: "unavailable" });
    expect(w.host_observation).toMatchObject({ serial: "absent" });
    const text = renderRigContext(w);
    expect(text).toMatch(CHARS);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_RIG_TEXT_BYTES);
    const un = renderRigContext(summarize({ now: NOW, record: { ok: false, reason: "source-malformed" }, host_observations: "x" }));
    expect(un).toMatch(CHARS);
    for (const rec of [baseRecord(), canaryRecord()]) {
      const t = renderRigContext(run(rec, [obs("2026-12-24T11:59:00.000Z", "candidate")]));
      expect(t).toMatch(CHARS);
      expect(t).not.toMatch(/CANARY|canary/);
    }
  });

  it("names no prototype gate, action or unit count", () => {
    const t = renderRigContext(run(baseRecord()));
    expect(t).not.toMatch(/prototype|gate|action|unit|fabricat/i);
  });
});

describe("spec 426 import check of stage-context.ts", () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
  const text = readFileSync(join(dir, "stage-context.ts"), "utf8");
  it("imports only the summary module", () => {
    const specs = [...text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)].map((m) => m[1]!);
    expect(specs).toEqual(["./evidence-summary.ts"]);
  });
  it("reads no clock, environment or process", () => {
    expect(text).not.toMatch(/process\.env|child_process|node:|spawn\(|Date\.now|new Date\(\)|writeFile/);
  });
});
