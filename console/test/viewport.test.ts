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
  implementFailed,
  implementPending,
  LONG_PATH,
  largest,
  noRunningStage,
  oneStage,
  replacement3,
  snapshot,
  usbOnly,
} from "./fixtures.ts";

// The built app in a real browser at the design's three viewports (390x844, 820x1180, 1440x900), with the API faked.
const dist = join(import.meta.dirname, "..", "dist");
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "desktop", width: 1440, height: 900 },
] as const;
const ROUTES = ["/", "/questions", "/history", "/actions", "/agents", "/parameters", "/hardware"];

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

// Spec 369 AC-1..AC-3: the stage labels fit on one line each, under their own segment.
const TOL = 1.5; // CSS px of subpixel tolerance for line, alignment and spacing checks
const BOUNDARY_WIDTHS = [390, 719, 720, 760, 819, 820, 1199, 1200, 1440];

/** Measures each label's text across all of its text nodes (a Range), plus its segment, the card and overflow. */
async function measureLabels(page: Awaited<ReturnType<typeof open>>) {
  await page.waitForSelector(".c-current .c-stages");
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const card = document.querySelector(".c-current") as HTMLElement;
    const cardBox = card.getBoundingClientRect();
    const segs = [...card.querySelectorAll(".c-stages > .c-seg")].map((e) => e.getBoundingClientRect());
    const row = card.querySelector(".c-stage-labels") as HTMLElement;
    const labels = [...row.children].map((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const rects = [...r.getClientRects()].filter((q) => q.width > 0);
      return {
        text: el.textContent ?? "",
        lines: new Set(rects.map((q) => Math.round(q.top / 2))).size,
        tops: rects.map((q) => q.top),
        left: Math.min(...rects.map((q) => q.left)),
        right: Math.max(...rects.map((q) => q.right)),
        fontSize: parseFloat(getComputedStyle(el).fontSize),
      };
    });
    return {
      visible: row.checkVisibility(),
      labels,
      segs: segs.map((q) => ({ left: q.left, width: q.width })),
      card: { left: cardBox.left, right: cardBox.right },
      barWidth: (card.querySelector(".c-stages") as HTMLElement).getBoundingClientRect().width,
      cardOverflow: card.scrollWidth > card.clientWidth,
      docOverflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
}

type Measured = Awaited<ReturnType<typeof measureLabels>>;
function expectFit(m: Measured, expected: string[], label: string) {
  expect(m.docOverflow, `${label} document overflow`).toBe(false);
  expect(m.cardOverflow, `${label} card overflow`).toBe(false);
  expect(
    m.labels.map((l) => l.text),
    `${label} texts`,
  ).toEqual(expected);
  m.labels.forEach((l, i) => {
    const t = `${label} ${expected[i]}`;
    expect(l.fontSize, `${t} size`).toBeGreaterThanOrEqual(14);
    // One line: every text rect of the label (mark, space and name) shares a top.
    expect(Math.max(...l.tops) - Math.min(...l.tops), `${t} one line`).toBeLessThanOrEqual(TOL);
    expect(Math.abs(l.left - m.segs[i].left), `${t} flush with its segment`).toBeLessThanOrEqual(TOL);
    expect(l.left, `${t} inside card`).toBeGreaterThanOrEqual(m.card.left - TOL);
    expect(l.right, `${t} inside card`).toBeLessThanOrEqual(m.card.right + TOL);
    if (i > 0) expect(l.left - m.labels[i - 1].right, `${t} gap`).toBeGreaterThanOrEqual(8 - TOL);
  });
}

const FIT_CASES: { name: string; snap: ConsoleState; widths: number[]; expected: string[] }[] = [
  {
    name: "implement done",
    snap: fixAfterRedVerify,
    widths: BOUNDARY_WIDTHS,
    expected: ["✓ plan", "✓ implement", "✕ verify", "review", "fix", "merge"],
  },
  {
    name: "implement running",
    snap: snapshot,
    widths: [720, 820, 1200],
    expected: ["✓ plan", "implement", "verify", "review", "fix", "merge"],
  },
  {
    name: "implement failed",
    snap: implementFailed,
    widths: [720, 820, 1200],
    expected: ["✓ plan", "✕ implement", "verify", "review", "fix", "merge"],
  },
  {
    name: "implement pending",
    snap: implementPending,
    widths: [720, 820],
    expected: ["plan", "implement", "verify", "review", "fix", "merge"],
  },
  { name: "one stage", snap: oneStage, widths: [720, 820], expected: ["spec"] },
];

describe("stage labels fit (spec 369)", () => {
  for (const c of FIT_CASES) {
    for (const width of c.widths) {
      it(`${c.name} at ${width}px`, async () => {
        const page = await open(width, 900, "/", c.snap);
        const m = await measureLabels(page);
        const caption = page.locator(".c-current .c-stage-caption");
        expect(await caption.isVisible(), "caption").toBe(width < 720);
        expect(m.visible, "labels visible").toBe(width >= 720);
        if (width >= 720) expectFit(m, c.expected, `${c.name} ${width}`);
        else expect(m.docOverflow).toBe(false);
        if (c.expected.length === 1) {
          // A one-stage claim fills the bar.
          expect(Math.abs(m.segs[0].width - m.barWidth)).toBeLessThanOrEqual(TOL);
        }
        await page.close();
      }, 60_000);
    }
  }

  it.each([390, 820, 1440])(
    "keeps the claim-stage caption with no running stage at %ipx",
    async (width) => {
      const page = await open(width, 900, "/", noRunningStage);
      const m = await measureLabels(page);
      expect(await page.locator(".c-current .c-stage-caption").isVisible()).toBe(true);
      if (width >= 720) expectFit(m, ["plan", "implement", "verify", "review", "fix", "merge"], `none ${width}`);
      await page.close();
    },
    60_000,
  );
});

// Spec 446 AC-7, AC-14: the Hardware screen at 360, 720 and 1200 px, and the way to it from every width.
describe.each([360, 720, 1200])("Hardware at %i px", (width) => {
  it.each([
    ["the largest document", largest],
    ["the USB-only case", usbOnly],
    ["a replacement attempt", replacement3],
  ] as const)(
    "%s: no horizontal overflow, no clipped text, every label whole",
    async (_name, snap) => {
      const page = await open(width, 900, "/hardware", snap);
      try {
        await page.waitForSelector(".hw-stack");
        // Open the one disclosure so its rows are measured too.
        for (const b of await page.locator(".hw-toggle").all()) await b.click();
        const bad = await page.evaluate(() => {
          const out: string[] = [];
          if (document.documentElement.scrollWidth > window.innerWidth) out.push("page scrolls sideways");
          for (const el of document.querySelectorAll<HTMLElement>(".c-inner *")) {
            if (el.closest("svg") || !el.offsetParent) continue;
            const r = el.getBoundingClientRect();
            const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim());
            if (own) {
              if (r.right > window.innerWidth + 1 || r.left < -1) out.push(`outside ${el.tagName}.${el.className}`);
              const cs = getComputedStyle(el);
              if (cs.textOverflow === "ellipsis" || (cs.overflow !== "visible" && el.scrollWidth > el.clientWidth + 1))
                out.push(`clipped ${el.tagName}.${el.className}`);
              if (Number.parseFloat(cs.fontSize) < 14) out.push(`small ${el.tagName}.${el.className}`);
            }
            // A box may be narrower than its text while the text still clears its neighbour (the header's h1); that is checked below.
            if (
              el.tagName !== "H1" &&
              el.clientWidth > 0 &&
              el.scrollWidth > el.clientWidth + 1 &&
              getComputedStyle(el).display !== "inline"
            )
              out.push(`overflows ${el.tagName}.${el.className}`);
          }
          const h1 = document.querySelector<HTMLElement>(".c-header h1");
          const end = document.querySelector<HTMLElement>(".c-header-end");
          if (h1 && end) {
            const range = document.createRange();
            range.selectNodeContents(h1);
            if (range.getBoundingClientRect().right > end.getBoundingClientRect().left)
              out.push("the title overlaps the header's chip");
          }
          // Text of two cells of one row must not overlap.
          for (const row of document.querySelectorAll<HTMLElement>(
            ".hw-rows > li, .hw-actions-grid, .hw-kvs, .hw-matrix tr",
          )) {
            const cells = [...row.children]
              .map((c) => c.getBoundingClientRect())
              .filter((r) => r.width > 0 && r.height > 0);
            for (let i = 0; i < cells.length; i++)
              for (let j = i + 1; j < cells.length; j++) {
                const a = cells[i] as DOMRect;
                const b = cells[j] as DOMRect;
                if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
                  out.push(`overlap in ${row.className}`);
              }
          }
          return [...new Set(out)];
        });
        expect(bad).toEqual([]);
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  it("is reached from the navigation: one press from 720px, More and then Hardware below", async () => {
    const page = await open(width, 900, "/", snapshot);
    try {
      if (width < 720) {
        await page.getByRole("button", { name: "More screens" }).click();
        await page.locator("#hw-more-sheet").getByRole("link", { name: "Hardware" }).click();
      } else {
        await page.locator(".c-rail").getByRole("link", { name: "Hardware" }).click();
      }
      await page.waitForSelector("h1:has-text('Hardware')");
      expect(new URL(page.url()).pathname).toBe("/hardware");
    } finally {
      await page.close();
    }
  }, 60_000);
});
