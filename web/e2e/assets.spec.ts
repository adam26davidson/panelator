import { expect, type Page, test } from "@playwright/test";
import { ACCOUNT } from "./session";

// Spec 379 AC-17: the board's images and the three pickers against the built app, with the API mocked by `page.route`
// as editor.spec.ts mocks it, in the three viewports.
const KITCHEN = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: null,
};
const BUDGET = { used_bytes: 0, board_bytes: 3500000, asset_bytes: 3000000 };
const SUNRISE_ID = "c2a4e6f8-1b3d-4e5f-a7c9-0d2f4b6a8c10";
const AURORA_ID = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
const asset = (id: string, name: string, width = 64, height = 32) => ({
  id,
  name,
  width,
  height,
  frames: 1,
  delays_ms: [],
  applied: false,
  created_at: "2026-12-20T09:00:00Z",
});
// A 1 × 1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const clockSize = {
  min: { width: 25, height: 8 },
  default: { width: 64, height: 32 },
  max: { width: 128, height: 64 },
  resizable: true,
};
const PICKERS = {
  namespace: "panelator",
  name: "pickers",
  version: "0.1.0",
  abi: "0.2",
  size: clockSize,
  events: [],
  config_schema: {
    type: "object",
    properties: {
      image: { type: "object", title: "Image", "x-picker": "image-asset" },
      font: { type: "integer", title: "Font", "x-picker": "font", default: 1 },
      color: { type: "string", title: "Colour", "x-picker": "color", default: "#ffffff" },
    },
  },
};

const SCREEN = {
  id: "s1",
  board_id: "b1",
  name: "Kitchen",
  revision: 1,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T09:00:00Z",
  config: {
    panel: { width: 128, height: 64 },
    placements: [
      {
        id: "pickers-1",
        widget: { namespace: "panelator", name: "pickers", version: "0.1.0" },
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

const reply = (status: number, body: unknown) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

/** Mocks the API of one board with a library; records every write. */
async function mockApi(page: Page, assets: ReturnType<typeof asset>[]) {
  const seen: { method: string; path: string }[] = [];
  await page.route("**/api/v0/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (method !== "GET") seen.push({ method, path });
    if (path === "/api/v0/account") return route.fulfill(reply(200, ACCOUNT));
    if (path === "/api/v0/boards") return route.fulfill(reply(200, { boards: [KITCHEN] }));
    if (path === "/api/v0/boards/b1") return route.fulfill(reply(200, KITCHEN));
    if (path === "/api/v0/boards/b1/timezone") return route.fulfill(reply(200, { timezone: "UTC" }));
    if (path === "/api/v0/widgets") return route.fulfill(reply(200, { widgets: [PICKERS] }));
    if (path === "/api/v0/boards/b1/assets" && method === "GET")
      return route.fulfill(reply(200, { assets, budget: BUDGET }));
    if (path === "/api/v0/boards/b1/assets" && method === "POST") {
      await new Promise((r) => setTimeout(r, 900));
      const name = url.searchParams.get("name") ?? "image";
      const made = asset("9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f", name, 1, 1);
      assets.push(made);
      return route.fulfill(reply(201, made));
    }
    const one = path.match(/^\/api\/v0\/boards\/b1\/assets\/([^/]+)(\/frames)?$/);
    if (one && one[2]) {
      const w = Number(url.searchParams.get("width"));
      const h = Number(url.searchParams.get("height"));
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.alloc(w * h * 3, 90) });
    }
    if (one && method === "DELETE") {
      const i = assets.findIndex((a) => a.id === one[1]);
      if (i >= 0) assets.splice(i, 1);
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/v0/boards/b1/screens" && method === "GET")
      return route.fulfill(
        reply(200, {
          screens: [{ id: "s1", name: "Kitchen", revision: 1, applied: false, updated_at: SCREEN.updated_at }],
        }),
      );
    if (path === "/api/v0/boards/b1/screens/s1" && method === "GET") return route.fulfill(reply(200, SCREEN));
    if (path === "/api/v0/boards/b1/applied") return route.fulfill(reply(404, { error: "not_found", message: "none" }));
    return route.fulfill(reply(404, { error: "not_found", message: path }));
  });
  return seen;
}

test("the images page: upload with progress, the entry, and delete", async ({ page }) => {
  await mockApi(page, [asset(AURORA_ID, "aurora", 160, 80)]);
  await page.goto("/boards");
  await page.getByRole("link", { name: "Images for kitchen" }).click();
  await expect(page).toHaveURL(/\/boards\/b1\/assets$/);
  await expect(page.getByRole("heading", { level: 1, name: "kitchen" })).toBeVisible();
  await expect(page.getByText("1 image", { exact: true })).toBeVisible();
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuetext", "0 kB used, 3.5 MB free, of 3.5 MB");

  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "sunrise.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("progressbar", { name: "Uploading sunrise.png" })).toBeVisible();
  await expect(page.getByText("sunrise was uploaded.")).toBeVisible();
  await expect(page.getByText("2 images", { exact: true })).toBeVisible();
  await expect(page.getByText("sunrise", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Delete sunrise" }).click();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.getByRole("button", { name: "Delete image" }).click();
  await expect(page.getByText("sunrise was deleted.")).toBeVisible();
  await expect(page.getByText("1 image", { exact: true })).toBeVisible();
});

test("the pickers: choose an image, a font and a colour in the editor's form", async ({ page }) => {
  await mockApi(page, [asset(SUNRISE_ID, "sunrise"), asset(AURORA_ID, "aurora", 160, 80)]);
  await page.goto("/boards/b1");
  await page.getByRole("option", { name: /pickers-1/ }).click();
  const choose = page.getByRole("button", { name: "Choose image" });
  await choose.click();
  await expect(page.getByRole("heading", { name: "Choose an image" })).toBeVisible();
  await page.getByRole("button", { name: "Choose sunrise" }).click();
  await expect(page.getByRole("heading", { name: "Choose an image" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Choose image" })).toBeFocused();
  await expect(page.getByRole("radio", { name: /contain/ })).toBeChecked();

  await page.getByRole("radio", { name: /Unifont/ }).check();
  await page.getByRole("button", { name: "Orange" }).click();

  await page.getByRole("tab", { name: "JSON" }).click();
  const json = JSON.parse(await page.getByRole("textbox", { name: "Config as JSON" }).inputValue()) as unknown;
  expect(json).toEqual({ image: { asset: SUNRISE_ID, fit: "contain" }, font: 3, color: "#ff8000" });
});
