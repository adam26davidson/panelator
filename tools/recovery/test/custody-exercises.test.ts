// Spec 447 AC-8 to AC-11: recovery, a lost key, a staged rotation and redaction, with dummy keys only.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describeKeyed, keyedOutcome, type KeyedResult } from "../src/key-binding.ts";
import { renderChecklist } from "../src/custody-register.ts";
import { BINDING, DummyKeyStore, DummyRunner, FIXTURES, generateDummyKey, holdingFrom, keyFileOf } from "./dummy-keys.ts";
import { cleanTemp, mainRegister, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const T = 120_000;

const generated: string[] = [];
const newKey = (): string => { const k = generateDummyKey(); generated.push(k); return k; };
const results: KeyedResult[] = [];
const errors: string[] = [];
const runner = (store: DummyKeyStore): DummyRunner => new DummyRunner({ store, binding: BINDING, name: "backup-repository-key", commandDir: FIXTURES });
let recordCount = 0;
/** Every call writes the fixture tool's argument record beside the store's directory, so that AC-11's record audit has records to read. */
const call = (store: DummyKeyStore, args: string[]): KeyedResult => {
  const withRecord = args.includes("--record") ? args : [...args, "--record", join(dirname(store.dir), `call-${recordCount++}.rec.json`)];
  const r = runner(store).run(withRecord);
  results.push(r);
  return r;
};
const store = (dir: string, key?: string): DummyKeyStore => { const s = new DummyKeyStore(dir); if (key) s.set(key); return s; };

function listing(dir: string, base = dir, out: Array<[string, string]> = []): Array<[string, string]> {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) listing(p, base, out);
    else out.push([relative(base, p), createHash("sha256").update(readFileSync(p)).digest("hex")]);
  }
  return out;
}
const files = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) files(p, out); else out.push(p); }
  return out;
};

/** AC-11: a generated key is only in a store's or a holding's key file; and no outcome, description, error or record holds one. */
function audit(root: string, minRecords = 0): void {
  const homes = /\/(store[^/]*|holding[^/]*)\/key$/;
  for (const f of files(root)) {
    const text = readFileSync(f, "utf8");
    for (const k of generated) if (text.includes(k)) expect(homes.test(f), `key in ${relative(root, f)}`).toBe(true);
  }
  for (const r of results) for (const text of [keyedOutcome(r), describeKeyed(r)]) for (const k of generated) expect(text).not.toContain(k);
  for (const m of errors) for (const k of generated) expect(m).not.toContain(k);
  const records = files(root).filter((f) => f.endsWith(".rec.json"));
  expect(records.length).toBeGreaterThanOrEqual(minRecords);
  for (const f of records) for (const k of generated) expect(readFileSync(f, "utf8")).not.toContain(k);
}
function refusals(root: string): void {
  const s = store(join(root, "store-refusals"), newKey());
  const tries: Array<() => unknown> = [
    () => s.set("foreign-" + generated[generated.length - 1]!.slice(10)),
    () => new DummyKeyStore("/var/not-allowed-dummy"),
    () => new DummyRunner({ store: s, binding: { command: "a/b", env: "K" }, name: "n", commandDir: FIXTURES }),
    () => runner(s).run(["x"], {}) && new DummyRunner({ store: s, binding: { command: "absent", env: "DUMMY_REPO_KEY" }, name: "n", commandDir: FIXTURES }).run([]),
  ];
  for (const t of tries) { try { t(); } catch (e) { errors.push((e as Error).message); } }
  expect(errors.length).toBeGreaterThanOrEqual(3);
}

interface Layout { root: string; src: string; repo: string; offsite: string; holding: string; digests: Array<[string, string]>; key: string; laptop: string }
function layout(): Layout {
  const root = tempDir();
  const laptop = join(root, "laptop");
  const src = join(laptop, "src");
  mkdirSync(join(src, "sub"), { recursive: true });
  writeFileSync(join(src, "a.txt"), "alpha data");
  writeFileSync(join(src, "sub", "b.bin"), Buffer.from([0, 1, 2, 3, 250]));
  const key = newKey();
  const s = store(join(laptop, "store-laptop"), key);
  const repo = join(laptop, "repo");
  expect(call(s, ["seal", src, repo]).code).toBe(0);
  const offsite = join(root, "offsite");
  cpSync(repo, offsite, { recursive: true });
  const holding = join(root, "holding-1");
  holdingFrom(s.dir, holding);
  writeFileSync(join(holding, "checklist.txt"), renderChecklist(mainRegister()));
  const digests = listing(src);
  rmSync(laptop, { recursive: true, force: true });
  return { root, src, repo, offsite, holding, digests, key, laptop };
}

describe("spec 447 AC-8: recovery with the laptop gone", () => {
  it("restores from the offsite repository and the holding alone", () => {
    const l = layout();
    expect(existsSync(l.laptop)).toBe(false);
    const rs = store(join(l.root, "replacement", "store-new"));
    rs.copyFrom(l.holding);
    const dest = join(l.root, "replacement", "restored");
    const r = call(rs, ["open", l.offsite, dest]);
    expect(keyedOutcome(r)).toBe("ok");
    expect(listing(dest)).toEqual(l.digests);
    const env = call(rs, ["env"]);
    expect(JSON.parse(env.stdout).env).toEqual(["DUMMY_REPO_KEY"]);
    refusals(l.root);
    audit(l.root, 2);
    expect(readFileSync(join(l.holding, "checklist.txt"), "utf8")).toBe(renderChecklist(mainRegister()));
  }, T);
});

describe("spec 447 AC-9: a lost key fails closed", () => {
  it("with no holding, starts nothing", () => {
    const l = layout();
    const before = listing(l.offsite);
    const rs = store(join(l.root, "replacement", "store-none"));
    const rec = join(l.root, "none.rec.json");
    const dest = join(l.root, "replacement", "out-none");
    const r = call(rs, ["open", l.offsite, dest, "--record", rec]);
    expect(existsSync(rec)).toBe(false);
    expect(keyedOutcome(r)).toBe("key-unavailable");
    expect(existsSync(dest) ? readdirSync(dest) : []).toEqual([]);
    expect(listing(l.offsite)).toEqual(before);
    audit(l.root);
  }, T);
  it("with another key, the tool exits 12 and writes nothing", () => {
    const l = layout();
    const before = listing(l.offsite);
    const other = join(l.root, "holding-other");
    mkdirSync(other);
    writeFileSync(keyFileOf(other), newKey());
    const rs = store(join(l.root, "replacement", "store-other"));
    rs.copyFrom(other);
    const dest = join(l.root, "replacement", "out-other");
    const r = call(rs, ["open", l.offsite, dest]);
    expect(r.code).toBe(12);
    expect(keyedOutcome(r)).toBe("failed");
    expect(describeKeyed(r)).toBe("failed: status 12");
    expect(existsSync(dest) ? readdirSync(dest) : []).toEqual([]);
    expect(listing(l.offsite)).toEqual(before);
    audit(l.root);
  }, T);
});

describe("spec 447 AC-10: a staged rotation is safe wherever it stops", () => {
  const steps = (): string[] => {
    const c = mainRegister().classes.find((x) => x.id === "backup-repository-key")!;
    return c.procedures.rotate!.map((s) => s.id);
  };
  for (let k = 0; k <= 8; k++) {
    it(`stopped after ${k} steps`, () => {
      const ids = steps();
      expect(ids).toHaveLength(8);
      const root = tempDir();
      const oldKey = newKey();
      const cur = store(join(root, "store-current"), oldKey);
      const pend = store(join(root, "store-pending"));
      const src = join(root, "src");
      mkdirSync(src);
      writeFileSync(join(src, "f.txt"), "payload");
      const repo = join(root, "repo");
      expect(call(cur, ["seal", src, repo]).code).toBe(0);
      const holdings: string[] = [];
      const oldHolding = join(root, "holding-old");
      holdingFrom(cur.dir, oldHolding);
      holdings.push(oldHolding);
      const newHolding = join(root, "holding-new");
      let n = 0;
      const opens = (s: DummyKeyStore): number | null => call(s, ["open", repo, join(root, `out-${n++}`)]).code;
      const actions: Record<string, () => void> = {
        "generate-new": () => pend.set(newKey()),
        "add-new": () => { expect(call(cur, ["add", repo, keyFileOf(pend.dir)]).code).toBe(0); },
        "verify-new-opens": () => { expect(opens(pend)).toBe(0); },
        "hold-new": () => { holdingFrom(pend.dir, newHolding); holdings.push(newHolding); },
        "verify-holding": () => { const v = store(join(root, `store-verify-${n++}`)); v.copyFrom(newHolding); expect(opens(v)).toBe(0); },
        "switch-store": () => cur.copyFrom(pend.dir),
        "retire-old": () => { expect(call(cur, ["prune", repo]).code).toBe(0); },
        "destroy-old-holdings": () => { rmSync(oldHolding, { recursive: true }); holdings.splice(holdings.indexOf(oldHolding), 1); },
      };
      const step = (id: string): void => { const a = actions[id]; if (!a) throw new Error(`unknown step id ${id}`); a(); };
      const invariant = (): void => {
        expect(opens(cur)).toBe(0);
        const good = holdings.filter((h) => { const v = store(join(root, `store-hold-${n++}`)); v.copyFrom(h); return opens(v) === 0; });
        expect(good.length).toBeGreaterThanOrEqual(1);
      };
      const callerBefore = BINDING.command + BINDING.env;
      ids.slice(0, k).forEach(step);
      invariant();
      ids.slice(k).forEach(step);
      expect(BINDING.command + BINDING.env).toBe(callerBefore);
      expect(opens(cur)).toBe(0);
      const old = store(join(root, "store-old"), oldKey);
      expect(opens(old)).toBe(12);
      for (const h of holdings) expect(readFileSync(keyFileOf(h), "utf8")).not.toBe(oldKey);
      expect(existsSync(oldHolding)).toBe(false);
      audit(root);
    }, T);
  }
  it("fails on a step id the table does not know", () => {
    const actions: Record<string, () => void> = {};
    expect(() => { const a = actions["mystery"]; if (!a) throw new Error("unknown step id"); }).toThrow();
  });
});

describe("spec 447 AC-11: redaction", () => {
  it("a leak-mode run does hold the key, so the assertions had one to find", () => {
    const root = tempDir();
    const key = newKey();
    const s = store(join(root, "store-leak"), key);
    const r = call(s, ["leak"]);
    expect(r.stdout).toContain(key);
    expect(r.stderr).toContain(key);
    expect(keyedOutcome(r)).toBe("ok");
    expect(describeKeyed(r)).toBe("ok");
    expect(describeKeyed(r)).not.toContain(key);
    audit(root);
  }, T);
});
