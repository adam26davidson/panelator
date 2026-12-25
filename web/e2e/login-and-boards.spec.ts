import { expect, type Page, test } from "@playwright/test";
import { ACCOUNT } from "./session";

// Spec 241 AC-15: signing in, claiming a board, its settings and factory reset, and the account, against the built app
// with the API mocked by `page.route`, in the three viewports. The recorded requests are asserted, so a step that
// sends nothing or sends twice fails.
interface Seen {
  method: string;
  path: string;
  body: unknown;
}

const KITCHEN = {
  id: "9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.4.1",
  last_hello_at: "2026-12-13T06:02:00Z",
  applied: null,
};

/** A stateful backend: signed out until the link is verified, then signed in until the account is deleted. */
async function mockBackend(page: Page, options: { signedIn: boolean }) {
  const seen: Seen[] = [];
  let signedIn = options.signedIn;
  let boards: (typeof KITCHEN)[] = [];
  const reply = (status: number, body?: unknown) => ({
    status,
    contentType: "application/json",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  await page.route("**/api/v0/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postData() ? (request.postDataJSON() as unknown) : undefined;
    if (!(method === "GET" && ["/api/v0/account", "/api/v0/boards"].includes(path))) seen.push({ method, path, body });
    const unauth = reply(401, { error: "unauthenticated", message: "Sign in first." });
    if (path === "/api/v0/auth/methods") return route.fulfill(reply(200, { email: true, google: true, github: false }));
    if (path === "/api/v0/auth/email") return route.fulfill(reply(202, {}));
    if (path === "/api/v0/auth/email/verify") {
      signedIn = true;
      return route.fulfill(reply(200, ACCOUNT));
    }
    if (path === "/api/v0/account" && method === "GET") return route.fulfill(signedIn ? reply(200, ACCOUNT) : unauth);
    if (path === "/api/v0/account" && method === "DELETE") {
      signedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (!signedIn) return route.fulfill(unauth);
    if (path === "/api/v0/boards") return route.fulfill(reply(200, { boards }));
    if (path === "/api/v0/boards/claim") {
      boards = [KITCHEN];
      return route.fulfill(reply(201, KITCHEN));
    }
    if (path === `/api/v0/boards/${KITCHEN.id}` && method === "GET")
      return route.fulfill(boards.length ? reply(200, KITCHEN) : reply(404, { error: "not_found", message: "no" }));
    // Spec 248 AC-1: the settings page's `Timezone` section reads these two.
    if (path === `/api/v0/boards/${KITCHEN.id}/timezone` && method === "GET")
      return route.fulfill(reply(200, { timezone: "UTC" }));
    if (path === "/api/v0/timezones") return route.fulfill(reply(200, { zones: [{ name: "UTC", utc_offset_s: 0 }] }));
    if (path === `/api/v0/boards/${KITCHEN.id}/factory-reset`) {
      boards = [];
      return route.fulfill(reply(200, { sent: true }));
    }
    return route.fulfill(reply(404, { error: "not_found", message: "no" }));
  });
  return { seen, writes: (path: string) => seen.filter((s) => s.path === path) };
}

test("signed out, /boards lands on /login, and the email form sends the address and shows sent", async ({ page }) => {
  const api = await mockBackend(page, { signedIn: false });
  await page.goto("/boards");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue with GitHub" })).toHaveCount(0);
  const submit = page.getByRole("button", { name: "Email me a sign-in link" });
  await expect(submit).toBeVisible();
  const submitBox = await submit.boundingBox();
  const formBox = await page.getByRole("form", { name: "Sign in with an email link" }).boundingBox();
  expect(submitBox).not.toBeNull();
  expect(formBox).not.toBeNull();
  expect(Math.abs((submitBox?.width ?? 0) - (formBox?.width ?? 1000))).toBeLessThanOrEqual(1);
  await page.getByLabel("Email address").fill("ada.lovelace@example.com");
  await submit.click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  expect(api.writes("/api/v0/auth/email")).toEqual([
    { method: "POST", path: "/api/v0/auth/email", body: { email: "ada.lovelace@example.com" } },
  ]);
});

test("the mailed link sends one verify call, leaves no # in the address and lands on /boards", async ({ page }) => {
  const api = await mockBackend(page, { signedIn: false });
  await page.goto("/login/email#token=t0k3n");
  await expect(page).toHaveURL(/\/boards$/);
  expect(page.url()).not.toContain("#");
  expect(api.writes("/api/v0/auth/email/verify")).toEqual([
    { method: "POST", path: "/api/v0/auth/email/verify", body: { token: "t0k3n" } },
  ]);
  await expect(page.getByText("No boards in this account yet")).toBeVisible();
});

test("claiming by the code, the board's settings, its factory reset and the list without it", async ({ page }) => {
  const api = await mockBackend(page, { signedIn: true });
  await page.goto("/boards/claim");
  await page.getByLabel("Code", { exact: true }).fill("7kq2 m9xd");
  await page.getByLabel("Name", { exact: true }).fill("kitchen");
  await page.getByRole("button", { name: "Claim board" }).click();
  await expect(page).toHaveURL(/\/boards\?claimed=/);
  expect(api.writes("/api/v0/boards/claim")).toEqual([
    { method: "POST", path: "/api/v0/boards/claim", body: { code: "7KQ2-M9XD", name: "kitchen" } },
  ]);
  await expect(page.getByText("kitchen is now in this account")).toBeVisible();
  await expect(page.getByText("0.4.1")).toBeVisible();

  await page.getByRole("link", { name: "Settings for kitchen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "kitchen" })).toBeVisible();
  await page.getByRole("button", { name: "Factory reset…" }).click();
  const confirm = page.getByRole("button", { name: "Factory reset", exact: true });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/Type kitchen to confirm/).fill("kitchen");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page).toHaveURL(/\/boards\?reset=sent/);
  await expect(page.getByText("kitchen was reset")).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings for kitchen" })).toHaveCount(0);
  expect(api.writes(`/api/v0/boards/${KITCHEN.id}/factory-reset`)).toHaveLength(1);
});

test("deleting the account with the address typed sends one DELETE and lands on /login with its notice", async ({
  page,
}) => {
  const api = await mockBackend(page, { signedIn: true });
  await page.goto("/account");
  await expect(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
  await page.getByRole("button", { name: "Delete account…" }).click();
  const confirm = page.getByRole("button", { name: "Delete account", exact: true });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type your email address to confirm").fill(ACCOUNT.email);
  await confirm.click();
  await expect(page).toHaveURL(/\/login\?notice=deleted$/);
  await expect(page.getByText("Your account was deleted.")).toBeVisible();
  expect(api.writes("/api/v0/account")).toEqual([{ method: "DELETE", path: "/api/v0/account", body: undefined }]);
});
