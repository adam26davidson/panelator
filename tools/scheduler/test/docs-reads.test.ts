import fs, { closeSync, createReadStream, openSync, readFileSync, constants } from "node:fs";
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

async function readAll(p: string | URL | Buffer): Promise<void> {
  readFileSync(p);
  closeSync(openSync(p, "r"));
  closeSync((openSync as (p: string | URL | Buffer) => number)(p));
  closeSync(openSync(p, constants.O_RDWR));
  await new Promise<void>((res, rej) => fs.readFile(p, (e) => (e ? rej(e) : res())));
  await new Promise<void>((res, rej) => fs.open(p, "r", (e, fd) => (e ? rej(e) : (closeSync(fd), res()))));
  await drain(createReadStream(p));
  await fsp.readFile(p);
  await (await fsp.open(p)).close();
  await readFileNamed(p);
  await (await openNamed(p, "r")).close();
}

describe("recordDocsReads (spec 557 AC-3)", () => {
  it("records documentation reads by every function, path form and import style", async () => {
    const rec = recordDocsReads(root);
    const cwd = process.cwd();
    try {
      for (const f of DOCS) {
        await readAll(join(root, f));
        await readAll(pathToFileURL(join(root, f)));
        await readAll(Buffer.from(join(root, f)));
      }
      expect([...rec.reads].sort()).toEqual([...DOCS].sort());
      rec.reads.clear();
      process.chdir(join(root, "docs"));
      await readAll("designs/d.md");
      expect([...rec.reads]).toEqual(["docs/designs/d.md"]);
      rec.reads.clear();
      process.chdir(cwd);
      // each function on its own
      const one = join(root, DOCS[0]!);
      for (const call of [
        () => fs.readFileSync(one),
        () => fs.closeSync(fs.openSync(one, "r")),
        () => fs.createReadStream(one).destroy(),
      ]) {
        rec.reads.clear();
        call();
        expect([...rec.reads]).toEqual([DOCS[0]]);
      }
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
