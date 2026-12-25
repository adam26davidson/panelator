import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acquire, describeRestic, findCached, PIN, reportRestic, ruleFor } from "./restic-bin.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

describe("spec 449 AC-1: the helper", () => {
  it("removes and never accepts a cached file with a wrong checksum", () => {
    const dir = tempDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "restic"), "#!/bin/sh\necho not the tool\n", { mode: 0o755 });
    expect(findCached(dir, PIN.binary_sha256)).toBeNull();
    expect(existsSync(join(dir, "restic"))).toBe(false);
  });
  it("accepts a cached file whose checksum is the pinned one", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "restic"), "fake");
    expect(findCached(dir, sha("fake"))).toBe(join(dir, "restic"));
  });
  const init = (cacheDir: string, over: object) => ({
    cacheDir, platform: "linux", arch: "x64", pin: { ...PIN, asset_sha256: sha("asset"), binary_sha256: sha("binary") },
    download: async () => new TextEncoder().encode("asset"), decompress: () => new TextEncoder().encode("binary"), ...over,
  });
  it("gives one reason word for each failure and moves a good file into place", async () => {
    const dir = join(tempDir(), "c");
    expect(await acquire(init(dir, { platform: "darwin" }))).toEqual({ path: null, reason: "platform" });
    expect(await acquire(init(dir, { download: async () => { throw new Error("x"); } }))).toEqual({ path: null, reason: "download" });
    expect(await acquire(init(dir, { download: async () => new TextEncoder().encode("other") }))).toEqual({ path: null, reason: "checksum" });
    expect(await acquire(init(dir, { decompress: () => null }))).toEqual({ path: null, reason: "decompress" });
    expect(await acquire(init(dir, { decompress: () => new TextEncoder().encode("evil") }))).toEqual({ path: null, reason: "checksum" });
    expect(existsSync(join(dir, "restic"))).toBe(false);
    expect(await acquire(init(dir, {}))).toEqual({ path: join(dir, "restic"), reason: null });
  });
  reportRestic();
});

describe("spec 449 AC-1: a suite that needs the binary", () => {
  it("fails with the word on GitHub's runners and is skipped elsewhere", () => {
    const missing = { path: null, reason: "download" } as const;
    expect(ruleFor(missing, { GITHUB_ACTIONS: "true" })).toBe("fail:download");
    expect(ruleFor(missing, {})).toBe("skip");
    expect(ruleFor(missing, { GITHUB_ACTIONS: "false" })).toBe("skip");
    expect(ruleFor({ path: "/x", reason: null }, { GITHUB_ACTIONS: "true" })).toBe("run");
  });
  describeRestic("restic is the pinned version", (bin) => {
    it("is present as a file", () => { expect(existsSync(bin)).toBe(true); });
  });
});
