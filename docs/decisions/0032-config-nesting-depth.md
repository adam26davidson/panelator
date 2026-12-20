# 0032. Widget configs have at most 64 nested objects and arrays

Status: accepted
Date: 2026-12-19
Decided by: the spec stage of issue #681, agent's call under delivery-system
design section 3 (a bounded validation detail within the existing
cross-host conformance promise).
Carried by: [spec 316](../../specs/316-config-nesting-depth/spec.md).

## Context

The ABI defines a config's canonical bytes but not its maximum depth. The
reference host parses the whole scene with serde_json's default recursion
guard, while the browser's JSON.parse and recursive canonicalConfig have
no equivalent explicit bound. Reading these paths establishes different
acceptance rules; no deeply nested scene was run during this investigation.
The firmware's generator has a recursive canonical writer, and pushed and
stored screens carry config text directly to the firmware host. A bound
only in the two original scene readers would leave that path open.

The parent design requires one ABI implemented by three hosts, and product
spec section 13 requires the same module and scene to behave alike.
Neither requires arbitrarily deep config data. ADR 0018 defines the
encoding and last-member-wins semantics; it does not decide a depth bound.
No protected maintainer decision is changed here.

## Decision *(agent's call)*

1. A config permits **64 simultaneously open objects and arrays**, counting
   its root object as 1. Scalars and names do not count; empty containers
   do. Scene and transport wrappers do not count. Siblings do not add to
   each other's depth.
2. In JSON text the rule covers all member values, even one overwritten by
   a later member of the same name. Otherwise a text parser's implicit
   recursion limit would still decide whether that scene can be read.
   Braces/brackets in strings are not containers. In a constructed value,
   count the actual paths; a canonicaliser cannot recover discarded text.
3. All config entry paths enforce the bound before recursively processing
   refused data. The reference host keeps its default whole-scene parser
   guard; it does not enable unbounded parsing to accommodate configs.
   Firmware uses a nonrecursive length-bounded scan for canonical text,
   not a new general JSON parser or canonical writer.
4. An overdeep config refuses its scene before widget calls, identifies
   the placement and bound, and is not truncated. Pushed-screen refusal
   precedes the unchanged shortcut, replacement and persistence; it leaves
   the running screen intact. Upstream wire validation rejects it too.
5. The ABI remains 0.1; accepted canonical bytes, imports and frames do not
   change. Shared vectors cover 64 and 65 for objects, arrays and mixed
   nesting, and entry-path tests cover much deeper input.

## Alternatives considered

- **Keep each parser's limit.** Cheap but preserves the reported
  cross-host disagreement and makes a library upgrade an ABI change.
- **Disable serde_json's guard and allow unbounded configs.** Removes one
  current failure while leaving native stack, canonicaliser and device
  resource limits implicit. It does not provide portable acceptance.
- **Specify 128, the reference parser's approximate limit.** Its budget
  includes the scene object, placements array and placement object;
  config depth 128 does not therefore fit its default parser. Raising or
  disabling that guard buys no demonstrated config use case.
- **Use a smaller common bound such as 16 or 32.** Implementable, but more
  restrictive without evidence of a need for that restriction. The
  chosen 64 gives generous room for config structure while leaving
  substantial headroom below the reference parser's whole-scene limit.
  This is an explicit engineering bound, not a measured ESP stack claim.
- **Count only the final value after duplicate names collapse.** A
  discarded overdeep value would still reach a text parser before it
  could be discarded. Hosts would need unbounded parsing or diverge on
  that input. Counting all written values avoids that exception while
  retaining last-member-wins for conforming text.
- **Check only scene readers or only canonical writers.** The former
  misses direct object APIs, the latter misses discarded text and the
  firmware's already-canonical pushed/stored config strings.

## Consequences

The bound becomes an ABI rule held by one conformance corpus, independent
of a parser's implementation limit. Configs formerly accepted only by a
more permissive host can now be refused by that host too. Boundary configs
remain accepted; existing committed scenes and their frames are unchanged.

There is small validation code in each language, including text-aware
checks before generic parsing where necessary. Native firmware checks use
constant auxiliary storage and no recursion. The spec names every entry
point and test so a bound on a helper alone is not mistaken for parity.
No physical panel evidence is needed to verify JSON nesting.
