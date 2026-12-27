import fs, { closeSync, createReadStream, open as openCb, openSync, readFile as readFileCb, readFileSync, constants } from "node:fs";
import { open as openNamed, readFile as readFileNamed } from "node:fs/promises";
import fsp from "node:fs/promises";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isDocsPath } from "../../test-affected/src/select.ts";
import { docsReadsProblem, isDocumentationPath, recordDocsReads } from "./helpers/docs-reads.ts";

const DOCS = ["specs/010-a/spec.md", "docs/designs/d.md", "docs/decisions/0001-x.md", "docs/product-spec.md"];
const OTHERS = ["specs/010-a/design/a.stories.tsx", "specs/010-a/design/tokens.html", "docs/charter.md", "docs/widget-abi.md", "AGENTS.md", "agents/x.md"];
let root: string;
let other: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "panelator-test-docs-reads-")));
  other = realpathSync(mkdtempSync(join(tmpdir(), "panelator-test-docs-reads-")));
  for (const f of [...DOCS, ...OTHERS]) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), "x\n");
  }
  mkdirSync(join(other, "docs/designs"), { recursive: true });
  writeFileSync(join(other, "docs/designs/d.md"), "x\n");
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(other, { recursive: true, force: true });
});

const drain = (s: fs.ReadStream) => new Promise<void>((res, rej) => s.on("error", rej).on("close", () => res()).resume());

type P = string | URL | Buffer;
const CALLS: Array<[string, (p: P) => Promise<void>]> = [
  ["fs.readFileSync", async (p) => void fs.readFileSync(p)],
  ["fs.openSync", async (p) => fs.closeSync(fs.openSync(p, "r"))],
  ["fs.openSync no flags", async (p) => fs.closeSync((fs.openSync as (p: P) => number)(p))],
  ["fs.openSync O_RDWR", async (p) => fs.closeSync(fs.openSync(p, constants.O_RDWR))],
  ["fs.readFile", (p) => new Promise<void>((res, rej) => fs.readFile(p, (e) => (e ? rej(e) : res())))],
  ["fs.open", (p) => new Promise<void>((res, rej) => fs.open(p, "r", (e, fd) => (e ? rej(e) : (closeSync(fd), res()))))],
  ["fs.open callback only", (p) => new Promise<void>((res, rej) => (fs.open as (p: P, cb: (e: Error | null, fd: number) => void) => void)(p, (e, fd) => (e ? rej(e) : (closeSync(fd), res()))))],
  ["fs.createReadStream", (p) => drain(fs.createReadStream(p))],
  ["fsp.readFile", async (p) => void (await fsp.readFile(p))],
  ["fsp.open", async (p) => (await fsp.open(p)).close()],
  ["named readFileSync", async (p) => void readFileSync(p)],
  ["named openSync", async (p) => closeSync(openSync(p, "r"))],
  ["named readFile", (p) => new Promise<void>((res, rej) => readFileCb(p, (e) => (e ? rej(e) : res())))],
  ["named open", (p) => new Promise<void>((res, rej) => openCb(p, "r", (e, fd) => (e ? rej(e) : (closeSync(fd), res()))))],
  ["named open callback only", (p) => new Promise<void>((res, rej) => (openCb as (p: P, cb: (e: Error | null, fd: number) => void) => void)(p, (e, fd) => (e ? rej(e) : (closeSync(fd), res()))))],
  ["named createReadStream", (p) => drain(createReadStream(p))],
  ["named fsp readFile", async (p) => void (await readFileNamed(p))],
  ["named fsp open", async (p) => (await openNamed(p, "r")).close()],
];

describe("recordDocsReads (spec 557 AC-3)", () => {
  it("records documentation reads by every function, path form and import style", async () => {
    const rec = recordDocsReads(root);
    const cwd = process.cwd();
    try {
      for (const [name, call] of CALLS) {
        for (const f of DOCS) {
          for (const form of [(x: string): P => x, (x: string): P => pathToFileURL(x), (x: string): P => Buffer.from(x)]) {
            rec.reads.clear();
            await call(form(join(root, f)));
            expect([...rec.reads], `${name} ${f}`).toEqual([f]);
          }
        }
      }
      process.chdir(join(root, "docs"));
      for (const [name, call] of CALLS) {
        rec.reads.clear();
        await call("designs/d.md");
        expect([...rec.reads], `${name} relative`).toEqual(["docs/designs/d.md"]);
      }
      process.chdir(cwd);
    } finally {
      process.chdir(cwd);
      rec.stop();
    }
  });

  it("records nothing for other files, another root, write opens and descriptors", async () => {
    const rec = recordDocsReads(root);
    try {
      for (const f of OTHERS) readFileSync(join(root, f));
      readFileSync(join(other, "docs/designs/d.md"));
      const p = join(root, DOCS[0]!);
      for (const flags of ["w", "a", constants.O_WRONLY]) {
        const fd = openSync(p, flags);
        closeSync(fd);
        await (await fsp.open(p, flags)).close();
      }
      writeFileSync(p, "x\n");
      expect([...rec.reads]).toEqual([]);
      const fd = openSync(p, "r");
      rec.reads.clear();
      readFileSync(fd);
      closeSync(fd);
      expect([...rec.reads]).toEqual([]);
    } finally {
      rec.stop();
    }
  });

  it("stops: restores each function and records nothing afterwards", () => {
    const before = [fs.readFileSync, fs.readFile, fs.openSync, fs.open, fs.createReadStream, fsp.readFile, fsp.open];
    const rec = recordDocsReads(root);
    expect(fs.readFileSync).not.toBe(before[0]);
    rec.stop();
    expect([fs.readFileSync, fs.readFile, fs.openSync, fs.open, fs.createReadStream, fsp.readFile, fsp.open]).toEqual(before);
    expect(readFileSync).toBe(before[0]);
    readFileSync(join(root, DOCS[0]!));
    expect([...rec.reads]).toEqual([]);
  });
});

describe("docsReadsProblem", () => {
  it("is null without reads or for a listed file, otherwise a message", () => {
    expect(docsReadsProblem("a.test.ts", new Set(), [])).toBeNull();
    expect(docsReadsProblem("a.test.ts", new Set(["docs/x.md"]), ["a.test.ts"])).toBeNull();
    const m = docsReadsProblem("a.test.ts", new Set(["specs/b.md", "specs/a.md"]), ["c.test.ts"])!;
    expect(m).toContain("a.test.ts");
    expect(m.indexOf("specs/a.md")).toBeGreaterThan(-1);
    expect(m.indexOf("specs/a.md")).toBeLessThan(m.indexOf("specs/b.md"));
    expect(m).toContain("test:docs");
    expect(m).toContain("AGENTS.md");
  });
});

describe("isDocumentationPath", () => {
  it("agrees with isDocsPath", () => {
    const paths = [...DOCS, ...OTHERS, "specs/x/design/flow.md", "docs/designs/x.mdx", "specs/x.md.bak"];
    for (const p of paths) expect(isDocumentationPath(p), p).toBe(isDocsPath(p));
    expect(isDocumentationPath("specs/x/design/flow.md")).toBe(true);
    expect(isDocumentationPath("docs/designs/x.mdx")).toBe(false);
    expect(isDocumentationPath("specs/x.md.bak")).toBe(false);
  });
});
