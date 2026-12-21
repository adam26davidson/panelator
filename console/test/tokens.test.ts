import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Spec 215: every colour of the console comes from a token of spec 051's design.
const root = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const TOKENS_HTML = "specs/051-console/design/tokens.html";
const KIT = "specs/051-console/design/console-kit.tsx";
const STYLES = "console/src/app/styles.css";

const kitCss = (): string => {
  const m = /const CSS = `([\s\S]*?)`;/.exec(read(KIT));
  if (!m) throw new Error(`${KIT}: no CSS template string`);
  return m[1] ?? "";
};
const htmlRoot = (): string => {
  const m = /:root\s*\{([\s\S]*?)\n\s*\}/.exec(read(TOKENS_HTML));
  if (!m) throw new Error(`${TOKENS_HTML}: no :root block`);
  return m[1] ?? "";
};

const declarations = (css: string): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    const list = out.get(m[1] as string) ?? [];
    list.push((m[2] as string).trim().replace(/\s+/g, " ").toLowerCase());
    out.set(m[1] as string, list);
  }
  return out;
};
const colours = (css: string) => new Map([...declarations(css)].filter(([name]) => name.startsWith("--color-")));

const LITERAL = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-f])|\b(?:rgba?|hsla?)\(/gi;
const NEW_TOKENS: Record<string, string> = {
  "--color-on-solid": "#ffffff",
  "--color-warn-border": "#f0d4a4",
  "--color-danger-border": "#f4c1bc",
};

// Spec 364: metadata describes the landed measurements, not new layout choices.
const SIZE_SCALE = [1, 2, 3, 5, 10, 18, 22, 30, 36, 38, 40, 44, 48, 50, 52, 56, 60, 72, 120, 128, 132, 140, 148, 150, 168, 180, 200, 224, 230, 300, 420, 440, 480, 880, 1160];
const MEASUREMENTS: Record<string, string> = {
  ...Object.fromEntries(SIZE_SCALE.map((n) => [`--size-${n}`, `${n}px`])),
  "--text-page-mobile": "24px",
  "--radius-2": "2px",
  "--radius-3": "3px",
  "--radius-5": "5px",
  "--radius-pill": "999px",
  "--radius-circle": "50%",
};
const BREAKPOINTS = { "--bp-tablet": "720px", "--bp-desktop": "1200px", "--bp-tablet-max": "1199px" };
const BASE = "tools/design-stage/src/tokens.css";
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const mediaConditions = (css: string) => [...withoutComments(css).matchAll(/@media\s+([^{}]+)\{/g)].map((m) => (m[1] ?? "").trim());
const checkMedia = (source: string, css: string): string[] => {
  const allowed = new Set([
    "(min-width: 720px)", "(min-width: 1200px)", "(max-width: 1199px)",
    "(min-width: 720px) and (max-width: 1199px)",
  ]);
  return mediaConditions(css).filter((condition) => !allowed.has(condition.replace(/\s+/g, " ")))
    .map((condition) => `${source}: media condition ${condition} is outside the named direction/bounds`);
};
const tokenRows = () => [...read(TOKENS_HTML).matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1] ?? "");

const checkRecord = (file: string, css: string) => {
  const decl = declarations(css);
  for (const [name, value] of Object.entries({ ...MEASUREMENTS, ...BREAKPOINTS })) {
    expect({ file, name, values: decl.get(name) }).toEqual({ file, name, values: [value] });
  }
};

describe("the console's measurement record (spec 364)", () => {
  it("mirrors the named metadata in app and kit without flattening the responsive rail width", () => {
    for (const [file, css] of [[STYLES, read(STYLES)], [KIT, kitCss()]] as const) {
      checkRecord(file, css);
      expect(declarations(css).get("--rail-w"), file).toEqual(["208px", "240px"]);
      expect(css, file).toMatch(/@media\s*\(min-width:\s*1200px\)\s*\{\s*\.c-root\s*\{\s*--rail-w:\s*240px;/);
      for (const [condition, token] of [["min-width: 720px", "--bp-tablet"], ["min-width: 1200px", "--bp-desktop"], ["max-width: 1199px", "--bp-tablet-max"]]) {
        expect(css, file).toContain(`${condition} -> ${token}`);
      }
      for (const name of Object.keys({ ...MEASUREMENTS, ...BREAKPOINTS })) {
        expect(css, `${file} ${name} is metadata only`).not.toContain(`var(${name})`);
      }
    }
  });
  it("keeps base measurement definitions, with only the console breakpoint overrides", () => {
    const base = declarations(read(BASE));
    expect(base.get("--bp-tablet")).toEqual(["820px"]);
    expect(base.get("--bp-desktop")).toEqual(["1440px"]);
    for (const [file, css] of [[TOKENS_HTML, htmlRoot()], [STYLES, read(STYLES)], [KIT, kitCss()]] as const) {
      const own = declarations(css);
      // Kit intentionally inherits the base properties that it does not declare.
      const effective = file === KIT ? new Map([...base, ...own]) : own;
      for (const [name, values] of base) {
        if (!values.every((value) => /^\d+(?:\.\d+)?(?:px|%)$/.test(value))) continue;
        expect({ file, name, values: effective.get(name) }).toEqual({ file, name, values: name in BREAKPOINTS ? [BREAKPOINTS[name as keyof typeof BREAKPOINTS]] : values });
      }
    }
  });

  it("checks every real media condition, its direction and its conjunctions, not mapping comments", () => {
    for (const [file, css, expectedCount] of [[STYLES, read(STYLES), 18], [KIT, kitCss(), 15]] as const) {
      expect(mediaConditions(css), file).toHaveLength(expectedCount);
      expect(checkMedia(file, css)).toEqual([]);
      for (const condition of ["(min-width: 720px)", "(min-width: 1200px)", "(max-width: 1199px)", "(min-width: 720px) and (max-width: 1199px)"]) {
        expect(mediaConditions(css), file).toContain(condition);
      }
    }
  });

  it.each(["(min-width: 820px)", "(max-width: 720px)", "(min-width: var(--bp-tablet))", "(min-width: 720px) or (max-width: 1199px)", "(width < 1200px)"])("rejects changed media condition %s with a source diagnostic", (condition) => {
    expect(checkMedia("negative.css", `/* @media (min-width: 720px) {} */ @media ${condition} { .x { width: 8px; } }`)).toEqual([
      `negative.css: media condition ${condition} is outside the named direction/bounds`,
    ]);
  });

  it("explicitly declares and names each measurement and console breakpoint on the token page", () => {
    checkRecord(TOKENS_HTML, htmlRoot());
    expect(declarations(htmlRoot()).get("--rail-w")).toEqual(["208px"]);
    for (const [name, value] of Object.entries({ ...MEASUREMENTS, ...BREAKPOINTS, "--rail-w": "208px" })) {
      const rows = tokenRows().filter((row) => row.includes(`<code>${name}</code>`));
      expect(rows, name).toHaveLength(1);
      expect(rows[0], name).toContain(value);
      expect(rows[0], name).toMatch(/<td>[^<]+<\/td>/);
    }
    const html = read(TOKENS_HTML);
    for (const text of ["&lt; 720px", "720–1199px", "≥ 1200px", "Rendered at", "820 × 1180", "1440 × 900", "inclusive", "render sizes, not thresholds", "240px", "blocked-row", "waiting-message", "exact value and unit", "radius token"]) {
      expect(html, text).toContain(text);
    }
    expect(tokenRows().find((row) => row.includes("--text-page-mobile"))).toContain("page title (mobile)");
    expect(tokenRows().find((row) => row.includes("--radius-pill"))).toContain("pill");
    expect(tokenRows().find((row) => row.includes("--size-44"))).toContain("tap target");
  });
});

describe("the console's colours come from tokens (spec 215)", () => {
  it("has no colour literal outside a token declaration", () => {
    const stripped = (css: string) => css.replace(/--[\w-]+\s*:[^;]*;/g, "");
    const found: string[] = [];
    for (const [file, css] of [
      [KIT, kitCss()],
      [STYLES, read(STYLES)],
    ] as const) {
      for (const lit of stripped(css).match(LITERAL) ?? []) found.push(`${file}: ${lit}`);
    }
    expect(found).toEqual([]);
  });

  it("declares the three new tokens in all three places", () => {
    const places = { [TOKENS_HTML]: htmlRoot(), [KIT]: kitCss(), [STYLES]: read(STYLES) };
    for (const [file, css] of Object.entries(places)) {
      const decl = declarations(css);
      for (const [name, value] of Object.entries(NEW_TOKENS)) {
        expect({ file, name, values: decl.get(name) }).toEqual({ file, name, values: [value] });
      }
    }
  });

  it("keeps one token set across tokens.html, the kit and the stylesheet", () => {
    const html = colours(htmlRoot());
    const styles = colours(read(STYLES));
    expect([...styles].sort()).toEqual([...html].sort());
    for (const [name, values] of colours(kitCss())) expect({ name, values }).toEqual({ name, values: html.get(name) });
  });
});
