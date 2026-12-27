import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { backfillEvents } from "../src/events/backfill.ts";
import { openIndex } from "../src/events/index.ts";
import { EVENT_KINDS } from "../src/events/kinds.ts";
import { recordBackfillEvent, recordEvent } from "../src/events/store.ts";
import { recordChecks } from "../src/events/ci.ts";
import { validate } from "../src/schema/validate.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { appendQuestionLog } from "../src/state/questions.ts";

async function fresh() {
  const p = statePaths(mkdtempSync(join(tmpdir(), "events-")));
  await ensureStateDirs(p);
  return p;
}
const ev = (over: Record<string, unknown> = {}) => ({ at: "2026-09-15T09:00:00.000Z", kind: "slots.sample" as const, payload: { active: 1, slots: 1, chains: 1, standing: 0 }, ...over });
const lines = (p: string) => readFileSync(p, "utf8").split("\n").filter(Boolean);

describe("recordEvent (spec 026 AC-1)", () => {
  it("appends one envelope line to the month of `at` before returning", async () => {
    const p = await fresh();
    const event = await recordEvent(p, ev({ issue: 7 }));
    const file = join(p.events, "2026-09.jsonl");
    expect(lines(file)).toHaveLength(1);
    expect(JSON.parse(lines(file)[0]!)).toEqual({ ...ev({ issue: 7 }), id: event.id });
    await recordEvent(p, ev({ at: "2026-10-01T00:00:00.000Z" }));
    expect(existsSync(join(p.events, "2026-10.jsonl"))).toBe(true);
  });

  it("accepts a merge payload whose split_into is an array of strings and refuses a string (spec 454 AC-5)", async () => {
    const p = await fresh();
    const payload = { issue: 7, pr: 9, cls: "debt", work: "system", at: "2026-12-25T00:00:00.000Z" };
    const merge = (value: unknown) => recordEvent(p, ev({ kind: "merge", issue: 7, payload: value }));
    expect((await merge({ ...payload, split_into: ["docs/designs/x.md"] })).payload).toEqual({ ...payload, split_into: ["docs/designs/x.md"] });
    await expect(merge({ ...payload, split_into: "x" })).rejects.toThrow(/invalid merge event/);
  });

  it("records a main update and requires all payload fields and an issue (spec 403)", async () => {
    const p = await fresh();
    const payload = { pr: 9, before: "a".repeat(40), after: "b".repeat(40), base: "c".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true };
    const updated = (value: unknown, over: Record<string, unknown> = {}) => recordEvent(p, ev({ kind: "merge.main_update", issue: 7, payload: value, ...over }));
    expect((await updated(payload)).payload).toEqual(payload);
    for (const key of Object.keys(payload)) {
      const missing: Record<string, unknown> = { ...payload }; delete missing[key];
      await expect(updated(missing)).rejects.toThrow(/invalid merge.main_update event/);
    }
    for (const bad of [{ ...payload, main_sha: "bad" }, { ...payload, patch_unchanged: "true" }, { ...payload, pr: 0 }, { ...payload, extra: 1 }]) {
      await expect(updated(bad)).rejects.toThrow(/invalid merge.main_update event/);
    }
    await expect(updated(payload, { issue: undefined })).rejects.toThrow(/invalid merge.main_update event/);
  });

  it("records a merge hold and requires every payload field and an issue (spec 439 AC-8)", async () => {
    const p = await fresh();
    const payload = { pr: 9, head: "b".repeat(40), since: "2026-12-24T10:00:00.000Z", ended_by: "merged" };
    const held = (value: unknown, over: Record<string, unknown> = {}) => recordEvent(p, ev({ kind: "merge.hold", issue: 7, payload: value, ...over }));
    for (const ended_by of ["merged", "left", "bound"]) expect((await held({ ...payload, ended_by })).payload).toEqual({ ...payload, ended_by });
    for (const key of Object.keys(payload)) {
      const missing: Record<string, unknown> = { ...payload }; delete missing[key];
      await expect(held(missing)).rejects.toThrow(/invalid merge.hold event/);
    }
    for (const bad of [{ ...payload, ended_by: "other" }, { ...payload, head: "bad" }, { ...payload, pr: 0 }, { ...payload, extra: 1 }]) {
      await expect(held(bad)).rejects.toThrow(/invalid merge.hold event/);
    }
    await expect(held(payload, { issue: undefined })).rejects.toThrow(/invalid merge.hold event/);
  });

  it("records a merge stack and requires every payload field and an issue (spec 486 AC-11)", async () => {
    const p = await fresh();
    const payload = { pr: 9, before: "a".repeat(40), head: "b".repeat(40), base: "c".repeat(40), base_pr: 8, since: "2026-12-24T10:00:00.000Z", ended_by: "merged" };
    const stacked = (value: unknown, over: Record<string, unknown> = {}) => recordEvent(p, ev({ kind: "merge.stack", issue: 7, payload: value, ...over }));
    for (const ended_by of ["merged", "ahead", "bound", "left", "test"]) expect((await stacked({ ...payload, ended_by })).payload).toEqual({ ...payload, ended_by });
    for (const key of Object.keys(payload)) {
      const missing: Record<string, unknown> = { ...payload }; delete missing[key];
      await expect(stacked(missing)).rejects.toThrow(/invalid merge.stack event/);
    }
    await expect(stacked({ ...payload, ended_by: "other" })).rejects.toThrow(/invalid merge.stack event/);
    await expect(stacked(payload, { issue: undefined })).rejects.toThrow(/invalid merge.stack event/);
  });

  it("takes a merge.refused payload from either source and rejects a malformed one (spec 352 AC-6)", async () => {
    const p = await fresh();
    const precheck = { pr: 9, head_sha: "h", main_sha: "m", mergeable: false, mergeable_state: "dirty", message: null, source: "precheck" };
    const api = { ...precheck, mergeable: null, message: "Base branch was modified", source: "merge_api" };
    const refused = (payload: unknown, over: Record<string, unknown> = {}) => recordEvent(p, ev({ kind: "merge.refused", issue: 7, payload, ...over }));
    expect((await refused(precheck)).payload).toEqual(precheck);
    expect((await refused(api)).payload).toEqual(api);
    const { main_sha: _m, ...missing } = api;
    for (const bad of [missing, { ...api, extra: 1 }, { ...api, message: null }, { ...precheck, message: "x" }, { ...api, source: "other" }, { ...api, mergeable: "no" }]) {
      await expect(refused(bad)).rejects.toThrow(/invalid merge.refused event/);
    }
    await expect(refused(api, { issue: undefined })).rejects.toThrow(/invalid merge.refused event/);
  });

  it("throws and writes nothing for an unknown kind or a payload that fails its schema", async () => {
    const p = await fresh();
    await expect(recordEvent(p, ev({ kind: "nope" }))).rejects.toThrow(/unknown event kind/);
    await expect(recordEvent(p, ev({ kind: "run.ended", payload: { run_id: "x" } }))).rejects.toThrow(/invalid run.ended event/);
    await expect(recordEvent(p, ev({ at: "yesterday" }))).rejects.toThrow();
    expect(readdirSync(p.events)).toEqual([]);
  });

  it("validates the reflection.plan payload (spec 028 AC-6)", async () => {
    const p = await fresh();
    const plan = { title: "t", summary: "s", observations: [], items: [], metrics_note: "", open_questions_note: "", deferred: [] };
    await expect(recordEvent(p, ev({ kind: "reflection.plan", agent: "delivery-reflection", payload: { run_id: "x", plan_issue: 5 } }))).rejects.toThrow(/invalid reflection.plan event/);
    await recordEvent(p, ev({ kind: "reflection.plan", agent: "delivery-reflection", payload: { plan, plan_key: "delivery-reflection-1", plan_issue: 5, filed: [6, 7] } }));
  });

  it("rejects a slot in an issue.claimed payload and accepts {} (spec 095 AC-2)", async () => {
    const p = await fresh();
    await expect(recordEvent(p, ev({ kind: "issue.claimed", issue: 7, payload: { slot: 0 } }))).rejects.toThrow(/invalid issue.claimed event/);
    expect(readdirSync(p.events)).toEqual([]);
    await recordEvent(p, ev({ kind: "issue.claimed", issue: 7, payload: {} }));
    expect(lines(join(p.events, "2026-09.jsonl"))).toHaveLength(1);
  });

  it("indexes an older issue.claimed line with a slot and leaves the file alone (spec 095 AC-3)", async () => {
    const p = await fresh();
    const file = join(p.events, "2026-09.jsonl");
    writeFileSync(file, JSON.stringify({ id: "old1", at: "2026-09-15T09:00:00.000Z", kind: "issue.claimed", issue: 7, payload: { slot: 1 } }) + "\n");
    const before = readFileSync(file);
    const db = openIndex(p);
    const rows = db.prepare("SELECT payload FROM events WHERE kind = 'issue.claimed'").all() as { payload: string }[];
    db.close();
    expect(rows.map((r) => JSON.parse(r.payload))).toEqual([{ slot: 1 }]);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(existsSync(p.serviceLog) ? readFileSync(p.serviceLog, "utf8") : "").not.toContain("events-index-skipped-lines");
  });

  it("no metric definition reads a slot of issue.claimed (spec 095 AC-5)", () => {
    const root = join(import.meta.dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => { if (!existsSync(d)) return; for (const n of readdirSync(d)) { const f = join(d, n); statSync(f).isDirectory() ? walk(f) : files.push(f); } };
    walk(join(root, "src", "metrics")); walk(join(root, "src", "reflection")); walk(join(root, "..", "..", "agents", "metrics"));
    expect(files.length).toBeGreaterThan(0);
    const hits = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter((l) => /slot/.test(l)));
    for (const l of hits) {
      // Spec 229 AC-5: `slot_wait_hours` is a duration between two events, not a slot of issue.claimed.
      expect(l).toMatch(/\bslots?\b(?!\.)|slots\.sample|slot_wait_hours/);
      expect(l).not.toMatch(/payload\.slot|'slot'|"slot"|\.slot\b/);
    }
    const fixture = readFileSync(join(root, "test", "fixtures", "events", "2026-09.jsonl"), "utf8").split("\n").filter((l) => l.includes('"issue.claimed"'));
    expect(fixture.length).toBeGreaterThan(0);
    for (const l of fixture) expect(JSON.parse(l).payload).toHaveProperty("slot");
  });

  it("requires stops_pipeline in an issue.eligible payload (spec 063 AC-5)", async () => {
    const p = await fresh();
    const payload = { rank: 0, work: "system", cls: "none", validated_at: null, created_at: "2026-10-01T00:00:00Z" };
    await expect(recordEvent(p, ev({ kind: "issue.eligible", payload }))).rejects.toThrow(/invalid issue.eligible event/);
    await recordEvent(p, ev({ kind: "issue.eligible", payload: { ...payload, stops_pipeline: false } }));
  });

  it("accepts bottleneck in an issue.eligible payload but does not require it (spec 223 AC-6)", async () => {
    const p = await fresh();
    const payload = { rank: 0, work: "system", cls: "none", stops_pipeline: false, validated_at: null, created_at: "2026-10-01T00:00:00Z" };
    await recordEvent(p, ev({ kind: "issue.eligible", payload: { ...payload, bottleneck: true } }));
    await recordEvent(p, ev({ kind: "issue.eligible", payload: { ...payload, ranked_by: ["meta-reflection"] } }));
    await expect(recordEvent(p, ev({ kind: "issue.eligible", payload: { ...payload, ranked_by: "meta" } }))).rejects.toThrow(/invalid issue.eligible event/);
    await expect(recordEvent(p, ev({ kind: "issue.eligible", payload: { ...payload, bottleneck: "yes" } }))).rejects.toThrow(/invalid issue.eligible event/);
  });

  it("keeps the schema's kind list equal to the code's", () => {
    const schema = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "schemas", "scheduler", "event.json"), "utf8"));
    expect(schema.$defs.envelope.properties.kind.enum).toEqual([...EVENT_KINDS]);
    expect(EVENT_KINDS).toContain("aws.cost");
    expect(EVENT_KINDS).toContain("aws.reserve");
  });

  it("is the only code that writes under events/ (append-only grep)", () => {
    const root = join(import.meta.dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const f = join(d, n); statSync(f).isDirectory() ? walk(f) : f.endsWith(".ts") && files.push(f); } };
    walk(join(root, "src")); walk(join(root, "bin"));
    const paths = statePaths("/s");
    const members = Object.entries(paths).filter(([, value]) => value === "/s/events" || value.startsWith("/s/events/")).map(([key]) => key);
    expect(members.sort()).toEqual(["events", "eventsBackfilled", "eventsIndex"]);
    expect(members).not.toContain("eligibleMarks");
    const reference = new RegExp(`\\.(?:${members.join("|")})\\b|[\"'\x60]events/`);
    const unsafe = (f: string, line: string) => {
      if (!reference.test(line) || /^\s*(import|export|\/\/|\*|\/\*)/.test(line)) return false;
      // Only the index module may rebuild the derived database; only backfill may write its one-time marker.
      if (f.endsWith("src/events/index.ts") && /\b(unlinkSync|DatabaseSync)\(paths\.eventsIndex\b/.test(line)) return false;
      if (f.endsWith("src/events/backfill.ts") && /\bwriteFile\(paths\.eventsBackfilled,/.test(line)) return false;
      if (/\b(writeFile(?:Sync)?|rename(?:Sync)?|unlink(?:Sync)?|truncate(?:Sync)?|rm(?:Sync)?|copyFile(?:Sync)?|DatabaseSync)\s*\(/.test(line)) return true;
      if (/\bopen(?:Sync)?\s*\(/.test(line) && !/,[ ]*["']r["']/.test(line)) return true;
      if (/\bappendFile(?:Sync)?\s*\(/.test(line)) return !f.endsWith("src/events/store.ts");
      return false; // reads, mkdir, declarations and path construction
    };
    const offenders: string[] = [];
    for (const f of files) readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (unsafe(f, line)) offenders.push(`${f}:${i + 1}: ${line.trim()}`);
    });
    expect(offenders).toEqual([]);
    // Guard the guard: derived paths are not blanket exemptions for arbitrary writers.
    for (const member of members) expect(unsafe("src/service/loop.ts", `writeFile(paths.${member}, 'oops')`)).toBe(true);
    expect(unsafe("src/service/loop.ts", "unlinkSync(paths.eventsIndex)")).toBe(true);
    expect(unsafe("src/service/loop.ts", "writeFile('events/eligible.json', '{}')")).toBe(true);
  });
});

describe("recordBackfillEvent and the one-caller greps (spec 026 AC-1, AC-2)", () => {
  it("skips only the payload check: the kind and the envelope are still validated", async () => {
    const p = await fresh();
    const old = { at: "2026-08-01T00:00:00.000Z", kind: "run.ended" as const, payload: { run_id: "x", backfilled: true } };
    await expect(recordEvent(p, old)).rejects.toThrow(/invalid run.ended event/);
    expect(readdirSync(p.events)).toEqual([]);
    const kept = await recordBackfillEvent(p, old);
    expect(JSON.parse(lines(join(p.events, "2026-08.jsonl"))[0]!)).toEqual({ ...old, id: kept.id });
    await expect(recordBackfillEvent(p, { ...old, kind: "nope" as never })).rejects.toThrow(/unknown event kind/);
    await expect(recordBackfillEvent(p, { ...old, payload: "x" as never })).rejects.toThrow(/invalid run.ended event/);
    expect(lines(join(p.events, "2026-08.jsonl"))).toHaveLength(1);
  });

  const sources = () => {
    const root = join(import.meta.dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const f = join(d, n); statSync(f).isDirectory() ? walk(f) : f.endsWith(".ts") && files.push(f); } };
    walk(join(root, "src")); walk(join(root, "bin"));
    return files;
  };
  const callers = (re: RegExp) => sources().filter((f) => readFileSync(f, "utf8").split("\n").some((l) => re.test(l) && !/^\s*(import|export|\/\/|\*|\/\*)/.test(l))).map((f) => f.slice(f.indexOf("/src/") + 1)).sort();

  it("calls the client's createIssue only from events/filed.ts", () => {
    expect(callers(/\.createIssue\(/).filter((f) => !f.endsWith("github/client.ts"))).toEqual(["src/events/filed.ts"]);
  });

  it("calls recordBackfillEvent only from events/backfill.ts", () => {
    expect(callers(/\brecordBackfillEvent\(/)).toEqual(["src/events/backfill.ts"]);
  });
});

describe("the index (AC-3)", () => {
  const seed = async (p: ReturnType<typeof statePaths>) => {
    for (let i = 0; i < 3; i++) await recordEvent(p, ev({ at: `2026-09-1${i}T09:00:00.000Z`, issue: i + 1 }));
  };
  const count = (db: ReturnType<typeof openIndex>) => (db.prepare("SELECT count(*) AS c FROM events").get() as { c: number }).c;

  const indexes = (db: ReturnType<typeof openIndex>) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND sql IS NOT NULL ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  const ALL_INDEXES = ["events_issue", "events_kind_at", "events_kind_issue_at"];

  it("indexes a new file by kind, issue and time (spec 343 AC-5)", async () => {
    const p = await fresh();
    const db = openIndex(p);
    expect(indexes(db)).toEqual(ALL_INDEXES);
    expect((db.prepare("PRAGMA index_info(events_kind_issue_at)").all() as { name: string }[]).map((r) => r.name)).toEqual(["kind", "issue", "at"]);
    db.close();
  });

  it("adds the index to an older file without reloading an event (spec 343 AC-5)", async () => {
    const p = await fresh();
    await seed(p);
    let db = openIndex(p);
    const state = () => ({
      rows: db.prepare("SELECT rowid, * FROM events ORDER BY rowid").all(),
      meta: db.prepare("SELECT key, value FROM meta ORDER BY key").all(),
    });
    // A marker a reload would lose: it is in the index file only.
    db.prepare("INSERT INTO events(id, at, kind) VALUES ('only-in-index', '2026-09-01T00:00:00.000Z', 'slots.sample')").run();
    db.exec("DROP INDEX events_kind_issue_at");
    const before = state();
    db.close();
    db = openIndex(p);
    expect(indexes(db)).toEqual(ALL_INDEXES);
    expect(state()).toEqual(before);
    expect(before.meta).toContainEqual({ key: "schema_version", value: "1" });
    db.close();
  });

  it("loads incrementally and a torn last line is loaded once completed", async () => {
    const p = await fresh();
    await seed(p);
    let db = openIndex(p);
    expect(count(db)).toBe(3);
    db.close();
    await recordEvent(p, ev({ at: "2026-09-20T00:00:00.000Z" }));
    const file = join(p.events, "2026-09.jsonl");
    appendFileSync(file, '{"id":"torn","at":"2026-09-21T00:00:00.000Z","kind":"slots.sample","pay');
    db = openIndex(p);
    expect(count(db)).toBe(4);
    db.close();
    appendFileSync(file, 'load":{"active":0,"slots":1,"chains":0,"standing":0}}\n');
    db = openIndex(p);
    expect(count(db)).toBe(5);
    db.close();
  });

  it("reports a skipped line to the service log file when the caller passes no log", async () => {
    const p = await fresh();
    await seed(p);
    appendFileSync(join(p.events, "2026-09.jsonl"), "not json\n");
    openIndex(p).close();
    expect(readFileSync(p.serviceLog, "utf8")).toContain("events-index-skipped-lines");
  });

  it("skips a line that does not parse, reports it once and leaves the file alone", async () => {
    const p = await fresh();
    await seed(p);
    const file = join(p.events, "2026-09.jsonl");
    appendFileSync(file, "not json\n");
    const before = readFileSync(file, "utf8");
    const log: unknown[] = [];
    const db = openIndex(p, { log: (r) => log.push(r) });
    expect(count(db)).toBe(3);
    expect(log).toEqual([{ kind: "events-index-skipped-lines", file: "2026-09.jsonl", count: 1 }]);
    expect(readFileSync(file, "utf8")).toBe(before);
    db.close();
  });

  it("rebuilds a deleted, corrupt or older index with identical contents", async () => {
    const p = await fresh();
    await seed(p);
    const q = "SELECT kind, count(*) AS c, group_concat(issue) AS i FROM events GROUP BY kind";
    let db = openIndex(p);
    const before = db.prepare(q).all();
    db.close();
    for (const damage of [() => { for (const s of ["", "-wal", "-shm"]) if (existsSync(p.eventsIndex + s)) writeFileSync(p.eventsIndex + s, ""); }, () => writeFileSync(p.eventsIndex, "garbage")]) {
      damage();
      db = openIndex(p);
      expect(db.prepare(q).all()).toEqual(before);
      db.close();
    }
    db = openIndex(p);
    db.prepare("UPDATE meta SET value = '0' WHERE key = 'schema_version'").run();
    db.prepare("DELETE FROM events").run();
    db.close();
    db = openIndex(p);
    expect(db.prepare(q).all()).toEqual(before);
    db.close();
  });

  it("waits behind a write transaction held by another process", async () => {
    const p = await fresh();
    await seed(p);
    openIndex(p).close();
    const holder = spawn(process.execPath, ["-e", `
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1]);
      db.exec("BEGIN IMMEDIATE");
      console.log("held");
      setTimeout(() => { db.exec("COMMIT"); process.exit(0); }, 1000);`, p.eventsIndex], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((res) => holder.stdout!.once("data", () => res()));
    await recordEvent(p, ev({ at: "2026-09-25T00:00:00.000Z" }));
    const started = Date.now();
    const db = openIndex(p);
    expect(Date.now() - started).toBeGreaterThanOrEqual(700);
    expect(count(db)).toBe(4);
    db.close();
    await new Promise((res) => holder.once("exit", res));
  }, 20000);

  it("loads each line once when two loaders race over the same unread lines", async () => {
    const p = await fresh();
    await seed(p);
    openIndex(p).close();
    for (let i = 0; i < 50; i++) await recordEvent(p, ev({ at: "2026-09-26T00:00:00.000Z", issue: i }));
    const script = `import { openIndex } from ${JSON.stringify(join(import.meta.dirname, "..", "src", "events", "index.ts"))};
      import { statePaths } from ${JSON.stringify(join(import.meta.dirname, "..", "src", "state", "paths.ts"))};
      openIndex(statePaths(process.argv[1])).close();`;
    const run = () => new Promise<number | null>((res) => spawn(process.execPath, ["--input-type=module", "-e", script, p.root], { stdio: "inherit" }).once("exit", res));
    expect(await Promise.all([run(), run(), openIndex(p).close() as unknown as number])).toEqual([0, 0, undefined]);
    const db = openIndex(p);
    expect(count(db)).toBe(53);
    expect(db.prepare("SELECT count(DISTINCT id) AS c FROM events").get()).toEqual({ c: 53 });
    db.close();
  }, 30000);

  it("opens read-only after the load", async () => {
    const p = await fresh();
    await seed(p);
    const db = openIndex(p, { readOnly: true });
    expect(() => db.prepare("DELETE FROM events").run()).toThrow();
    db.close();
  });
});

describe("backfill (AC-4)", () => {
  const stateWith = async () => {
    const p = await fresh();
    const src = join(import.meta.dirname, "fixtures", "events", "backfill-state");
    for (const rel of ["usage/7-plan-1-20260901T000000.json", "usage/old-shape.json", "merges.jsonl", "actions/log.jsonl", "questions/log.jsonl", "findings/queue.jsonl", "findings/triage.jsonl", "parameters/history.jsonl"]) {
      mkdirSync(dirname(join(p.root, rel)), { recursive: true });
      writeFileSync(join(p.root, rel), readFileSync(join(src, rel)));
    }
    return p;
  };
  const sizes = (p: ReturnType<typeof statePaths>) => Object.fromEntries(readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).map((f) => [f, statSync(join(p.events, f)).size]));

  it("records each source once, with backfilled: true and the record's own time, and counts old shapes", async () => {
    const p = await stateWith();
    const first = await backfillEvents(p);
    expect(first.recorded).toEqual({ "run.ended": 2, merge: 1, action: 1, question: 1, "finding.queued": 1, "finding.triaged": 1, "parameter.changed": 1 });
    expect(first.old_shape).toBe(1);
    const all = readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => lines(join(p.events, f)).map((l) => JSON.parse(l)));
    expect(all.every((e) => e.payload.backfilled === true)).toBe(true);
    expect(all.find((e) => e.kind === "merge").at).toBe("2026-09-17T08:00:00.000Z");
    expect(JSON.parse(readFileSync(p.eventsBackfilled, "utf8")).recorded.merge).toBe(1);
  });

  it("skips every line of the queue and the triage file that carries lane private, whatever else it holds (spec 558 AC-11)", async () => {
    const p = await stateWith();
    appendFileSync(p.findingsQueue, JSON.stringify({ issue: 0, stage: "implement", run_id: "r-priv", timestamp: "2026-12-28T00:00:00.000Z", lane: "private", finding: { what: "SECRET-CANARY" } }) + "\n");
    appendFileSync(p.findingsTriage, JSON.stringify({ at: "2026-12-28T00:00:00.000Z", run_id: "r-priv", lane: "private", reason: "SECRET-CANARY" }) + "\n");
    const first = await backfillEvents(p);
    expect(first.recorded["finding.queued"]).toBe(1);
    expect(first.recorded["finding.triaged"]).toBe(1);
    const all = readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).map((f) => readFileSync(join(p.events, f), "utf8")).join("");
    expect(all).not.toContain("SECRET-CANARY");
  });

  it("records nothing on a second run", async () => {
    const p = await stateWith();
    await backfillEvents(p);
    const before = sizes(p);
    const marker = readFileSync(p.eventsBackfilled, "utf8");
    // A record written live after the first run is not backfilled by a later one.
    appendFileSync(p.actionsLog, JSON.stringify({ at: "2026-10-01T00:00:00.000Z", id: "late", status: "applied" }) + "\n");
    const second = await backfillEvents(p);
    expect(second.recorded).toEqual({ "run.ended": 2, merge: 1, action: 1, question: 1, "finding.queued": 1, "finding.triaged": 1, "parameter.changed": 1 });
    expect(sizes(p)).toEqual(before);
    expect(readFileSync(p.eventsBackfilled, "utf8")).toBe(marker);
  });
});

describe("ci.check (AC-2)", () => {
  it("is recorded once per (sha, check, status), also after a restart", async () => {
    const p = await fresh();
    const at = new Date("2026-09-15T09:00:00Z");
    const summary = { status: "green" as const, failed: [], runs: [{ name: "test", id: 1, status: "completed", conclusion: "success" }, { name: "lint", id: 2, status: "in_progress", conclusion: null }] };
    await recordChecks(p, at, { sha: "a".repeat(40), pr: 3 }, summary as never);
    await recordChecks(p, at, { sha: "a".repeat(40), pr: 3 }, summary as never);
    // A restart loses every in-memory state; the index is what remembers.
    await recordChecks(p, at, { sha: "a".repeat(40) }, summary as never);
    await recordChecks(p, at, { sha: "b".repeat(40) }, summary as never);
    await recordChecks(p, at, { sha: "a".repeat(40) }, { ...summary, runs: [{ name: "test", id: 5, status: "completed", conclusion: "failure" }] } as never);
    const db = openIndex(p);
    expect(db.prepare("SELECT json_extract(payload, '$.sha') AS sha, json_extract(payload, '$.status') AS status FROM events WHERE kind = 'ci.check' ORDER BY rowid").all().map((r) => `${String(r.sha).slice(0, 1)}:${r.status}`)).toEqual(["a:success", "b:success", "a:failure"]);
    db.close();
  });
});

describe("a request's send and answer events (spec 068 AC-3)", () => {
  const contacts = async (p: ReturnType<typeof statePaths>) => {
    const db = openIndex(p, { readOnly: true });
    const rows = db.prepare("SELECT payload FROM events WHERE kind = 'maintainer.contact' ORDER BY at, rowid").all() as { payload: string }[];
    db.close();
    return rows.map((r) => JSON.parse(r.payload));
  };
  const request = { type: "credential" as const, name: "aws-sso", provider: "aws", access: ["sts:GetCallerIdentity"], setup: ["1. log in"] };
  const sent = { issue: 5, at: "2026-11-05T00:00:00.000Z", event: "sent" as const, asking_stage: "plan" as const, question_comment_id: 8 };

  it("records the send as one contact whose kind is the request type, with the request and the question text", async () => {
    const p = await fresh();
    await appendQuestionLog(p, { ...sent, request }, "May we have it?");
    expect(await contacts(p)).toEqual([{ channel: "issue", kind: "credential", issue: 5, question_comment_id: 8, label: "request", text: "May we have it?", request }]);
    await appendQuestionLog(p, { ...sent, event: "reminded", at: "2026-11-06T00:00:00.000Z", request }, "Reminder");
    expect((await contacts(p)).at(-1)).toMatchObject({ kind: "reminder", label: "plan" });
  });

  it("records a send without a request as before", async () => {
    const p = await fresh();
    await appendQuestionLog(p, sent, "Q?");
    expect(await contacts(p)).toEqual([{ channel: "issue", kind: "question", issue: 5, question_comment_id: 8, label: "plan", text: "Q?" }]);
  });

  it.each([
    ["verified", "done (verified)", "telegram"],
    ["check_failed", "done (check failed: no)", "telegram"],
    ["denied", "denied", "telegram"],
    ["approved", "approved", "issue"],
    ["declined", "declined", "telegram"],
    ["text", "done (not checked: aws: off: no aws block in agents/scheduler.yaml)", "issue"],
    ["text", "done (unverified: x is not in the catalogue)", "issue"],
  ] as const)("records an answer with outcome %s as one contact with the request", async (outcome, answer, channel) => {
    const p = await fresh();
    await appendQuestionLog(p, { ...sent, event: "answered", at: "2026-11-06T00:00:00.000Z", channel, request, answer, outcome });
    expect(await contacts(p)).toEqual([{ channel, kind: "credential", issue: 5, question_comment_id: 8, label: "answer", text: answer, request, outcome }]);
  });

  it("records no contact for an answered entry without a request", async () => {
    const p = await fresh();
    await appendQuestionLog(p, { ...sent, event: "answered", answer: "yes" });
    expect(await contacts(p)).toEqual([]);
  });

  it("types the payload's request and outcome in the schema", async () => {
    const p = await fresh();
    const payload = { channel: "log", kind: "funds", label: "x", text: "t" };
    await expect(recordEvent(p, ev({ kind: "maintainer.contact", payload: { ...payload, request: { amount_usd: 1 } } }))).rejects.toThrow(/invalid maintainer.contact event/);
    await expect(recordEvent(p, ev({ kind: "maintainer.contact", payload: { ...payload, outcome: "maybe" } }))).rejects.toThrow(/invalid maintainer.contact event/);
    await recordEvent(p, ev({ kind: "maintainer.contact", payload: { ...payload, request: { type: "funds", amount_usd: 1 }, outcome: "approved" } }));
    await expect(recordEvent(p, ev({ kind: "aws.reserve", payload: { id: "i", what: "w", expected_monthly_usd: 1, why: "y", by: "b", outcome: "scaled", direction: "down" } }))).resolves.toBeDefined();
  });
});
