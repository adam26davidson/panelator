import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildReport, cargoConfigPaths, compareCopies, hashFileCached, hashFileDirect, isCompilerFault, main, parseFault,
  profileTables, summarizeFaults, type Deps, type Fault,
} from "../src/host-check/rustc-faults.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const LIB = "libLLVM.so.22.1-rust-1.98.0-stable";
const L1 = `2026-12-15T05:15:51+01:00 adam-t480 kernel: lto cgu.00[2724209]: segfault at 2d9ed9f48 ip 00007fc00f856fe7 sp 00007fbff55f42d0 error 4 in ${LIB}[8e56fe7,7fc00f000000+2155000] likely on CPU 5 (core 1, socket 0)`;
const L2 = `2026-12-15T05:15:58+01:00 adam-t480 kernel: traps: opt cgu.14[2724618] general protection fault ip:7fe3f3c56fe7 sp:7fe3cb374500 error:0 in ${LIB}[8e56fe7,7fe3f3400000+2155000]`;
const L3 = "2026-12-15T05:16:00+01:00 adam-t480 kernel: node (vitest 2)[99]: segfault at 0 ip 00007f sp 00007f error 4 in libc.so.6[7f0000000000+1e0000] likely on CPU 1 (core 1, socket 0)";

const fault = (o: Partial<Fault> = {}): Fault => ({ time: "2026-12-15T05:00:00+01:00", thread: "opt cgu.1", tid: 1, kind: "segfault", object: LIB, offset: "8e56fe7", cpu: 1, ...o });

describe("rustc faults (spec 461)", () => {
  it("AC-1 parses both forms", () => {
    expect(parseFault(L1)).toEqual({ time: "2026-12-15T05:15:51+01:00", thread: "lto cgu.00", tid: 2724209, kind: "segfault", object: LIB, offset: "8e56fe7", cpu: 5 });
    expect(parseFault(L2)).toEqual({ time: "2026-12-15T05:15:58+01:00", thread: "opt cgu.14", tid: 2724618, kind: "general protection fault", object: LIB, offset: "8e56fe7", cpu: null });
    expect(parseFault(L3)?.offset).toBeNull();
    expect(parseFault(L3)?.object).toBe("libc.so.6");
    expect(parseFault("2026-12-15T05:16:00+01:00 h kernel: rustc[5]: segfault at 0 ip 0 sp 0 error 4")).toMatchObject({ object: null, offset: null, thread: "rustc" });
    expect(parseFault("2026-12-15T05:16:00+01:00 h kernel: usb 1-1: new device")).toBeNull();
  });
  it("AC-2 filters the compiler's faults", () => {
    expect(isCompilerFault(parseFault(L3)!)).toBe(false);
    expect(isCompilerFault(fault({ thread: "lto cgu.3", object: "libc.so.6", offset: null }))).toBe(true);
    expect(isCompilerFault(fault({ thread: "x", object: "librustc_driver-1.so" }))).toBe(true);
  });
  it("AC-3 summarizes", () => {
    const four = [1, 2, 3, 4].map(() => fault());
    const s = summarizeFaults([...four, fault({ offset: "a" }), fault({ offset: "b", time: "2026-12-16T00:00:00+01:00", cpu: 2 })]);
    expect(s.pattern).toBe("repeated");
    expect(s.total).toBe(6);
    expect(s.places.map((p) => p.place)).toEqual([`${LIB}+8e56fe7`, `${LIB}+a`, `${LIB}+b`]);
    expect(s.days).toEqual([{ day: "2026-12-15", count: 5 }, { day: "2026-12-16", count: 1 }]);
    expect(s.cpus).toBe(2);
    expect(summarizeFaults(["1", "2", "3", "4", "5", "6"].map((o) => fault({ offset: o }))).pattern).toBe("scattered");
    expect(summarizeFaults([fault(), fault(), fault()]).pattern).toBe("scattered");
    expect(summarizeFaults([]).pattern).toBe("none");
    expect(summarizeFaults([fault({ object: null, offset: null }), fault({ object: "b", offset: null })]).places.map((p) => p.place)).toEqual(["b", "unknown"]);
  });
  it("AC-4 compares copies", async () => {
    const r = await compareCopies(["a", "b", "c"], async (f) => f, async (f) => { if (f === "c") throw new Error("boom"); return f === "b" ? "x" : f; });
    expect(r.map((c) => c.result)).toEqual(["same", "differs", "not compared: boom"]);
  });
  it("AC-4 real file is never different", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "rf-")), "f.so");
    writeFileSync(file, Buffer.alloc(5 * 1024 * 1024, 7));
    const r = await compareCopies([file], hashFileCached, hashFileDirect);
    expect(r[0]!.result === "same" || r[0]!.result.startsWith("not compared")).toBe(true);
  });
  it("AC-5 profile tables and paths", () => {
    expect(profileTables('[net]\n# [profile.dev]\n[profile.dev.package."*"]\nopt-level = 0\n[profile.release]\n[target.wasm32-unknown-unknown]\n')).toEqual(['profile.dev.package."*"', "profile.release"]);
    expect(cargoConfigPaths({ CARGO_HOME: "/c" }, "/h")).toEqual(["/c/config.toml", "/c/config"]);
    expect(cargoConfigPaths({ CARGO_HOME: "" }, "/h")).toEqual(["/h/.cargo/config.toml", "/h/.cargo/config"]);
    expect(cargoConfigPaths({}, "/h")).toEqual(["/h/.cargo/config.toml", "/h/.cargo/config"]);
  });
  it("the Cargo home of this machine sets no profile (spec 461 AC-6)", () => {
    for (const file of cargoConfigPaths(process.env, homedir())) {
      if (!existsSync(file)) continue;
      const tables = profileTables(readFileSync(file, "utf8"));
      expect(tables, `${file} sets ${tables.join(", ")}; see "A compiler that dies with a signal" in AGENTS.md`).toEqual([]);
    }
  });
  it("AC-7 builds the whole report", () => {
    const summary = summarizeFaults([fault(), fault(), fault(), fault({ offset: "b", time: "2026-12-16T00:00:00+01:00" })]);
    expect(buildReport({
      since: null, kernel: { summary }, toolchain: { version: "rustc 1.98.0 (x 2026-08-18)", sysroot: "/s" },
      libraries: [{ file: "libA.so", result: "same" }], cargo: [{ file: "/h/.cargo/config.toml", tables: ['profile.dev.package."*"'] }],
    })).toBe(`rustc faults in the kernel log (this boot): 4, first 2026-12-15T05:00:00+01:00, last 2026-12-16T00:00:00+01:00
pattern: repeated
    3 ${LIB}+8e56fe7
    1 ${LIB}+b
days: 2026-12-15 3, 2026-12-16 1
cpus: 1
toolchain: rustc 1.98.0 (x 2026-08-18), /s
library libA.so: same
cargo home: /h/.cargo/config.toml sets profile.dev.package."*"
`);
    expect(buildReport({ since: "today", kernel: { summary: summarizeFaults([]) }, toolchain: { notFound: "ENOENT" }, libraries: [], cargo: [] }))
      .toBe("rustc faults in the kernel log (since today): 0\npattern: none\ncpus: 0\ntoolchain: not found (ENOENT)\ncargo home: no profile set\n");
    expect(buildReport({ since: null, kernel: { notRead: "gone" }, toolchain: { notFound: "x" }, libraries: [], cargo: [] }).split("\n")[0]).toBe("kernel log: not read (gone)");
  });
  it("AC-7 main runs with an injected runner", async () => {
    const calls: string[][] = [];
    let out = "";
    let err = "";
    const deps: Deps = {
      run: async (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd === "journalctl") return { ok: true, stdout: [L1, L2, L3].join("\n") };
        return { ok: false, reason: "no rustc" };
      },
      env: {}, home: "/nonexistent", hashCached: async () => "", hashDirect: async () => "", listLibraries: () => [],
      readConfig: () => null, stdout: (t) => { out += t; }, stderr: (t) => { err += t; },
    };
    expect(await main([], deps)).toBe(0);
    expect(out.split("\n")[0]).toBe("rustc faults in the kernel log (this boot): 2, first 2026-12-15T05:15:51+01:00, last 2026-12-15T05:15:58+01:00");
    expect(calls[0]).toEqual(["journalctl", "-k", "-b", "--no-pager", "-o", "short-iso"]);
    calls.length = 0;
    expect(await main(["--since", "yesterday"], deps)).toBe(0);
    expect(calls[0]).toEqual(["journalctl", "-k", "--since", "yesterday", "--no-pager", "-o", "short-iso"]);
    expect(await main(["--bad"], deps)).toBe(2);
    expect(await main(["--since"], deps)).toBe(2);
    expect(err).toContain("usage");
  });
  it("AC-8 AGENTS.md carries the rule", () => {
    const raw = readFileSync(join(repoRoot, "AGENTS.md"), "utf8");
    const start = raw.indexOf("## A compiler that dies with a signal");
    expect(start).toBeGreaterThan(raw.indexOf("## Build output and temporary files"));
    expect(start).toBeLessThan(raw.indexOf("## Manual work beside the scheduler"));
    const rest = raw.slice(start + 3);
    const next = rest.search(/^## /m);
    const section = (next < 0 ? rest : rest.slice(0, next)).replace(/\s+/g, " ");
    for (const p of ["every session with a shell", "SIGSEGV", "once more", "node tools/scheduler/src/host-check/rustc-faults.ts", "findings", "spec 461",
      "never a Cargo or rustup configuration file outside the worktree", "CARGO_HOME", "~/.cargo/config.toml", "RUST_MIN_STACK"]) expect(section).toContain(p);
    expect(section).not.toContain("pnpm test");
    expect(section).not.toContain("without a shell");
  });
});
