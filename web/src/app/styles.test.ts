import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";

// Spec 266: a class the cleared theme cannot serve fails here, instead of silently producing no rule.

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, "..");
const repoRoot = resolve(here, "../../..");
const cssPath = join(here, "styles.css");
const tailwindIndex = createRequire(import.meta.url).resolve("tailwindcss/index.css");

const CLEARING = "--*: initial;";
const appCss = readFileSync(cssPath, "utf8");
const referenceCss = appCss.replace(/^.*--\*:\s*initial;.*\n?/m, "");

async function compiler(css: string) {
  return compile(css, {
    base: dirname(tailwindIndex),
    loadStylesheet: async (id: string, base: string) => {
      if (id === "tailwindcss") {
        return { path: tailwindIndex, base: dirname(tailwindIndex), content: readFileSync(tailwindIndex, "utf8") };
      }
      throw new Error(`unexpected stylesheet ${id} from ${base}`);
    },
  });
}

async function producers() {
  const app = await compiler(appCss);
  const ref = await compiler(referenceCss);
  // build() accumulates every candidate it has seen, so a token produces a rule when the output changes.
  let lastApp = app.build([]);
  let lastRef = ref.build([]);
  const cache = new Map<string, boolean>();
  return (token: string): boolean => {
    let v = cache.get(token);
    if (v === undefined) {
      const nextRef = ref.build([token]);
      const inRef = nextRef !== lastRef;
      lastRef = nextRef;
      const nextApp = app.build([token]);
      const inApp = nextApp !== lastApp;
      lastApp = nextApp;
      v = inRef && !inApp;
      cache.set(token, v);
    }
    return v;
  };
}

function tokenize(text: string): string[] {
  return text.split(/\s+|["'`{}]|\$\{/).filter(Boolean);
}

function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("the app's cleared theme", () => {
  it("still has the theme-clearing line, so the reference differs", () => {
    expect(
      appCss.includes(CLEARING),
      "the theme-clearing line `--*: initial;` was not found in styles.css; this check must be revisited",
    ).toBe(true);
    expect(referenceCss).not.toBe(appCss);
  });

  it("fails what the cleared theme cannot serve and passes the rest", async () => {
    const fails = await producers();
    for (const t of ["min-w-0", "p-0", "gap-0", "inset-0", "top-0", "p-5", "md:flex", "text-red-500", "tablet:p-0"]) {
      expect(fails(t), t).toBe(true);
    }
    for (const t of [
      "p-4",
      "-ml-1",
      "min-w-[0px]",
      "inset-y-[0px]",
      "tablet:p-6",
      "min-h-tap",
      "max-w-reading",
      "text-muted",
      "border-0",
      "z-10",
      "grid-cols-2",
      "flex",
      "w-full",
      "className=",
      "aria-label",
      "panelator",
    ]) {
      expect(fails(t), t).toBe(false);
    }
  }, 60_000);

  it("is asked for no class it cannot serve in web/src", async () => {
    const fails = await producers();
    const self = join(here, "styles.test.ts");
    const found: string[] = [];
    for (const file of files(srcDir)) {
      if (file === self) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const token of tokenize(line)) {
          if (!/^[A-Za-z\-!@[]/.test(token)) continue;
          if (fails(token)) found.push(`${relative(repoRoot, file)}:${i + 1} ${token}`);
        }
      });
    }
    const message = `${found.join("\n")}\nThe app's theme has only the token steps: zero is written [0px] (as in min-w-[0px]); any other value is a token of the set or a change to the set through a design.`;
    expect(found, message).toEqual([]);
  }, 60_000);
});
