# 461. The compiler's crash on the pipeline host: the record, the leftover override, and one command that reads the next one

Status: written 2026-12-25 for issue #1273. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks no other spec. Not a correction of a landed spec (spec 200): no landed
criterion asks for the command, the test or the rule below.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve every blocker that is not the maintainer's) and
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
section 2, which left the compiler's crash to this issue.

## 1. Goal

Between 2026-12-15 and 2026-12-18 `rustc` 1.98.0 died with SIGSEGV on the
pipeline host in optimized builds, and at least thirty stage sessions met
it.
Each one rediscovered it, retried, and recorded a finding; one wrote a Cargo
configuration file into the host's home directory to get past it, and that
file still changes every dev build on the host. The crash itself is gone:
on 2026-12-25 the same toolchain files build the crates that failed.

This spec does three things:

1. It records what the host's logs show (below), which is what the issue
   asks the spec to establish first.
2. It removes the leftover override and adds a test that fails on any
   machine whose Cargo home sets a profile.
3. It adds one read-only command that reads the kernel log and the
   toolchain's libraries, and a rule in `AGENTS.md` that tells a session
   what to do when the compiler dies on a signal, so that a recurrence
   costs one finding with evidence, not thirty without.

It does not name the cause. The evidence narrows it to the host's kernel or
memory and rules out the repository, the toolchain install and the target
directory; see "What is not shown".

### What was checked

By the spec stage on the pipeline host (`adam-t480`, Intel i5-8250U, 8
logical CPUs, 31 GB) on 2026-12-25, in the worktree of this issue at `main`
7a97cc9d. Times are the host's (CET).

**The kernel log** (`journalctl -k`, which reaches back to 2026-08-18):

- 490 fault lines of compiler threads (`opt cgu.N`, `lto cgu.N`, `rustc`),
  all on the current boot. None on any earlier boot.
- By day, for the 489 that name an object: 162 on 12-15 (the first at
  05:15:51), 108 on 12-17, 217 on 12-18 (the last at about 18:37), 2 on
  12-20. None on 12-16, 12-19, or from 12-21 to 12-25.
- By place: 483 are in `libLLVM.so.22.1-rust-1.98.0-stable`, 4 in
  `libc.so.6`, 2 in `librustc_driver`. Of the 483, 479 are at four file
  offsets: `8e56fe7` (355) and `8e5701b` (60), which are the two loads of
  one hash-table probe in `llvm::ScalarEvolution::createSCEV`, and `880789e`
  (60) and `8807709` (4), in `llvm::FoldingSetBase::FindNodeOrInsertPos`.
  The faulting addresses differ from line to line.
- The faults are spread over all eight logical CPUs, 45 to 76 each.
- The two faults of 12-20 (11:49 and 11:56) are at two other offsets
  (`8b8ff12`, `88dd52f`), in a toolchain under `/usr/local/rustup` owned by
  root, which is the backend's Docker image build. The record of that day
  (comment of 2026-12-23 on the issue) says a third attempt passed and that
  the disk was full.
- No machine check, hardware error or out-of-memory kill is logged in the
  period.

**The core dumps** (`coredumpctl`): 481 of `rustc` and 2 of `clippy-driver`,
on the same four days. A sample of every twelfth dump names the scopes of
30 stage runs (spec, implement and fix stages) of 16 issues. A dump of 12-18 14:16
(compiling `wasmparser` 0.228.0) has the crashing thread in `createSCEV`,
under `LoopIdiomRecognizePass`, under `ModuleInlinerWrapperPass`, under
`LLVMRustOptimize`. Four dumps of `rust-lld` with SIGBUS are from 12-20,
the day of the full disk.

**Which crates.** The issue and its comments name `panelator_wire`,
`rustls`, `regex-syntax`, `clock`, `wast`, `wasm-encoder`, `wasmparser`,
`libm`, `proc-macro2`, `quote`, `object_store` and `tracing_attributes`.
What they share is not the crate but the profile: every one was built with
LLVM's optimizer (the release profile, or a dependency in the dev profile,
which the root `Cargo.toml` builds at `opt-level = 2`). A build without
optimization does not run the passes that crashed, which is why the debug
build of the backend's own crates passed.

**The host's packages.** `/var/log/pacman.log`: on 2026-12-14 between 18:55
and 19:00 an upgrade replaced `linux` (7.2.14 to 7.3.8), `glibc`, `systemd`,
`docker`, `intel-ucode` and `linux-firmware`. The host booted the new
kernel at 20:36 that evening and has not rebooted since. The loaded
microcode revision is `0xf6` on this boot and on the three before it, so
the microcode did not change.

**The toolchain install.** `~/.rustup/toolchains/1.98.0-x86_64-unknown-linux-gnu`
was installed on 2026-11-23 and its files have that date. It built the
workspace for three weeks on kernel 7.2.14 with no fault. Nothing
reinstalled it after the crashes.

**A clean build today.** In this worktree, whose `target/` did not exist:
`sdk/rust/build-widgets.sh` built the nine widgets, `clock` among them, and
`cargo build --release --locked -p panelator-test-host` built 43 crates,
`wast`, `wasm-encoder`, `wasmparser`, `libm` and `proc-macro2` among them,
in 41 seconds. Both exited 0 and the kernel logged no fault. The worktree
of issue 1272 built the same two targets a few minutes earlier.

**The libraries' two copies today.** `libLLVM.so.22.1-rust-1.98.0-stable`
and `librustc_driver-28a98848f7a7c026.so` each have the same SHA-256 read
through the page cache and read with `O_DIRECT`
(`dd if=<file> iflag=direct bs=4M status=none`).

**The leftover.** `~/.cargo/config.toml` on the host, 40 bytes, written
2026-12-18 04:34, holds

```toml
[profile.dev.package."*"]
opt-level = 0
```

The scope `panelator-stage-1251-implement-1-20261218T031038` has compiler
core dumps at 04:25, 04:27, 04:31 and 04:33 that morning. Cargo reads this
file for every build of the user, and a profile in a configuration file
overrides the one in `Cargo.toml`, so since then every dev build on the
host compiles dependencies without optimization, where CI compiles them at
level 2. The comment of 2026-12-20 on the issue reports the same file.

### What follows from it

- **Not the diff, not the repository.** The stages of at least 16 issues
  met it, CI built the same commits, and `main` builds on the host today.
- **Not a damaged toolchain install.** The same files work today, worked
  before 12-14, and the copy inside the Docker image faulted too.
- **Not the target directory or a cached artifact.** Fresh target
  directories crashed (comments of 2026-12-20), and a new one works today.
- **Not the stack.** `RUST_MIN_STACK` of 16 MiB and 64 MiB changed nothing;
  the faults are reads through a bad pointer in a hash probe, not stack
  overflows.
- **Not one core.** All eight logical CPUs appear, about evenly.
- **A fixed place, for days, then gone.** Almost every fault of 12-15 to
  12-18 is at one of four instructions, in every process, whatever the
  crate. Random memory faults would be scattered over the program; a bug
  in LLVM would also show on CI and before 12-14.

### What is not shown

The cause. Two readings fit, and this spec chooses neither:

- A page of the library's text was wrong in memory, in the copy the kernel
  shares between all processes that map the file (the host maps files with
  transparent huge pages, and the library's text segment is aligned to
  2 MiB). Every `rustc` would then run the same wrong code until the
  kernel dropped that copy, which the full disk and memory pressure of
  12-20 could have forced. That copy can go wrong through a fault of the
  new kernel or through a memory error; the log has no machine check, and
  this laptop's memory has no error reporting.
- Something in kernel 7.3.8 that shows only under the load of 12-15 to
  12-18 and has not recurred since.

Whether the first reading is right can be checked only while the crash is
happening: the two copies of the library then differ. AC-4's comparison is
that check, and it is why the command exists.

### Decisions

- **No change to what is built** *(agent's call)*. A lower optimization
  level or no LTO on the host only would make the host build something CI
  does not, and the widgets' size limit (64 KiB, `sdk/rust/build-widgets.sh`)
  rests on the release profile. The pinned toolchain stays.
- **No probe build before a stage starts** *(agent's call)*. A scheduler
  gate that compiles a probe would cost every stage time for a condition
  seen in one four-day spell, and a pass says little about the next
  minute. The command below is run when the crash is met.
- **The command lives in the scheduler's package** *(agent's call)*. It
  reads the delivery host, as the disk sweep of spec 409 does, and a new
  workspace package would need its own step in CI's workflow.
- **The test reads the machine it runs on** *(agent's call)*. A profile in
  the Cargo home changes every build on a host without any diff showing
  it. No reading of a pull request can find that; a test that runs on the
  host can.

## 2. Out of scope

- The cause, and any change to the host's kernel, packages or hardware.
  Recorded as a finding of this spec's run.
- The Rust profiles in the root Cargo.toml, rust-toolchain.toml, and how
  `web/e2e/parity.spec.ts`, `backend/check.sh`, `firmware/scripts/build.sh`
  and `firmware/scripts/check-host.sh` build.
- A gate, retry or pause in the scheduler for a host whose compiler
  crashes.
- Cargo configuration files other than the two in the Cargo home (a
  `.cargo/` directory in a parent of the worktree), and environment
  variables.
- Faults of other programs (`node`, the headless browser), and the cargo
  and rustc processes that never end (#1320).
- Contention between test runs on the host (#1272).

## 3. Acceptance criteria

The module is `tools/scheduler/src/host-check/rustc-faults.ts`. Its
functions are exported and pure unless a criterion says otherwise; the
names are the implementation's to choose where a criterion gives none.

AC-1. **A fault line is parsed.** Given a line of
`journalctl -k -o short-iso` in one of the forms

```
2026-12-15T05:15:51+01:00 adam-t480 kernel: lto cgu.00[2724209]: segfault at 2d9ed9f48 ip 00007fc00f856fe7 sp 00007fbff55f42d0 error 4 in libLLVM.so.22.1-rust-1.98.0-stable[8e56fe7,7fc00f000000+2155000] likely on CPU 5 (core 1, socket 0)
2026-12-15T05:15:58+01:00 adam-t480 kernel: traps: opt cgu.14[2724618] general protection fault ip:7fe3f3c56fe7 sp:7fe3cb374500 error:0 in libLLVM.so.22.1-rust-1.98.0-stable[8e56fe7,7fe3f3400000+2155000]
```

when `parseFault(line)` reads it, then it returns the time (the line's
first field), the thread name (`lto cgu.00`, `opt cgu.14`: it may hold
spaces and dots), the thread id, the kind (`segfault` or
`general protection fault`), the object (`libLLVM.so.22.1-rust-1.98.0-stable`),
the offset (`8e56fe7`) and the CPU (5, or `null` when the line names none).
A line whose bracket holds no offset (`in libc.so.6[7f0000000000+1e0000]`,
the form of older kernels) gives offset `null`; a fault line with no
`in <object>[...]` part gives object and offset `null`. Any other line of
the log gives `null`.

AC-2. **Which faults are the compiler's.** Given parsed faults, when they
are filtered, then a fault counts when its object's name starts with
`libLLVM` or `librustc_driver`, or its thread name is `rustc` or starts
with `opt cgu` or `lto cgu`. A fault of `node (vitest 2)` in `libc.so.6`
does not count; a fault of `lto cgu.3` in `libc.so.6` does.

AC-3. **The summary.** Given the compiler's faults, when
`summarizeFaults` reads them, then it gives:

- the total, and the first and the last time;
- the count for each place, most frequent first and equal counts by place
  in ascending order, where a place is `<object>+<offset>`, `<object>`
  when there is no offset, and `unknown` when there is no object;
- the count for each day (the first ten characters of the time), in order;
- the number of distinct CPUs named;
- `pattern`: `none` when the total is 0; `repeated` when the total is at
  least 4 and the most frequent place holds at least half of it;
  `scattered` otherwise.

For 6 faults of which 4 are at `libLLVM.so.22.1-rust-1.98.0-stable+8e56fe7`
the pattern is `repeated`; for 6 faults at 6 places it is `scattered`; for
3 faults at one place it is `scattered`.

AC-4. **The libraries' two copies are compared.** Given a list of files
and two hash functions (one reading a file the ordinary way, one reading
it past the page cache), when the comparison runs, then each file's result
is `same` when the two hashes are equal, `differs` when they are not, and
`not compared: <reason>` when either read fails. The command's own two
functions hash with SHA-256; the second reads the output of
`dd if=<file> iflag=direct bs=4M status=none`, and a missing `dd` or a
non-zero exit is a failed read. The files are the regular files directly
in `<sysroot>/lib` whose name holds `.so` and that are larger than 1 MiB,
where `<sysroot>` is what `rustc --print sysroot` prints in the directory
the command runs in. A test compares a real file that the test writes
under its temporary directory and accepts `same` or `not compared`, never
`differs`.

AC-5. **Profile tables of a Cargo configuration.** Given the text of a
Cargo configuration file, when `profileTables(text)` reads it, then it
returns the name of every table whose header starts with `profile`
(`[profile.dev.package."*"]` gives `profile.dev.package."*"`, `[profile.release]`
gives `profile.release`), in order. A header in a comment line, and tables
such as `[net]` and `[target.wasm32-unknown-unknown]`, give nothing. Given
an environment and a home directory, when the Cargo home's configuration
paths are asked for, then they are `config.toml` and `config` in
`CARGO_HOME` when it is set and not empty, and in `.cargo` under the home
directory otherwise.

AC-6. **No machine that runs the suite has a profile in its Cargo home.**
Given the machine that runs `pnpm test`, when the test of
`tools/scheduler/test/rustc-faults.test.ts` titled
`the Cargo home of this machine sets no profile (spec 461 AC-6)` reads the
two files of AC-5 for the real environment, then it passes when neither
exists or neither has a profile table, and fails otherwise with a message
that names the file, its profile tables, and the section
"A compiler that dies with a signal" of AGENTS.md. Given the pipeline
host, where `~/.cargo/config.toml` holds the two lines quoted in section 1,
when the implement stage finds the file with exactly that content (blank
lines and trailing white space aside), then it deletes the file; when the
file holds anything more, it removes only that table and its `opt-level`
line and records the rest in `findings`. This test, run on the host by the
implement stage's `pnpm test:affected`, is what holds the removal.

AC-7. **The command.** Given a Linux host, when a session runs
`node tools/scheduler/src/host-check/rustc-faults.ts`, then it prints this
report and exits 0:

```
rustc faults in the kernel log (this boot): 489, first 2026-12-15T05:15:51+01:00, last 2026-12-20T11:56:03+01:00
pattern: repeated
  355 libLLVM.so.22.1-rust-1.98.0-stable+8e56fe7
   60 libLLVM.so.22.1-rust-1.98.0-stable+880789e
   60 libLLVM.so.22.1-rust-1.98.0-stable+8e5701b
days: 2026-12-15 162, 2026-12-17 108, 2026-12-18 217, 2026-12-20 2
cpus: 8
toolchain: rustc 1.98.0 (88d9e12ae 2026-08-18), /home/adamd/.rustup/toolchains/1.98.0-x86_64-unknown-linux-gnu
library libLLVM.so.22.1-rust-1.98.0-stable: same
library librustc_driver-28a98848f7a7c026.so: same
cargo home: /home/adamd/.cargo/config.toml sets profile.dev.package."*"
```

- The numbers above are an example of the form, not a promised output.
- The first line reads `rustc faults in the kernel log (this boot): 0` when
  there are none, and the place lines and the `days:` line are then left
  out. At most ten places are printed, each count right-aligned in five
  columns.
- The log is read with `journalctl -k -b --no-pager -o short-iso`. With
  `--since <time>` the command passes `--since <time>` in place of `-b`
  and the first line says `(since <time>)`. When `journalctl` is missing
  or exits non-zero, the first line is
  `kernel log: not read (<reason>)`, the pattern, place, `days:` and
  `cpus:` lines are left out, and the rest is printed.
- The `toolchain:` line holds the output of `rustc -V` and of
  `rustc --print sysroot`; when `rustc` cannot be run it reads
  `toolchain: not found (<reason>)` and no `library` line follows.
- The last line reads `cargo home: no profile set` when AC-5 finds none.
- An argument other than `--since <time>` prints a usage line on standard
  error and exits 2.
- The command writes no file, starts no build, opens no network
  connection, reads nothing under the scheduler's state directory, and
  starts no process other than `journalctl`, `rustc` and `dd`. Its module
  imports only Node's built-in modules, so a stage session can run it
  from its worktree.
- A function builds the report's text from the summary, the toolchain
  lines, the comparison results and the Cargo home's tables, and a test
  asserts its whole output for a fixture. A second test runs the command's
  main function with an injected process runner that returns a fixture log
  holding the two lines of AC-1 and one line of another program, and
  asserts the first line `rustc faults in the kernel log (this boot): 2, first 2026-12-15T05:15:51+01:00, last 2026-12-15T05:15:58+01:00`.

AC-8. **The rule in `AGENTS.md`.** Given `AGENTS.md`, when the
implementation lands, then it has a section headed
`## A compiler that dies with a signal` after the section
"Build output and temporary files" and before "Manual work beside the
scheduler", and every line outside the new section is unchanged. The
section says, in sentences of the implementation's wording that hold the
quoted phrases:

- it applies to "every session with a shell";
- when `rustc`, or a linker it starts, ends on a signal (`SIGSEGV`,
  `SIGBUS`, `SIGILL` or `SIGABRT`), run the same command "once more";
- if it dies again, run `node tools/scheduler/src/host-check/rustc-faults.ts`,
  put its output in the pull request's description and, in a pipeline
  stage, in `findings`, naming issue #1273's record in spec 461, and stop
  building that target on the host: CI's build of the pull request is the
  evidence for the diff;
- do not change what is built to get past it: no profile, optimization
  level, LTO setting or toolchain changed for that reason, and "never a
  Cargo or rustup configuration file outside the worktree" (`CARGO_HOME`,
  `~/.cargo/config.toml`), because it changes every other build on the
  host;
- an override by environment variable for a single command is allowed for
  a local check; the result names it, and it is not evidence of what CI
  builds;
- `RUST_MIN_STACK` did not help.

The section does not hold the words `pnpm test` or `without a shell`:
tests of tools/scheduler/test/profiles.test.ts (spec 046) search the
sentences of the file for the rule on running the suite, and the new
section must give them nothing to find. A test in
`tools/scheduler/test/rustc-faults.test.ts` reads `AGENTS.md`, finds the
section between the two headings and, with white space collapsed, asserts
that it holds each of `every session with a shell`, `SIGSEGV`, `once more`,
`node tools/scheduler/src/host-check/rustc-faults.ts`, `findings`,
`spec 461`, `never a Cargo or rustup configuration file outside the worktree`,
`CARGO_HOME`, `~/.cargo/config.toml` and `RUST_MIN_STACK`, and that it
holds neither `pnpm test` nor `without a shell`.

AC-9. **No store.** Given the implementation, when it is read, then it
adds no persistent data store (`AGENTS.md`, section "Persistent data
stores"): the command reads and prints only. The deleted file was not a
store: no code or documented procedure of the delivery system wrote it or
expects it.

## 4. Interfaces and files

Changed or added by the implementation:

- `tools/scheduler/src/host-check/rustc-faults.ts` (new): AC-1 to AC-5 and
  AC-7. `tools/scheduler/src/host-check/` is the directory, for a file the
  implementation splits off.
- `tools/scheduler/test/rustc-faults.test.ts` (new): the tests of AC-1 to
  AC-8. `tools/scheduler/test/` is the directory, for a fixture or helper
  beside it.
- `AGENTS.md`: the section of AC-8.

On the pipeline host, outside the repository: the Cargo home's
config.toml (~/.cargo/config.toml) of AC-6, deleted by the implement stage. It is in no diff.

Process execution. The module of AC-7 starts exactly three programs, each
through `execFile` (or `spawn`) with an argument array, never through a
shell and never from a command string:
- `journalctl` with the arguments `-k -b --no-pager -o short-iso`, and
  `--since` followed by one more element when the caller passes a time. That
  element is the value of the command's own `--since` option, passed as one
  array element, so it cannot add an argument or a shell word.
- `rustc` with `-V`, and `rustc` with `--print sysroot`. All arguments are
  constants. The output of the second is the sysroot directory.
- `dd` with `if=<file>`, `iflag=direct`, `bs=4M` and `status=none`, once for
  each library file found by listing the sysroot's lib directory. The file
  name comes from that listing and is joined to the sysroot path; it is
  passed as part of the single `if=` element.
No other program is started. The module adds no network listener and makes
no outbound call, opens no file for writing, and reads only the kernel log,
the compiler's own files and its own program output.

Sensitive paths: tools/scheduler/ and AGENTS.md are on the list, so the
implementation's pull request gets the security review. No other sensitive
path changes: no workflow under .github/, no profile or prompt under
agents/, no root package.json.

Tests that pin what changes. Nine test files name AGENTS.md. Two assert
its headings: tools/scheduler/test/profiles.test.ts (the section "Build
output and temporary files" lies before "Manual work beside the
scheduler", and its phrases are in it) and
tools/recovery/test/governance.test.ts (the last heading is "Persistent
data stores"). Both stay true with a section added between the first two.
The others assert sentences of sections this spec leaves unchanged, and
the two sentence searches of profiles.test.ts are kept true by AC-8's last
paragraph. So no existing test changes. No existing source file other than
`AGENTS.md` changes.

## 5. Verification

- **Tests in `pnpm test`**, which CI's required `test` check runs: the new
  test file holds AC-1 to AC-5, AC-7's two tests, AC-8's test and AC-6's
  test. On CI's runner AC-6's test passes because the runner's Cargo home
  has no configuration file with a profile table.
- **The implement stage**, on the pipeline host:
  1. before changing the host, runs the new test file alone and reports
     that AC-6's test fails naming `/home/adamd/.cargo/config.toml` and
     `profile.dev.package."*"` (it does on the host as it was on
     2026-12-25; if the file is already gone, it reports that instead);
  2. carries out AC-6's removal;
  3. runs `node tools/scheduler/src/host-check/rustc-faults.ts` and puts
     its output in the pull request's description;
  4. runs `pnpm test:affected`, which runs the whole suite because the
     diff changes a file at the repository root.
  The review reads these reports as claims. What they claim is also held
  by the tests above.
- **The review, by reading**: the list of changed files holds only paths
  of section 4; the diff of `AGENTS.md` adds one section and changes no
  other line; the module of AC-7 imports only `node:` modules, calls no
  function that writes, and starts only the three programs AC-7 names.

## 6. Open decisions

None.
