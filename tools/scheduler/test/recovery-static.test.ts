import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const base = join(import.meta.dirname, "..");
const sources = (dir: string): string[] => readdirSync(join(base, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".ts")).map((e) => relative(base, join(e.parentPath, e.name)));
const REC = "src/recovery";

describe("spec 457 AC-5: nothing calls the export, and the package stays offline", () => {
  it("no file other than checkpoint.ts holds the identifier exportCheckpoint", () => {
    const holders = [...sources("src"), ...sources("bin")].filter((f) => readFileSync(join(base, f), "utf8").includes("exportCheckpoint"));
    expect(holders).toEqual([`${REC}/checkpoint.ts`]);
  });

  const recFiles = sources(REC);
  it("has the files of the spec", () => {
    expect(recFiles.sort()).toEqual([`${REC}/checkpoint.ts`, `${REC}/hold.ts`, `${REC}/reconcile.ts`]);
  });

  it("imports from github, telegram, notify, runner and aws types only, but readOutbox in reconcile.ts", () => {
    const forbidden = ["github", "telegram", "notify", "runner", "aws"];
    for (const f of recFiles) {
      const text = readFileSync(join(base, f), "utf8");
      for (const m of text.matchAll(/^import\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/gms)) {
        const [, isType, what, spec] = m;
        if (!spec!.startsWith(".")) continue;
        const target = relative(join(base, "src"), resolve(dirname(join(base, f)), spec!));
        const dir = target.split("/")[0]!;
        if (!forbidden.includes(dir) || isType) continue;
        expect(f === `${REC}/reconcile.ts` && target === "notify/telegram.ts" && what!.replace(/\s/g, "") === "{readOutbox}", `${f}: ${m[0]}`).toBe(true);
      }
    }
  });

  it("imports no child process or network module, and holds no fetch call", () => {
    for (const f of recFiles) {
      const text = readFileSync(join(base, f), "utf8");
      const mods = [...text.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      expect(mods.filter((x) => /^node:(child_process|net|tls|dgram|http|https|http2|dns|worker_threads)$/.test(x)), f).toEqual([]);
      expect(text.includes("fetch("), f).toBe(false);
    }
  });
});
