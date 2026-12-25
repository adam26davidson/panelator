import { describe, expect, it } from "vitest";
import { selectVersions } from "../src/s3-versions.ts";
import { bucketPolicy, inlinePolicy, PROTECTIONS, resolved, ROLE_RESOURCE, KEYS } from "./s3-support.ts";
import { DAY_MS, iso, simBucket } from "./s3-sim.ts";

const T0 = Date.UTC(2026, 0, 1);
const setup = (p: (typeof PROTECTIONS)[number] = "versioned", mutate?: (r: ReturnType<typeof resolved>) => void) => {
  let now = T0;
  const r = resolved(p, 30);
  mutate?.(r);
  const b = simBucket({ resolved: r, clock: () => now });
  return { b, r, set: (ms: number) => { now = ms; }, at: () => now };
};
const bytes = (s: string) => new TextEncoder().encode(s);
const text = (u: Uint8Array) => new TextDecoder().decode(u);

describe("spec 456 AC-8: the simulated bucket", () => {
  it("formats times as YYYY-MM-DDTHH:MM:SSZ", () => { expect(iso(T0 + 5000)).toBe("2026-01-01T00:00:05Z"); });

  it("makes a new version for every put, stamped with the clock, and never replaces one", () => {
    const { b, set } = setup();
    expect(b.putObject("writer", KEYS.config, bytes("a"))).toMatchObject({ outcome: "ok" });
    set(T0 + 3000);
    b.putObject("writer", KEYS.config, bytes("bb"));
    const l = b.listObjectVersions("recovery");
    expect(l.outcome === "ok" && l.versions.map((v) => [v.key, v.last_modified, v.delete_marker])).toEqual([["config", "2026-01-01T00:00:03Z", false], ["config", "2026-01-01T00:00:00Z", false]]);
    const o = b.listObjects("writer");
    expect(o).toEqual({ outcome: "ok", objects: [{ key: "config", size: 2 }] });
    const sel = selectVersions(l.outcome === "ok" ? l.versions : [], "2026-01-01T00:00:01Z");
    const got = b.getObjectVersion("recovery", "config", sel.selected[0]!.version_id);
    expect(got.outcome === "ok" && text(got.bytes)).toBe("a");
  });

  it("asks decide first: a denied call changes nothing and is logged", () => {
    const { b } = setup();
    expect(b.putObject("recovery", KEYS.data, bytes("x"))).toEqual({ outcome: "denied" });
    expect(b.putObject("writer", KEYS.lock, bytes("x"))).toEqual({ outcome: "denied" });
    expect(b.listObjectVersions("writer")).toEqual({ outcome: "denied" });
    b.putObject("writer", KEYS.data, bytes("x"));
    expect(b.deleteObject("writer", KEYS.data)).toEqual({ outcome: "denied" });
    expect(b.deleteObjectVersion("writer", KEYS.data, "v1")).toEqual({ outcome: "denied" });
    expect(b.getObjectVersion("writer", KEYS.data, "v1")).toEqual({ outcome: "denied" });
    const l = b.listObjectVersions("maintenance");
    expect(l.outcome === "ok" && l.versions).toHaveLength(1);
    expect(b.log.slice(0, 3)).toEqual([
      { role: "recovery", action: "s3:PutObject", class: "data", outcome: "denied" },
      { role: "writer", action: "s3:PutObject", class: "lock", outcome: "denied" },
      { role: "writer", action: "s3:ListBucketVersions", class: "bucket", outcome: "denied" },
    ]);
    expect(b.log.at(-1)).toEqual({ role: "maintenance", action: "s3:ListBucketVersions", class: "bucket", outcome: "ok" });
  });

  it("has an allowing policy decide, so an altered policy changes the outcome", () => {
    const { b } = setup("versioned", (r) => { inlinePolicy(r, "writer").Statement.push({ Effect: "Allow", Action: "s3:ListBucketVersions", Resource: "*" }); });
    expect(b.listObjectVersions("writer").outcome).toBe("ok");
    expect(ROLE_RESOURCE.writer).toBe("WriterRole");
    expect(bucketPolicy(resolved()).Statement.length).toBeGreaterThan(0);
  });

  it("adds a delete marker for deleteObject, when a policy lets a role do it", () => {
    const { b } = setup("versioned", (r) => {
      // The real bucket policy denies deleteObject to the roles; remove that statement in this copy.
      r.Resources.RepositoryBucketPolicy!.Properties.PolicyDocument.Statement = [];
      inlinePolicy(r, "writer").Statement.push({ Effect: "Allow", Action: "s3:DeleteObject", Resource: "*" });
    });
    b.putObject("writer", KEYS.data, bytes("x"));
    expect(b.deleteObject("writer", KEYS.data)).toMatchObject({ outcome: "ok" });
    expect(b.listObjects("writer")).toEqual({ outcome: "ok", objects: [] });
    const l = b.listObjectVersions("maintenance");
    expect(l.outcome === "ok" && l.versions.map((v) => v.delete_marker)).toEqual([true, false]);
  });

  it("removes a version for good for the maintenance role with versioned", () => {
    const { b } = setup();
    b.putObject("writer", KEYS.data, bytes("x"));
    expect(b.deleteObjectVersion("maintenance", KEYS.data, "v1")).toEqual({ outcome: "ok" });
    expect(b.deleteObjectVersion("maintenance", KEYS.data, "v1")).toEqual({ outcome: "not-found" });
    const l = b.listObjectVersions("maintenance");
    expect(l.outcome === "ok" && l.versions).toEqual([]);
  });

  for (const mode of ["locked-governance", "locked-compliance"] as const) {
    it(`retains a version until its put time plus the lock days (${mode})`, () => {
      const { b, set } = setup(mode);
      expect(b.lock).toEqual({ mode: mode === "locked-governance" ? "GOVERNANCE" : "COMPLIANCE", days: 30 });
      b.putObject("writer", KEYS.data, bytes("x"));
      set(T0 + 30 * DAY_MS - 1);
      expect(b.deleteObjectVersion("maintenance", KEYS.data, "v1")).toEqual({ outcome: "locked" });
      expect(b.log.at(-1)!.outcome).toBe("locked");
      set(T0 + 30 * DAY_MS);
      expect(b.deleteObjectVersion("maintenance", KEYS.data, "v1")).toEqual({ outcome: "ok" });
    });
  }

  it("lets s3:BypassGovernanceRetention pass governance mode but never compliance mode", () => {
    for (const mode of ["locked-governance", "locked-compliance"] as const) {
      const { b } = setup(mode, (r) => {
        r.Resources.RepositoryBucketPolicy!.Properties.PolicyDocument.Statement = [];
        inlinePolicy(r, "maintenance").Statement.push({ Effect: "Allow", Action: "s3:BypassGovernanceRetention", Resource: "*" });
      });
      b.putObject("writer", KEYS.data, bytes("x"));
      expect(b.deleteObjectVersion("maintenance", KEYS.data, "v1")).toEqual({ outcome: mode === "locked-governance" ? "ok" : "locked" });
    }
  });

  it("has no lock with versioned", () => { expect(setup().b.lock).toBeNull(); });
});
