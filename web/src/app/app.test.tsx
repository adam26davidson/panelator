import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRoute, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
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
const SIGNED_IN: Record<string, Handler> = {
  "GET /api/v0/account": json(200, ACCOUNT),
  // Spec 248 AC-1: the two reads of the settings page's `Timezone` section.
  "GET /api/v0/boards/b1/timezone": json(200, { timezone: "Europe/Berlin" }),
  "GET /api/v0/timezones": json(200, {
    zones: [
      { name: "America/New_York", utc_offset_s: -18000 },
      { name: "Europe/Berlin", utc_offset_s: 3600 },
      { name: "UTC", utc_offset_s: 0 },
    ],
  }),
};

/** Serves `routes` with the account signed in (spec 241 AC-2) unless a route says otherwise; account reads are counted, not listed, and the reports reads are neither. */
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
      // The reports reads of the boards page and the editor (spec 382) are no part of what these tests list either.
      else if (method === "GET" && /^\/api\/v0\/boards\/[^/]+\/reports$/.test(path)) undefined;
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
  "GET /api/v0/boards/b1/timezone": json(200, { timezone: "UTC" }),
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

describe("the boards page and the widgets a board stopped (spec 382 AC-14)", () => {
  const error = (placement: string) => ({ error: "trap", placement, detail: "", reported_at: "2026-12-13T08:00:00Z" });
  const reports = (n: number) => json(200, { errors: Array.from({ length: n }, (_, i) => error(`p${i}`)), logs: [] });
  const two = {
    "GET /api/v0/boards": json(200, {
      boards: [BOARD, { ...BOARD, id: "b2", name: "hall", connected: false }],
    }),
  };
  it("says how many widgets a board stopped, for one and for three, offline or not, with the link as it was", async () => {
    serve({ ...two, "GET /api/v0/boards/b1/reports": reports(1), "GET /api/v0/boards/b2/reports": reports(3) });
    await renderApp(createAppRouter, "/boards");
    expect(await screen.findByText("Stopped 1 widget")).toBeTruthy();
    expect(await screen.findByText("Stopped 3 widgets")).toBeTruthy();
    expect(screen.getByRole("link", { name: "kitchen" }).getAttribute("href")).toBe("/boards/b1");
    expect(screen.getByRole("link", { name: "hall" }).getAttribute("href")).toBe("/boards/b2");
  });
  it("leaves the entry as it was for none, and for a read that failed, and does not fail the list", async () => {
    serve({ ...two, "GET /api/v0/boards/b1/reports": reports(0) });
    await renderApp(createAppRouter, "/boards");
    expect(await screen.findByText("2 boards")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/^Stopped/)).toBeNull());
    expect(screen.queryByText("The boards could not be loaded")).toBeNull();
    expect(screen.queryByText(/Could not check for changes/)).toBeNull();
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

describe("the board's timezone read (spec 249 AC-2)", () => {
  const never: Handler = () => new Promise<Response>(() => undefined) as unknown as Response;
  it("does not hold the editor while the read is pending, and edits and saves", async () => {
    serve({
      ...editorRoutes(),
      "GET /api/v0/boards/b1/timezone": never,
      "PUT /api/v0/boards/b1/screens/s1": json(200, screenOf("s1", "Alpha")),
    });
    await renderApp(createAppRouter, "/boards/b1");
    expect(await screen.findByRole("heading", { level: 1, name: "Alpha" })).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: "+ Add widget" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add clock 0.1.0" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requests.some((r) => r.method === "PUT")).toBe(true));
    expect(document.querySelector("[data-zone-line]")).toBeNull();
  });
  it("shows no failed region when the read fails, and says the browser's zone is used", async () => {
    serve({
      ...editorRoutes(),
      "GET /api/v0/boards/b1/timezone": json(503, { error: "unavailable", message: "later" }),
    });
    await renderApp(createAppRouter, "/boards/b1");
    expect(await screen.findByRole("heading", { level: 1, name: "Alpha" })).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-zone-line]")?.textContent).toContain("could not be read"));
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
    expect(screen.queryByText("There is no such board or screen")).toBeNull();
  });
  it("names the board's zone and does not read the zone list while the browser knows it", async () => {
    serve({ ...editorRoutes(), "GET /api/v0/boards/b1/timezone": json(200, { timezone: "Europe/Berlin" }) });
    await renderApp(createAppRouter, "/boards/b1");
    await waitFor(() =>
      expect(document.querySelector("[data-zone-line]")?.textContent).toBe("Board timezone: Europe/Berlin"),
    );
    expect(requests.some((r) => r.path === "/api/v0/timezones")).toBe(false);
  });
  it("reads the zone list for a name the browser lacks and says so when the list lacks it too", async () => {
    serve({
      ...editorRoutes(),
      "GET /api/v0/boards/b1/timezone": json(200, { timezone: "Nowhere/Atlantis" }),
      "GET /api/v0/timezones": json(200, { zones: [{ name: "UTC", utc_offset_s: 0 }] }),
    });
    await renderApp(createAppRouter, "/boards/b1");
    await waitFor(() =>
      expect(document.querySelector("[data-zone-line]")?.textContent).toContain("Nowhere/Atlantis is not known"),
    );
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

// Spec 241: the session, login, claiming, board settings and the account, against the same mocked `fetch`.
const UNAUTH = json(401, { error: "unauthenticated", message: "Sign in first." });
const DOWN = () => new Response("<html>", { status: 502, statusText: "Bad Gateway" });
const BOARDS = { "GET /api/v0/boards": json(200, { boards: [BOARD] }) };
const PROBLEM = (pointer: string, message: string) =>
  json(422, { error: "invalid", message: "bad", problems: [{ pointer, message }] });

describe("guarded pages (spec 241 AC-2)", () => {
  const PAGES: [string, string][] = [
    ["/boards", "Boards"],
    ["/boards/claim", "Claim a board"],
    ["/boards/b1/settings", "kitchen"],
    ["/account", "Your account"],
  ];
  it.each([...PAGES, ["/boards/b1", "Screen 1"] as [string, string]])(
    "%s: signed out goes to /login and sends no other call",
    async (path) => {
      serve({
        "GET /api/v0/account": UNAUTH,
        ...BOARDS,
        ...editorRoutes(),
        "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }),
      });
      const { router } = await renderApp(createAppRouter, path);
      await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
      expect(requests.filter((r) => r.path !== "/api/v0/auth/methods")).toEqual([]);
      expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeTruthy();
    },
  );
  const FAILED: [string, string, string][] = [
    ["/boards", "This page could not be loaded", "Boards"],
    ["/boards/claim", "This page could not be loaded", "Claim a board"],
    ["/boards/b1/settings", "This board could not be loaded", "Board settings"],
    ["/account", "The account could not be loaded", "Your account"],
    ["/boards/b1", "This page could not be loaded", "Editor"],
  ];
  it.each(FAILED)(
    "%s: a failed account read shows the page's failed state, and Load again reads it again",
    async (path, what, heading) => {
      serve({ "GET /api/v0/account": DOWN, ...BOARDS, ...editorRoutes() });
      await renderApp(createAppRouter, path);
      expect(await screen.findByText(what)).toBeTruthy();
      expect(screen.getByRole("heading", { level: 1, name: heading })).toBeTruthy();
      expect(requests).toEqual([]);
      const before = accountReads;
      await userEvent.click(screen.getByRole("button", { name: "Load again" }));
      await waitFor(() => expect(accountReads).toBeGreaterThan(before));
    },
  );
  it.each(PAGES)("%s: a session loads the page", async (path, heading) => {
    serve({ ...BOARDS, ...editorRoutes() });
    await renderApp(createAppRouter, path);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
  });
  it("sends /login with a session to /boards", async () => {
    serve({ ...BOARDS, "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }) });
    const { router } = await renderApp(createAppRouter, "/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/boards"));
  });
});

describe("the band's account control (AC-3)", () => {
  it("shows Boards, the address and the menu with a session", async () => {
    serve({ ...BOARDS });
    await renderApp(createAppRouter, "/");
    const nav = await screen.findByRole("navigation", { name: "Account" });
    expect(within(nav).getByRole("link", { name: "Boards" }).getAttribute("href")).toBe("/boards");
    const address = within(nav).getByRole("link", { name: "ada@example.com" });
    expect(address.getAttribute("href")).toBe("/account");
    expect(address.getAttribute("title")).toBe("ada@example.com");
    const menu = within(nav).getByRole("button", { name: "Menu, signed in as ada@example.com" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("href")).toBe("/account");
    await userEvent.keyboard("{Escape}");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menu);
  });
  it("shows Sign in when signed out, and nothing while pending or failed", async () => {
    serve({ "GET /api/v0/account": UNAUTH });
    const out = await renderApp(createAppRouter, "/");
    expect((await screen.findByRole("link", { name: "Sign in" })).getAttribute("href")).toBe("/login");
    out.unmount();
    serve({ "GET /api/v0/account": DOWN });
    await renderApp(createAppRouter, "/");
    await waitFor(() => expect(accountReads).toBeGreaterThan(0));
    await screen.findByRole("banner");
    expect(screen.queryByRole("navigation", { name: "Account" })).toBeNull();
  });
});

describe("login (AC-5)", () => {
  const METHODS = (google: boolean, github: boolean) => ({
    "GET /api/v0/account": UNAUTH,
    "GET /api/v0/auth/methods": json(200, { email: true, google, github }),
  });
  it("shows GitHub but not Google or the divider when only GitHub is on", async () => {
    serve(METHODS(false, true));
    const first = await renderApp(createAppRouter, "/login");
    const link = await screen.findByRole("link", { name: "Continue with GitHub" });
    expect(link.getAttribute("href")).toBe("/api/v0/auth/github/start");
    expect(screen.queryByRole("link", { name: "Continue with Google" })).toBeNull();
    first.unmount();
    serve(METHODS(false, false));
    await renderApp(createAppRouter, "/login");
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Email me a sign-in link" }).length).toBeGreaterThan(0),
    );
    expect(screen.queryByText("or")).toBeNull();
  });
  it("shows the email form and the failure when the methods read fails", async () => {
    serve({ "GET /api/v0/account": UNAUTH, "GET /api/v0/auth/methods": DOWN });
    await renderApp(createAppRouter, "/login");
    expect(await screen.findByText("Only the email link is available")).toBeTruthy();
    expect(screen.getByLabelText("Email address")).toBeTruthy();
  });
  it.each([
    ["state", "The sign-in took too long"],
    ["denied", "The sign-in was cancelled"],
    ["provider", "The provider could not be reached"],
    ["no_verified_email", "The provider gave no verified email address"],
    ["whatever", "The sign-in failed"],
  ])("explains the error %s", async (error, title) => {
    serve(METHODS(true, true));
    await renderApp(createAppRouter, `/login?error=${error}`);
    expect((await screen.findByText(title)).closest("[role=alert]")).toBeTruthy();
  });
  it.each([
    ["signed-out", "You are signed out."],
    ["deleted", "Your account was deleted."],
    ["expired", "Your session ended. Sign in again."],
  ])("says the notice %s", async (notice, title) => {
    serve(METHODS(true, true));
    await renderApp(createAppRouter, `/login?notice=${notice}`);
    expect((await screen.findByText(title)).closest("[role=status]")).toBeTruthy();
  });
  it("checks the address, sends it trimmed, and shows sent with Send again and Use another address", async () => {
    serve({ ...METHODS(false, false), "POST /api/v0/auth/email": json(202, {}) });
    await renderApp(createAppRouter, "/login");
    const field = await screen.findByLabelText("Email address");
    const send = screen.getByRole("button", { name: "Email me a sign-in link" });
    await userEvent.type(field, "ada.example.com");
    await userEvent.click(send);
    expect(await screen.findByText(/with an @ and a part on each side/)).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(requests.some((r) => r.path === "/api/v0/auth/email")).toBe(false);
    await userEvent.clear(field);
    await userEvent.type(field, "  ada@example.com ");
    await userEvent.click(send);
    expect(await screen.findByText("Check your email")).toBeTruthy();
    expect(requests.filter((r) => r.path === "/api/v0/auth/email")).toEqual([
      { method: "POST", path: "/api/v0/auth/email", body: { email: "ada@example.com" } },
    ]);
    expect(screen.getByText(/The link is in the backend's log/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(requests.filter((r) => r.path === "/api/v0/auth/email")).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: "Use another address" }));
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("ada@example.com");
    expect(document.activeElement).toBe(screen.getByLabelText("Email address"));
  });
  it.each([
    ["invalid", PROBLEM("/email", "Not an address."), "Not an address.", "field"],
    [
      "too_many_requests",
      json(429, { error: "too_many_requests", message: "x" }),
      "Too many sign-in links for this address",
      "banner",
    ],
    ["unavailable", json(503, { error: "unavailable", message: "x" }), "The email could not be sent", "banner"],
    ["unreachable", DOWN, "Backend unreachable", "banner"],
  ])("shows %s and keeps the address", async (_name, handler, text) => {
    serve({ ...METHODS(false, false), "POST /api/v0/auth/email": handler });
    await renderApp(createAppRouter, "/login");
    await userEvent.type(await screen.findByLabelText("Email address"), "ada@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("ada@example.com");
  });
});

describe("the mailed link (AC-7)", () => {
  async function open(verify: Handler, hash = "#token=t0k3n") {
    // The account answers 401 until the link is verified, then 200, as the backend does with its cookie.
    let verified = false;
    serve({
      "GET /api/v0/account": (b) => (verified ? json(200, ACCOUNT)(b) : UNAUTH(b)),
      "POST /api/v0/auth/email/verify": (b) => {
        const answer = verify(b);
        verified = answer.status === 200;
        return answer;
      },
      ...BOARDS,
    });
    window.history.replaceState(null, "", `/login/email${hash}`);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/login/email"] }));
    await router.load();
    const hashAtCall: string[] = [];
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      if (path === "/api/v0/auth/email/verify") hashAtCall.push(window.location.hash);
      return inner(path, init);
    });
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </StrictMode>,
    );
    return { router, queryClient, hashAtCall };
  }
  const verifyCalls = () => requests.filter((r) => r.path === "/api/v0/auth/email/verify");

  it("sends one verify call under StrictMode with the fragment already gone, and lands on /boards", async () => {
    const { router, queryClient, hashAtCall } = await open(json(200, ACCOUNT));
    await waitFor(() => expect(router.state.location.pathname).toBe("/boards"));
    expect(verifyCalls()).toEqual([{ method: "POST", path: "/api/v0/auth/email/verify", body: { token: "t0k3n" } }]);
    expect(hashAtCall).toEqual([""]);
    expect(window.location.hash).toBe("");
    expect(queryClient.getQueryData(["account"])).toEqual(ACCOUNT);
  });
  it.each(["invalid_token", "expired"])("says the link expired for %s", async (code) => {
    await open(json(401, { error: code, message: "x" }));
    expect(await screen.findByText("This link has expired or was already used")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ask for a new link" }).getAttribute("href")).toBe("/login");
  });
  it("says expired without a call when there is no token", async () => {
    await open(json(200, ACCOUNT), "");
    expect(await screen.findByText("This link has expired or was already used")).toBeTruthy();
    expect(verifyCalls()).toEqual([]);
  });
  it("fails with Try again, which sends the same token", async () => {
    await open(DOWN);
    expect(await screen.findByText("The sign-in could not be finished")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(verifyCalls()).toHaveLength(2));
    expect(verifyCalls().map((r) => r.body)).toEqual([{ token: "t0k3n" }, { token: "t0k3n" }]);
  });
  it("shows verifying while the call runs", async () => {
    await open(() => new Promise<Response>(() => undefined) as never);
    expect(await screen.findByText("Signing you in")).toBeTruthy();
  });
});

describe("claiming (AC-8)", () => {
  const claims = () => requests.filter((r) => r.path === "/api/v0/boards/claim");
  async function fill(code: string, name: string) {
    await userEvent.type(await screen.findByLabelText("Code"), code);
    if (name) await userEvent.type(screen.getByLabelText("Name"), name);
    await userEvent.click(screen.getByRole("button", { name: "Claim board" }));
  }
  it("reads the code, sends the claim once and lands on the list with the notice", async () => {
    let release: (r: Response) => void = () => undefined;
    serve({
      ...BOARDS,
      "POST /api/v0/boards/claim": () => new Promise<Response>((r) => (release = r)) as never,
    });
    const { router } = await renderApp(createAppRouter, "/boards/claim");
    const code = await screen.findByLabelText("Code");
    expect(code.getAttribute("autocomplete")).toBe("off");
    expect(code.getAttribute("autocapitalize")).toBe("characters");
    expect(code.getAttribute("spellcheck")).toBe("false");
    await userEvent.type(code, "7kq2 m9xd");
    await userEvent.type(screen.getByLabelText("Name"), "kitchen");
    const button = screen.getByRole("button", { name: "Claim board" });
    await userEvent.dblClick(button);
    expect(claims()).toEqual([
      { method: "POST", path: "/api/v0/boards/claim", body: { code: "7KQ2-M9XD", name: "kitchen" } },
    ]);
    expect(screen.getByRole("button", { name: "Claiming…" })).toBeTruthy();
    release(new Response(JSON.stringify(BOARD), { status: 201 }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/boards"));
    expect(router.state.location.search).toEqual({ claimed: "b1" });
    expect(await screen.findByText("kitchen is now in this account")).toBeTruthy();
    expect(claims()).toHaveLength(1);
  });
  it("shows every client check failure and sends nothing", async () => {
    serve({ ...BOARDS });
    await renderApp(createAppRouter, "/boards/claim");
    await fill("7KQ2 M9X", "x".repeat(33));
    expect(await screen.findByText(/This one has 7\./)).toBeTruthy();
    expect(screen.getByText("The name is longer than 32 characters (33).")).toBeTruthy();
    expect(claims()).toEqual([]);
  });
  it.each([
    ["not_found", json(404, { error: "not_found", message: "x" }), "No board is showing that code"],
    [
      "name_taken",
      json(409, { error: "name_taken", message: "x" }),
      "Another of your boards is called kitchen. Choose another name.",
    ],
    ["invalid", PROBLEM("/code", "Code is wrong."), "Code is wrong."],
    ["too_many_requests", json(429, { error: "too_many_requests", message: "x" }), "Too many codes matched no board"],
    ["unreachable", DOWN, "Backend unreachable"],
    ["unauthenticated", UNAUTH, "You have been signed out."],
  ])("shows %s and keeps the fields", async (_n, handler, text) => {
    serve({ ...BOARDS, "POST /api/v0/boards/claim": handler });
    await renderApp(createAppRouter, "/boards/claim");
    await fill("7KQ2-M9XD", "kitchen");
    expect(await screen.findByText(text)).toBeTruthy();
    expect((screen.getByLabelText("Code") as HTMLInputElement).value).toBe("7KQ2-M9XD");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("kitchen");
  });
});

describe("the boards page, amended (AC-9)", () => {
  const HALL = { ...BOARD, id: "b2", name: "hall", connected: false, last_hello_at: null, firmware_version: "0.4.0" };
  it("shows firmware, last connected, Settings and Claim a board", async () => {
    serve({ "GET /api/v0/boards": json(200, { boards: [BOARD, HALL] }) });
    await renderApp(createAppRouter, "/boards");
    expect((await screen.findByRole("link", { name: "Settings for hall" })).getAttribute("href")).toBe(
      "/boards/b2/settings",
    );
    expect(screen.getByText("0.4.0")).toBeTruthy();
    expect(screen.getByText("Never connected")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Claim a board" }).getAttribute("href")).toBe("/boards/claim");
    expect(screen.getByText(/The boards in this account\./)).toBeTruthy();
  });
  it("shows the claimed notice for a listed id only, and dismisses it", async () => {
    serve({ ...BOARDS });
    const { router } = await renderApp(createAppRouter, "/boards?claimed=b1");
    expect(await screen.findByText("kitchen is now in this account")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open its editor" }).getAttribute("href")).toBe("/boards/b1");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("kitchen is now in this account")).toBeNull());
    expect(router.state.location.search).toEqual({});
    serve({ ...BOARDS });
    await renderApp(createAppRouter, "/boards?claimed=zzz");
    await screen.findByRole("link", { name: "Settings for kitchen" });
    expect(screen.queryByText(/is now in this account/)).toBeNull();
  });
  it.each([
    ["sent", "kitchen was reset", "It is wiping itself and starting again as new."],
    ["offline", "kitchen was reset", "It is offline, so it will wipe itself when it next connects."],
    ["gone", "kitchen is no longer in this account", "It was already reset or released elsewhere."],
  ])("shows the reset notice %s", async (reset, title, body) => {
    serve({ ...BOARDS });
    await renderApp(createAppRouter, `/boards?reset=${reset}&name=kitchen`);
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText(body, { exact: false })).toBeTruthy();
  });
  it("offers Claim a board in the empty state", async () => {
    serve({ "GET /api/v0/boards": json(200, { boards: [] }) });
    await renderApp(createAppRouter, "/boards");
    expect(await screen.findByText("No boards in this account yet")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Claim a board" })).toHaveLength(1);
  });
});

describe("board settings and the factory reset (AC-10 to AC-12)", () => {
  const resets = () => requests.filter((r) => r.path === "/api/v0/boards/b1/factory-reset");
  async function openDialog() {
    await userEvent.click(await screen.findByRole("button", { name: "Factory reset…" }));
    return screen.findByLabelText(/Type kitchen to confirm/);
  }
  it("shows the board's facts and a link to its editor", async () => {
    serve({ "GET /api/v0/boards/b1": json(200, BOARD) });
    await renderApp(createAppRouter, "/boards/b1/settings");
    expect(await screen.findByRole("heading", { level: 1, name: "kitchen" })).toBeTruthy();
    expect(screen.getByText("128 × 64 LEDs")).toBeTruthy();
    expect(screen.getByText("0.1.0")).toBeTruthy();
    expect(screen.getByText("Nothing applied")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open editor" }).getAttribute("href")).toBe("/boards/b1");
    expect(screen.getByRole("link", { name: "All boards" }).getAttribute("href")).toBe("/boards");
  });
  it("shows the Timezone section between the details and the factory reset (spec 248 AC-2)", async () => {
    serve({ "GET /api/v0/boards/b1": json(200, BOARD) });
    await renderApp(createAppRouter, "/boards/b1/settings");
    const timezone = await screen.findByRole("heading", { level: 2, name: "Timezone" });
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(headings.indexOf("Details"))).toEqual(["Details", "Timezone", "Factory reset"]);
    expect(await screen.findByRole("combobox", { name: "Timezone" })).toHaveProperty("value", "Europe/Berlin");
    expect(timezone.closest("section")?.textContent).toContain("UTC+01:00");
  });
  it("reaches the not-found state when a timezone save answers not_found (spec 248 AC-6)", async () => {
    let gone = false;
    serve({
      "GET /api/v0/boards/b1": (body) =>
        gone ? json(404, { error: "not_found", message: "no" })(body) : json(200, BOARD)(body),
      "PUT /api/v0/boards/b1/timezone": (body) => {
        gone = true;
        return json(404, { error: "not_found", message: "no" })(body);
      },
    });
    await renderApp(createAppRouter, "/boards/b1/settings");
    const input = await screen.findByRole("combobox", { name: "Timezone" });
    await userEvent.clear(input);
    await userEvent.type(input, "new york");
    await userEvent.click(await screen.findByRole("option", { name: /America\/New_York/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save timezone" }));
    expect(await screen.findByText("This board is not in your account")).toBeTruthy();
  });
  it("says not found for an unknown board and failed for another failure", async () => {
    serve({});
    await renderApp(createAppRouter, "/boards/b1/settings");
    expect(await screen.findByText("This board is not in your account")).toBeTruthy();
    serve({ "GET /api/v0/boards/b1": DOWN });
    await renderApp(createAppRouter, "/boards/b1/settings");
    expect(await screen.findByText("This board could not be loaded")).toBeTruthy();
  });
  it("links the editor to the settings", async () => {
    serve({ ...editorRoutes() });
    await renderApp(createAppRouter, "/boards/b1");
    expect((await screen.findByRole("link", { name: "Settings for kitchen" })).getAttribute("href")).toBe(
      "/boards/b1/settings",
    );
  });
  it("keeps the button off until the exact name, sends one call and lands on the list with the notice", async () => {
    serve({
      "GET /api/v0/boards/b1": json(200, BOARD),
      ...BOARDS,
      "POST /api/v0/boards/b1/factory-reset": json(200, { sent: true }),
    });
    const { router } = await renderApp(createAppRouter, "/boards/b1/settings");
    const field = await openDialog();
    const confirm = screen.getByRole("button", { name: "Factory reset" }) as HTMLButtonElement;
    await userEvent.type(field, "Kitchen");
    expect(confirm.disabled).toBe(true);
    await userEvent.clear(field);
    await userEvent.type(field, "kitchen");
    expect(confirm.disabled).toBe(false);
    await userEvent.dblClick(confirm);
    await waitFor(() => expect(router.state.location.pathname).toBe("/boards"));
    expect(resets()).toHaveLength(1);
    expect(await screen.findByText("kitchen was reset")).toBeTruthy();
  });
  it("drops the board's reports with the other caches after a reset, and after a not_found (spec 382 AC-15)", async () => {
    for (const reset of [json(200, { sent: true }), json(404, { error: "not_found", message: "x" })]) {
      serve({ "GET /api/v0/boards/b1": json(200, BOARD), ...BOARDS, "POST /api/v0/boards/b1/factory-reset": reset });
      const { queryClient, unmount } = await renderApp(createAppRouter, "/boards/b1/settings");
      queryClient.setQueryData(["reports", "b1"], { errors: [], logs: [] });
      await userEvent.type(await openDialog(), "kitchen");
      await userEvent.click(screen.getByRole("button", { name: "Factory reset" }));
      await waitFor(() => expect(queryClient.getQueryData(["reports", "b1"])).toBeUndefined());
      expect(resets()).toHaveLength(1);
      unmount();
    }
  });
  it("says offline for sent false, and gone for not_found", async () => {
    serve({
      "GET /api/v0/boards/b1": json(200, BOARD),
      ...BOARDS,
      "POST /api/v0/boards/b1/factory-reset": json(200, { sent: false }),
    });
    const first = await renderApp(createAppRouter, "/boards/b1/settings");
    await userEvent.type(await openDialog(), "kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Factory reset" }));
    expect(await screen.findByText(/it will wipe itself when it next connects/)).toBeTruthy();
    first.unmount();
    serve({
      "GET /api/v0/boards/b1": json(200, BOARD),
      ...BOARDS,
      "POST /api/v0/boards/b1/factory-reset": json(404, { error: "not_found", message: "x" }),
    });
    await renderApp(createAppRouter, "/boards/b1/settings");
    await userEvent.type(await openDialog(), "kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Factory reset" }));
    expect(await screen.findByText("kitchen is no longer in this account")).toBeTruthy();
  });
  it("keeps the dialog open with the message on another failure, and sends nothing on cancel", async () => {
    serve({ "GET /api/v0/boards/b1": json(200, BOARD), "POST /api/v0/boards/b1/factory-reset": DOWN });
    await renderApp(createAppRouter, "/boards/b1/settings");
    await userEvent.click(await screen.findByRole("button", { name: "Factory reset…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(resets()).toEqual([]);
    await userEvent.type(await openDialog(), "kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Factory reset" }));
    expect(await screen.findByText("It did not go through")).toBeTruthy();
    expect(screen.getByText(/502 Bad Gateway/)).toBeTruthy();
  });
  it("shows the signed-out message in the dialog when the session ended", async () => {
    serve({ "GET /api/v0/boards/b1": json(200, BOARD), "POST /api/v0/boards/b1/factory-reset": UNAUTH });
    await renderApp(createAppRouter, "/boards/b1/settings");
    await userEvent.type(await openDialog(), "kitchen");
    await userEvent.click(screen.getByRole("button", { name: "Factory reset" }));
    expect(await screen.findByText("You have been signed out.")).toBeTruthy();
  });
});

describe("the account page (AC-4, AC-13)", () => {
  const ACCOUNT_BOARDS = { "GET /api/v0/boards": json(200, { boards: [BOARD, { ...BOARD, id: "b2", name: "hall" }] }) };
  it("shows the address, creation, ways to sign in and the board count", async () => {
    serve({ ...ACCOUNT_BOARDS, "GET /api/v0/account": json(200, { ...ACCOUNT, logins: ["github", "email"] }) });
    await renderApp(createAppRouter, "/account");
    expect(await screen.findByRole("heading", { level: 1, name: "Your account" })).toBeTruthy();
    const main = screen.getByRole("main");
    expect(within(main).getByText("ada@example.com")).toBeTruthy();
    expect(
      within(main)
        .getAllByText(/Email link|GitHub/)
        .map((t) => t.textContent),
    ).toEqual(["Email link", "GitHub"]);
    expect(await within(main).findByText("2 boards")).toBeTruthy();
  });
  it("signs out: one POST, the cache cleared, /login with its notice", async () => {
    let out = false;
    serve({
      ...ACCOUNT_BOARDS,
      "GET /api/v0/account": (b) => (out ? UNAUTH(b) : json(200, ACCOUNT)(b)),
      "POST /api/v0/auth/logout": () => {
        out = true;
        return new Response(null, { status: 204 });
      },
      "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }),
    });
    const { router, queryClient } = await renderApp(createAppRouter, "/account");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toEqual({ notice: "signed-out" });
    expect(await screen.findByText("You are signed out.")).toBeTruthy();
    expect(requests.filter((r) => r.method === "POST")).toHaveLength(1);
    expect(queryClient.getQueryData(["boards"])).toBeUndefined();
  });
  it("shows a sign-out failure and stays", async () => {
    serve({ ...ACCOUNT_BOARDS, "POST /api/v0/auth/logout": DOWN });
    const { router } = await renderApp(createAppRouter, "/account");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/account");
  });
  it("deletes the account once the address is typed (trimmed, lower-cased), with one DELETE", async () => {
    let gone = false;
    serve({
      ...ACCOUNT_BOARDS,
      "GET /api/v0/account": (b) => (gone ? UNAUTH(b) : json(200, ACCOUNT)(b)),
      "DELETE /api/v0/account": () => {
        gone = true;
        return new Response(null, { status: 204 });
      },
      "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }),
    });
    const { router } = await renderApp(createAppRouter, "/account");
    await userEvent.click(await screen.findByRole("button", { name: "Delete account…" }));
    const field = await screen.findByLabelText("Type your email address to confirm");
    const confirm = screen.getByRole("button", { name: "Delete account" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await userEvent.type(field, "ada@example.co");
    expect(confirm.disabled).toBe(true);
    await userEvent.type(field, "m ");
    await userEvent.clear(field);
    await userEvent.type(field, " ADA@Example.com ");
    expect(confirm.disabled).toBe(false);
    await userEvent.dblClick(confirm);
    await waitFor(() => expect(router.state.location.search).toEqual({ notice: "deleted" }));
    expect(requests.filter((r) => r.method === "DELETE")).toHaveLength(1);
    expect(await screen.findByText("Your account was deleted.")).toBeTruthy();
  });
  it("keeps the dialog open on a failure and sends nothing on cancel", async () => {
    serve({ ...ACCOUNT_BOARDS, "DELETE /api/v0/account": DOWN });
    await renderApp(createAppRouter, "/account");
    await userEvent.click(await screen.findByRole("button", { name: "Delete account…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(requests.filter((r) => r.method === "DELETE")).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
    await userEvent.type(await screen.findByLabelText("Type your email address to confirm"), "ada@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Delete account" }));
    expect(await screen.findByText("It did not go through")).toBeTruthy();
  });
});

describe("a session that ends (AC-6)", () => {
  it("goes to /login?notice=expired when a read of a guarded page answers unauthenticated", async () => {
    serve({ ...BOARDS, "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }) });
    const { router, queryClient } = await renderApp(createAppRouter, "/boards");
    await screen.findByRole("link", { name: "Settings for kitchen" });
    serve({
      "GET /api/v0/boards": UNAUTH,
      "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }),
      "GET /api/v0/account": UNAUTH,
    });
    await queryClient.invalidateQueries({ queryKey: ["boards"] });
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toEqual({ notice: "expired" });
    expect(await screen.findByText("Your session ended. Sign in again.")).toBeTruthy();
  });
});

// Spec 379: the images link, the page and its guards.
describe("the board's images (spec 379 AC-1)", () => {
  const AURORA = {
    id: "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31",
    name: "aurora",
    width: 160,
    height: 80,
    frames: 100,
    delays_ms: [100],
    applied: true,
    created_at: "2026-12-12T09:00:00Z",
  };
  const LIST = {
    assets: [AURORA],
    budget: { used_bytes: 1400000, board_bytes: 3500000, asset_bytes: 3000000 },
  };
  it("links each boards entry to its images", async () => {
    serve({ ...BOARDS });
    await renderApp(createAppRouter, "/boards");
    expect((await screen.findByRole("link", { name: "Images for kitchen" })).getAttribute("href")).toBe(
      "/boards/b1/assets",
    );
    expect(screen.getByRole("link", { name: "Settings for kitchen" })).toBeTruthy();
  });
  it("shows the page: the link back, the heading with the board's name, the budget and the list", async () => {
    serve({ "GET /api/v0/boards/b1": json(200, BOARD), "GET /api/v0/boards/b1/assets": json(200, LIST) });
    await renderApp(createAppRouter, "/boards/b1/assets");
    expect(await screen.findByRole("heading", { level: 1, name: "kitchen" })).toBeTruthy();
    expect(screen.getByText("Images")).toBeTruthy();
    expect(screen.getByRole("link", { name: /All boards/ }).getAttribute("href")).toBe("/boards");
    expect(await screen.findByText("1 image")).toBeTruthy();
    expect(screen.getByText("1.4 MB")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload images" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete aurora" })).toBeTruthy();
  });
  it("shows the not-found state and no upload for a board the account does not own", async () => {
    serve({});
    await renderApp(createAppRouter, "/boards/b1/assets");
    expect(await screen.findByText("This board is not in your account")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload images" })).toBeNull();
  });
  it("sends a signed-out visit to /login and sends no other call", async () => {
    serve({
      "GET /api/v0/account": UNAUTH,
      "GET /api/v0/auth/methods": json(200, { email: true, google: false, github: false }),
    });
    const { router } = await renderApp(createAppRouter, "/boards/b1/assets");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(requests.filter((r) => r.path !== "/api/v0/auth/methods")).toEqual([]);
  });
});
