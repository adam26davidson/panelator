// Spec 412 AC-6 item 2: spec 241's design draws nothing outside the names its record gives,
// and the app stylesheet carries the nine names spec 412 added.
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
