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
