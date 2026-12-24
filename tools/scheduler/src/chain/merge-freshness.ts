import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout;

/** Closed list: test:docs reads none of these directories. No setting extends it. */
export const DOCS_UNREAD_PRODUCT_DIRS = ["backend/", "firmware/", "web/", "widgets/", "sdk/"] as const;
export function isDocumentationPath(path: string): boolean {
  return path.endsWith(".md") && (
    ["specs/", "docs/designs/", "docs/decisions/"].some((dir) => path.startsWith(dir)) ||
    ["docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md"].includes(path)
  );
}

/** --no-renames represents a rename as deletion + addition, so both sides are checked. */
export async function committedPaths(cwd: string, from: string, to: string): Promise<string[]> {
  return (await git(cwd, "diff", "--no-renames", "--name-only", "-z", from, to, "--")).split("\0").filter(Boolean);
}
export async function docsOnlyCanSkip(cwd: string, base: string, head: string, main: string): Promise<boolean> {
  try {
    const own = await committedPaths(cwd, base, head);
    const incoming = await committedPaths(cwd, base, main);
    return own.length > 0 && own.every(isDocumentationPath) &&
      incoming.every((path) => DOCS_UNREAD_PRODUCT_DIRS.some((dir) => path.startsWith(dir)));
  } catch {
    return false;
  }
}
export async function containsMain(cwd: string, head: string, main: string): Promise<boolean> {
  try {
    await git(cwd, "merge-base", "--is-ancestor", main, head);
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 1) return false;
    throw e;
  }
}
export async function mergeBase(cwd: string, head: string, main: string): Promise<string> {
  return (await git(cwd, "merge-base", head, main)).trim();
}
async function patchId(cwd: string, from: string, to: string): Promise<string | null> {
  const diff = await git(cwd, "diff", "--binary", from, to, "--");
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["patch-id", "--stable"], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; let err = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => { out += s; });
    child.stderr.setEncoding("utf8").on("data", (s: string) => { err += s; });
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(out.trim().split(/\s+/)[0] || null) : reject(new Error(`patch-id failed: ${err}`)));
    child.stdin.end(diff);
  });
}
export async function patchUnchanged(cwd: string, base: string, before: string, main: string, after: string, childrenResolved: boolean): Promise<boolean> {
  if (childrenResolved) return false;
  const a = await patchId(cwd, base, before);
  const b = await patchId(cwd, main, after);
  return a !== null && b !== null && a === b;
}

// One process-wide exclusion, shared across driver instances and all tracks.
let mergeTail: Promise<void> = Promise.resolve();
export async function exclusivelyMerge<T>(operation: () => Promise<T>): Promise<T> {
  const previous = mergeTail;
  let release!: () => void;
  mergeTail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try { return await operation(); } finally { release(); }
}
