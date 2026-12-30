import { readFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { output, pixelTokens } from "../../../../pixel-tokens";
import { usePixelTheme } from "./theme";

it("keeps the web tokens in sync with DESIGN.md", () => {
  expect(readFileSync(output, "utf8")).toEqual(pixelTokens());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("persists Loop separately from panel look", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: store.get.bind(store), setItem: store.set.bind(store) });
  localStorage.setItem("panelator.look", "raw");
  const { result, unmount } = renderHook(usePixelTheme);
  expect(result.current[0]).toBe("wave");
  act(() => result.current[1]("loop"));
  unmount();
  expect(renderHook(usePixelTheme).result.current[0]).toBe("loop");
  expect(localStorage.getItem("panelator.look")).toBe("raw");
});

it("works in memory with blocked storage", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const { result } = renderHook(usePixelTheme);
  expect(result.current[0]).toBe("wave");
  act(() => result.current[1]("loop"));
  expect(result.current[0]).toBe("loop");
});
