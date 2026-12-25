import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DummyKeyStore, DummyRunner, generateDummyKey } from "./dummy-keys.ts";
import { keyedOutcome } from "../src/key-binding.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
export const BINDING = { command: "dummy-repo.ts", env: "DUMMY_REPO_KEY" };
const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const T = 60_000;

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

describe("spec 447 AC-7: the dummy implementation", () => {
  it("generates keys of the form", () => {
    const k = generateDummyKey();
    expect(k).toMatch(/^DUMMY-KEY-[A-Za-z0-9_-]{32,}$/);
    expect(generateDummyKey()).not.toBe(k);
  });
  it("refuses a foreign key and a directory outside the temporary directory, without printing the key", () => {
    const s = new DummyKeyStore(join(tempDir(), "s"));
    let msg = "";
    try { s.set("REAL-LOOKING-SECRET-VALUE"); } catch (e) { msg = (e as Error).message; }
    expect(msg).not.toBe("");
    expect(msg).not.toContain("REAL-LOOKING");
    expect(() => new DummyKeyStore("/var/forbidden-dummy-store")).toThrow(/outside/);
    expect(() => new DummyKeyStore(join(tmpdir(), "..", "x"))).toThrow(/outside/);
    expect(existsSync("/var/forbidden-dummy-store")).toBe(false);
  });
  it("refuses a bad binding", () => {
    const s = new DummyKeyStore(join(tempDir(), "s"));
    expect(() => new DummyRunner({ store: s, binding: { command: "a/b", env: "K" }, name: "n", commandDir: FIXTURES })).toThrow();
    expect(() => new DummyRunner({ store: s, binding: { command: "tool", env: "k" }, name: "n", commandDir: FIXTURES })).toThrow();
  });
  it("starts nothing and fails as the wrapper does when there is no key", () => {
    const d = tempDir();
    const s = new DummyKeyStore(join(d, "s"));
    const rec = join(d, "rec.json");
    const r = new DummyRunner({ store: s, binding: BINDING, name: "repo-key", commandDir: FIXTURES }).run(["env", "--record", rec]);
    expect(r).toEqual({ code: 1, stdout: "", stderr: "cred-exec: cannot read credential repo-key\n" });
    expect(keyedOutcome(r)).toBe("key-unavailable");
    expect(existsSync(rec)).toBe(false);
  });
  it("gives the child exactly one variable, the binding's", () => {
    const s = new DummyKeyStore(join(tempDir(), "s"));
    s.set(generateDummyKey());
    const r = new DummyRunner({ store: s, binding: BINDING, name: "n", commandDir: FIXTURES }).run(["env"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).env).toEqual(["DUMMY_REPO_KEY"]);
  }, T);
  it("resolves the command only in its directory, never on the process's path", () => {
    const d = tempDir();
    const s = new DummyKeyStore(join(d, "s"));
    s.set(generateDummyKey());
    const empty = join(d, "empty");
    mkdirSync(empty);
    const run = () => new DummyRunner({ store: s, binding: { command: "node", env: "DUMMY_REPO_KEY" }, name: "n", commandDir: empty }).run(["-e", "1"]);
    expect(run).toThrow();
  });
  it("fixture: seals, opens, exits 12 on a wrong key and writes nothing", () => {
    const d = tempDir();
    const mk = (n: string, key: string) => { const s = new DummyKeyStore(join(d, n)); s.set(key); return new DummyRunner({ store: s, binding: BINDING, name: "n", commandDir: FIXTURES }); };
    const k = generateDummyKey();
    mkdirSync(join(d, "src/sub"), { recursive: true });
    writeFileSync(join(d, "src/a.txt"), "alpha");
    writeFileSync(join(d, "src/sub/b.txt"), "beta");
    expect(mk("good", k).run(["seal", join(d, "src"), join(d, "repo")]).code).toBe(0);
    expect(mk("good", k).run(["open", join(d, "repo"), join(d, "out")]).code).toBe(0);
    expect(readFileSync(join(d, "out/sub/b.txt"), "utf8")).toBe("beta");
    const w = mk("wrong", generateDummyKey()).run(["open", join(d, "repo"), join(d, "out2")]);
    expect(w.code).toBe(12);
    expect(existsSync(join(d, "out2"))).toBe(false);
    const leak = mk("good", k).run(["leak"]);
    expect(leak.stdout).toContain(k);
    expect(leak.stderr).toContain(k);
  }, T);
  it("no source file imports from the test directory", () => {
    for (const f of walk(join(pkg, "src"))) expect(/from\s+["'][^"']*\/test\//.test(readFileSync(f, "utf8")), f).toBe(false);
  });
  it("no committed file holds a generated key", () => {
    const re = /DUMMY-KEY-[A-Za-z0-9_-]{20,}/;
    const files = walk(pkg);
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(re.test(readFileSync(f, "utf8")), f).toBe(false);
  });
});
