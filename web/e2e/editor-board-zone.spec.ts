import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ACCOUNT } from "./session";

// Spec 249 AC-7: the editor's preview runs the board's timezone, not the browser's; the API is mocked by `page.route`,
// the browser's zone is New York and the time is fixed at 2026-07-15T12:00:00Z (Berlin 14:00, New York 08:00).
test.use({ timezoneId: "America/New_York" });

const repo = join(import.meta.dirname, "..", "..");
const manifest = JSON.parse(readFileSync(join(repo, "widgets", "clock", "manifest.json"), "utf8")) as object;
const REF = { namespace: "panelator", name: "clock", version: "0.1.0" };
const BOARD = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
};
const SIZE = { width: 40, height: 20 };
const clockAt = (id: string, x: number, timezone: string) => ({
  id,
  widget: REF,
  x,
  y: 0,
  ...SIZE,
  z: 0,
  config: { timezone },
});
const CONFIG = {
  panel: BOARD.panel,
  placements: [
    clockAt("clock-1", 0, "board"),
    clockAt("clock-2", 44, "Europe/Berlin"),
    clockAt("clock-3", 88, "America/New_York"),
  ],
};
const AREAS = [0, 44, 88];
const SCREEN = {
  id: "s1",
  board_id: "b1",
  name: "Morning",
  revision: 1,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T08:00:00Z",
  config: CONFIG,
};

async function mockApi(page: Page, timezone: { status: number; body: unknown }) {
  const reply = (status: number, body: unknown) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route("**/api/v0/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v0/account") return route.fulfill(reply(200, ACCOUNT));
    if (path === "/api/v0/boards/b1")
      return route.fulfill(reply(200, { ...BOARD, applied: { applied_at: "2026-12-12T09:00:00Z", screen_id: "s1" } }));
    if (path === "/api/v0/widgets") return route.fulfill(reply(200, { widgets: [manifest] }));
    if (path === "/api/v0/boards/b1/timezone") return route.fulfill(reply(timezone.status, timezone.body));
    if (path === "/api/v0/boards/b1/screens")
      return route.fulfill(
        reply(200, {
          screens: [{ id: "s1", name: "Morning", revision: 1, applied: true, updated_at: SCREEN.updated_at }],
        }),
      );
    if (path === "/api/v0/boards/b1/screens/s1") return route.fulfill(reply(200, SCREEN));
    if (path === "/api/v0/boards/b1/applied")
      return route.fulfill(reply(200, { screen_id: "s1", applied_at: "2026-12-12T09:00:00Z", config: CONFIG }));
    return route.fulfill(reply(404, { error: "not_found", message: path }));
  });
}

interface Area {
  lit: boolean;
  /** FNV-1a over the area's bytes: equal bytes, equal hash. */
  hash: string;
}

/** The three clocks' areas of the panel's canvas, as the canvas holds them: whether any LED is lit, and a hash. */
function areas(page: Page): Promise<Area[]> {
  return page.evaluate(
    ({ xs, size }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[role="img"]');
      if (!canvas) return xs.map(() => ({ lit: false, hash: "" }));
      const scale = Number(document.querySelector("[data-scale]")?.getAttribute("data-scale") ?? 1);
      const ratio = canvas.width / (canvas.clientWidth || 1);
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      const context = copy.getContext("2d") as CanvasRenderingContext2D;
      context.drawImage(canvas, 0, 0);
      return xs.map((x) => {
        const data = context.getImageData(
          Math.round(x * scale * ratio),
          0,
          Math.round(size.width * scale * ratio),
          Math.round(size.height * scale * ratio),
        ).data;
        let lit = false;
        let h = 0x811c9dc5;
        for (let i = 0; i < data.length; i++) {
          const v = data[i] ?? 0;
          if (i % 4 !== 3 && v > 0) lit = true;
          h = Math.imul(h ^ v, 0x01000193);
        }
        return { lit, hash: `${data.length}:${h >>> 0}` };
      });
    },
    { xs: AREAS, size: SIZE },
  );
}

/** Waits for the three areas to be lit and the board clock to have settled, then returns them. */
async function litAreas(page: Page): Promise<[Area, Area, Area]> {
  await expect.poll(async () => (await areas(page)).every((a) => a.lit), { timeout: 5000 }).toBe(true);
  return (await areas(page)) as [Area, Area, Area];
}

const open = async (page: Page) => {
  await page.clock.setFixedTime(new Date("2026-07-15T12:00:00Z"));
  await page.goto("/boards/b1");
  await expect(page.getByRole("application")).toBeVisible();
  await page.getByRole("radio", { name: "Raw pixels" }).click();
};

test("a board clock shows the board's zone, in the draft and in the applied view", async ({ page }) => {
  await mockApi(page, { status: 200, body: { timezone: "Europe/Berlin" } });
  await open(page);
  await expect(page.locator("[data-zone-line]")).toHaveText("Board timezone: Europe/Berlin");
  for (const view of ["Draft", "Applied"]) {
    await page.getByRole("radio", { name: view }).click();
    await expect(page.getByRole("radio", { name: view })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("[data-zone-line]")).toHaveText("Board timezone: Europe/Berlin");
    // Within 5 seconds the board clock's LEDs equal Berlin's, LED for LED, and differ from New York's.
    await expect
      .poll(
        async () => {
          const [board, berlin] = await litAreas(page);
          return board.hash === berlin.hash;
        },
        { timeout: 5000 },
      )
      .toBe(true);
    const [board, berlin, newYork] = await litAreas(page);
    expect(board.hash).toBe(berlin.hash);
    expect(board.hash).not.toBe(newYork.hash);
  }
});

test("a zone that could not be read previews the browser's zone, and says so", async ({ page }) => {
  await mockApi(page, { status: 503, body: { error: "unavailable", message: "later" } });
  await open(page);
  await expect(page.locator("[data-zone-line]")).toContainText("America/New_York");
  await expect(page.locator("[data-zone-line]")).toContainText("could not be read");
  const [board, berlin, newYork] = await litAreas(page);
  expect(board.hash).toBe(newYork.hash);
  expect(board.hash).not.toBe(berlin.hash);
});
