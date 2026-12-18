/** The pure selection of spec 263: which tests and package checks a diff's paths reach. */

export type Rule = "docs" | "shared" | "related" | "package" | "agents" | "wire" | "web" | "other";

export interface PackageInfo {
  dir: string;
  name: string;
  scripts: string[];
  testFiles: string[];
}

export interface SelectInput {
  changed: { path: string; exists: boolean }[];
  /** The test files of the root `test:docs` script. */
  docsFiles: string[];
  /** The test files vitest selects for `--changed <base>`, or the error that stopped it. */
  related: string[] | Error;
  e2eNames: string[];
  packages: PackageInfo[];
  schedulerTestFiles: string[];
  /** Test files under tools/ whose source names a path under agents/. */
  agentsTestFiles: string[];
}

export interface Selection {
  mode: "docs" | "full" | "affected";
  reasons: { path: string; rule: Rule }[];
  files: string[];
  /** The vitest projects of a run in the mode `affected`: `tests`, and `web` when the web checks are selected (spec 278). */
  projects: string[];
  checks: { pkg: string; script: string }[];
  fallback?: string;
}

const DOCS_DIRS = ["specs/", "docs/designs/", "docs/decisions/"];
const DOCS_FILES = ["docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md"];
const EVENT_KINDS = "tools/scheduler/test/e2e-event-kinds.test.ts";
const WIRE = "web/src/shared/api/wire.gen.ts";
const WEB_CHECKS = "web/checks.test.ts";
const SHARED_FILES = [EVENT_KINDS, "tools/scheduler/test/helpers/e2e-files.ts", "tools/scheduler/test/helpers/suite-projects.ts"];

export function isDocsPath(path: string): boolean {
  return path.endsWith(".md") && (DOCS_DIRS.some((d) => path.startsWith(d)) || DOCS_FILES.includes(path));
}

function isShared(path: string): boolean {
  if (!path.includes("/") || path.startsWith(".github/") || SHARED_FILES.includes(path)) return true;
  const last = path.slice(path.lastIndexOf("/") + 1);
  return last === "package.json" || /^tsconfig.*\.json$/.test(last) || /^vitest\.config\..*/.test(last);
}

export function selectTests(input: SelectInput): Selection {
  const { packages } = input;
  const packageOf = (path: string): PackageInfo | undefined => packages.find((p) => path.startsWith(`${p.dir}/`));
  const reasons: Selection["reasons"] = [];
  const touched = new Map<string, PackageInfo>();
  const files = new Set<string>();
  let docs = false;
  let wholeSuite = false;
  let relatedNeeded = false;

  for (const { path, exists } of input.changed) {
    const pkg = packageOf(path);
    let rule: Rule;
    if (isDocsPath(path)) rule = "docs";
    else if (isShared(path)) rule = "shared";
    else if (pkg && /\.tsx?$/.test(path) && exists) rule = "related";
    else if (pkg) rule = "package";
    else if (path.startsWith("agents/")) rule = "agents";
    else if (path === WIRE) rule = "wire";
    else if (path.startsWith("web/")) rule = "web";
    else rule = "other";
    reasons.push({ path, rule });

    if (rule === "docs") {
      docs = true;
      input.docsFiles.forEach((f) => files.add(f));
    } else if (rule === "shared" || rule === "other") wholeSuite = true;
    else if (rule === "related" && pkg) {
      relatedNeeded = true;
      touched.set(pkg.dir, pkg);
    } else if (rule === "package" && pkg) {
      touched.set(pkg.dir, pkg);
      pkg.testFiles.forEach((f) => files.add(f));
    } else if (rule === "agents") {
      for (const f of [...input.schedulerTestFiles, ...input.docsFiles, ...input.agentsTestFiles]) files.add(f);
    } else if (rule === "wire") {
      packages.find((p) => p.dir === "tools/schema-types")?.testFiles.forEach((f) => files.add(f));
      files.add(WEB_CHECKS);
    } else if (rule === "web") files.add(WEB_CHECKS);
  }

  const checks: Selection["checks"] = [];
  for (const pkg of touched.values()) {
    for (const script of ["typecheck", "lint"]) if (pkg.scripts.includes(script)) checks.push({ pkg: pkg.name, script });
  }

  let fallback: string | undefined;
  if (relatedNeeded) {
    if (input.related instanceof Error) {
      fallback = `could not select the related test files: ${input.related.message}`;
    } else {
      for (const f of input.related) {
        if (packageOf(f) || f === WEB_CHECKS) files.add(f);
      }
    }
  }

  if (fallback !== undefined || wholeSuite) {
    return { mode: "full", reasons, files: [], projects: [], checks, ...(fallback !== undefined ? { fallback } : {}) };
  }
  if (docs && reasons.every((r) => r.rule === "docs")) {
    return { mode: "docs", reasons, files: [...input.docsFiles], projects: [], checks: [] };
  }

  const changedPaths = new Set(input.changed.map((c) => c.path));
  const chains = new Set(input.e2eNames.map((n) => `tools/scheduler/test/${n}.test.ts`));
  const selected = [...files].filter((f) => f !== EVENT_KINDS && !(chains.has(f) && !changedPaths.has(f))).sort();
  const projects = selected.includes(WEB_CHECKS) ? ["tests", "web"] : ["tests"];
  return { mode: "affected", reasons, files: selected, projects, checks };
}
