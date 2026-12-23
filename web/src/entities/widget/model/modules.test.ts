import { describe, expect, it } from "vitest";
import { MODULE_TABLE, manifestFor, moduleFor } from "./modules";

describe("the module table", () => {
  it("has a row for the clock and one for the image widget, read from their manifests", () => {
    expect(MODULE_TABLE).toEqual([
      { namespace: "panelator", name: "clock", version: "0.1.0", file: "clock.wasm" },
      { namespace: "panelator", name: "image", version: "0.1.0", file: "image.wasm" },
    ]);
  });
  it("matches namespace, name and version exactly", () => {
    const ref = { namespace: "panelator", name: "clock", version: "0.1.0" };
    expect(moduleFor(MODULE_TABLE, ref)?.file).toBe("clock.wasm");
    expect(moduleFor(MODULE_TABLE, { ...ref, version: "0.2.0" })).toBeUndefined();
    expect(moduleFor(MODULE_TABLE, { ...ref, namespace: "other" })).toBeUndefined();
    expect(manifestFor(undefined, ref)).toBeUndefined();
  });
});
