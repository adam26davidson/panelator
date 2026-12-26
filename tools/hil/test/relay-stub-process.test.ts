import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { processRelayRig } from "../src/relay-stub.ts";

it("a stub the rig's stopAll ended answers a later SIGTERM and exited at once (spec 484 AC-3)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "panelator-test-stub-"));
  const rig = processRelayRig(join(dir, "stub.sh"));
  try {
    const exe = join(dir, "stub.sh");
    writeFileSync(exe, '#!/bin/sh\necho \'{"event":"listening"}\'\nexec sleep 300\n');
    chmodSync(exe, 0o755);
    const stub = await rig.start({ certDir: dir, host: "127.0.0.1", port: 1, downRate: 0, downSize: 0 });
    await rig.stopAll();
    expect(() => stub.signal("SIGTERM")).not.toThrow();
    expect(await stub.exited(0)).toBe(true);
  } finally {
    await rig.stopAll();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);
