import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const pkgDir = resolve(import.meta.dirname, "..");
const repoRoot = resolve(pkgDir, "..", "..");
const bin = join(dirname(require.resolve("storybook/package.json")), "dist", "bin", "dispatcher.js");
const temp = mkdtempSync(join(tmpdir(), "panelator-catalogue-test-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

type Entry = { id: string; importPath: string; type: string };

// Storybook's index-only command: no Vite build, no browser.
async function index(name: string, designDir?: string): Promise<Entry[]> {
  const out = join(temp, `${name}.json`);
  const { PANELATOR_DESIGN_DIR: _unset, ...rest } = process.env;
  const env: NodeJS.ProcessEnv = { ...rest, STORYBOOK_DISABLE_TELEMETRY: "1" };
  if (designDir) env.PANELATOR_DESIGN_DIR = designDir;
  await run(
    process.execPath,
    [bin, "index", "--config-dir", join(pkgDir, ".storybook"), "--output-file", out, "--disable-telemetry", "--quiet"],
    { cwd: pkgDir, env },
  );
  return Object.values(JSON.parse(readFileSync(out, "utf8")).entries) as Entry[];
}

function storiesFiles(specsRoot: string): string[] {
  const files: string[] = [];
  for (const spec of readdirSync(specsRoot)) {
    let names: string[];
    try {
      names = readdirSync(join(specsRoot, spec, "design"));
    } catch {
      continue;
    }
    for (const n of names) if (n.endsWith(".stories.tsx")) files.push(join(specsRoot, spec, "design", n));
  }
  return files.sort();
}

describe("design-stage catalogue (spec 029 AC-6)", () => {
  it("indexes every spec's stories with unique ids", { timeout: 120_000 }, async () => {
    const entries = await index("full");
    const ids = entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    const indexed = new Set(entries.map((e) => resolve(pkgDir, e.importPath)));
    const expected = [
      ...storiesFiles(join(repoRoot, "specs")),
      ...storiesFiles(join(pkgDir, "test", "fixtures", "specs")),
    ];
    expect(expected.length).toBeGreaterThan(0);
    for (const f of expected) expect(indexed.has(f), relative(repoRoot, f)).toBe(true);
  });

  it("keeps same-titled stories of different specs apart", { timeout: 120_000 }, async () => {
    const entries = await index("same-titles");
    const byId = new Map(entries.map((e) => [e.id, e.importPath]));
    const where = (id: string) => byId.get(id)?.replace(/^(\.\.\/)+/, "");
    for (const spec of ["051-console", "112-web-app-skeleton", "115-simulator-engine"]) {
      expect(where(`${spec}-home--default`)).toBe(`specs/${spec}/design/home.stories.tsx`);
    }
    for (const spec of ["230-layout-editor", "241-web-login-and-boards"]) {
      for (const state of ["default", "loading", "empty", "failed"]) {
        expect(where(`${spec}-boards--${state}`)).toBe(`specs/${spec}/design/boards.stories.tsx`);
      }
    }
    expect(byId.has("fixtures-900-fixture-sample--default")).toBe(true);
  });

  it("single-design mode selects only that directory with an empty prefix", { timeout: 120_000 }, async () => {
    const dir = join(pkgDir, "test", "fixtures", "specs", "900-fixture", "design");
    const entries = await index("single", dir);
    expect(entries.map((e) => e.id).sort()).toEqual(["sample--default", "sample--empty"]);
  });
});
