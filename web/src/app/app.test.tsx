import { createRoute } from "@tanstack/react-router";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "@/shared/lib";
import { createAppRouter, createAppRouterWith } from "./router";

// The whole suite runs these under load, with a cold module graph: allow for it.
vi.setConfig({ testTimeout: 30_000 });

const SECRET = "secret-message-from-the-route";

function failingRoutes(kind: "component" | "loader") {
  return (root: Parameters<Parameters<typeof createAppRouterWith>[1]>[0]) => [
    createRoute({
      getParentRoute: () => root,
      path: "/boom",
      loader: () => {
        if (kind === "loader") throw new Error(SECRET);
      },
      component: () => {
        if (kind === "component") throw new Error(SECRET);
        return <p>unreachable</p>;
      },
    }),
  ];
}

afterEach(() => vi.restoreAllMocks());

describe("Home", () => {
  it("shows the frame and the product statement at /", async () => {
    await renderApp(createAppRouter, "/");
    const banner = await screen.findByRole("banner");
    expect(within(banner).getByRole("link", { name: "panelator" }).getAttribute("href")).toBe("/");
    const main = screen.getByRole("main");
    expect(within(main).getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(within(main).getByRole("heading", { level: 1 }).textContent).toBe("An LED dashboard you configure yourself");
    expect(within(main).getByText("Open-source LED dashboard")).toBeTruthy();
    expect(
      within(main)
        .getAllByRole("term")
        .map((t) => t.textContent),
    ).toEqual(["The panel", "The web app", "Open source"]);
    expect(within(main).getByText("Under construction.")).toBeTruthy();
    expect(within(main).getByText(/The editor is here: lay out a board's screen/)).toBeTruthy();
    expect(
      within(main).getByText(/Board control \(brightness, sleep, switching screens\) is not in this app yet/),
    ).toBeTruthy();
    expect(within(main).getByText(/The simulator page runs the runtime spike's three widgets/)).toBeTruthy();
    expect(
      within(main)
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual([
      ["Edit a board's screen", "/boards"],
      ["Open the simulator", "/simulator"],
    ]);
    expect(within(main).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    await waitFor(() => expect(document.title).toBe("panelator"));
  });

  it("leaves focus alone on a first load", async () => {
    await renderApp(createAppRouter, "/");
    await screen.findByRole("banner");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("Not found", () => {
  it("shows the page inside the frame at an unknown address", async () => {
    const { router } = await renderApp(createAppRouter, "/no/such/place");
    const h1 = await screen.findByRole("heading", { level: 1, name: "Page not found" });
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(within(screen.getByRole("main")).getByText(/This address leads nowhere/)).toBeTruthy();
    expect(router.state.location.pathname).toBe("/no/such/place");
    expect(h1).toBeTruthy();
    await waitFor(() => expect(document.title).toBe("Page not found · panelator"));
  });

  it("leads back to Home by the router, moving focus to the heading", async () => {
    await renderApp(createAppRouter, "/no/such/place");
    await userEvent.click(await screen.findByRole("link", { name: "Go to the home page" }));
    const h1 = await screen.findByRole("heading", { level: 1, name: "An LED dashboard you configure yourself" });
    await waitFor(() => expect(document.activeElement).toBe(h1));
    expect(document.title).toBe("panelator");
  });
});

describe("Error", () => {
  for (const kind of ["component", "loader"] as const) {
    it(`replaces a route whose ${kind} throws, inside the frame, without its message`, async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { container } = await renderApp((h) => createAppRouterWith(h, failingRoutes(kind)), "/boom");
      await screen.findByRole("heading", { level: 1, name: "Something went wrong" });
      expect(screen.getByRole("banner")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Go to the home page" })).toBeTruthy();
      expect(container.textContent).not.toContain(SECRET);
      expect(container.textContent).not.toMatch(/\bat \w+.*\.tsx?/);
      expect(log.mock.calls.flat().some((a) => a instanceof Error && a.message === SECRET)).toBe(true);
      await waitFor(() => expect(document.title).toBe("Something went wrong · panelator"));
    });
  }

  it("reloads the page by the button", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    await renderApp((h) => createAppRouterWith(h, failingRoutes("component")), "/boom");
    await userEvent.click(await screen.findByRole("button", { name: "Reload the page" }));
    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("moves focus to the heading when it replaces a route after a navigation, and the link home clears it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { router } = await renderApp((h) => createAppRouterWith(h, failingRoutes("component")), "/");
    await screen.findByRole("heading", { level: 1, name: "An LED dashboard you configure yourself" });
    router.history.push("/boom");
    const h1 = await screen.findByRole("heading", { level: 1, name: "Something went wrong" });
    await waitFor(() => expect(document.activeElement).toBe(h1));
    await userEvent.click(screen.getByRole("link", { name: "Go to the home page" }));
    await screen.findByRole("heading", { level: 1, name: "An LED dashboard you configure yourself" });
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });
});

// The boards page and the editor (spec 230 AC-5, AC-6, AC-19), against a mocked `fetch`.
const BOARD = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: null as null | { applied_at: string; screen_id: string | null },
};
const CLOCK_REF = { namespace: "panelator", name: "clock", version: "0.1.0" };
const MANIFEST = {
  ...CLOCK_REF,
  size: {
    min: { width: 25, height: 8 },
    default: { width: 64, height: 32 },
    max: { width: 128, height: 32 },
    resizable: true,
  },
  config_schema: { type: "object", properties: { show_date: { type: "boolean", default: true } } },
};
const screenOf = (id: string, name: string) => ({
  id,
  board_id: "b1",
  name,
  revision: 1,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T08:00:00Z",
  config: { panel: { width: 128, height: 64 }, placements: [] },
});

type Handler = (body: unknown) => Response;
const json =
  (status: number, body: unknown): Handler =>
  () =>
    new Response(JSON.stringify(body), { status });
let requests: { method: string; path: string; body?: unknown }[];
let accountReads = 0;
const ACCOUNT = {
  id: "a1",
  email: "ada@example.com",
  created_at: "2026-12-02T10:00:00Z",
  logins: ["email"],
};
const SIGNED_IN: Record<string, Handler> = { "GET /api/v0/account": json(200, ACCOUNT) };

/** Serves `routes` with the account signed in (spec 241 AC-2) unless a route says otherwise; account reads are counted, not listed. */
function serve(routes: Record<string, Handler>) {
  requests = [];
  accountReads = 0;
  routes = { ...SIGNED_IN, ...routes };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      if (method === "GET" && path === "/api/v0/account") accountReads += 1;
      else requests.push({ method, path, ...(body === undefined ? {} : { body }) });
      const handler = routes[`${method} ${path}`];
      return handler
        ? handler(body)
        : new Response(JSON.stringify({ error: "not_found", message: "no" }), { status: 404 });
    }),
  );
}
const editorRoutes = (board = BOARD, screens = [screenOf("s1", "Alpha"), screenOf("s2", "Beta")]) => ({
  "GET /api/v0/boards/b1": json(200, board),
  "GET /api/v0/boards/b1/screens": json(200, {
    screens: screens.map(({ config: _c, board_id: _b, created_at: _ca, ...s }) => ({ ...s, applied: false })),
  }),
  "GET /api/v0/widgets": json(200, { widgets: [MANIFEST] }),
  ...Object.fromEntries(screens.map((s) => [`GET /api/v0/boards/b1/screens/${s.id}`, json(200, s)])),
});

describe("the boards page (AC-5)", () => {
  it("lists each board with its panel, connection and applied time, and links to its editor", async () => {
    serve({
      "GET /api/v0/boards": json(200, {
        boards: [BOARD, { ...BOARD, id: "b2", name: "hall", panel: { width: 64, height: 32 }, connected: false }],
      }),
    });
    await renderApp(createAppRouter, "/boards");
    const link = await screen.findByRole("link", { name: "kitchen" });
    expect(link.getAttribute("href")).toBe("/boards/b1");
    expect(screen.getByText("128 × 64 LEDs")).toBeTruthy();
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.getAllByText("Nothing applied")).toHaveLength(2);
    expect(screen.getByText("2 boards")).toBeTruthy();
  });
  it("shows empty, and failed with a control that loads again", async () => {
    serve({ "GET /api/v0/boards": json(200, { boards: [] }) });
    const { unmount } = await renderApp(createAppRouter, "/boards");
    expect(await screen.findByText("No boards in this account yet")).toBeTruthy();
    unmount();
    serve({ "GET /api/v0/boards": () => new Response("<html>", { status: 502, statusText: "Bad Gateway" }) });
    await renderApp(createAppRouter, "/boards");
    expect(await screen.findByText("The boards could not be loaded")).toBeTruthy();
    expect(screen.getByText(/unreachable: 502/)).toBeTruthy();
    serve({ "GET /api/v0/boards": json(200, { boards: [BOARD] }) });
    await userEvent.click(screen.getByRole("button", { name: "Load again" }));
    expect(await screen.findByRole("link", { name: "kitchen" })).toBeTruthy();
  });
});

describe("which screen the editor edits (AC-6)", () => {
  it("edits the screen named by the search parameter", async () => {
    serve(editorRoutes());
    await renderApp(createAppRouter, "/boards/b1?screen=s2");
    expect(await screen.findByRole("heading", { level: 1, name: "Beta" })).toBeTruthy();
  });
  it("else the applied screen, else the first by name", async () => {
    serve(editorRoutes({ ...BOARD, applied: { applied_at: "2026-12-12T09:00:00Z", screen_id: "s2" } }));
    const first = await renderApp(createAppRouter, "/boards/b1");
    expect(await screen.findByRole("heading", { level: 1, name: "Beta" })).toBeTruthy();
    first.unmount();
    serve(editorRoutes());
    await renderApp(createAppRouter, "/boards/b1");
    expect(await screen.findByRole("heading", { level: 1, name: "Alpha" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Screen" })).toBeTruthy();
  });
  it("starts a draft named Screen 1 for a board with no screens", async () => {
    serve(editorRoutes(BOARD, []));
    await renderApp(createAppRouter, "/boards/b1");
    expect(await screen.findByRole("heading", { level: 1, name: "Screen 1" })).toBeTruthy();
    expect(screen.getByText("new, not saved yet")).toBeTruthy();
    expect(screen.getByText("This screen is empty.")).toBeTruthy();
  });
  it("says not found for an unknown board, with a link to the boards", async () => {
    serve({});
    await renderApp(createAppRouter, "/boards/zzz");
    expect(await screen.findByText("There is no such board or screen")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All boards" }).getAttribute("href")).toBe("/boards");
  });
});

describe("nothing else changes the board (AC-19)", () => {
  it("sends no apply request for edits, saves, switching the view or the screen, or leaving", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    serve({
      ...editorRoutes({ ...BOARD, applied: { applied_at: "2026-12-12T09:00:00Z", screen_id: "s1" } }),
      "GET /api/v0/boards/b1/applied": json(200, {
        ...screenOf("s1", "Alpha"),
        applied_at: "2026-12-12T09:00:00Z",
        screen_id: "s1",
      }),
      "PUT /api/v0/boards/b1/screens/s2": json(200, screenOf("s2", "Beta")),
      "GET /api/v0/boards": json(200, { boards: [BOARD] }),
    });
    await renderApp(createAppRouter, "/boards/b1");
    await userEvent.click(await screen.findByRole("button", { name: "+ Add widget" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add clock 0.1.0" }));
    const panel = await screen.findByRole("application");
    panel.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByText("Unsaved changes")).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Raw pixels" }));
    expect(screen.getByRole("radio", { name: "Raw pixels" }).getAttribute("aria-checked")).toBe("true");
    const appliedRadio = await screen.findByRole("radio", { name: "Applied" });
    await waitFor(() => expect((appliedRadio as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(appliedRadio);
    await waitFor(() => expect(appliedRadio.getAttribute("aria-checked")).toBe("true"));
    expect(screen.queryByRole("application")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Draft" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Draft" }).getAttribute("aria-checked")).toBe("true"));
    expect(await screen.findByRole("application")).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Screen" }), "s2");
    await screen.findByRole("heading", { level: 1, name: "Beta" });
    expect((screen.getByRole("combobox", { name: "Screen" }) as HTMLSelectElement).value).toBe("s2");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Screen" }), "s1");
    await screen.findByRole("heading", { level: 1, name: "Alpha" });
    expect((screen.getByRole("combobox", { name: "Screen" }) as HTMLSelectElement).value).toBe("s1");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Screen" }), "s2");
    await screen.findByRole("heading", { level: 1, name: "Beta" });
    await userEvent.click(await screen.findByRole("button", { name: "+ Add widget" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add clock 0.1.0" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requests.some((r) => r.method === "PUT")).toBe(true));
    await userEvent.click(await screen.findByRole("link", { name: /kitchen, all boards/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Boards" })).toBeTruthy();
    expect(requests.filter((r) => r.path.endsWith("/apply"))).toEqual([]);
    expect(requests.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`)).toEqual([
      "PUT /api/v0/boards/b1/screens/s2",
    ]);
  });
});
