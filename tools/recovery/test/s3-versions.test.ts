import { describe, expect, it } from "vitest";
import { selectVersions, unexpectedVersions, type VersionEntry } from "../src/s3-versions.ts";

const h = (c: string): string => c.repeat(64);
const v = (key: string, id: string, t: string, dm = false): VersionEntry => ({ key, version_id: id, last_modified: `2026-01-01T00:00:${t}Z`, delete_marker: dm });
const data = `data/aa/${h("a")}`, idx = `index/${h("b")}`, snap = `snapshots/${h("c")}`, lock = `locks/${h("d")}`;
const listing: VersionEntry[] = [
  v("config", "c2", "30"), v("config", "c1", "10"),
  v(data, "d1", "10"),
  v(idx, "m2", "30", true), v(idx, "i1", "10"),
  v(snap, "s2", "20"), v(snap, "s1", "20"),
  v(lock, "l1", "10"),
  v("weird", "w1", "10"),
  v(`${data}-tmp-1`, "t1", "10"),
];

describe("spec 456 AC-2: selectVersions", () => {
  it("selects before the changes", () => {
    const s = selectVersions(listing, "2026-01-01T00:00:05Z");
    expect(s).toEqual({ selected: [], skipped_locks: 1, dropped: 0, unknown: 2 });
  });
  it("selects between the changes, in listing order for one second, in upload order", () => {
    const s = selectVersions(listing, "2026-01-01T00:00:20Z");
    expect(s.selected).toEqual([{ key: "config", version_id: "c1" }, { key: data, version_id: "d1" }, { key: idx, version_id: "i1" }, { key: snap, version_id: "s2" }]);
    expect(s).toMatchObject({ skipped_locks: 1, dropped: 0, unknown: 2 });
  });
  it("drops a key whose newest version at the time is a delete marker", () => {
    const s = selectVersions(listing, "2026-01-01T00:00:40Z");
    expect(s.selected.map((x) => x.version_id)).toEqual(["c2", "d1", "s2"]);
    expect(s.dropped).toBe(1);
  });
});

describe("spec 456 AC-2: unexpectedVersions", () => {
  it("counts each code and holds no key", () => {
    const r = unexpectedVersions(listing);
    expect(r).toEqual({ overwritten: 2, "delete-marker": 1, "lock-present": 1, "unknown-key": 2 });
    expect(JSON.stringify(r)).not.toContain("config");
  });
  it("is all zero for a listing that only adds", () => {
    expect(unexpectedVersions([v("config", "a", "10"), v(data, "b", "10")])).toEqual({ overwritten: 0, "delete-marker": 0, "lock-present": 0, "unknown-key": 0 });
  });
});
