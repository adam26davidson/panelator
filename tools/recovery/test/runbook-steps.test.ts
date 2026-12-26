import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RUNBOOK } from "../src/runbook-steps.ts";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "runbook-steps.ts");
const ids = ["prepare-host", "recover-access", "open-repository", "restore-set", "restore-source", "layout-scheduler", "restore-evidence", "reissue-secrets", "reconcile", "release"];

function frozen(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return true;
  return Object.isFrozen(v) && Object.values(v).every(frozen);
}

describe("spec 483 AC-1: the runbook value", () => {
  it("has version 1 and the four parts", () => {
    expect(Object.keys(RUNBOOK).sort()).toEqual(["activation", "prerequisites", "stages", "version"]);
    expect(RUNBOOK.version).toBe(1);
  });
  it("is deeply frozen", () => { expect(frozen(RUNBOOK)).toBe(true); });
  it("has the ten stages in order, only release operator-only", () => {
    expect(RUNBOOK.stages.map((s) => s.id)).toEqual(ids);
    expect(RUNBOOK.stages.filter((s) => s.operator_only).map((s) => s.id)).toEqual(["release"]);
  });
  it("gives each stage its fields and steps of id and text", () => {
    const pre = new Set(RUNBOOK.prerequisites.map((p) => p.id));
    for (const s of RUNBOOK.stages) {
      expect(Object.keys(s).sort()).toEqual(["gate", "id", "needs", "operator_only", "places", "rollback", "steps", "title"]);
      for (const n of s.needs) expect(pre.has(n), n).toBe(true);
      for (const st of [...s.steps, ...s.rollback]) expect(Object.keys(st).sort()).toEqual(["id", "text"]);
      expect(s.steps.length).toBeGreaterThan(0);
    }
  });
  it("imports nothing", () => {
    const t = readFileSync(file, "utf8");
    expect(/^\s*import\b/m.test(t)).toBe(false);
    expect(/\bimport\(/.test(t)).toBe(false);
  });
});

describe("spec 483 AC-2: the texts", () => {
  const stage = (id: string) => RUNBOOK.stages.find((s) => s.id === id)!;
  const texts = (id: string): string => { const s = stage(id); return [s.title, s.gate, ...s.steps.map((x) => x.text), ...s.rollback.map((x) => x.text)].join("\n"); };
  it("types the prerequisites", () => {
    for (const p of RUNBOOK.prerequisites) {
      expect(["tool", "holding", "access", "document"]).toContain(p.kind);
      expect(p.kind === "holding").toBe(p.class !== undefined);
    }
    const all = RUNBOOK.prerequisites.map((p) => p.text.toLowerCase()).join("\n");
    for (const w of ["git", "node", "restic", "offline kit"]) expect(all).toContain(w);
    expect(RUNBOOK.prerequisites.filter((p) => p.kind === "holding").map((p) => p.class)).toEqual(["backup-repository-key", "account-access", "rig-network-settings"]);
  });
  it("backs out of every stage without touching what is earlier", () => {
    for (const s of RUNBOOK.stages) {
      const t = s.rollback.map((x) => x.text).join(" ");
      expect(t, s.id).toMatch(/^Remove /);
      expect(t, s.id).toContain("Leave the repository and every holding as they were");
      expect(t, s.id).toContain("older recovery point");
    }
  });
  it("says what restore-source needs and gives", () => {
    const t = texts("restore-source");
    expect(t).toContain("needs only stock git and the archive");
    expect(t).toContain("gives no authority over issue state, identities or permission to act");
  });
  it("says what reconcile holds and never replays", () => {
    const t = texts("reconcile");
    expect(t).toContain("With GitHub unreachable every unknown outcome stays held and the release waits");
    expect(t).toContain("No purchase, notification, merge, job, credential change or flash is replayed");
  });
  it("names no hosting service in the early stages", () => {
    for (const id of ids.slice(0, 7)) expect(texts(id).toLowerCase(), id).not.toContain("github");
  });
});

describe("spec 483 AC-18 data: the activation topics", () => {
  it("has five topics and six acts in order", () => {
    expect(RUNBOOK.activation.topics.map((t) => t.id)).toEqual(["region", "inventory", "cost", "access", "rehearsal"]);
    expect(RUNBOOK.activation.acts).toHaveLength(6);
  });
});
