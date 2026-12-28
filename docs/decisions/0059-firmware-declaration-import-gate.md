# 0059. Firmware imports refuse while a widget declaration runs

Status: accepted
Date: 2026-12-28
Decided by: the spec stage of issue #1816; an agent's technical call under
delivery-system design section 3, enforcing the existing widget ABI rather
than changing a product or maintainer decision.
Carried by: [spec 579](../../specs/579-firmware-refuses-imports-during-declarations/spec.md).

## Context

The widget ABI's Exports section says: "The four declarations are constant,
take no host state and call no import." Its opening says the document is
right where a host differs from it. The v0 build design section 4 requires
the firmware and browser hosts to implement that document.

The browser already refuses every import during a declaration (spec 271
AC-2). The firmware calls declarations through the ordinary export-call
path with the placement's normal import state. Its imports have no phase
check. In particular a declaration can call a drawing import while the
state points at committed pixels, outside the transactional drawing path
used by `pn_init` and `pn_update`. This happens at initial load and can
happen in the same declaration wrapper on an instance made after an
overrun. Spec 445 deliberately left this behavior out of scope and used
host randomness in a declaration to exercise changed answers on a fresh
instance; no firmware criterion requires accepting such a module.

The reference host is not evidence that the rule is already enforced
everywhere: its `declare` calls the export using the ordinary store and
registered imports. Its enforcement is separate work, not a reason to
keep the firmware discrepancy or broaden this firmware issue.

## Decision

1. Every firmware import checks a placement-local declaration phase before
   doing any ordinary import work, including guest range checks, early
   returns, provider calls, layer accesses and import profiling. If active,
   it sets a WAMR exception and returns only a native unwind placeholder.
2. The common declaration-call wrapper brackets each of the four exports
   with that phase, at initial load and on every replacement instance,
   and clears it on every outcome. The same source serves interpreter and
   AOT builds. There is no global flag and no bypass for a test fixture.
3. A refused import fails the declaration with the existing firmware token
   `trap`, using the same path as an ordinary failed declaration call.
   Existing alarm precedence remains: an alarm that fired still yields
   `budget`. The token `declaration` continues to describe refused values
   and unequal answers. The browser's rule `declarations` is a different
   error API, not a reason to change firmware token spelling.
4. Spec 445's inconstant fixture is refused at initial load; its old
   three-row replacement test becomes an initial-load rejection test.
   Its valid replacement-order witness stays unchanged. Defensive changed-
   answer and fresh-declaration failure handling stays in production, but
   tests do not introduce host state into declarations to reach it. A
   conforming module starts each instance in the same guest state and has
   no host value available to make its declarations differ.
5. The ABI document, ABI version and public host API do not change. Imports
   work as before in `pn_init` and `pn_update`; declarations may still
   write the module's own memory and globals.

## Alternatives considered

- **Keep accepting imports on the board, documenting the divergence.**
  This leaves a module the ABI prohibits runnable on one host and refused
  by another, and permits non-transactional drawing into committed pixels.
  Neither the ABI nor the parent design provides such an exception.
- **Rely on marketplace validation.** It does not guard modules loaded
  through other paths and does not make the firmware host implement its
  contract. The gate is local, small and independent of validation.
- **Use `declaration` or a new firmware token.** Either can label the fault,
  but distinguishing a host-import exception from other declaration traps
  adds state/error mapping without improving enforcement. `trap` follows
  the existing call-failure path and spec 445 AC-2.
- **Return a neutral successful value or ignore drawing only.** This does
  not enforce "call no import" and still allows declarations to observe
  host state or depend on placeholder results.
- **Retain a permissive test-only declaration path.** That tests different
  behavior from the board and preserves an impossible fixture outcome
  instead of testing rejection. The shared wrapper can be checked by
  reading, and real WAMR tests cover all imports and declaration positions.

## Consequences

Previously accepted non-conforming modules now fail with `trap` before
serving an import. Conforming modules and their frames are unchanged, so
there is no ABI version bump. The host tests lose the invalid module's
claimed fresh-instance failure coverage and explicitly describe the new
coverage boundary. The import-table regression tests and review check
that every registered import participates; future registered imports
must follow the same rule. Following the parent design's board-testing
rule, a bounded subset also runs off-screen on the board through the
existing HIL workflow: drawing and non-drawing rejection in all four
declarations, with healthy init/update controls. Interpreter and AOT HIL
evidence complements exhaustive Linux coverage; it needs no panel or
optical observation and does not change the stated fresh-path coverage
boundary.
