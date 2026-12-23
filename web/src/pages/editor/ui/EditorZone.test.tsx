import type { Environment } from "@panelator/simulator";
import { createRootRoute, createRoute, createRouter, type RouterHistory } from "@tanstack/react-router";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "@/shared/lib";
import { EditorPage } from "./EditorPage";

function createAppRouter(history: RouterHistory) {
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path: "/boards/$board", component: EditorPage });
  return createRouter({ routeTree: root.addChildren([route]), history });
}

// Spec 249 AC-6: the zone read reaches the running environment through the page. The engine is replaced by a
// recorder: the scene is "built" with the editor's environment, which the tests then ticks.
const created: { environment: Environment }[] = [];
vi.mock("@panelator/simulator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@panelator/simulator")>()),
  createScene: vi.fn((o: { environment: Environment }) => {
    created.push({ environment: o.environment });
    return { frame: new Uint8Array(0) };
  }),
  runLive: vi.fn(() => ({ stop: () => undefined })),
}));
vi.mock("@/entities/widget", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/widget")>()),
  loadFonts: vi.fn(async (_modules: unknown) => ({})),
  loadRow: vi.fn(async () => ({})),
}));

vi.setConfig({ testTimeout: 30_000 });

const JUL = Date.parse("2026-07-15T12:00:00Z");
const PANEL = { width: 128, height: 64 };
const BOARD = {
  id: "b1",
  name: "kitchen",
  panel: PANEL,
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: null,
};
const SCREEN = {
  id: "s1",
  board_id: "b1",
  name: "Alpha",
  revision: 1,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T08:00:00Z",
  config: {
    panel: PANEL,
    placements: [
      {
        id: "c1",
        widget: { namespace: "panelator", name: "clock", version: "0.1.0" },
        x: 0,
        y: 0,
        width: 64,
        height: 32,
        z: 0,
        config: {},
      },
    ],
  },
};
const MANIFEST = {
  namespace: "panelator",
  name: "clock",
  version: "0.1.0",
  size: {
    min: { width: 25, height: 8 },
    default: { width: 64, height: 32 },
    max: { width: 128, height: 32 },
    resizable: true,
  },
  config_schema: { type: "object", properties: {} },
};
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const fail = () => new Response(JSON.stringify({ error: "unavailable", message: "later" }), { status: 503 });

function serve(zone: string, list: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      const routes: Record<string, () => Response> = {
        "/api/v0/account": () =>
          ok({ id: "a1", email: "a@example.com", created_at: "2026-12-02T10:00:00Z", logins: ["email"] }),
        "/api/v0/boards/b1": () => ok(BOARD),
        "/api/v0/boards/b1/screens": () => ok({ screens: [{ ...SCREEN, config: undefined, applied: false }] }),
        "/api/v0/boards/b1/screens/s1": () => ok(SCREEN),
        "/api/v0/widgets": () => ok({ widgets: [MANIFEST] }),
        "/api/v0/boards/b1/timezone": () => ok({ timezone: zone }),
        "/api/v0/timezones": list,
      };
      return routes[path]?.() ?? new Response("{}", { status: 404 });
    }),
  );
}
const line = () => document.querySelector("[data-zone-line]")?.textContent;
const tick = () => {
  const last = created[created.length - 1] as { environment: Environment };
  const t = last.environment.time(1);
  return { unixMs: Number(t.unixMs), offsetS: t.offsetS };
};

beforeEach(() => {
  created.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(JUL);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the editor's environment through the page (spec 249 AC-6)", () => {
  it("takes a zone set in the cache on the next tick, without rebuilding the scene", async () => {
    serve("Europe/Berlin", fail);
    const { queryClient } = await renderApp(createAppRouter, "/boards/b1");
    await waitFor(() => expect(created.length).toBe(1), { timeout: 5000 });
    expect(line()).toBe("Board timezone: Europe/Berlin");
    expect(tick()).toEqual({ unixMs: JUL, offsetS: 7200 });
    act(() => queryClient.setQueryData(["timezone", "b1"], { timezone: "Asia/Tokyo" }));
    await waitFor(() => expect(line()).toBe("Board timezone: Asia/Tokyo"));
    expect(tick().offsetS).toBe(32400);
    await new Promise((r) => setTimeout(r, 300));
    expect(created.length).toBe(1);
  });
  it("uses the zone list's offset for a name the browser lacks", async () => {
    serve("Nowhere/Atlantis", () => ok({ zones: [{ name: "Nowhere/Atlantis", utc_offset_s: 12345 }] }));
    await renderApp(createAppRouter, "/boards/b1");
    await waitFor(() => expect(created.length).toBe(1), { timeout: 5000 });
    expect(line()).toBe("Board timezone: Nowhere/Atlantis");
    expect(tick().offsetS).toBe(12345);
  });
  it("shows the zone as UTC when the zone list read fails", async () => {
    serve("Nowhere/Atlantis", fail);
    await renderApp(createAppRouter, "/boards/b1");
    await waitFor(() => expect(created.length).toBe(1), { timeout: 5000 });
    expect(line()).toContain("Nowhere/Atlantis is not known");
    expect(tick().offsetS).toBe(0);
  });
});
