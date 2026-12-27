// Spec 412 AC-6 item 2: spec 241's design draws nothing outside the names its record gives,
// and the app stylesheet carries the nine names spec 412 added.
// Spec 553 AC-5: the landed designs of specs 230, 248, 249, 378, 379 and 382 and the app name every length they draw.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const designDir = join(root, "specs/241-web-login-and-boards/design");
const record = readFileSync(join(designDir, "tokens.html"), "utf8");
const appCss = readFileSync(join(here, "styles.css"), "utf8");
const sources = readdirSync(designDir)
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ file: f, text: readFileSync(join(designDir, f), "utf8") }));

const added: Record<string, string> = {
  "--color-drop": "#000000a0",
  "--size-claim": "1040px",
  "--size-code-panel": "320px",
  "--size-fact-term": "176px",
  "--size-placeholder-xs": "88px",
  "--size-placeholder-sm": "96px",
  "--size-placeholder-md": "112px",
  "--size-placeholder-lg": "128px",
  "--size-mark-drop": "3px",
};

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");
const declarations = (block: string) => {
  const out = new Map<string, string>();
  for (const m of stripComments(block).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}]+?)\s*;/g))
    out.set(m[1] as string, m[2] as string);
  return out;
};
const recordRoot = (() => {
  const start = record.indexOf(":root");
  return record.slice(start, record.indexOf("}", start));
})();
const recordDecls = declarations(recordRoot);

describe("spec 241's token record and the app stylesheet (spec 412)", () => {
  it("declares the nine added names with the same values in both, and records each in a code element", () => {
    const appDecls = declarations(appCss);
    for (const [name, value] of Object.entries(added)) {
      expect(recordDecls.get(name), `tokens.html :root ${name}`).toBe(value);
      expect(appDecls.get(name), `styles.css ${name}`).toBe(value);
      expect(record, `tokens.html code element for ${name}`).toContain(`<code>${name}</code>`);
    }
  });

  it("draws only lengths the record names in the design sources", () => {
    const named = new Set<string>();
    for (const value of recordDecls.values()) if (/^-?\d+(\.\d+)?px$/.test(value)) named.add(value);
    const met = new Set<string>();
    for (const { file, text } of sources) {
      for (const bracket of text.matchAll(/\[[^\]\s]*\]/g)) {
        for (const m of bracket[0].matchAll(/(\d+(?:\.\d+)?)px/g)) {
          const length = `${m[1]}px`;
          met.add(length);
          expect(length === "0px" || named.has(length), `${file}: ${length} in ${bracket[0]}`).toBe(true);
        }
      }
    }
    expect(met.size).toBeGreaterThan(0);
  });

  it("holds no literal colour in the design sources", () => {
    for (const { file, text } of sources) {
      expect(text.match(/#[0-9a-fA-F]{3,8}\b/), `${file} holds a literal colour`).toBeNull();
    }
  });

  it("holds no literal drop colour in the app", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walk(join(dir, e.name))
          : e.name.endsWith(".tsx") && !e.name.includes(".test.")
            ? [join(dir, e.name)]
            : [],
      );
    for (const file of walk(resolve(here, ".."))) {
      expect(readFileSync(file, "utf8").includes("#000000a0"), `${file} holds the literal drop colour`).toBe(false);
    }
  });
});

// Spec 553 AC-5.
const tokensOf = (spec: string) => {
  const text = readFileSync(join(root, "specs", spec, "design/tokens.html"), "utf8");
  const start = text.indexOf(":root");
  return { text, decls: declarations(text.slice(start, text.indexOf("}", start))) };
};
const record230 = tokensOf("230-layout-editor");
const record248 = tokensOf("248-web-board-timezone");
const names230: Record<string, string> = {
  "--size-screen-select": "240px",
  "--size-placeholder-xl": "160px",
  "--size-placeholder-2xl": "200px",
  "--size-loading-bar": "86px",
  "--size-loading-bar-wide": "78px",
  "--size-handle-offset": "9px",
};
const names248: Record<string, string> = {
  "--size-zone-choice": "248px",
  "--size-button-placeholder": "168px",
};
const designSet = [
  "230-layout-editor",
  "248-web-board-timezone",
  "249-editor-preview-in-board-timezone",
  "378-simulator-fonts-animations-storage-and-logs",
  "379-web-assets-and-pickers",
  "382-web-widget-logs-and-errors",
].flatMap((spec) => {
  const dir = join(root, "specs", spec, "design");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => ({ file: `${spec}/${f}`, text: readFileSync(join(dir, f), "utf8") }));
});
const walkTsx = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? walkTsx(join(dir, e.name))
      : e.name.endsWith(".tsx") && !e.name.includes(".test.")
        ? [join(dir, e.name)]
        : [],
  );
const appSet = walkTsx(resolve(here, "..")).map((f) => ({
  file: f.slice(root.length + 1),
  text: readFileSync(f, "utf8"),
}));
const brackets = (text: string) => [...text.matchAll(/\[[^\]\s]*\]/g)].map((m) => m[0]);

describe("the landed designs and the app name their sizes (spec 553)", () => {
  it("declares the eight names with the same values in the records and the app stylesheet", () => {
    const appDecls = declarations(appCss);
    for (const [rec, names] of [
      [record230, names230],
      [record248, names248],
    ] as const) {
      for (const [name, value] of Object.entries(names)) {
        expect(rec.decls.get(name), `tokens.html :root ${name}`).toBe(value);
        expect(rec.text, `tokens.html code element for ${name}`).toContain(`<code>${name}</code>`);
        expect(appDecls.get(name), `styles.css ${name}`).toBe(value);
      }
    }
  });

  for (const [label, set] of [
    ["design sources", designSet],
    ["app sources", appSet],
  ] as const) {
    it(`draws only named lengths in the ${label}`, () => {
      const named = new Set<string>();
      for (const value of declarations(appCss).values()) if (/^\d+(\.\d+)?px$/.test(value)) named.add(value);
      let met = 0;
      for (const { file, text } of set) {
        for (const bracket of brackets(text)) {
          for (const m of bracket.matchAll(/(\d+(?:\.\d+)?)px/g)) {
            met++;
            const length = `${m[1]}px`;
            expect(length === "0px" || named.has(length), `${file}: ${length} in ${bracket}`).toBe(true);
          }
        }
      }
      expect(met).toBeGreaterThan(0);
    });

    it(`holds no literal colour in a class of the ${label}`, () => {
      for (const { file, text } of set) {
        for (const bracket of brackets(text)) {
          expect(bracket.match(/#[0-9a-fA-F]{3,8}\b/), `${file}: ${bracket}`).toBeNull();
        }
      }
    });
  }
});
