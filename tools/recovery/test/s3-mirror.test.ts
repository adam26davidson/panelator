import { describe, expect, it } from "vitest";
import { keyClass, mirrorPlan } from "../src/s3-mirror.ts";

const h = (c: string): string => c.repeat(64);
const H = h("a");

describe("spec 456 AC-1: keyClass", () => {
  it("names each class", () => {
    expect(keyClass("config")).toBe("config");
    expect(keyClass(`keys/${H}`)).toBe("key");
    expect(keyClass(`data/aa/${H}`)).toBe("data");
    expect(keyClass(`index/${H}`)).toBe("index");
    expect(keyClass(`snapshots/${H}`)).toBe("snapshot");
    expect(keyClass(`locks/${H}`)).toBe("lock");
    expect(keyClass(`data/aa/${H}-tmp-123456`)).toBe("temporary");
    expect(keyClass(`locks/${H}-tmp-x9`)).toBe("temporary");
    expect(keyClass("config-tmp-1")).toBe("temporary");
  });
  it("refuses the near misses", () => {
    for (const k of [
      `data/bb/${H}`, `data/a/${H}`, `data/aa/${H.slice(1)}`, `keys/${H.slice(1)}`, `index/${H.toUpperCase()}`, `locks/x/${H}`,
      `data/aa/${H}-tmp-`, `data/aa/${H}-tmp-12_3`, `data/aa/${H}-tmp-1-2`, `snapshots/${H}-tmp-1/x`, "config/", "Config", `/index/${H}`, `data/aa/${h("b")}-tmp-1`, "other-tmp-1", `keys/${H}x`, "",
    ]) expect(keyClass(k), k).toBe("unknown");
  });
});

describe("spec 456 AC-1: mirrorPlan", () => {
  const e = (key: string, size = 1) => ({ key, size });
  const keys = [`snapshots/${h("2")}`, `index/${h("3")}`, `data/bb/${h("b")}`, `data/aa/${h("a")}`, `keys/${h("4")}`, "config"];
  it("orders uploads by class and then key, and skips locks and temporary files with a count", () => {
    const p = mirrorPlan([...keys.map((k) => e(k)), e(`locks/${h("5")}`), e(`data/aa/${h("a")}-tmp-1`)], []);
    expect(p.outcome).toBe("ok");
    expect(p.uploads.map((u) => u.key)).toEqual(["config", `keys/${h("4")}`, `data/aa/${h("a")}`, `data/bb/${h("b")}`, `index/${h("3")}`, `snapshots/${h("2")}`]);
    expect(p).toMatchObject({ skipped_locks: 1, skipped_temporary: 1, conflicts: 0, unknown: 0, remote_only: 0 });
  });
  it("is empty after the uploads are added to remote", () => {
    const local = keys.map((k) => e(k, 3));
    const p1 = mirrorPlan(local, []);
    const p2 = mirrorPlan(local, p1.uploads);
    expect(p2.uploads).toEqual([]);
    expect(p2.outcome).toBe("ok");
  });
  it("plans only the keys absent remotely and counts remote-only keys", () => {
    const p = mirrorPlan(keys.map((k) => e(k)), [e("config"), e("extra")]);
    expect(p.uploads).toHaveLength(5);
    expect(p.remote_only).toBe(1);
  });
  it("is a conflict on a size difference, which wins over unknown keys, and has no uploads", () => {
    const p = mirrorPlan([e("config", 2), e("weird"), e(`index/${h("3")}`)], [e("config", 1)]);
    expect(p).toMatchObject({ outcome: "conflict", conflicts: 1, unknown: 1, uploads: [] });
  });
  it("is unknown-key on an unknown local key, with no uploads", () => {
    const p = mirrorPlan([e("weird"), e("config")], []);
    expect(p).toMatchObject({ outcome: "unknown-key", unknown: 1, uploads: [] });
  });
  it("has no field for a removal or an overwrite", () => {
    expect(Object.keys(mirrorPlan([], [])).sort()).toEqual(["conflicts", "outcome", "remote_only", "skipped_locks", "skipped_temporary", "unknown", "uploads"]);
  });
});
