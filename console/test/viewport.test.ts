import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright-core";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ConsoleState } from "../src/shared/api/types.ts";
import {
  blockedEndedIdle,
  blockedFive,
  blockedThree,
  fixAfterRedVerify,
  LONG_PATH,
  noRunningStage,
  snapshot,
} from "./fixtures.ts";

// The built app in a real browser at the design's three viewports (390x844, 820x1180, 1440x900), with the API faked.
const dist = join(import.meta.dirname, "..", "dist");
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "desktop", width: 1440, height: 900 },
] as const;
const ROUTES = ["/", "/questions", "/history", "/actions", "/agents", "/parameters"];

let browser: Awaited<ReturnType<typeof chromium.launch>>;

beforeAll(async () => {
  await build({ root: join(import.meta.dirname, ".."), logLevel: "silent" });
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

/** `snap` is the faked `GET /state` snapshot; null answers as the API does before the scheduler's first push. */
async function open(width: number, height: number, route: string, snap: ConsoleState | null = snapshot) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("http://console.test/**", async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname === "/state") {
      if (!snap) return r.fulfill({ json: { login: "maintainer", snapshot: null, received_at: null, age_s: null } });
      return r.fulfill({ json: { login: "maintainer", snapshot: snap, received_at: snap.generated_at, age_s: 18 } });
    }
    const file = join(dist, url.pathname);
    if (url.pathname.startsWith("/assets/") && existsSync(file)) {
      return r.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? "application/octet-stream" });
    }
    return r.fulfill({ body: readFileSync(join(dist, "index.html")), contentType: "text/html" });
  });
  await page.goto(`http://console.test${route}`);
  await page.waitForSelector("h1");
  await page.waitForSelector(".c-fresh:not(.loading)");
  return page;
}

// Spec 364: agreed transitions, independent of token metadata and the render widths.
// Keep the inclusive 1199px upper bound; do not infer an exclusive 1200px rule.
describe("landed console breakpoint boundaries", () => {
  it.each([
    { width: 719, tabs: true, rail: false },
    { width: 720, tabs: false, rail: true },
  ])(
    "switches the shell at $width px",
    async ({ width, tabs, rail }) => {
      for (const route of ROUTES) {
        const page = await open(width, 900, route);
        try {
          expect(await page.locator(".c-tabs").first().isVisible(), `${route} tabs at ${width}`).toBe(tabs);
          expect(await page.locator(".c-rail").first().isVisible(), `${route} rail at ${width}`).toBe(rail);
        } finally {
          await page.close();
        }
      }
    },
    60_000,
  );

  it.each([
    { width: 1199, headers: false },
    { width: 1200, headers: true },
  ])(
    "switches Actions, Agents and Parameters headers at $width px",
    async ({ width, headers }) => {
      for (const route of ["/actions", "/agents", "/parameters"]) {
        const page = await open(width, 900, route);
        try {
          expect(await page.locator(".c-thead").first().isVisible(), `${route} headers at ${width}`).toBe(headers);
        } finally {
          await page.close();
        }
      }
    },
    60_000,
  );
});

describe.each(VIEWPORTS)("$name ($width px)", ({ width, height }) => {
  it("shows the tab bar below 720px and the rail from it, with no sideways scroll", async () => {
    for (const route of ROUTES) {
      const page = await open(width, height, route);
      const visible = (sel: string) => page.locator(sel).first().isVisible();
      expect(await visible(".c-tabs"), `${route} tabs`).toBe(width < 720);
      expect(await visible(".c-rail"), `${route} rail`).toBe(width >= 720);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${route} overflow`,
      ).toBe(true);
      await page.close();
    }
  }, 60_000);

  it("lays tables out as tables only from 1200px, blocks below", async () => {
    for (const route of ["/actions", "/agents", "/parameters"]) {
      const page = await open(width, height, route);
      expect(await page.locator(".c-thead").first().isVisible(), route).toBe(width >= 1200);
      await page.close();
    }
  }, 60_000);

  it("keeps text at 14px or more and, on mobile, tap targets at 44px or more", async () => {
    for (const route of ROUTES) {
      const page = await open(width, height, route);
      const small = await page.evaluate(() => {
        const bad: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>("body *")) {
          if (el.closest("svg") || !el.offsetParent) continue;
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim());
          if (own && Number.parseFloat(getComputedStyle(el).fontSize) < 14) bad.push(`${el.tagName}.${el.className}`);
        }
        return bad;
      });
      expect(small, `${route} small text`).toEqual([]);
      if (width < 720) {
        const targets = await page.evaluate(() => {
          const bad: string[] = [];
          for (const el of document.querySelectorAll<HTMLElement>("a, button, input")) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.height < 44 || r.width < 44)
              bad.push(`${el.tagName}.${el.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
          return bad;
        });
        expect(targets, `${route} tap targets`).toEqual([]);
      }
      await page.close();
    }
  }, 60_000);

  it("no snapshot yet: the message and the chip on every screen, the shell as usual (spec 221 AC-6)", async () => {
    for (const route of ROUTES) {
      const page = await open(width, height, route, null);
      expect(await page.locator(".c-waiting").isVisible(), `${route} message`).toBe(true);
      expect(await page.locator(".c-fresh.waiting").textContent(), `${route} chip`).toBe("No snapshot yet");
      expect(await page.locator(".c-tabs").first().isVisible(), `${route} tabs`).toBe(width < 720);
      expect(await page.locator(".c-rail").first().isVisible(), `${route} rail`).toBe(width >= 720);
      const layout = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth <= window.innerWidth,
        small: [...document.querySelectorAll<HTMLElement>(".c-waiting, .c-waiting *, .c-fresh")]
          .filter((el) => Number.parseFloat(getComputedStyle(el).fontSize) < 14)
          .map((el) => el.className),
        busy: document.querySelectorAll('[aria-busy="true"], .c-skel').length,
      }));
      expect(layout, route).toEqual({ wide: true, small: [], busy: 0 });
      await page.close();
    }
  }, 60_000);

  it("stage progress names the running stage: the caption below 720px, the labels from it (spec 221 AC-4)", async () => {
    const page = await open(width, height, "/", fixAfterRedVerify);
    const caption = page.locator(".c-current .c-stage-caption");
    expect(await caption.isVisible()).toBe(width < 720);
    expect(await caption.textContent()).toBe("fix · stage 5 of 6 · next: merge");
    expect(await page.locator(".c-current .c-stage-labels").isVisible()).toBe(width >= 720);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.close();
  }, 60_000);

  it("with no running stage the caption shows at every width (spec 221 AC-5)", async () => {
    const page = await open(width, height, "/", noRunningStage);
    const caption = page.locator(".c-current .c-stage-caption");
    expect(await caption.isVisible()).toBe(true);
    expect(await caption.textContent()).toBe("question-check");
    expect(await page.locator(".c-current .c-stages").getAttribute("aria-label")).toBe("Stage: question-check");
    await page.close();
  }, 60_000);

  it("places Blocked PRs after Up next and before the tiles and keeps the layout rules (spec 314 AC-1, AC-6)", async () => {
    for (const [snap, count] of [
      [blockedThree, 3],
      [blockedFive, 5],
      [blockedEndedIdle, 2],
    ] as const) {
      const page = await open(width, height, "/", snap);
      const check = async (shown: number) => {
        const got = await page.evaluate(() => {
          const names = [...document.querySelectorAll(".c-home section")].map((el) => {
            const id = el.getAttribute("aria-labelledby");
            return el.getAttribute("aria-label") ?? document.getElementById(id ?? "")?.textContent;
          });
          const root = document.querySelector<HTMLElement>(".c-blocked") as HTMLElement;
          return {
            names,
            entries: root.querySelectorAll("li").length,
            text: root.textContent ?? "",
            wide: document.documentElement.scrollWidth <= window.innerWidth,
            small: [...root.querySelectorAll<HTMLElement>("*")]
              .filter((el) => !el.closest("svg") && Number.parseFloat(getComputedStyle(el).fontSize) < 14)
              .map((el) => el.tagName),
            targets: [...root.querySelectorAll<HTMLElement>("a, button")]
              .map((el) => el.getBoundingClientRect())
              .filter((r) => r.width < 44 || r.height < 44).length,
            // Nothing is cut off: no element hides what overflows it.
            cut: [...root.querySelectorAll<HTMLElement>("*")].filter(
              (el) => !el.closest("svg") && getComputedStyle(el).overflow !== "visible",
            ).length,
          };
        });
        expect(got.names).toEqual(["Running now", "Up next", "Blocked PRs", "Stats"]);
        expect(got.entries).toBe(shown);
        if (count > 2) expect(got.text).toContain(LONG_PATH);
        expect(got).toMatchObject({ wide: true, small: [], cut: 0 });
        if (width < 720) expect(got.targets).toBe(0);
      };
      await check(Math.min(count, 3));
      if (count > 3) {
        await page.getByRole("button", { name: `Show all ${count}` }).click();
        await check(count);
      }
      await page.close();
    }
  }, 60_000);
});
