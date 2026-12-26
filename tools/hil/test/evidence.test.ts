import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clearEvidence, formatEvidence, publish, sanitizeEvents } from "../src/evidence.ts";
import type { StubEvent } from "../src/relay-stub.ts";

const id = { sha: "a".repeat(40), run_id: 77, kind: "pr" };
const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "panelator-test-evidence-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("formatEvidence", () => {
  it("names the identity, the console and the stubs", () => {
    const text = formatEvidence(id, "one\ntwo\n", [
      { ordinal: 1, startedBy: "time-set", lines: ['{"event":"a"}', '{"event":"b"}'] },
      { ordinal: 2, startedBy: "time-rule", lines: [] },
    ]);
    expect(text).toContain(`sha: ${id.sha}\nrun_id: 77\nkind: pr`);
    expect(text).toContain("## console\none\ntwo\n");
    expect(text).toContain('### stub 1 started_by=time-set\n{"event":"a"}\n{"event":"b"}');
    expect(text).toContain("### stub 2 started_by=time-rule\n(this stub has no events)");
  });
  it("says so when nothing was read or started", () => {
    const text = formatEvidence(id, "", []);
    expect(text).toContain("(no board text was read in this run)");
    expect(text).toContain("(no relay stub was started in this run)");
  });
});

describe("sanitizeEvents", () => {
  it("removes secrets with JSON escapes and leaves the inputs alone", () => {
    const secret = 'pa"ss\\word';
    const events: StubEvent[] = [
      { event: "time", unix_ms: 1700000000000, timezone: "UTC", rule: "UTC0", conn: 1, note: `x ${secret} y`, nested: { host: "10.1.2.3", list: ["aa:bb:cc:dd:ee:ff"] } },
    ];
    const before = structuredClone(events);
    const redact = (t: string): string => t.split(secret).join("<secret>").split(JSON.stringify(secret).slice(1, -1)).join("<secret>").split("10.1.2.3").join("<host>").split("aa:bb:cc:dd:ee:ff").join("<mac>");
    const [line] = sanitizeEvents(events, redact);
    expect(line).not.toContain("pa");
    expect(line).not.toContain("10.1.2.3");
    expect(line).not.toContain("aa:bb");
    expect(line).toContain('"unix_ms":1700000000000');
    expect(line).toContain('"timezone":"UTC"');
    expect(line).toContain('"rule":"UTC0"');
    expect(events).toEqual(before);
  });
  it("keeps the order", () => {
    const lines = sanitizeEvents([{ event: "b" }, { event: "a" }], (t) => t);
    expect(lines).toEqual(['{"event":"b"}', '{"event":"a"}']);
  });
});

describe("publish", () => {
  it("writes through the staging name and leaves only the final file", () => {
    const path = join(tmp(), "hil-console.log");
    publish(path, "hello\n");
    expect(readFileSync(path, "utf8")).toBe("hello\n");
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });
  it("leaves no file after a failed write and names no text", () => {
    const path = join(tmp(), "missing", "hil-console.log");
    let message = "";
    try {
      publish(path, "SECRET-TEXT");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain(path);
    expect(message).not.toContain("SECRET-TEXT");
    expect(existsSync(path)).toBe(false);
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });
  it("leaves no staging file after a failed rename", () => {
    const path = join(tmp(), "out");
    mkdirSync(path);
    expect(() => publish(path, "SECRET-TEXT")).toThrow(/could not be written/);
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });
  it("clearEvidence removes both files", () => {
    const path = join(tmp(), "e.log");
    publish(path, "x");
    clearEvidence(path);
    expect(existsSync(path)).toBe(false);
    clearEvidence(path);
  });
});
