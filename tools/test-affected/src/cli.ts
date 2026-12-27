/**
 * `pnpm test:affected` (spec 263): run the test files and package checks that the diff's paths reach, and the whole
 * suite when the diff touches a shared path. Run with plain `node`: type stripping only, no enums.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { E2E_FILES } from "../../scheduler/test/helpers/e2e-files.ts";
import { vitestRun } from "./command.ts";
import { namedPaths } from "./names.ts";
import { exitCodeFor, GroupRunner, STOP_SIGNALS, StoppedError } from "./process-group.ts";
import { selectTests, type PackageInfo, type Selection } from "./select.ts";

const runner = new GroupRunner();
const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

const DOCS_PREFIX = "vitest run --project tests ";

/** pnpm may be a shell wrapper without a shebang, which execvp cannot run; so the commands go through a shell. */
const quote = (a: string): string => `'${a.replace(/'/g, `'\\''`)}'`;
const sh = (cmd: string, args: string[]): string => [cmd, ...args].map(quote).join(" ");

function git(root: string | undefined, args: string[]): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

const lines = (s: string): string[] => s.split("\n").filter((l) => l !== "");

function listTestFiles(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const p = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".test.ts")) out.push(p);
    }
  };
  if (existsSync(join(root, dir))) walk(dir);
  return out.sort();
}

function readPackages(root: string): PackageInfo[] {
  const out: PackageInfo[] = [];
  for (const e of readdirSync(join(root, "tools"), { withFileTypes: true })) {
    const pj = join(root, "tools", e.name, "package.json");
    if (!e.isDirectory() || !existsSync(pj)) continue;
    const json = JSON.parse(readFileSync(pj, "utf8")) as { name?: string; scripts?: Record<string, string> };
    out.push({
      dir: `tools/${e.name}`,
      name: json.name ?? e.name,
      scripts: Object.keys(json.scripts ?? {}),
      testFiles: listTestFiles(root, `tools/${e.name}`),
    });
  }
  return out;
}

async function findSelection(): Promise<{ root: string; base: string; changedPaths: string[]; selection: Selection }> {
  const root = git(undefined, ["rev-parse", "--show-toplevel"]).trim();
  const base = git(root, ["merge-base", "HEAD", "origin/main"]).trim();
  const changedPaths = [
    ...new Set([
      ...lines(git(root, ["diff", "--name-only", "--no-renames", base])),
      ...lines(git(root, ["ls-files", "--others", "--exclude-standard"])),
    ]),
  ].sort();
  const pkgJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const docsScript = pkgJson.scripts?.["test:docs"] ?? "";
  if (!docsScript.startsWith(DOCS_PREFIX)) throw new Error(`root test:docs script does not start with "${DOCS_PREFIX}"`);
  const present = (f: string): boolean => existsSync(join(root, f));
  const docsFiles = docsScript.slice(DOCS_PREFIX.length).split(" ").filter((f) => f !== "" && present(f));
  const packages = readPackages(root);
  const schedulerTestFiles = listTestFiles(root, "tools/scheduler/test");
  const texts = packages.flatMap((p) => p.testFiles).map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));
  const agentsTestFiles = texts.filter((t) => /agents\/[A-Za-z0-9_.-]/.test(t.text)).map((t) => t.file);
  const named = texts.map((t) => ({ file: t.file, paths: namedPaths(t.file, t.text) }));
  const e2eNames = [...E2E_FILES];
  const changed = changedPaths.map((path) => ({ path, exists: present(path) }));
  const input = { changed, docsFiles, related: [] as string[] | Error, e2eNames, packages, schedulerTestFiles, agentsTestFiles, namedPaths: named };
  if (selectTests(input).reasons.some((r) => r.rule === "related")) {
    await tick();
    try {
      const r = await runner.run(sh("pnpm", ["exec", "vitest", "list", "--filesOnly", "--json", "--project", "tests", "--changed", base]), {
        cwd: root,
        env: process.env,
        capture: true,
      });
      if (r.error) throw r.error;
      if (r.status !== 0) throw new Error(`vitest list exited ${r.status}: ${r.stderr.trim()}`);
      const start = r.stdout.indexOf("[");
      const parsed: unknown = JSON.parse(r.stdout.slice(start));
      if (!Array.isArray(parsed)) throw new Error("vitest list did not print a JSON array");
      input.related = parsed.map((e: { file: string }) => relative(root, e.file));
    } catch (err) {
      if (err instanceof StoppedError) throw err;
      input.related = err instanceof Error ? err : new Error(String(err));
    }
  }
  return { root, base, changedPaths, selection: selectTests(input) };
}

function describeSelection(base: string | undefined, sel: Selection): string[] {
  const out = [`test:affected: base ${base ?? "unknown"}`];
  for (const r of sel.reasons) out.push(`  ${r.rule.padEnd(8)} ${r.path}`);
  for (const n of sel.named) out.push(`  ${"named".padEnd(8)} ${n.path} by ${n.file}`);
  if (sel.fallback !== undefined) out.push(`reason for the whole suite: ${sel.fallback}`);
  out.push(`mode: ${sel.mode}`);
  if (sel.mode === "full") out.push("test files: the whole suite");
  else {
    out.push(`test files (${sel.files.length}):`);
    for (const f of sel.files) out.push(`  ${f}`);
    if (sel.files.length === 0) out.push("  no test file selected");
  }
  out.push(`package checks (${sel.checks.length}):`);
  for (const c of sel.checks) out.push(`  pnpm -F ${c.pkg} ${c.script}`);
  return out;
}

async function runPart(root: string | undefined, cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  await tick();
  if (runner.signal !== undefined) throw new StoppedError();
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  const r = await runner.run(sh(cmd, args), { cwd: root, env });
  return r.status === 0;
}

async function main(argv: string[]): Promise<number | undefined> {
  const unknown = argv.filter((a) => a !== "--dry-run");
  if (unknown.length > 0) {
    console.error(`test:affected: unknown argument ${unknown.join(" ")}; the only argument is --dry-run`);
    return 2;
  }
  const dry = argv.includes("--dry-run");
  const t0 = Date.now();
  const onSignal = (sig: (typeof STOP_SIGNALS)[number]): void => {
    const first = runner.signal === undefined;
    const done = runner.stop(sig);
    if (!first) return;
    void done.then(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      console.log(`test:affected: stopped by ${sig} after ${s} s`);
      if (runner.leftover !== undefined) console.log(`test:affected: process group ${runner.leftover} still has processes`);
      process.exit(exitCodeFor(sig));
    });
  };
  for (const sig of STOP_SIGNALS) process.on(sig, () => onSignal(sig));
  let root: string | undefined;
  let base: string | undefined;
  let selection: Selection;
  try {
    ({ root, base, selection } = await findSelection());
  } catch (err) {
    if (err instanceof StoppedError) return undefined;
    selection = {
      mode: "full",
      reasons: [],
      files: [],
      projects: [],
      checks: [],
      named: [],
      fallback: err instanceof Error ? err.message : String(err),
    };
    root = undefined;
  }
  await tick();
  if (runner.signal !== undefined) return undefined;
  for (const l of describeSelection(base, selection)) console.log(l);
  if (dry) return 0;

  try {
    return await runAll(root, selection, t0);
  } catch (err) {
    if (err instanceof StoppedError) return undefined;
    throw err;
  }
}

async function runAll(root: string | undefined, selection: Selection, t0: number): Promise<number | undefined> {
  let ok = true;
  const run = vitestRun(selection, process.env);
  if (run !== undefined) ok = (await runPart(root, run.cmd, run.args, run.env)) && ok;
  else if (selection.mode === "docs") ok = (await runPart(root, "pnpm", ["run", "test:docs"])) && ok;
  else console.log("\nno test file selected");
  for (const c of selection.checks) ok = (await runPart(root, "pnpm", ["-F", c.pkg, c.script])) && ok;

  await tick();
  if (runner.signal !== undefined) return undefined;
  const n = selection.mode === "full" ? "all" : String(selection.files.length);
  const s = Math.round((Date.now() - t0) / 1000);
  console.log(`test:affected: ${selection.mode}, ${n} test files, ${selection.checks.length} package checks, ${ok ? "passed" : "failed"}, ${s} s`);
  return ok ? 0 : 1;
}

void main(process.argv.slice(2)).then((code) => {
  if (code !== undefined && runner.signal === undefined) process.exitCode = code;
});
