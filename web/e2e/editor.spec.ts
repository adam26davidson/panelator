import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { ACCOUNT } from "./session";

// Spec 230 AC-23: the boards page and the editor against the built app, with the API mocked by `page.route`, in the
// three viewports; and the LED look read pixel by pixel.
const repo = join(import.meta.dirname, "..", "..");
const manifest = JSON.parse(readFileSync(join(repo, "widgets", "clock", "manifest.json"), "utf8")) as {
  size: { min: { width: number; height: number }; max: { width: number; height: number } };
};

const KITCHEN = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: null,
};
const HALL = { ...KITCHEN, id: "b2", name: "hallway", panel: { width: 64, height: 32 }, connected: false };

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

/** Mocks the API of one board with no screens; records every write. */
async function mockApi(page: Page): Promise<Seen[]> {
  const seen: Seen[] = [];
  let saved: Record<string, unknown> | null = null;
  let applied: Record<string, unknown> | null = null;
  const reply = (status: number, body: unknown) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route("**/api/v0/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postDataJSON() as unknown;
    if (method !== "GET") seen.push({ method, path, body });
    if (path === "/api/v0/account") return route.fulfill(reply(200, ACCOUNT));
    if (path === "/api/v0/boards") return route.fulfill(reply(200, { boards: [KITCHEN, HALL] }));
    if (path === "/api/v0/boards/b1")
      return route.fulfill(
        reply(200, { ...KITCHEN, applied: applied ? { applied_at: applied.applied_at, screen_id: "s1" } : null }),
      );
    if (path === "/api/v0/boards/b1/timezone") return route.fulfill(reply(200, { timezone: "UTC" }));
    if (path === "/api/v0/widgets") return route.fulfill(reply(200, { widgets: [manifest] }));
    if (path === "/api/v0/boards/b1/screens" && method === "GET")
      return route.fulfill(
        reply(200, {
          screens: saved
            ? [{ id: "s1", name: saved.name, revision: 1, applied: false, updated_at: "2026-12-12T09:00:00Z" }]
            : [],
        }),
      );
    if (path === "/api/v0/boards/b1/screens" && method === "POST") {
      saved = {
        ...(body as object),
        id: "s1",
        board_id: "b1",
        revision: 1,
        created_at: "2026-12-12T09:00:00Z",
        updated_at: "2026-12-12T09:00:00Z",
      };
      return route.fulfill(reply(201, saved));
    }
    if (path === "/api/v0/boards/b1/screens/s1" && method === "GET") return route.fulfill(reply(200, saved));
    if (path === "/api/v0/boards/b1/screens/s1/apply") {
      applied = { screen_id: "s1", applied_at: "2026-12-12T09:14:00Z", config: (saved as { config: unknown }).config };
      return route.fulfill(reply(200, { pushed: true, applied_at: "2026-12-12T09:14:00Z" }));
    }
    if (path === "/api/v0/boards/b1/applied")
      return route.fulfill(applied ? reply(200, applied) : reply(404, { error: "not_found", message: "none" }));
    return route.fulfill(reply(404, { error: "not_found", message: path }));
  });
  return seen;
}

test("the boards page lists two boards and leads to the editor", async ({ page }) => {
  await mockApi(page);
  await page.goto("/boards");
  await expect(page.getByRole("heading", { level: 1, name: "Boards" })).toBeVisible();
  await expect(page.getByText("2 boards")).toBeVisible();
  await expect(page.getByText("128 × 64 LEDs")).toBeVisible();
  await expect(page.getByText("Offline")).toBeVisible();
  await page.getByRole("link", { name: "kitchen", exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/b1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Screen 1" })).toBeVisible();
});

test("a clock is added, dragged, resized, configured and applied; the board is sent one save and one apply", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const seen = await mockApi(page);
  await page.goto("/boards/b1");
  await page.getByRole("button", { name: "Add clock 0.1.0" }).click();
  const panel = page.getByRole("application");
  await expect(panel).toBeVisible();
  const scale = Number(await page.locator("[data-scale]").first().getAttribute("data-scale"));
  expect(scale).toBeGreaterThanOrEqual(1);
  const box = (await panel.boundingBox()) as { x: number; y: number };

  // The clock draws within 5 seconds, in the LED look or in raw pixels.
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ w, h }) => {
            const canvas = document.querySelector<HTMLCanvasElement>('canvas[role="img"]');
            if (!canvas) return 0;
            const copy = document.createElement("canvas");
            copy.width = canvas.width;
            copy.height = canvas.height;
            const context = copy.getContext("2d") as CanvasRenderingContext2D;
            context.drawImage(canvas, 0, 0);
            const data = context.getImageData(
              0,
              0,
              w * (canvas.width / (canvas.clientWidth || 1)),
              h * (canvas.height / (canvas.clientHeight || 1)),
            ).data;
            let lit = 0;
            for (let i = 0; i < data.length; i += 4)
              if ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0) > 0) lit++;
            return lit;
          },
          { w: 64 * scale, h: 32 * scale },
        ),
      { timeout: 5000 },
    )
    .toBeGreaterThan(0);

  // Drag by 10 LEDs right and 5 down: the outline and the inspector agree.
  const from = { x: box.x + 32 * scale, y: box.y + 12 * scale };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10 * scale, from.y + 5 * scale, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel("X", { exact: true })).toHaveValue("10");
  await expect(page.getByLabel("Y", { exact: true })).toHaveValue("5");
  const outline = (await page.locator("[data-selection]").boundingBox()) as { x: number; y: number };
  expect(Math.round(outline.x - box.x)).toBeGreaterThanOrEqual(10 * scale - 1);
  expect(Math.round(outline.x - box.x)).toBeLessThanOrEqual(10 * scale + 1);
  expect(Math.round(outline.y - box.y)).toBeGreaterThanOrEqual(5 * scale - 1);
  expect(Math.round(outline.y - box.y)).toBeLessThanOrEqual(5 * scale + 1);

  // Resize by the handle, within the manifest's bounds: 10 LEDs narrower, 4 shorter.
  const corner = { x: box.x + (10 + 64) * scale, y: box.y + (5 + 32) * scale };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x - 10 * scale, corner.y - 4 * scale, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel("Width", { exact: true })).toHaveValue("54");
  await expect(page.getByLabel("Height", { exact: true })).toHaveValue("28");
  await page.getByLabel("Width", { exact: true }).fill("1");
  await page.getByLabel("Width", { exact: true }).blur();
  await expect(page.getByLabel("Width", { exact: true })).toHaveValue(String(manifest.size.min.width));
  await page.getByLabel("Width", { exact: true }).fill("54");
  await page.getByLabel("Width", { exact: true }).blur();

  // Config through the form.
  await page.getByRole("checkbox", { name: "Show seconds" }).click();

  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Sent to the board")).toBeVisible();
  expect(seen.map((r) => `${r.method} ${r.path}`)).toEqual([
    "POST /api/v0/boards/b1/screens",
    "POST /api/v0/boards/b1/screens/s1/apply",
  ]);
  const config = ((seen[0] as Seen).body as { config: { placements: Record<string, unknown>[] } }).config;
  expect(config.placements[0]).toMatchObject({
    id: "clock-1",
    x: 10,
    y: 5,
    width: 54,
    height: 28,
    config: { show_seconds: false },
  });
  expect(seen[1]?.body).toEqual({ revision: 1 });
  await expect(page).toHaveURL(/screen=s1/);
  expect(problems).toEqual([]);
});

// Spec 378 AC-19: the budget line, static, after the timezone line, in the draft and in the applied view.
const BUDGET_COPY =
  "The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still runs here.";

test("the editor says the preview does not apply the per-call budget, in Draft and in Applied", async ({ page }) => {
  await mockApi(page);
  await page.goto("/boards/b1");
  await page.getByRole("button", { name: "Add clock 0.1.0" }).click();
  await expect(page.getByRole("application")).toBeVisible();
  const line = page.locator("[data-budget-line]");
  await expect(line).toHaveText(BUDGET_COPY);
  await expect(line).not.toHaveAttribute("role", /.*/);
  await expect(line).not.toHaveAttribute("aria-live", /.*/);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Sent to the board")).toBeVisible();
  for (const view of ["Applied", "Draft"]) {
    await page.getByRole("radio", { name: view }).click();
    await expect(page.getByRole("radio", { name: view })).toHaveAttribute("aria-checked", "true");
    await expect(line).toHaveText(BUDGET_COPY);
    // It is read after the timezone line.
    const order = await page.evaluate(() => {
      const zone = document.querySelector("[data-zone-line]");
      const budget = document.querySelector("[data-budget-line]");
      return zone && budget ? zone.compareDocumentPosition(budget) & Node.DOCUMENT_POSITION_FOLLOWING : 0;
    });
    expect(order).toBeGreaterThan(0);
  }
});

// The LED look and raw pixels (AC-15, AC-23): the shared panel view with one red LED at (1, 1) at scale 8.
let bundle: Promise<string> | undefined;
function ledBundle(): Promise<string> {
  bundle ??= build({
    configFile: false,
    logLevel: "silent",
    plugins: [react()],
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      write: false,
      minify: false,
      lib: { entry: join(repo, "web", "e2e", "led-look.entry.tsx"), name: "LedLook", formats: ["iife"] },
    },
  }).then((output) => {
    const bundles = Array.isArray(output) ? output : [output];
    return (bundles[0] as { output: { code: string }[] }).output[0]?.code ?? "";
  });
  return bundle;
}

async function mountLed(page: Page, look: "led" | "raw") {
  const code = await ledBundle();
  await page.route("**/__led.js", (route) => route.fulfill({ contentType: "text/javascript", body: code }));
  await page.goto("/");
  await page.addScriptTag({ url: "/__led.js" });
  // Room for scale 8 on a 16-wide panel: the well pads and edge lines differ below and above the tablet breakpoint.
  const width = page.viewportSize()?.width ?? 0;
  await page.evaluate(
    ([l, w]) =>
      (window as unknown as { LedLook: { mount(l: string, w: number): void } }).LedLook.mount(l as string, w as number),
    [look, width >= 720 ? 164 : 100],
  );
  await expect(page.locator("#led-host canvas")).toBeVisible();
  await expect(page.locator("#led-host [data-scale]")).toHaveAttribute("data-scale", "8");
  await page.waitForTimeout(300);
}

function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ([px, py]) => {
      const canvas = document.querySelector<HTMLCanvasElement>("#led-host canvas") as HTMLCanvasElement;
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      const context = copy.getContext("2d") as CanvasRenderingContext2D;
      context.drawImage(canvas, 0, 0);
      return Array.from(context.getImageData(px as number, py as number, 1, 1).data);
    },
    [x, y],
  );
}

test("the LED look draws a disc with a glow, black around it", async ({ page }) => {
  await mountLed(page, "led");
  const well = page.locator("#led-host [data-look]");
  expect(await page.locator("#led-host [data-webgl='unavailable']").count(), "WebGL2 could not be created").toBe(0);
  await expect(well).toHaveAttribute("data-look", "led");
  // The LED at (1, 1) is the cell from 8 to 15 in both directions; its centre is (12, 12).
  expect((await pixel(page, 12, 12))[0]).toBeGreaterThanOrEqual(200);
  expect((await pixel(page, 8, 8))[0]).toBeLessThan(100);
  expect((await pixel(page, 16, 12))[0]).toBeGreaterThan(0);
  expect(await pixel(page, 28, 12)).toEqual([0, 0, 0, 255]);
});

test("raw pixels draw each LED as a square of exactly its colour", async ({ page }) => {
  await mountLed(page, "raw");
  await expect(page.locator("#led-host [data-look]")).toHaveAttribute("data-look", "raw");
  for (const [x, y] of [
    [8, 8],
    [15, 8],
    [8, 15],
    [15, 15],
    [12, 12],
  ] as const)
    expect(await pixel(page, x, y)).toEqual([255, 0, 0, 255]);
  expect(await pixel(page, 16, 12)).toEqual([0, 0, 0, 255]);
});
