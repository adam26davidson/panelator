# 0021. Widget ABI 0.1: the memory limit is a maximum the module declares, and a host refuses a module without one

Status: accepted
Date: 2026-12-05
Decided by: the spec stage of issue #536 (design section 3: a decision other
code is written against, with one clearly right answer under what the
product spec and [ADR 0017](0017-widget-abi-v0-shape.md) already fix,
recorded with its reasoning). Carried by
[specs/130-widget-abi-declared-memory-maximum/spec.md](../../specs/130-widget-abi-declared-memory-maximum/spec.md).

## Context

`docs/widget-abi.md` limits a widget's memory to 4 pages and puts the limit
on the host: a module declaring a larger initial memory is refused, and
`memory.grow` past the limit returns -1. Two of the three hosts can do
that for any module: wasmi through a store limit, WAMR through its
instantiation settings. A browser cannot. The WebAssembly JavaScript API
has no hook on `memory.grow` and no way to lower the maximum a module
declares; the browser enforces the declared maximum and nothing else. The
browser engine (spec 115) therefore ends the run when a module that
declares no maximum of at most 4 pages grows past 4 pages.

So a module that asks for memory, is told no, and goes on drawing renders
on the board and in the Rust test host and fails in the simulator. Product
spec 13 requires the same module to produce identical frames in all three,
and product spec 7.1 has the simulator run the identical modules as the
board.

No module in the repository is affected: `.cargo/config.toml` links the
widgets with `--max-memory=262144`, so the three spike modules declare the
maximum. A module built without that option conforms to the document as it
stands and is unbounded in a browser.

## Decision

1. **The limit is a rule of the module's form.** A module's memory declares
   a maximum, and the maximum is at most 4 pages. The value stays the
   draft it was.
2. **Every host refuses, at load, a module whose memory declares no maximum
   or one over 4 pages**, naming the rule. `memory.grow` past the declared
   maximum then returns -1 by WebAssembly's own rule, in every engine; no
   host caps growth itself, and the browser engine's check after each call
   goes away. One host refuses earlier than load: firmware built ahead of
   time (spec 128's `aot` mode) holds compiled files and no `.wasm`, and
   WAMR's loader, which the compiler runs too, rewrites the maximum of a
   module that holds no `memory.grow`. Its build therefore applies the
   rule to each `.wasm` before compiling it, and makes no image from one
   that breaks it.
3. **The version stays 0.1.** The document calls the memory limit a draft
   in the bullet that states it, so 0.1 did not fix it. Every module in the
   repository, and every module built with the SDK's settings, conforms
   before and after. A module the rule turns away is refused at load with
   an error naming the rule, which is the protection a version check gives.
   A new major would refuse every 0.1 module, including all that declare
   their maximum and run unchanged, so it would break more than the rule
   does. Product spec 3.4's rule that breaking changes bump the major is
   not reworded, here or in the document; it has no firmware release,
   manifest or install to act on yet, and ABI range enforcement is
   `rest-of-v0`.

## Alternatives considered

- **Keep the document; the browser ends the run** (today): one module
  behaves differently in the browser. It never yields a wrong frame, but it
  yields no frame where the other two hosts yield one.
- **Write the deviation into the document** (a host may end the run where
  it cannot return -1): the document would then allow the three hosts to
  differ, which product spec 13 does not.
- **The browser engine rewrites the memory section** to add or lower the
  maximum before it compiles the module: a change of two bytes, and the
  engine already parses the section. But the browser would run bytes the
  board does not. Product spec 7.1 says the identical modules, spec 115
  AC-2 says they are never transformed, and a rewrite in one host is one
  more place where the hosts can come apart.
- **A trap in place of -1 in every host**: the browser cannot do that
  either for a module that declares a small maximum, and it would take
  away a result WebAssembly defines.
- **Require the maximum to be exactly 4 pages**: no gain; a module that
  wants less memory may say so, and every engine bounds it the same way.
- **Bump the major**: decision 3.

## Consequences

- A builder needs one more link argument (`--max-memory=262144` with the
  LLVM linker). A Rust builder already needs two, for the stack and the
  initial memory, since a default build declares 17 pages and is refused
  today; the SDK's settings carry all three. The AssemblyScript SDK
  (`rest-of-v0`) sets its compiler's maximum-memory option the same way.
- The memory cap can be read from a module's bytes without running it, so
  the backend's check of an upload (product spec 9.1) is the same rule.
- When `runtime-spike-measurement` publishes the widget budget, the number
  changes in one place per host: the load check (in the firmware, the
  loader's and the `aot` build's).
- The reference host's store limit and the firmware's instantiation cap
  become a second bound that the load check makes unreachable; a host may
  keep it.
- A module built for the earlier text without a maximum is refused with a
  message that says why. None is known to exist.
