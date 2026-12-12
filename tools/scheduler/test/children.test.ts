import { mkdtempSync, readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { fileDesignChildren, type ChildrenGh } from "../src/children/scan.ts";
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
