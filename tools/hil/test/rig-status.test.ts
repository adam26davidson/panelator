import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, expect, it, vi } from "vitest";
import { observePort } from "../src/rig-status.ts";

const deps = { env: {}, prefixes: ["usb-bridge"], list: () => ["other-device", "usb-bridge1"], exists: () => true };

describe("read-only rig context", () => {
  it("reports only a candidate, never the identity of a board or attached display", () => {
    expect(observePort(deps)).toBe("candidate");
    expect(observePort({ ...deps, list: () => ["other-device"] })).toBe("absent");
    expect(observePort({ ...deps, list: () => ["usb-bridge1", "usb-bridge2"] })).toBe("ambiguous");
  });

  it("does not infer absence from an unreadable directory or dangling link", () => {
    expect(observePort({ ...deps, list: () => { throw new Error("denied"); } })).toBe("unknown");
    expect(observePort({ ...deps, exists: () => false })).toBe("unknown");
  });

  it("respects a port override without falling back or exposing it", () => {
    const list = vi.fn(deps.list);
    const forced = { ...deps, env: { PANELATOR_HIL_PORT: "/dev/ttyUSB7" }, list };
    expect(observePort(forced)).toBe("candidate");
    expect(observePort({ ...forced, exists: () => false })).toBe("unknown");
    expect(list).not.toHaveBeenCalled();
  });

  it("records dated physical evidence separately from order status and requires a complete assembly", () => {
    const { rig, prototype } = parse(readFileSync(new URL("../../../hardware/status.yaml", import.meta.url), "utf8"));
    expect(rig.reported_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(rig.source).toBe("maintainer");
    expect(rig.connection).toBeTruthy();
    for (const attached of [rig.carrier_attached, rig.panel_attached]) expect([true, false, null]).toContain(attached);
    if (rig.connection === "usb-only") expect([rig.carrier_attached, rig.panel_attached]).toEqual([false, false]);
    expect(prototype.requirements).toMatchObject({ user_soldering: false, permitted_omissions: 0 });
  });
});
