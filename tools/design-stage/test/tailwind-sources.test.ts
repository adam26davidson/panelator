import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";
import { expect, it } from "vitest";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const utilities = ["before:block", "before:h-[0px]", "before:content-['spec577-source-probe']"];
const marker = "spec577-non-utility-marker";

// Match an actual class rule, not text in a comment or a content declaration.
// Tailwind can retain nested &::before rules or flatten the pseudo-element selector.
function classRule(css: string, candidate: string): string | undefined {
  const selector = `.${candidate.replace(/[^\w-]/g, "\\$&")}`;
  const literal = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[}\\s])${literal}(?::{1,2}before)?\\s*\\{`).exec(css);
  if (!match) return undefined;
  const start = css.indexOf("{", match.index);
  let depth = 1;
  for (let end = start + 1; end < css.length; end++) {
    if (css[end] === "{") depth++;
    if (css[end] === "}" && --depth === 0) return css.slice(start + 1, end);
  }
  throw new Error(`Unclosed CSS rule for ${candidate}`);
}

it("scans a revising design only when its own stylesheet declares the source (spec 577 AC-4)", async () => {
  // In the worktree, outside the catalogue's fixture-spec roots. Each build has
  // different paths and a fresh plugin/compiler, so candidates cannot leak back.
  const temporary = await mkdtemp(join(packageDir, ".tailwind-sources-"));
  try {
    async function compile(name: string, source: boolean): Promise<string> {
      const root = join(temporary, name);
      const landed = join(root, "landed", "design");
      const revising = join(root, "revising", "design");
      await mkdir(landed, { recursive: true });
      await mkdir(revising, { recursive: true });
      await writeFile(join(landed, "design.css"), '@import "tailwindcss" source(none);\n@source "./";\n');
      await writeFile(
        join(landed, "original.stories.tsx"),
        'export const Original = () => <div className="block" />;\n',
      );
      await writeFile(
        join(revising, "revision.stories.tsx"),
        `import "./design.css";\nexport const Revision = () => <div className="${utilities.join(" ")} ${marker}" />;\n`,
      );
      await writeFile(
        join(revising, "design.css"),
        `@import "../../landed/design/design.css";\n${source ? '@source "./";\n' : ""}`,
      );
      const result = await build({
        root,
        configFile: false,
        envFile: false,
        publicDir: false,
        cacheDir: join(root, ".vite"),
        logLevel: "silent",
        plugins: [tailwindcss()],
        build: {
          write: false,
          outDir: join(root, "dist"),
          minify: false,
          cssMinify: false,
          rollupOptions: { input: join(revising, "design.css") },
        },
      });
      if ("close" in result) throw new Error("Expected a completed build, not a watcher");
      const css = (Array.isArray(result) ? result : [result])
        .flatMap((bundle) =>
          bundle.output.flatMap((asset) =>
            asset.type === "asset" && asset.fileName.endsWith(".css") ? [String(asset.source)] : [],
          ),
        )
        .join("\n");
      expect(css, "Vite must emit a CSS asset").not.toBe("");
      expect(classRule(css, "block"), "the landed directory is scanned in both builds").toMatch(
        /display\s*:\s*block\s*;/,
      );
      expect(classRule(css, marker), "a non-utility marker need not generate a rule").toBeUndefined();
      return css;
    }

    const missing = await compile("negative", false);
    for (const utility of utilities) expect(classRule(missing, utility), utility).toBeUndefined();

    const covered = await compile("positive", true);
    const display = classRule(covered, utilities[0]);
    const height = classRule(covered, utilities[1]);
    const content = classRule(covered, utilities[2]);
    expect(display).toMatch(/display\s*:\s*block\s*;/);
    expect(height).toMatch(/height\s*:\s*0(?:px)?\s*;/);
    expect(content).toMatch(/--tw-content\s*:\s*["']spec577-source-probe["']\s*;/);
    expect(content).toMatch(/(?:^|[;{])\s*content\s*:\s*var\(--tw-content\)\s*;/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}, 30_000);
