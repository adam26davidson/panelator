import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSummaryV2, summarizeV2 } from "../src/evidence-summary.ts";
import { loadPublicRecord } from "../src/public-record.ts";
import { runRegisterSummary, repositoryRoot, type CommandIo } from "../src/register-summary.ts";
import { NOW } from "./fixtures/records.ts";
import { emptyDir, oneAttempt, removeMade, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";

afterEach(() => {
  removeMade();
  vi.restoreAllMocks();
});

function fakeIo(now: () => Date = () => NOW) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CommandIo = { out: (t) => out.push(t), err: (t) => err.push(t), now };
  return { io, out, err };
}
const run = (argv: string[], now?: () => Date) => {
  const f = fakeIo(now);
  const code = runRegisterSummary(argv, f.io);
  return { code, out: f.out.join(""), err: f.err.join("") };
};
const withoutRegister = () => {
  const s = summarizeV2({ now: NOW, record: loadPublicRecord(repositoryRoot()) });
  return { reported_wiring: s.reported_wiring, prototype: s.prototype };
};

describe("AC-15 the summary command", () => {
  it("writes one line of version 2 JSON for a fictional register", () => {
    const d = writeRegisterDir(oneAttempt());
    const r = run(["--register", d]);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out.endsWith("\n")).toBe(true);
    expect(r.out.slice(0, -1)).not.toContain("\n");
    const s = JSON.parse(r.out);
    expect(readSummaryV2(s).ok).toBe(true);
    expect(s.order.status).toBe("available");
    expect(s.order.attempts).toBe(1);
    expect(s.reported_wiring).toEqual(withoutRegister().reported_wiring);
  });
  it("returns 0 and says so for a missing, unreadable or malformed register", () => {
    const cases: [string, string][] = [
      [`${emptyDir()}/nope`, "source-missing"],
      [writeRegisterDir("a: [", {}), "source-malformed"],
      [writeRegisterDir("x".repeat(1048577)), "source-malformed"],
    ];
    const unreadable = emptyDir();
    cases.push([unreadable, "source-missing"]);
    for (const [dir, reason] of cases) {
      const r = run(["--register", dir]);
      expect(r.code).toBe(0);
      const s = JSON.parse(r.out);
      for (const k of ["actions", "units", "order"]) expect(s[k]).toEqual({ status: "unavailable", reason });
      expect(s.reported_wiring).toEqual(withoutRegister().reported_wiring);
      expect(s.prototype).toEqual(withoutRegister().prototype);
    }
  });
  it("returns 2 with one fixed message for usage errors", () => {
    const seen = new Set<string>();
    for (const argv of [[], ["--bogus"], ["--register"], ["--register", "--x"], ["--register", "a", "--register", "b"], ["x"], ["--register", "a", "extra"]]) {
      const r = run(argv);
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      seen.add(r.err);
    }
    expect(seen.size).toBe(1);
  });
  it("returns 2 for a directory inside the repository, also one that does not exist", () => {
    const root = repositoryRoot();
    for (const dir of [root, join(root, "tools"), join(root, "no-such-dir-for-this-test"), join(root, "a", "..", "b"), join(root, "..private"), join(root, "tools", "..x"), `${root}/tools/../hardware`]) {
      const r = run(["--register", dir]);
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      expect(r.err).not.toContain(dir);
    }
    expect(run(["--register", emptyDir()]).code).toBe(0);
  });
  it("returns 1 with another fixed message for any other failure", () => {
    const d = writeRegisterDir(oneAttempt());
    const r = run(["--register", d], () => new Date("x"));
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).not.toBe(run([]).err);
    const t = run(["--register", d], () => {
      throw new Error(`boom ${d}`);
    });
    expect(t.code).toBe(1);
    expect(t.err).not.toContain(d);
    expect(t.err).not.toContain("boom");
  });
  it("shows a canary directory name in neither stream", () => {
    for (const c of CAN) {
      const name = `${emptyDir()}/${c.replace(/\//g, "_")}`;
      for (const [argv, now] of [
        [["--register", name], undefined], [["--register", name, "--bogus"], undefined], [["--register"], undefined],
        [["--register", join(repositoryRoot(), c.replace(/\//g, "_"))], undefined], [["--register", name], () => new Date("x")],
      ] as const) {
        const r = run([...argv], now);
        expect(r.out + r.err).not.toContain(c);
        expect(r.out + r.err).not.toContain(name);
      }
    }
  });
  it("importing the module writes nothing", async () => {
    const spies = [vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write"), vi.spyOn(console, "log")];
    vi.resetModules();
    await import("../src/register-summary.ts");
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
  it("calls itself only as the entry module", () => {
    const text = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src/register-summary.ts"), "utf8");
    expect(text).toMatch(/if \(import\.meta\.main\) \{\s+process\.exitCode = runRegisterSummary\(process\.argv\.slice\(2\)/);
  });
});
