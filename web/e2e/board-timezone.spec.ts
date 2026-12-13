import { expect, type Page, test } from "@playwright/test";
import { mockSignedIn } from "./session";

// Spec 248 AC-10: a board's timezone setting against the built app, the API mocked by `page.route`, in the three
// viewports, the browser in Europe/Berlin and its clock fixed. The recorded requests are asserted, so a step that sends
// nothing or sends twice fails.
test.use({ timezoneId: "Europe/Berlin" });

const ZONES = [
  { name: "America/New_York", utc_offset_s: -18000 },
  { name: "America/North_Dakota/New_Salem", utc_offset_s: -21600 },
  { name: "Europe/Berlin", utc_offset_s: 3600 },
  { name: "UTC", utc_offset_s: 0 },
];

function board(connected: boolean) {
  return {
    id: "9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40",
    name: "kitchen",
    panel: { width: 128, height: 64 },
    connected,
    firmware_version: "0.4.1",
    last_hello_at: "2026-12-13T06:02:00Z",
    applied: null,
  };
}

async function mockBoard(page: Page, connected: boolean) {
  const kitchen = board(connected);
  const puts: unknown[] = [];
  await mockSignedIn(page);
  await page.route("**/api/v0/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const reply = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/v0/account") return route.fallback();
    if (path === `/api/v0/boards/${kitchen.id}`) return reply(200, kitchen);
    if (path === "/api/v0/timezones") return reply(200, { zones: ZONES });
    if (path === `/api/v0/boards/${kitchen.id}/timezone`) {
      if (request.method() === "GET") return reply(200, { timezone: "UTC" });
      const body = request.postDataJSON() as { timezone: string };
      puts.push(body);
      return reply(200, { sent: connected, timezone: body.timezone });
    }
    return reply(404, { error: "not_found", message: "no" });
  });
  return { kitchen, puts };
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-13T13:05:10Z") });
});

test("a board on UTC shows the hint, and `Use Europe/Berlin` sends one PUT and shows the sent notice", async ({
  page,
}) => {
  const api = await mockBoard(page, true);
  await page.goto(`/boards/${api.kitchen.id}/settings`);
  await expect(page.getByText("This board shows UTC")).toBeVisible();
  await expect(page.getByText("14:05, Sun 13 Dec").first()).toBeVisible();
  await page.getByRole("button", { name: "Use Europe/Berlin" }).click();
  await expect(page.getByText("kitchen was sent the time and its new zone.")).toBeVisible();
  await expect(page.getByText("This board shows UTC")).toHaveCount(0);
  await expect(page.getByText("Board's timezone")).toBeVisible();
  await expect(page.getByText("UTC+01:00").first()).toBeVisible();
  expect(api.puts).toEqual([{ timezone: "Europe/Berlin" }]);
});

test("typing `new york`, choosing with the keyboard and saving sends one PUT, and an offline board says so", async ({
  page,
}) => {
  const api = await mockBoard(page, false);
  await page.goto(`/boards/${api.kitchen.id}/settings`);
  const picker = page.getByRole("combobox", { name: "Timezone" });
  await picker.fill("new york");
  await expect(page.getByRole("option")).toHaveCount(1);
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(picker).toHaveValue("America/New_York");
  await expect(page.getByText("08:05, Sun 13 Dec")).toBeVisible();
  expect(api.puts).toEqual([]);
  await page.getByRole("button", { name: "Save timezone" }).click();
  await expect(
    page.getByText("kitchen is offline now, so it takes America/New_York when it next connects."),
  ).toBeVisible();
  expect(api.puts).toEqual([{ timezone: "America/New_York" }]);
});
