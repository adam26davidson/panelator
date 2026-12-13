import type { Page } from "@playwright/test";

/** The signed-in account every spec that opens a guarded page answers `GET /api/v0/account` with (spec 241 AC-15). */
export const ACCOUNT = {
  id: "0b6f6b6e-6f7c-4a53-9f43-1f1d9e0c0001",
  email: "ada.lovelace@example.com",
  created_at: "2026-12-02T10:00:00Z",
  logins: ["email", "github"],
};

/** Answers the account read as signed in. Register it before the spec's own `page.route` so the later route wins. */
export async function mockSignedIn(page: Page) {
  await page.route("**/api/v0/account", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ACCOUNT) })
      : route.fallback(),
  );
}
