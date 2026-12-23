import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type Route, test } from "@playwright/test";
import { ACCOUNT } from "./session";

// Spec 382 AC-17: the log panel, the summary of stopped widgets and the boards list against the built app, with the
// API mocked by `page.route`, in the three viewports. The live route is answered with a complete event-stream body, so
// each stream ends at once and the app asks again.
const repo = join(import.meta.dirname, "..", "..");
const manifest = JSON.parse(readFileSync(join(repo, "widgets", "clock", "manifest.json"), "utf8")) as {
  namespace: string;
  name: string;
  version: string;
};

const KITCHEN = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.4.1",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: { applied_at: "2026-12-12T09:14:00Z", screen_id: "s1" },
};
const HALL = { ...KITCHEN, id: "b2", name: "hallway", applied: null };
const CONFIG = {
  panel: { width: 128, height: 64 },
  placements: [
    {
      id: "clock-1",
      widget: { namespace: manifest.namespace, name: manifest.name, version: manifest.version },
      x: 0,
      y: 0,
      width: 64,
      height: 32,
      z: 0,
      config: {},
    },
  ],
};
const SCREEN = {
  id: "s1",
  board_id: "b1",
  name: "Morning",
  config: CONFIG,
  revision: 1,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T08:00:00Z",
};
const ERROR = { error: "overruns", placement: "clock-1", detail: "", reported_at: "2026-12-13T08:02:11Z" };
const line = (text: string, at: string) => ({ level: "info", placement: "clock-1", received_at: at, text });
const LINES = [line("first line", "2026-12-13T08:00:01Z"), line("second line", "2026-12-13T08:00:02Z")];
const reports = (errors: unknown[], logs: unknown[]) => ({ errors, logs });

const reply = (status: number, body: unknown) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const stream = (...events: unknown[]) => ({
  status: 200,
  contentType: "text/event-stream",
  headers: { "cache-control": "no-cache" },
  body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""),
});

/** Mocks the board's API; `live` answers each request of the live route, `reportsRoute` the reports route. */
async function mockApi(page: Page, live: (n: number, applies: number) => Parameters<Route["fulfill"]>[0]) {
  const applies: string[] = [];
  let streams = 0;
  await page.route("**/api/v0/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (path === "/api/v0/account") return route.fulfill(reply(200, ACCOUNT));
    if (path === "/api/v0/boards") return route.fulfill(reply(200, { boards: [KITCHEN, HALL] }));
    if (path === "/api/v0/boards/b1") return route.fulfill(reply(200, KITCHEN));
    if (path === "/api/v0/boards/b1/timezone") return route.fulfill(reply(200, { timezone: "UTC" }));
    if (path === "/api/v0/widgets") return route.fulfill(reply(200, { widgets: [manifest] }));
    if (path === "/api/v0/boards/b1/screens")
      return route.fulfill(
        reply(200, {
          screens: [{ id: "s1", name: "Morning", revision: 1, applied: true, updated_at: SCREEN.updated_at }],
        }),
      );
    if (path === "/api/v0/boards/b1/screens/s1") return route.fulfill(reply(200, SCREEN));
    if (path === "/api/v0/boards/b1/applied")
      return route.fulfill(reply(200, { screen_id: "s1", applied_at: KITCHEN.applied.applied_at, config: CONFIG }));
    if (path === "/api/v0/boards/b1/screens/s1/apply" && method === "POST") {
      applies.push(path);
      return route.fulfill(reply(200, { pushed: true, applied_at: "2026-12-13T09:00:00Z" }));
    }
    if (path === "/api/v0/boards/b1/live") {
      streams += 1;
      return route.fulfill(live(streams, applies.length));
    }
    return route.fulfill(reply(404, { error: "not_found", message: path }));
  });
  return applies;
}

test("the summary, the mark and the lines follow the board, and Apply starts the widget again", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const applies = await mockApi(page, (n, applied) =>
    stream({
      type: "reports",
      reports:
        applied > 0
          ? reports([], [...LINES, line("third line", "2026-12-13T08:00:03Z")])
          : n <= 3
            ? reports([ERROR], LINES)
            : reports([ERROR], [...LINES, line("third line", "2026-12-13T08:00:03Z")]),
    }),
  );
  await page.goto("/boards/b1");
  await expect(page.getByRole("status").filter({ hasText: "Applied" })).toBeVisible();
  const summary = page.getByRole("region", { name: "The board stopped 1 widget" });
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("clock-1");
  await expect(summary).toContainText("Apply the screen again to start it again");
  await expect(page.locator("[data-stopped=clock-1]")).toHaveCount(1);
  await expect(page.getByRole("option", { name: /clock-1/ })).toContainText("Stopped by the board");

  // Selecting the placement shows both sources, and the board's two lines.
  await page.getByRole("option", { name: /clock-1/ }).click();
  const board = page.getByRole("region", { name: "Board", exact: true });
  await expect(page.getByRole("region", { name: "Preview", exact: true })).toBeVisible();
  const lines = board.getByRole("group", { name: "Board lines of clock-1" });
  await expect(lines).toContainText("first line");
  await expect(lines).toContainText("second line");
  await expect(lines).not.toContainText("third line");

  // The next stream adds a line with no reload.
  await expect(lines).toContainText("third line", { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Apply at the status Applied sends one apply; the next reports hold no error.
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect.poll(() => applies.length).toBe(1);
  await expect(summary).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("[data-stopped]")).toHaveCount(0);
  expect(applies).toHaveLength(1);
  expect(problems).toEqual([]);
});

test("a live route that cannot be followed is read every 15 seconds", async ({ page }) => {
  await mockApi(page, () => reply(429, { error: "too_many_requests", message: "too many streams" }));
  await page.route("**/api/v0/boards/b1/reports", (route) => route.fulfill(reply(200, reports([], LINES))));
  await page.goto("/boards/b1");
  await page.getByRole("option", { name: /clock-1/ }).click();
  const board = page.getByRole("region", { name: "Board", exact: true });
  await expect(board).toContainText("The lines are checked every 15 seconds.");
  await expect(board.getByRole("group", { name: "Board lines of clock-1" })).toContainText("first line");
});

test("the boards list says which board stopped a widget", async ({ page }) => {
  await mockApi(page, () => stream());
  await page.route("**/api/v0/boards/b1/reports", (route) => route.fulfill(reply(200, reports([ERROR], []))));
  await page.route("**/api/v0/boards/b2/reports", (route) => route.fulfill(reply(200, reports([], []))));
  await page.goto("/boards");
  const kitchen = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "kitchen", exact: true }) });
  const hall = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "hallway", exact: true }) });
  await expect(kitchen).toContainText("Stopped 1 widget");
  await expect(hall).not.toContainText("Stopped");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
