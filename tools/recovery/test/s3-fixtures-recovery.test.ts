// Spec 456 AC-10, AC-11 and the second test of AC-6: recovery across object versions, what Object Lock changes, and that no
// granted action is unused. The engine is the pinned binary through the adapter; the bucket is the in-memory simulation.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadOptions } from "../src/s3-options.ts";
import { selectVersions, unexpectedVersions, type VersionEntry } from "../src/s3-versions.ts";
import { cleanTemp } from "./helpers.ts";
import { describeRestic, reportRestic } from "./restic-bin.ts";
import { attack, buildLocal, DAY, fetchAt, mirrorBoth, newSim, pointsOf, restoreVerified, type Local } from "./s3-scenario.ts";
import { decide } from "./s3-policy-eval.ts";
import { iso, type SimBucket } from "./s3-sim.ts";
import { bucketPolicy, BUCKET_ARN, inlinePolicy, PROTECTIONS, resolved, ROLE_ARN, ROLES, type Protection, type Role } from "./s3-support.ts";
import type { Resolved } from "./s3-template.ts";

afterAll(cleanTemp);
const T = 240_000;
const optionsFile = join(dirname(fileURLToPath(import.meta.url)), "..", "s3-options.yaml");

/** The maintenance role removes every version that a selection at t2 did not select; returns the outcomes. */
function removeExtras(local: Local, sim: SimBucket): { denied: number; results: string[] } {
  const listed = sim.listObjectVersions("maintenance");
  if (listed.outcome === "denied") return { denied: 1, results: ["denied"] };
  const keep = new Set(selectVersions(listed.versions, iso(local.t2)).selected.map((s) => `${s.key}@${s.version_id}`));
  const results: string[] = [];
  for (const v of listed.versions) if (!keep.has(`${v.key}@${v.version_id}`)) results.push(sim.deleteObjectVersion("maintenance", v.key, v.version_id).outcome);
  return { denied: results.filter((r) => r === "denied").length, results };
}
const without = (r: Resolved, role: Role, action: string): Resolved => {
  const c = structuredClone(r);
  const doc = inlinePolicy(c, role);
  doc.Statement = doc.Statement.filter((s: any) => s.Action !== action);
  return c;
};

reportRestic();
describeRestic("spec 456 AC-10, AC-11 and AC-6: recovery across object versions", (bin) => {
  let local: Local;
  beforeAll(() => { local = buildLocal(bin); }, T);

  it("AC-10: after a compromised writer, the repository as of t2 is recovered whole and a single old object is not a restore", () => {
    const sim = newSim(local, resolved("versioned"));
    const m = mirrorBoth(local, sim);
    expect(m.first.denied + m.second.denied).toBe(0);
    const before = sim.listObjectVersions("recovery");
    if (before.outcome !== "ok") throw new Error("setup");
    const a = attack(local, sim);
    expect(a.attempts).toBeGreaterThan(0);
    expect(a.denied).toBe(a.attempts);
    const after = sim.listObjectVersions("recovery");
    if (after.outcome !== "ok") throw new Error("setup");
    const still = new Set(after.versions.map((v) => `${v.key}@${v.version_id}`));
    for (const v of before.versions) expect(still.has(`${v.key}@${v.version_id}`), `${v.key} lost`).toBe(true);
    const keys = new Set(before.versions.map((v) => v.key)).size;
    expect(unexpectedVersions(before.versions)).toEqual({ overwritten: 0, "delete-marker": 0, "lock-present": 0, "unknown-key": 0 });
    expect(unexpectedVersions(after.versions)).toMatchObject({ overwritten: keys, "delete-marker": 0 });

    const at2 = fetchAt(local, sim, local.t2);
    expect(at2.denied).toBe(0);
    expect(at2.repo.verify({ readData: true }).outcome).toBe("ok");
    expect(pointsOf(at2.repo)).toEqual([local.pointA, local.pointB]);
    const restored = restoreVerified(local, at2, local.pointB);
    expect(restored).toEqual({ outcome: "verified", text: local.contentB });

    const at1 = fetchAt(local, sim, local.t1);
    expect(pointsOf(at1.repo)).toEqual([local.pointA]);
    expect(at1.repo.verify({ readData: true }).outcome).toBe("ok");

    const at3 = fetchAt(local, sim, local.t3);
    expect(at3.repo.points().outcome).not.toBe("ok");
    expect(at3.repo.verify({ readData: false }).outcome).not.toBe("ok");

    const dataKey = before.versions.find((v) => v.key.startsWith("data/"))!;
    const old = selectVersions(after.versions as VersionEntry[], iso(local.t2)).selected.find((s) => s.key === dataKey.key)!;
    const one = fetchAt(local, sim, local.t3, { replace: { [dataKey.key]: old.version_id } });
    expect(one.repo.verify({ readData: true }).outcome).not.toBe("ok");
  }, T);

  const observe = (p: Protection) => {
    const sim = newSim(local, resolved(p, 30));
    const m = mirrorBoth(local, sim);
    const a = attack(local, sim);
    const t3 = local.t3;
    const first = removeExtras(local, sim);
    const out: Record<string, unknown> = { mirror: m, attack: a, first };
    local.w.clock.ms = t3 + 30 * DAY - 1000;
    out.before = removeExtras(local, sim);
    local.w.clock.ms = t3 + 30 * DAY;
    out.after = removeExtras(local, sim);
    return { sim, out, first, before: out.before as ReturnType<typeof removeExtras>, after: out.after as ReturnType<typeof removeExtras>, m, a };
  };

  for (const p of PROTECTIONS) {
    it(`AC-11: ${p}`, () => {
      const o = observe(p);
      const locked = p !== "versioned";
      // The mirror removes and replaces nothing, so no variant meets a denial or a lock in it.
      expect(o.m.first.denied + o.m.second.denied).toBe(0);
      expect(o.sim.log.filter((l) => l.role === "writer" && (l.action === "s3:PutObject" || l.action === "s3:ListBucket") && l.outcome !== "ok")).toEqual([]);
      expect(o.first.results.length).toBeGreaterThan(0);
      if (!locked) {
        expect(new Set(o.first.results)).toEqual(new Set(["ok"]));
        // Nothing is left to remove at the later times, and the maintenance role can remove all that is left, history included.
        const rest = o.sim.listObjectVersions("maintenance");
        if (rest.outcome !== "ok") throw new Error("setup");
        for (const v of rest.versions) expect(o.sim.deleteObjectVersion("maintenance", v.key, v.version_id).outcome).toBe("ok");
        const none = o.sim.listObjectVersions("maintenance");
        expect(none.outcome === "ok" && none.versions).toEqual([]);
      } else {
        expect(new Set(o.first.results)).toEqual(new Set(["locked"]));
        expect(new Set(o.before.results)).toEqual(new Set(["locked"]));
        expect(new Set(o.after.results)).toEqual(new Set(["ok"]));
      }
    }, T);

    it(`AC-11: the versions of t2 are locked until 30 days after t2 (${p})`, () => {
      const sim = newSim(local, resolved(p, 30));
      mirrorBoth(local, sim);
      const l = sim.listObjectVersions("maintenance");
      if (l.outcome !== "ok") throw new Error("setup");
      const atT2 = l.versions.filter((v) => v.last_modified === iso(local.t2));
      expect(atT2.length).toBeGreaterThan(0);
      local.w.clock.ms = local.t2 + 30 * DAY - 1000;
      const early = sim.deleteObjectVersion("maintenance", atT2[0]!.key, atT2[0]!.version_id).outcome;
      expect(early).toBe(p === "versioned" ? "ok" : "locked");
      local.w.clock.ms = local.t2 + 30 * DAY;
      const late = sim.deleteObjectVersion("maintenance", atT2[1]!.key, atT2[1]!.version_id).outcome;
      expect(late).toBe("ok");
    }, T);
  }

  it("AC-11: no role is allowed the bypass; a caller that is allowed it passes governance but not compliance; the options file equals what was observed", () => {
    const opts = (loadOptions(readFileSync(optionsFile, "utf8")) as any).options.protection;
    for (const p of PROTECTIONS) {
      const r = resolved(p, 30);
      for (const role of ROLES) {
        expect(decide({ principal: ROLE_ARN[role], action: "s3:BypassGovernanceRetention", resource: `${BUCKET_ARN}/config`, secure: true, identity: inlinePolicy(r, role), bucket: bucketPolicy(r) })).not.toBe("allow");
      }
      const o = observe(p);
      // A caller whose policy allows the bypass, in a copy whose bucket policy does not deny it.
      const alt = structuredClone(r);
      alt.Resources.RepositoryBucketPolicy!.Properties.PolicyDocument.Statement = [];
      inlinePolicy(alt, "maintenance").Statement.push({ Effect: "Allow", Action: "s3:BypassGovernanceRetention", Resource: "*" });
      const sim = newSim(local, alt);
      local.w.clock.ms = local.t1;
      sim.putObject("writer", "config", Buffer.from("x"));
      local.w.clock.ms = local.t1 + DAY;
      const v = sim.listObjectVersions("maintenance");
      if (v.outcome !== "ok") throw new Error("setup");
      const bypass = sim.deleteObjectVersion("maintenance", "config", v.versions[0]!.version_id).outcome;
      const observed = {
        writer_can_remove: o.a.denied !== o.a.attempts,
        maintenance_can_remove_at_once: new Set(o.first.results).size === 1 && o.first.results[0] === "ok",
        removable_before_lock_days_by_any_role: o.first.results.includes("ok"),
        commitment_irreversible: p !== "versioned" && bypass === "locked",
      };
      expect(observed.writer_can_remove, p).toBe(false);
      expect(bypass, p).toBe(p === "locked-governance" ? "ok" : p === "locked-compliance" ? "locked" : "ok");
      const o2 = opts[p];
      for (const [k, v2] of Object.entries(observed)) expect(o2[k], `${p} ${k}`).toBe(v2);
    }
  }, T);

  it("AC-6: each allowed action of each role is used by its scenario, so removing it meets a denial", () => {
    const base = resolved("versioned");
    const run = (r: Resolved, role: Role): number => {
      const sim = newSim(local, r);
      if (role === "writer") { const m = mirrorBoth(local, sim); return m.first.denied + m.second.denied; }
      if (role === "recovery") { mirrorBoth(local, sim); return fetchAt(local, sim, local.t2).denied; }
      mirrorBoth(local, sim);
      attack(local, sim);
      return removeExtras(local, sim).denied;
    };
    const actions: Record<Role, string[]> = { writer: ["s3:PutObject", "s3:ListBucket"], recovery: ["s3:ListBucketVersions", "s3:GetObjectVersion"], maintenance: ["s3:ListBucketVersions", "s3:DeleteObjectVersion"] };
    for (const role of ROLES) {
      expect(run(base, role), `${role} unaltered`).toBe(0);
      for (const a of actions[role]) {
        const altered = without(base, role, a);
        expect(inlinePolicy(altered, role).Statement.length, `${role} ${a}`).toBe(inlinePolicy(base, role).Statement.length - 1);
        expect(run(altered, role), `${role} without ${a}`).toBeGreaterThan(0);
      }
    }
  }, T);
});
