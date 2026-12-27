import { mkdtempSync, readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { fileDesignChildren, type ChildrenGh } from "../src/children/scan.ts";
import { retryWaits } from "../src/filer/blocked.ts";
import { blockedMarker, childMarker, unblockedMarker } from "../src/children/markers.ts";
import type { IssueComment } from "../src/github/types.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import type { IssueData, LabelEvent } from "../src/types.ts";
import { SPLIT_D, SPLIT_S, splitDesigns, splitIssues } from "./helpers/split-tree.ts";

const BOT = "panelator-pipeline[bot]";
const D = "docs/delivery-system-design.md";
const planned = (slug: string, extra = "") => `- planned: ${slug}\n  title: Title ${slug}\n  brief: Brief of ${slug}.\n${extra}`;
const design = (children: string) => new Map([[D, `Parent: docs/charter.md\n## Children\n${children}`]]);
const THREE = design(planned("one") + planned("two", "  after: one\n") + planned("three", "  issue: #50\n"));

class FakeGh implements ChildrenGh {
  issues: IssueData[] = [];
  comments = new Map<number, IssueComment[]>();
  next = 100;
  listCalls = 0;
  failCreate = false;
  created: number[] = [];
  failComment = false;
  failAdd = new Set<number>();
  eventCalls = 0;
  events = new Map<number, LabelEvent[]>();
  constructor(issues: Partial<IssueData>[] = []) {
    for (const i of issues) this.add(i);
  }
  add(o: Partial<IssueData>): IssueData {
    const issue: IssueData = { number: this.next++, title: "", author: BOT, body: "", labels: [], labelEvents: [], createdAt: "", state: "open", ...o };
    this.issues.push(issue);
    return issue;
  }
  event(n: number, label: string, action: "labeled" | "unlabeled", actor = BOT) {
    this.events.set(n, [...(this.events.get(n) ?? []), { label, actor, action, at: "" }]);
  }
  get(n: number) {
    return this.issues.find((i) => i.number === n)!;
  }
  async listIssues(opts: { state: "all" }) {
    expect(opts.state).toBe("all");
    this.listCalls++;
    return this.issues.map((i) => ({ ...i, labels: [...i.labels] }));
  }
  async createIssue(title: string, body: string, labels: string[]) {
    if (this.failCreate) throw new Error("boom");
    const i = this.add({ title, body, labels });
    this.created.push(i.number);
    for (const l of labels) this.event(i.number, l, "labeled");
    return i.number;
  }
  async addLabels(n: number, labels: string[]) {
    if (this.failAdd.has(n)) throw new Error("nope");
    this.get(n).labels.push(...labels);
    for (const l of labels) this.event(n, l, "labeled");
  }
  async removeLabel(n: number, label: string) {
    this.get(n).labels = this.get(n).labels.filter((l) => l !== label);
    this.event(n, label, "unlabeled");
  }
  async comment(n: number, body: string, author = BOT) {
    if (this.failComment) throw new Error("rate limit");
    this.comments.set(n, [...(this.comments.get(n) ?? []), { id: 1, author, at: "", body }]);
  }
  async listComments(n: number) {
    return this.comments.get(n) ?? [];
  }
  async labelEvents(n: number) {
    this.eventCalls++;
    return this.events.get(n) ?? [];
  }
}

describe("fileDesignChildren (spec 031 AC-4 to AC-7)", () => {
  let paths: ReturnType<typeof statePaths>;
  let log: Record<string, unknown>[];
  beforeEach(async () => {
    paths = statePaths(mkdtempSync(join(tmpdir(), "children-")));
    await ensureStateDirs(paths);
    log = [];
  });
  const run = (gh: FakeGh, designs = THREE) =>
    fileDesignChildren({ gh, paths, botLogin: BOT, now: () => new Date("2026-11-05T00:00:00Z"), log: (r) => log.push(r), designs });
  const kinds = () => log.map((r) => r.kind);

  it("files two children, blocks the second, leaves the third, then files nothing twice", async () => {
    const gh = new FakeGh([{ number: 50, state: "open" }]);
    const r1 = await run(gh);
    expect(r1.filed).toHaveLength(2);
    const [one, two] = r1.filed.map((n) => gh.get(n));
    expect(one).toMatchObject({ title: "Title one", author: BOT, labels: ["class:tooling", "validated"] });
    expect(one!.body).toContain("Brief of one.");
    expect(one!.body).toContain(`Parent design: \`${D}\` (planned child \`one\`).`);
    expect(one!.body).not.toMatch(/^Spec:/m);
    expect(one!.body.trimEnd().endsWith(childMarker(D, "one"))).toBe(true);
    expect(two!.labels).toEqual(["class:tooling", "validated", "blocked"]);
    expect(two!.body).toContain(`After: #${one!.number}`);
    const c = gh.comments.get(two!.number)!;
    expect(c).toHaveLength(1);
    expect(c[0]!.body).toBe(`Blocked until #${one!.number} are done (after: one in ${D}).\n\n${blockedMarker(D, "two")}`);
    expect(gh.comments.get(50)).toBeUndefined();
    expect(kinds().filter((k) => k === "child-filed")).toHaveLength(2);
    expect(gh.listCalls).toBe(1);

    const r2 = await run(gh);
    expect(r2).toEqual({ filed: [], unblocked: [], errors: [] });
    expect(gh.created).toHaveLength(2);

    // the first issue is closed: the third scan unblocks the second once, the fourth does nothing
    one!.state = "closed";
    const r3 = await run(gh);
    expect(r3.unblocked).toEqual([two!.number]);
    expect(two!.labels).not.toContain("blocked");
    expect(gh.comments.get(two!.number)!.at(-1)!.body).toBe(`Unblocked: #${one!.number} are done.\n\n${unblockedMarker(D, "two")}`);
    expect(kinds()).toContain("child-unblocked");
    two!.labels.push("blocked"); // set again by hand: never touched again
    const r4 = await run(gh);
    expect(r4.unblocked).toEqual([]);
    expect(two!.labels).toContain("blocked");
  });

  const filedEvents = () => {
    if (!existsSync(paths.events)) return [];
    return readdirSync(paths.events)
      .filter((f) => f.endsWith(".jsonl"))
      .flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)))
      .filter((e) => e.kind === "issue.filed");
  };

  it("records issue.filed for each child it files, once (spec 074 AC-1)", async () => {
    const gh = new FakeGh([{ number: 50 }]);
    const r1 = await run(gh);
    expect(r1.filed).toHaveLength(2);
    const events = filedEvents();
    expect(events).toHaveLength(2);
    for (const [i, slug] of ["one", "two"].entries()) {
      const issue = gh.get(r1.filed[i]!);
      expect(events[i]).toMatchObject({
        kind: "issue.filed",
        issue: issue.number,
        payload: { number: issue.number, by: BOT, class: "class:tooling", labels: issue.labels, marker: childMarker(D, slug), body: issue.body },
      });
    }
    expect(events[0].payload.labels).toEqual(["class:tooling", "validated"]);
    expect(events[1].payload.labels).toEqual(["class:tooling", "validated", "blocked"]);
    expect(events[1].payload.marker).toBe(`<!-- panelator-child:${D}:two -->`);

    await run(gh);
    expect(filedEvents()).toHaveLength(2);
  });

  it("records no issue.filed when the creation fails (spec 074 AC-2)", async () => {
    const gh = new FakeGh([{ number: 50 }]);
    gh.failCreate = true;
    const r = await run(gh);
    expect(r.filed).toEqual([]);
    expect(kinds()).toContain("child-filing-failed");
    expect(filedEvents()).toEqual([]);
  });

  it("does not unblock while a sibling is open or closed abandoned", async () => {
    const gh = new FakeGh([{ number: 50 }]);
    const r1 = await run(gh);
    const one = gh.get(r1.filed[0]!);
    const two = gh.get(r1.filed[1]!);
    one.state = "closed";
    one.labels.push("abandoned");
    expect((await run(gh)).unblocked).toEqual([]);
    expect(two.labels).toContain("blocked");
  });

  it("never removes a hand-set blocked: no marker comment, or a marker comment by another account", async () => {
    const d = design(planned("c", "  after: x\n  issue: #7\n") + planned("x", "  issue: #8\n"));
    const gh = new FakeGh([{ number: 7, labels: ["blocked"] }, { number: 8, state: "closed" }]);
    await run(gh, d);
    expect(gh.get(7).labels).toContain("blocked");
    await gh.comment(7, blockedMarker(D, "c"), "stranger");
    expect((await run(gh, d)).unblocked).toEqual([]);
    expect(gh.get(7).labels).toContain("blocked");
    await gh.comment(7, blockedMarker(D, "c"), BOT);
    expect((await run(gh, d)).unblocked).toEqual([7]);
  });

  it("does not take another author's marker issue as the record", async () => {
    const gh = new FakeGh([{ number: 50 }, { author: "stranger", body: childMarker(D, "one"), state: "closed" }]);
    const r = await run(gh);
    expect(r.filed).toHaveLength(2);
    // and the stranger's closed issue does not unblock `two`
    expect(gh.get(r.filed[1]!).labels).toContain("blocked");
  });

  it("finds an issue a crashed scan created, by its marker, and files nothing", async () => {
    const gh = new FakeGh([{ number: 50 }, { body: `x\n${childMarker(D, "one")}`, state: "open" }, { body: childMarker(D, "two"), labels: ["blocked"] }]);
    const r = await run(gh);
    expect(r).toEqual({ filed: [], unblocked: [], errors: [] });
  });

  it("appends one finding after three failing scans and resets the counter", async () => {
    const gh = new FakeGh([{ number: 50 }]);
    gh.failCreate = true;
    const d = design(planned("one") + planned("other", "  issue: #50\n"));
    for (let i = 0; i < 2; i++) expect((await run(gh, d)).errors).toHaveLength(1);
    expect(existsSync(paths.findingsQueue)).toBe(false);
    await run(gh, d);
    const lines = readFileSync(paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0].finding).toMatchObject({ where: `${D}:one`, evidence: "boom" });
    expect(kinds().filter((k) => k === "child-filing-failed")).toHaveLength(3);
    expect(JSON.parse(readFileSync(paths.childrenFailures, "utf8"))).toEqual({});
    await run(gh, d);
    expect(readFileSync(paths.findingsQueue, "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("files nothing for an abandoned or missing issue: and logs it every scan", async () => {
    const gh = new FakeGh([{ number: 50, state: "closed", labels: ["abandoned"] }]);
    const d = design(planned("a", "  issue: #50\n") + planned("b", "  issue: #99\n"));
    const r = await run(gh, d);
    expect(r.filed).toEqual([]);
    expect(log.filter((l) => l.kind === "child-issue-dead").map((l) => l.slug)).toEqual(["a", "b"]);
  });

  it("treats an after: file sibling without an issue number as done and logs it", async () => {
    const d = design("- `specs/001-x/spec.md`\n" + planned("a", "  after: specs/001-x/spec.md\n"));
    const gh = new FakeGh();
    const r = await run(gh, d);
    expect(gh.get(r.filed[0]!).labels).not.toContain("blocked");
    expect(log).toContainEqual({ kind: "child-after-unknown", design: D, slug: "a", ref: "specs/001-x/spec.md" });
  });

  it("neutralises marker text in a brief and files in the entry's class", async () => {
    const d = design("- `specs/001-x/spec.md`\n- planned: a\n  title: T\n  brief: Evil <!-- panelator-child:docs/x.md:y --> text.\n  class: class:product\n");
    const gh = new FakeGh();
    const r = await run(gh, d);
    const body = gh.get(r.filed[0]!).body;
    expect(body.match(/panelator-child/g)).toHaveLength(1);
    expect(gh.get(r.filed[0]!).labels[0]).toBe("class:product");
  });

  it("files nothing when no design has a planned child", async () => {
    const gh = new FakeGh();
    expect(await run(gh, design("- `specs/001-x/spec.md`\n- `specs/002-y/spec.md`\n"))).toEqual({ filed: [], unblocked: [], errors: [] });
  });
});

describe("the scan completes a blocked comment it failed to post (spec 078)", () => {
  let paths: ReturnType<typeof statePaths>;
  let log: Record<string, unknown>[];
  beforeEach(async () => {
    paths = statePaths(mkdtempSync(join(tmpdir(), "children-")));
    await ensureStateDirs(paths);
    log = [];
  });
  const run = (gh: FakeGh, designs: Map<string, string>) =>
    fileDesignChildren({ gh, paths, botLogin: BOT, now: () => new Date("2026-11-18T00:00:00Z"), log: (r) => log.push(r), designs });
  const TWO = design(planned("one") + planned("two", "  after: one\n"));
  const blockedComments = (gh: FakeGh, n: number) => (gh.comments.get(n) ?? []).filter((c) => c.body.includes(blockedMarker(D, "two")));

  async function failFirst(gh: FakeGh) {
    gh.failComment = true;
    const r = await run(gh, TWO);
    gh.failComment = false;
    return r;
  }

  it("posts the comment on scan 2, keeps blocked, unblocks on scan 3, then changes nothing", async () => {
    const gh = new FakeGh();
    const r1 = await failFirst(gh);
    const [one, two] = r1.filed.map((n) => gh.get(n));
    expect(two!.labels).toContain("blocked");
    expect(gh.comments.get(two!.number)).toBeUndefined();
    expect(log).toContainEqual({ kind: "child-filing-failed", design: D, slug: "two", error: "blocked comment: rate limit" });

    const r2 = await run(gh, TWO);
    expect(r2).toEqual({ filed: [], unblocked: [], errors: [] });
    expect(blockedComments(gh, two!.number).map((c) => c.body)).toEqual([`Blocked until #${one!.number} are done (after: one in ${D}).\n\n${blockedMarker(D, "two")}`]);
    expect(log).toContainEqual({ kind: "child-blocked-comment-posted", design: D, slug: "two", issue: two!.number });
    expect(two!.labels).toContain("blocked");

    one!.state = "closed";
    expect((await run(gh, TWO)).unblocked).toEqual([two!.number]);
    expect(two!.labels).not.toContain("blocked");
    expect(gh.comments.get(two!.number)!.filter((c) => c.body.includes(unblockedMarker(D, "two")))).toHaveLength(1);

    const before = gh.comments.get(two!.number)!.length;
    expect(await run(gh, TWO)).toEqual({ filed: [], unblocked: [], errors: [] });
    expect(gh.comments.get(two!.number)).toHaveLength(before);
  });

  it("posts the comment and unblocks in the same scan when the sibling is already done", async () => {
    const gh = new FakeGh();
    const r1 = await failFirst(gh);
    const [one, two] = r1.filed.map((n) => gh.get(n));
    one!.state = "closed";
    const r2 = await run(gh, TWO);
    expect(r2.unblocked).toEqual([two!.number]);
    const bodies = gh.comments.get(two!.number)!.map((c) => c.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(`Blocked until #${one!.number} are done (after: one in ${D}).\n\n${blockedMarker(D, "two")}`);
    expect(bodies[1]).toContain(unblockedMarker(D, "two"));
    expect(two!.labels).not.toContain("blocked");
  });

  it("logs a failing repair, counts nothing, and the next scan posts it", async () => {
    const gh = new FakeGh();
    const r1 = await failFirst(gh);
    const two = gh.get(r1.filed[1]!);
    gh.failComment = true;
    const r2 = await run(gh, TWO);
    expect(r2.errors).toEqual([`${D}:two: blocked comment: rate limit`]);
    expect(log.filter((l) => l.kind === "child-filing-failed")).toHaveLength(2);
    expect(existsSync(paths.findingsQueue)).toBe(false);
    expect(JSON.parse(readFileSync(paths.childrenFailures, "utf8"))).toEqual({});
    gh.failComment = false;
    expect((await run(gh, TWO)).errors).toEqual([]);
    expect(blockedComments(gh, two.number)).toHaveLength(1);
  });

  it("never touches a blocked a person set, a hand-filed issue, or one with no labeled event", async () => {
    const d = design(planned("a") + planned("b", "  issue: #7\n") + planned("c", "  issue: #8\n"));
    const gh = new FakeGh([{ number: 7, author: "someone", labels: ["blocked"] }, { number: 8, labels: ["blocked"], body: childMarker(D, "c") }]);
    gh.event(7, "blocked", "labeled", BOT);
    const r1 = await run(gh, d);
    const a = gh.get(r1.filed[0]!);
    // person blocks a no-after child
    await gh.addLabels(a.number, ["blocked"]);
    gh.events.set(a.number, [{ label: "blocked", actor: "maintainer", action: "labeled", at: "" }]);
    for (let i = 0; i < 2; i++) await run(gh, d);
    // the scan's own label removed by hand and put back by a person
    gh.events.set(a.number, [
      { label: "blocked", actor: BOT, action: "labeled", at: "" },
      { label: "blocked", actor: "maintainer", action: "unlabeled", at: "" },
      { label: "blocked", actor: "maintainer", action: "labeled", at: "" },
    ]);
    await run(gh, d);
    for (const n of [7, 8, a.number]) {
      expect(gh.get(n).labels).toContain("blocked");
      expect(gh.comments.get(n)).toBeUndefined();
    }
    expect(kinds(log)).not.toContain("child-blocked-comment-posted");
  });

  it("calls labelEvents zero times when no comment is missing", async () => {
    const gh = new FakeGh();
    await run(gh, TWO);
    await run(gh, TWO);
    expect(gh.eventCalls).toBe(0);
  });

  it("files a design's children in dependency order", async () => {
    const d = design(planned("b", "  after: a\n") + planned("a"));
    const gh = new FakeGh();
    const r = await run(gh, d);
    const [a, b] = r.filed.map((n) => gh.get(n));
    expect(r.filed[0]).toBe(gh.created[0]);
    expect(a!.body).toContain(childMarker(D, "a"));
    expect(b!.body).toContain(`After: #${a!.number}`);
    const c = gh.comments.get(b!.number)![0]!.body;
    expect(c).toContain(`Blocked until #${a!.number} are done`);
    expect(c).not.toMatch(/Blocked until a /);
  });
});
const kinds = (log: Record<string, unknown>[]) => log.map((r) => r.kind);

describe("liftFilerBlocks through the scan (spec 066 AC-7)", () => {
  let paths: ReturnType<typeof statePaths>;
  let log: Record<string, unknown>[];
  beforeEach(async () => {
    paths = statePaths(mkdtempSync(join(tmpdir(), "children-")));
    await ensureStateDirs(paths);
    log = [];
  });
  const none = new Map<string, string>();
  const run = (gh: FakeGh) => fileDesignChildren({ gh, paths, botLogin: BOT, now: () => new Date("2026-11-05T00:00:00Z"), log: (r) => log.push(r), designs: none });
  const blockedBy = (nums: string) => `Blocked until ${nums}.\n\n<!-- panelator-blocked-by:${nums} -->`;

  it("lifts the label once both predecessors are done, once", async () => {
    const gh = new FakeGh([{ number: 94, state: "closed" }, { number: 132 }]);
    const target = gh.add({ labels: ["class:bug", "validated", "blocked"] });
    await gh.comment(target.number, blockedBy("94,132"));
    expect((await run(gh)).unblocked).toEqual([]);
    expect(gh.get(target.number).labels).toContain("blocked");
    gh.get(132).state = "closed";
    const r = await run(gh);
    expect(r.unblocked).toEqual([target.number]);
    expect(gh.get(target.number).labels).not.toContain("blocked");
    const last = gh.comments.get(target.number)!.at(-1)!.body;
    expect(last).toBe("Unblocked: #94, #132 are done.\n\n<!-- panelator-unblocked-by:94,132 -->");
    expect(log).toContainEqual({ kind: "filer-unblocked", issue: target.number, blocked_by: [94, 132] });
    gh.get(target.number).labels.push("blocked");
    expect((await run(gh)).unblocked).toEqual([]);
    expect(gh.get(target.number).labels).toContain("blocked");
  });

  it("holds the block for an open abandoned predecessor and counts an unknown number as done", async () => {
    const gh = new FakeGh([{ number: 94, state: "open", labels: ["abandoned"] }]);
    const a = gh.add({ labels: ["blocked"] });
    await gh.comment(a.number, blockedBy("94"));
    const b = gh.add({ labels: ["blocked"] });
    await gh.comment(b.number, blockedBy("999"));
    const r = await run(gh);
    expect(r.unblocked).toEqual([b.number]);
    expect(gh.get(a.number).labels).toContain("blocked");
    expect(log).toContainEqual({ kind: "filer-blocked-by-unknown", issue: b.number, blocked_by: 999 });
  });

  const triage = (...rows: object[]) => {
    mkdirSync(dirname(paths.findingsTriage), { recursive: true });
    writeFileSync(paths.findingsTriage, rows.map((r) => JSON.stringify(r) + "\n").join(""));
  };
  const rewrite = (n: number, to: number) => ({ ref: `issue:${n}`, outcome: "rewrite", issue: to });
  const UNBUILT = " The work of an issue closed without being built does not exist: this issue's spec must not assume it.";

  it("spec 218 AC-4: lifts a block on a number closed without being built", async () => {
    const gh = new FakeGh([{ number: 94, state: "closed", labels: ["abandoned"] }]);
    const a = gh.add({ labels: ["blocked"] });
    await gh.comment(a.number, blockedBy("94"));
    const r = await run(gh);
    expect(r.unblocked).toEqual([a.number]);
    expect(gh.get(a.number).labels).not.toContain("blocked");
    expect(gh.comments.get(a.number)!.at(-1)!.body).toBe(
      `Unblocked: nothing is left to wait for (#94 was closed without being built).${UNBUILT}\n\n<!-- panelator-unblocked-by:94 -->`,
    );
    expect(log).toContainEqual({ kind: "filer-unblocked", issue: a.number, blocked_by: [94], unbuilt: [94] });
    expect(log).toContainEqual({ kind: "filer-blocked-by-unbuilt", issue: a.number, blocked_by: 94 });
  });

  it("spec 218 AC-4: re-points a superseded number, once, then lifts when the replacement is done", async () => {
    const gh = new FakeGh([
      { number: 94, state: "closed", labels: ["abandoned"] },
      { number: 132, state: "closed" },
      { number: 150, state: "open" },
    ]);
    triage(rewrite(94, 150));
    const a = gh.add({ labels: ["blocked"] });
    await gh.comment(a.number, blockedBy("94,132"));
    expect((await run(gh)).unblocked).toEqual([]);
    expect(gh.comments.get(a.number)!.at(-1)!.body).toBe(
      "Blocked until #132, #150 are done (#94 was superseded by #150).\n\n<!-- panelator-blocked-by:132,150 -->",
    );
    expect(gh.get(a.number).labels).toContain("blocked");
    expect(log).toContainEqual({ kind: "filer-block-repointed", issue: a.number, from: 94, to: 150 });
    const n = gh.comments.get(a.number)!.length;
    await run(gh);
    expect(gh.comments.get(a.number)!.length).toBe(n);
    gh.get(150).state = "closed";
    expect((await run(gh)).unblocked).toEqual([a.number]);
    expect(gh.comments.get(a.number)!.at(-1)!.body).toBe("Unblocked: #132, #150 are done.\n\n<!-- panelator-unblocked-by:132,150 -->");
  });

  it("spec 218 AC-4: drops an unbuilt number and keeps waiting for an open one", async () => {
    const gh = new FakeGh([{ number: 94, state: "closed", labels: ["abandoned"] }, { number: 132, state: "open" }]);
    const a = gh.add({ labels: ["blocked"] });
    await gh.comment(a.number, blockedBy("94,132"));
    await run(gh);
    expect(gh.comments.get(a.number)!.at(-1)!.body).toBe(
      "Blocked until #132 are done (#94 was closed without being built).\n\n<!-- panelator-blocked-by:132 -->",
    );
    expect(gh.get(a.number).labels).toContain("blocked");
  });

  it("spec 218 AC-4: lifts in one comment when the replacement is already done", async () => {
    const gh = new FakeGh([{ number: 94, state: "closed", labels: ["abandoned"] }, { number: 150, state: "closed" }]);
    triage(rewrite(94, 150));
    const a = gh.add({ labels: ["blocked"] });
    await gh.comment(a.number, blockedBy("94"));
    expect((await run(gh)).unblocked).toEqual([a.number]);
    expect(gh.comments.get(a.number)!.at(-1)!.body).toBe(
      "Unblocked: #150 are done (#94 was superseded by #150).\n\n<!-- panelator-unblocked-by:150 -->",
    );
  });

  it("spec 218 AC-4: an unreadable triage log skips the pass and goes to errors", async () => {
    const gh = new FakeGh([{ number: 94, state: "closed" }]);
    const a = gh.add({ labels: ["blocked"] });
    await gh.comment(a.number, blockedBy("94"));
    mkdirSync(paths.findingsTriage, { recursive: true });
    const r = await run(gh);
    expect(r.unblocked).toEqual([]);
    expect(r.errors.some((e) => e.startsWith("filer blocks: "))).toBe(true);
  });

  it("never lifts a blocked_until block, a hand-set block, a stranger's marker or another author's issue; one failure does not stop the rest", async () => {
    const gh = new FakeGh([{ number: 94, state: "closed" }]);
    const until = gh.add({ labels: ["blocked"] });
    await gh.comment(until.number, "Blocked until x.\n\n<!-- panelator-blocked-until -->");
    const hand = gh.add({ labels: ["blocked"] });
    const stranger = gh.add({ labels: ["blocked"] });
    await gh.comment(stranger.number, blockedBy("94"), "stranger");
    const other = gh.add({ labels: ["blocked"], author: "someone" });
    await gh.comment(other.number, blockedBy("94"));
    const bad = gh.add({ labels: ["blocked"] });
    const good = gh.add({ labels: ["blocked"] });
    await gh.comment(good.number, blockedBy("94"));
    const orig = gh.listComments.bind(gh);
    gh.listComments = async (n: number) => {
      if (n === bad.number) throw new Error("nope");
      return orig(n);
    };
    const r = await run(gh);
    expect(r.unblocked).toEqual([good.number]);
    expect(r.errors).toEqual([`#${bad.number}: unblock: nope`]);
    for (const i of [until, hand, stranger, other]) expect(gh.get(i.number).labels).toContain("blocked");
  });
});

describe("a sibling split into a sub-design is done only when its children are (spec 209 AC-2)", () => {
  let paths: ReturnType<typeof statePaths>;
  let log: Record<string, unknown>[];
  beforeEach(async () => {
    paths = statePaths(mkdtempSync(join(tmpdir(), "children-")));
    await ensureStateDirs(paths);
    log = [];
  });
  const run = (gh: FakeGh, designs: Map<string, string>) =>
    fileDesignChildren({ gh, paths, botLogin: BOT, now: () => new Date("2026-12-10T00:00:00Z"), log: (r) => log.push(r), designs });
  const withAfter = (ref: string) => {
    const d = splitDesigns();
    d.set(SPLIT_D, d.get(SPLIT_D)!.replace("after: docs/designs/s.md", `after: ${ref}`));
    return d;
  };

  for (const ref of [SPLIT_S, "a"]) {
    it(`blocks b (after: ${ref}) while x is open, unblocks it once both close done, then does nothing`, async () => {
      const designs = withAfter(ref);
      const gh = new FakeGh(splitIssues("open", "done"));
      const r1 = await run(gh, designs);
      expect(r1.filed).toHaveLength(1);
      const b = gh.get(r1.filed[0]!);
      expect(b.title).toBe("Waits on the split child");
      expect(b.labels).toContain("blocked");
      expect(gh.comments.get(b.number)!.map((c) => c.body)).toEqual([
        `Blocked until #10 are done (after: ${ref} in ${SPLIT_D}).\n\n${blockedMarker(SPLIT_D, "b")}`,
      ]);

      gh.get(12).labels = ["abandoned"];
      gh.get(11).state = "closed";
      expect((await run(gh, designs)).unblocked).toEqual([]);
      expect(b.labels).toContain("blocked");

      gh.get(12).labels = [];
      expect((await run(gh, designs)).unblocked).toEqual([b.number]);
      expect(b.labels).not.toContain("blocked");
      const unblocked = (gh.comments.get(b.number) ?? []).filter((c) => c.body.includes(unblockedMarker(SPLIT_D, "b")));
      expect(unblocked.map((c) => c.body)).toEqual([`Unblocked: #10 are done.\n\n${unblockedMarker(SPLIT_D, "b")}`]);

      expect(await run(gh, designs)).toEqual({ filed: [], unblocked: [], errors: [] });
      expect(gh.comments.get(b.number)).toHaveLength(2);
    });
  }

  it("logs a nested spec child with no issue as child-after-unknown with its path", async () => {
    const designs = splitDesigns();
    designs.set(SPLIT_S, designs.get(SPLIT_S)! + "- `specs/300-z/spec.md`\n");
    const gh = new FakeGh(splitIssues("done", "done"));
    const r = await run(gh, designs);
    expect(gh.get(r.filed[0]!).labels).not.toContain("blocked");
    expect(log).toContainEqual({ kind: "child-after-unknown", design: SPLIT_D, slug: "b", ref: "specs/300-z/spec.md" });
  });
});

describe("the children of a split ranked issue hold its place (spec 454 AC-1 to AC-3)", () => {
  const TOP = "docs/delivery-system-design.md";
  const SUB = "docs/designs/sub.md";
  const SUB2 = "docs/designs/sub2.md";
  const RANK = [{ agent: "delivery", label: "bottleneck", maxOpen: 3 }];
  let paths: ReturnType<typeof statePaths>;
  let log: Record<string, unknown>[];
  let removed: Set<string>;
  beforeEach(async () => {
    paths = statePaths(mkdtempSync(join(tmpdir(), "children-")));
    await ensureStateDirs(paths);
    log = [];
    removed = new Set();
  });
  const tree = (extra: Record<string, string> = {}, top = `- \`${SUB}\` (issue #10)\n`) =>
    new Map([
      [TOP, `Parent: docs/charter.md\n## Children\n${top}`],
      [SUB, `Parent: ${TOP}\n## Children\n${planned("a")}${planned("b")}${planned("c")}`],
      ...Object.entries(extra),
    ]);
  const run = (gh: FakeGh, designs = tree(), ranking: typeof RANK | null = RANK) =>
    fileDesignChildren({ gh, paths, botLogin: BOT, now: () => new Date("2026-12-25T00:00:00Z"), log: (r) => log.push(r), designs, ranking: ranking ?? undefined, rankRemoved: removed });
  const parent = (o: Partial<IssueData> = {}) => ({ number: 10, state: "closed" as const, labels: ["bottleneck"], ...o });
  const child = (slug: string, o: Partial<IssueData> = {}, d = SUB) => ({ author: BOT, body: childMarker(d, slug), labels: ["validated"], ...o });
  const ranked = (gh: FakeGh) => gh.issues.filter((i) => i.number >= 100 && i.labels.includes("bottleneck")).map((i) => i.number);

  it("(a)(b) files three children and labels only the first, once", async () => {
    const gh = new FakeGh([parent({ number: 10 })]);
    gh.next = 100;
    const r = await run(gh);
    expect(r.filed).toHaveLength(3);
    expect(ranked(gh)).toEqual([r.filed[0]]);
    expect(log).toContainEqual({ kind: "child-ranked", agent: "delivery", label: "bottleneck", issue: r.filed[0], parent: 10, design: SUB });
    await run(gh);
    expect(ranked(gh)).toEqual([r.filed[0]]);
  });

  const family = () => {
    const gh = new FakeGh([parent(), child("a"), child("b"), child("c")]);
    return { gh, a: gh.issues[1]!, b: gh.issues[2]!, c: gh.issues[3]! };
  };

  it("(c) labels b once a is closed", async () => {
    const { gh, a, b } = family();
    a.state = "closed";
    await run(gh);
    expect(b.labels).toContain("bottleneck");
  });

  it("(d) skips a blocked a, and does not add another after a is unblocked", async () => {
    const { gh, a, b, c } = family();
    a.labels.push("blocked");
    await run(gh);
    expect(b.labels).toContain("bottleneck");
    a.labels = ["validated"];
    await run(gh);
    expect(a.labels).not.toContain("bottleneck");
    expect(c.labels).not.toContain("bottleneck");
  });

  it("(e) adds nothing while three others carry the label, then labels a when one closes", async () => {
    const { gh, a } = family();
    const others = [1, 2, 3].map((n) => gh.add({ number: 500 + n, labels: ["bottleneck"] }));
    await run(gh);
    expect(a.labels).not.toContain("bottleneck");
    others[0]!.state = "closed";
    await run(gh);
    expect(a.labels).toContain("bottleneck");
  });

  it("(f) labels no child of an open, abandoned or unlabelled parent", async () => {
    for (const o of [{ state: "open" as const }, { labels: ["bottleneck", "abandoned"] }, { labels: [] }]) {
      const gh = new FakeGh([parent(o), child("a"), child("b"), child("c")]);
      await run(gh);
      expect(gh.issues.slice(1).flatMap((i) => i.labels)).not.toContain("bottleneck");
    }
  });

  it("(g) ranked:meta is labelled even when the bottleneck cap is full", async () => {
    const gh = new FakeGh([parent({ labels: ["ranked:meta"] }), child("a"), child("b"), child("c")]);
    for (const n of [1, 2, 3]) gh.add({ number: 500 + n, labels: ["bottleneck"] });
    await run(gh, tree(), [...RANK, { agent: "meta", label: "ranked:meta", maxOpen: 3 }]);
    expect(gh.issues[1]!.labels).toContain("ranked:meta");
    expect(gh.issues[2]!.labels).not.toContain("ranked:meta");
  });

  it("(h) a spec file bullet with b's issue number gives the same order", async () => {
    const gh = new FakeGh([parent(), child("a", { state: "closed" }), { number: 20, labels: ["validated"] }, child("c")]);
    const designs = tree();
    designs.set(SUB, `Parent: ${TOP}\n## Children\n${planned("a")}- \`specs/300-b/spec.md\` (issue #20)\n${planned("c")}`);
    await run(gh, designs);
    expect(gh.get(20).labels).toContain("bottleneck");
    expect(gh.issues[3]!.labels).not.toContain("bottleneck");
  });

  it("(i) a nested sub-design that records a's issue: one label, not two", async () => {
    const gh = new FakeGh([
      parent(),
      { number: 30, state: "closed", labels: ["bottleneck"] },
      child("a1", {}, SUB2),
      child("a2", {}, SUB2),
      child("b"),
    ]);
    const designs = tree({ [SUB2]: `Parent: ${TOP}\n## Children\n${planned("a1")}${planned("a2")}` });
    designs.set(SUB, `Parent: ${TOP}\n## Children\n- \`${SUB2}\` (issue #30)\n${planned("b")}`);
    designs.set(TOP, `Parent: docs/charter.md\n## Children\n- \`${SUB}\` (issue #10)\n`);
    await run(gh, designs);
    const labelled = gh.issues.filter((i) => i.labels.includes("bottleneck")).map((i) => i.number);
    expect(labelled).toEqual([10, 30, 102]);
  });

  it("(j) does nothing without ranking", async () => {
    const { gh } = family();
    await run(gh, tree(), null);
    expect(gh.issues.flatMap((i) => i.labels).filter((l) => l === "bottleneck")).toHaveLength(1);
  });

  for (const actor of [BOT, "someone"]) {
    it(`does not put back a label removed by ${actor}, and reads events once`, async () => {
      const { gh, a } = family();
      gh.event(a.number, "bottleneck", "labeled");
      gh.event(a.number, "bottleneck", "unlabeled", actor);
      await run(gh);
      await run(gh);
      expect(a.labels).not.toContain("bottleneck");
      expect(gh.eventCalls).toBe(1);
      expect(log.filter((r) => r.kind === "child-rank-skipped")).toEqual([
        { kind: "child-rank-skipped", agent: "delivery", label: "bottleneck", issue: a.number, parent: 10, reason: "label removed" },
      ]);
    });
  }

  it("an unlabeled event for another label does not prevent labelling", async () => {
    const { gh, a } = family();
    gh.event(a.number, "blocked", "unlabeled");
    await run(gh);
    expect(a.labels).toContain("bottleneck");
  });

  it("reports a failing addLabels and still labels a second family", async () => {
    const gh = new FakeGh([parent(), child("a"), { number: 40, state: "closed", labels: ["bottleneck"] }, child("x", {}, SUB2)]);
    gh.failAdd.add(gh.issues[1]!.number);
    const designs = tree({ [SUB2]: `Parent: ${TOP}\n## Children\n${planned("x")}` });
    designs.set(TOP, `Parent: docs/charter.md\n## Children\n- \`${SUB}\` (issue #10)\n- \`${SUB2}\` (issue #40)\n`);
    const r = await run(gh, designs);
    expect(r.errors).toEqual([`${SUB}: rank: nope`]);
    expect(gh.issues[3]!.labels).toContain("bottleneck");
  });
});

describe("a retry that waits (spec 545 AC-4, AC-5)", () => {
  let paths: ReturnType<typeof statePaths>;
  let log: Record<string, unknown>[];
  beforeEach(async () => {
    paths = statePaths(mkdtempSync(join(tmpdir(), "children-")));
    await ensureStateDirs(paths);
    log = [];
  });
  const run = (gh: FakeGh, designs = new Map<string, string>()) =>
    fileDesignChildren({ gh, paths, botLogin: BOT, now: () => new Date("2026-11-05T00:00:00Z"), log: (r) => log.push(r), designs });
  const triage = (...rows: object[]) => {
    mkdirSync(dirname(paths.findingsTriage), { recursive: true });
    writeFileSync(paths.findingsTriage, rows.map((r) => JSON.stringify(r) + "\n").join(""));
  };
  const marker = "Blocked until #1627, #1644 are done.\n\n<!-- panelator-blocked-by:1627,1644 -->";
  const waiting = { ref: "issue:907", outcome: "retry", blocked_by: [1627, 1644] };

  it.each([
    ["the bot's child", { author: BOT, body: "x\n<!-- panelator-child:d:s -->" }],
    ["the maintainer's issue", { author: "maintainer", body: "plain" }],
  ])("lifts %s once both close", async (_n, extra) => {
    const gh = new FakeGh([{ number: 1627 }, { number: 1644 }]);
    const t = gh.add({ labels: ["blocked"], ...extra });
    await gh.comment(t.number, marker);
    triage({ ...waiting, ref: `issue:${t.number}` });
    expect((await run(gh)).unblocked).toEqual([]);
    gh.get(1627).state = "closed";
    gh.get(1644).state = "closed";
    const r = await run(gh);
    expect(r.unblocked).toEqual([t.number]);
    expect(gh.get(t.number).labels).not.toContain("blocked");
    expect(gh.comments.get(t.number)!.at(-1)!.body).toBe("Unblocked: #1627, #1644 are done.\n\n<!-- panelator-unblocked-by:1627,1644 -->");
    expect(log).toContainEqual({ kind: "filer-unblocked", issue: t.number, blocked_by: [1627, 1644] });
  });

  it("leaves a child with a live marker alone when its ref is not retried", async () => {
    const gh = new FakeGh([{ number: 1627, state: "closed" }, { number: 1644, state: "closed" }]);
    const t = gh.add({ labels: ["blocked"], body: "<!-- panelator-child:d:s -->" });
    await gh.comment(t.number, marker);
    expect((await run(gh)).unblocked).toEqual([]);
    expect(gh.get(t.number).labels).toContain("blocked");
  });

  it("retryWaits: a later defer or close removes it, a failed row does not", () => {
    expect([...retryWaits([waiting])]).toEqual([907]);
    expect(retryWaits([waiting, { ref: "issue:907", outcome: "defer" }]).size).toBe(0);
    expect(retryWaits([waiting, { ref: "issue:907", outcome: "close" }]).size).toBe(0);
    expect([...retryWaits([waiting, { ref: "issue:907", outcome: "defer", failed: true }])]).toEqual([907]);
    expect(retryWaits([{ ref: "issue:907", outcome: "retry" }]).size).toBe(0);
  });

  it("AC-5: a planned child with a live filer marker is left to the filer's pass", async () => {
    const TWO = design(planned("one") + planned("two", "  after: one\n"));
    const gh = new FakeGh([{ number: 1627 }]);
    const r1 = await run(gh, TWO);
    const [one, two] = r1.filed;
    gh.get(one!).state = "closed";
    await gh.comment(two!, marker);
    gh.comments.set(two!, [{ id: 1, author: BOT, at: "", body: marker }]);
    triage(waiting);
    expect((await run(gh, TWO)).unblocked).toEqual([]);
    expect(gh.get(two!).labels).toContain("blocked");
    expect(gh.comments.get(two!)).toHaveLength(1);
    gh.get(1627).state = "closed";
    triage({ ...waiting, ref: `issue:${two}`, blocked_by: [1627, 1644] });
    gh.add({ number: 1644, state: "closed" });
    expect((await run(gh, TWO)).unblocked).toEqual([two]);
  });
});
