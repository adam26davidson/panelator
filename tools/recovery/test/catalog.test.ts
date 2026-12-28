import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadCatalog, resolve } from "../src/catalog.ts";
import { statePaths } from "../../scheduler/src/state/paths.ts";
import { dataset, ds, fixtureCatalog, loaded, mainCatalog, mutated } from "./helpers.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const problemsOf = (text: string): string[] => {
  const r = loadCatalog(text);
  if (r.ok) throw new Error("expected problems");
  return r.problems;
};

describe("spec 431 AC-3, AC-4: the catalog format", () => {
  it("validates on main, and every producer exists", () => {
    const c = mainCatalog();
    expect(c.version).toBe(1);
    for (const d of c.datasets) for (const p of d.producers) expect(existsSync(join(repo, p)), `${d.id} ${p}`).toBe(true);
  });

  const cases: Array<[string, (c: any) => void, RegExp]> = [
    ["a missing key", (c) => { delete ds(c, "hil-last-good").growth; }, /hil-last-good: key growth: missing/],
    ["an extra key", (c) => { ds(c, "hil-last-good").extra = 1; }, /hil-last-good: key -: an unexpected key/],
    ["an exclude key on a protect entry", (c) => { ds(c, "hil-last-good").reason = "x"; }, /an unexpected key/],
    ["a mistyped key", (c) => { ds(c, "hil-last-good").depends_on = "x"; }, /key depends_on/],
    ["a non-iterable depends_on", (c) => { ds(c, "hil-last-good").depends_on = 5; }, /key depends_on: must be a list/],
    ["a mapping depends_on", (c) => { ds(c, "hil-last-good").depends_on = { a: "b" }; }, /key depends_on: must be a list/],
    ["an unknown enumeration value", (c) => { ds(c, "hil-last-good").growth = "huge"; }, /key growth: unknown value/],
    ["a duplicate id", (c) => { c.datasets.push(structuredClone(ds(c, "hil-last-good"))); }, /key id: duplicate/],
    ["an unknown depends_on", (c) => { ds(c, "git-working-tree").depends_on = ["nothing"]; }, /key depends_on: an unknown/],
    ["a cyclic depends_on", (c) => { ds(c, "git-repository").depends_on = ["git-working-tree"]; }, /key depends_on: a cycle/],
    ["an unknown root kind", (c) => { ds(c, "hil-last-good").match[0].root = "nowhere"; }, /key match: a rule's root/],
    ...["/x", "x/", "a//b", "a/./b", "a/../b", "a\\b", "a*", "a?", "a[1]", ""].map((p): [string, (c: any) => void, RegExp] => [`the path ${JSON.stringify(p)}`, (c) => { ds(c, "hil-last-good").match[0].path = p; }, /key match: a rule's path/]),
    ["the same rule in two datasets", (c) => { ds(c, "hil-soak-count").match[0].path = "last-good"; }, /ruled twice/],
    ["the same rule twice in one dataset", (c) => { ds(c, "hil-last-good").match.push({ root: "hil-cache", path: "last-good" }); }, /ruled twice/],
    ["a secret that is protected", (c) => { Object.assign(ds(c, "hil-last-good"), { privacy: "secret" }); }, /key privacy/],
    ["a secret exclusion that is not secret", (c) => { ds(c, "hil-rig-ca").privacy = "internal"; }, /key exclusion/],
    ["rebuildable, local and no dependency", (c) => { Object.assign(ds(c, "git-working-tree"), { depends_on: [], source_of_truth: "local" }); }, /key exclusion/],
    ["top-level on a protect entry", (c) => { ds(c, "hil-last-good").measure = "top-level"; }, /key measure/],
    ["no producers with rules", (c) => { ds(c, "hil-last-good").producers = []; }, /key producers/],
    ["a bad id", (c) => { ds(c, "hil-last-good").id = "Bad Id"; }, /key id: malformed/],
  ];
  for (const [name, fn, re] of cases) it(`refuses ${name}`, () => {
    const p = problemsOf(mutated(fn));
    expect(p.some((x) => re.test(x)), p.join("\n")).toBe(true);
  });

  it("never echoes a bad value", () => {
    const p = problemsOf(mutated((c) => { ds(c, "hil-last-good").id = "CANARY-ID"; ds(c, "hil-soak-count").growth = "CANARY-VALUE"; }));
    expect(p.join("\n")).not.toContain("CANARY");
  });

  it("refuses unparseable and non-mapping text", () => {
    expect(loadCatalog("a: [").ok).toBe(false);
    expect(loadCatalog("- 1").ok).toBe(false);
    expect(loadCatalog("version: 2\nroot_kinds: {}\ndatasets: []\n").ok).toBe(false);
  });
});

describe("spec 431 AC-10: resolve", () => {
  const c = mainCatalog();
  it("does not assign a file rule's ancestors or later siblings (spec 582 AC-3)", () => {
    const fileOnly = loaded(fixtureCatalog([dataset("work", [["alpha", "hardware/reminders.json"]])]));
    expect(resolve(fileOnly, "alpha", "hardware")).toBeNull();
    expect(resolve(fileOnly, "alpha", "hardware/reminders.json")).toBe("work");
    expect(resolve(fileOnly, "alpha", "hardware/later.json")).toBeNull();
  });
  it("takes the longest rule that equals or is an ancestor of the path", () => {
    expect(resolve(c, "scheduler-state", "events")).toBe("scheduler-events");
    expect(resolve(c, "scheduler-state", "events/2026/a.jsonl")).toBe("scheduler-events");
    expect(resolve(c, "scheduler-state", "events/index.sqlite")).toBe("scheduler-events-index");
    expect(resolve(c, "scheduler-state", "events/index.sqlite-wal")).toBe("scheduler-events");
  });
  it("lets . be the ancestor of every path, and returns null with no rule", () => {
    expect(resolve(c, "git-checkout", ".git/objects/x")).toBe("git-repository");
    expect(resolve(c, "git-checkout", "src/a.ts")).toBe("git-working-tree");
    expect(resolve(c, "hardware-register", "any/thing")).toBe("hardware-private-register");
    expect(resolve(c, "scheduler-state", "unknown-thing")).toBeNull();
    expect(resolve(c, "scheduler-state", "eventsx")).toBeNull();
    expect(resolve(c, "hil-cache", "last-good.new-4242")).toBeNull();
  });
});

describe("spec 431 AC-5: the scheduler's state paths", () => {
  const E = "scheduler-events", W = "scheduler-work-state", N = "scheduler-notification-state", A = "scheduler-approvals", S = "scheduler-spend", F = "scheduler-findings", Q = "scheduler-questions", P = "scheduler-saved-patches", L = "scheduler-firmware-ledger";
  const expected: Record<string, string> = {
    board: L, firmwareAlert: L, firmwareReleases: L, firmwareHilRead: L, firmwareListed: L,
    plainFilesReminder: W, host: W, telegramOffset: N, telegramPending: N, claims: W, runs: "scheduler-run-records", usage: S,
    patches: P, findingsQueue: F, findingsRejected: F, token: "scheduler-app-token", log: "scheduler-service-log", serviceLog: "scheduler-service-log",
    worktrees: "scheduler-worktrees", paused: W, blocked: W, escalations: Q, questionsLog: Q, parameters: "scheduler-parameters", parametersHistory: "scheduler-parameters",
    actionsLog: "scheduler-actions", contactsLog: A, contactsParties: A, contactsScope: A, credentialsExpiryState: A, telegramAlerts: N, telegramOutbox: N, notifySent: N,
    agents: W, mainChecks: W, findingsCursor: F, findingsTriage: F, advisoryLedger: F, advisoryNotice: F, advisoryFollow: F, events: E, reflections: "scheduler-reflections", eventsIndex: "scheduler-events-index", eventsBackfilled: E,
    eligibleMarks: W, quota: S, designRelabelled: W, childrenFailures: W, diskSweep: W, patchesSweep: P, awsCost: S, awsLedger: S, awsNotices: S,
    consoleChanges: A, consoleDeploy: A, consoleAutoDeploy: A, costCorrections: S, mergeWatch: W, recoveryHold: "scheduler-recovery-hold",
    privateLaneToken: "scheduler-app-token", privateLaneState: W, privateLaneMinutes: S, privateLaneClone: "scheduler-private-lane-clone",
    privateLaneWorktrees: "scheduler-private-lane-worktrees", privateLaneRecords: "scheduler-private-lane-records",
  };
  const c = mainCatalog();
  const root = "/state";
  const paths = statePaths(root) as unknown as Record<string, string>;
  for (const [key, id] of Object.entries(expected)) it(`resolves ${key} to ${id}`, () => {
    expect(resolve(c, "scheduler-state", relative(root, paths[key]!))).toBe(id);
  });
  it("resolves merges.jsonl, and the root to nothing", () => {
    expect(resolve(c, "scheduler-state", "merges.jsonl")).toBe("scheduler-merges");
    expect(resolve(c, "scheduler-state", relative(root, paths.root!) || "no-such-entry")).toBeNull();
  });
  it("gives each dataset of the table its treatment", () => {
    const by = (id: string) => c.datasets.find((d) => d.id === id)!;
    for (const id of [E, "scheduler-merges", Q, "scheduler-parameters", "scheduler-actions", F, "scheduler-reflections", L, S, W, P, N, A]) {
      expect(by(id).treatment, id).toBe("protect");
      expect(by(id).frequency).toBe("hourly");
      expect(by(id).priority).toBe("critical");
      expect(by(id).privacy).toBe("internal");
    }
    expect(by(E).snapshot).toBe("jsonl-prefix");
    expect(by("scheduler-merges").snapshot).toBe("jsonl-prefix");
    for (const id of [W, N, A]) expect(by(id).snapshot).toBe("writer-checkpoint");
    expect(by(P).unique_work).toBe("saved");
    expect(by("scheduler-events-index")).toMatchObject({ exclusion: "rebuildable", depends_on: [E] });
    expect(by("scheduler-app-token")).toMatchObject({ exclusion: "secret-reissue", privacy: "secret" });
    expect(by("scheduler-run-records").exclusion).toBe("disposable");
    expect(by("scheduler-service-log").exclusion).toBe("disposable");
    expect(by("scheduler-worktrees")).toMatchObject({ exclusion: "disposable", unique_work: "possible", measure: "top-level" });
  });
});

describe("spec 431 AC-6: the producers outside the state directory", () => {
  const c = mainCatalog();
  const by = (id: string) => c.datasets.find((d) => d.id === id)!;
  const rules = (id: string) => by(id).match.map((r) => `${r.root}:${r.path}`);
  it("maps each dataset to its paths", () => {
    expect(rules("hil-last-good")).toEqual(["hil-cache:last-good"]);
    expect(rules("hil-soak-count")).toEqual(["hil-cache:soak-count.json"]);
    expect(rules("hil-cache-transient")).toContain("hil-cache:board.lock");
    expect(rules("hil-rig-network")).toEqual(["hil-config:rig-net.json"]);
    expect(rules("hil-rig-ca")).toEqual(["hil-config:rig-ca"]);
    expect(rules("scheduler-app-key")).toEqual(["panelator-config:scheduler-app.pem"]);
    expect(rules("delivery-service-credentials")).toEqual(["panelator-config:telegram.json", "panelator-config:console.json"]);
    expect(rules("credential-store")).toEqual(["panelator-config:credentials"]);
    expect(rules("hardware-private-register")).toEqual(["hardware-register:."]);
    expect(rules("git-repository")).toEqual(["git-checkout:.git"]);
    expect(rules("git-working-tree")).toEqual(["git-checkout:."]);
  });
  it("sets the treatments", () => {
    expect(by("hil-last-good")).toMatchObject({ snapshot: "file-copy", frequency: "daily", priority: "standard", treatment: "protect" });
    expect(by("hil-rig-network")).toMatchObject({ exclusion: "secret-independent-recovery", privacy: "secret" });
    expect(by("hil-rig-ca")).toMatchObject({ exclusion: "secret-reissue" });
    expect(by("credential-store").exclusion).toBe("secret-independent-recovery");
    expect(by("hardware-private-register")).toMatchObject({ snapshot: "file-copy", frequency: "on-creation", priority: "standard", privacy: "private", owner: "maintainer" });
    expect(by("git-repository")).toMatchObject({ snapshot: "git-bundle", frequency: "daily", priority: "standard", source_of_truth: "github", unique_work: "possible" });
    expect(by("git-working-tree")).toMatchObject({ exclusion: "rebuildable", depends_on: ["git-repository"], unique_work: "possible", measure: "top-level" });
  });
  it("holds the datasets with no local root", () => {
    for (const id of ["github-hosting-metadata", "host-tool-versions", "delivery-service-definitions", "aws-sso-session", "account-recovery", "delivery-console-cloud-data", "agent-sessions"]) expect(by(id).match, id).toEqual([]);
    expect(by("github-hosting-metadata")).toMatchObject({ snapshot: "export", frequency: "daily", source_of_truth: "github" });
    expect(by("host-tool-versions")).toMatchObject({ snapshot: "export", frequency: "daily", retention: "modelled-default", priority: "standard" });
    expect(by("github-hosting-metadata")).toMatchObject({ snapshot: "export", frequency: "daily", retention: "modelled-default", priority: "standard" });
    expect(by("delivery-service-definitions")).toMatchObject({ exclusion: "rebuildable", source_of_truth: "git" });
    expect(by("aws-sso-session").exclusion).toBe("secret-reissue");
    expect(by("account-recovery").exclusion).toBe("secret-independent-recovery");
    expect(by("agent-sessions").exclusion).toBe("out-of-scope");
    expect(by("delivery-console-cloud-data").exclusion).toBe("out-of-scope");
  });
  it("holds no @ mention, address or host-like text in a sentence of a secret dataset", () => {
    for (const d of c.datasets.filter((x) => x.privacy === "secret")) expect(`${d.reason} ${d.restore ?? ""}`).not.toMatch(/@|https?:|\d{6,}/);
  });
});
