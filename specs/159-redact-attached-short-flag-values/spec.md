# 159. `redactCommand` omits the value of a content-carrying short flag in its attached and grouped forms

Status: written 2026-12-07 from the delivery-system design for issue #342;
specs derived from that design need no maintainer approval (design section 11).
Amends [083-contact-records-leave-the-action-log](../083-contact-records-leave-the-action-log/spec.md)
AC-1 (the `command` of a `refused` line, whose content-carrying flags it lists
only by name). Spec 083 is built (issue #170 closed), so the mark is a plain
one, and this spec's own build changes the code (section 5).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("First contact") and section 10 ("Small work skips layers": a bug
spec hangs directly off a top design);
[083-contact-records-leave-the-action-log](../083-contact-records-leave-the-action-log/spec.md)
AC-1 (the refused line's `command` is the argv after `gh` with the value of
every content-carrying flag replaced by `<omitted>`) and section 5
(`src/contacts/log.ts`);
consistent with [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-8 (the line's shape and writer stay for the first wrapper that calls
`checkContact`).

## 1. Goal

Spec 083 AC-1 requires the `command` of a `refused` contacts-log line to be
the argv after `gh` "with the value of every content-carrying flag
(`--body`, `-b`, `--body-file`, `--title`, `-t`, `--field`, `-f`,
`--raw-field`, `-F`, `--input`) replaced by `<omitted>`".
`redactCommand` in `tools/scheduler/src/contacts/log.ts` does this for two
forms only: the flag and its value as separate arguments (`-b value`,
`--body value`), and the long flag with `=` (`--body=value`). gh parses its
flags with cobra/pflag, which also accepts a short flag's value attached to
it:

- `-bVALUE` and `-b=VALUE` (pflag strips the one `=`);
- a group of short flags in one argument, where every letter before the last
  value-taking one is a boolean flag: `-wbVALUE`, `-wb=VALUE`, and `-wb VALUE`
  with the value in the next argument (gh's `issue create` has `-w`/`--web`
  and `-e`/`--editor`, `pr create` has `-d`/`--draft` and `-f`/`--fill`).

Each of these passes through `redactCommand` unchanged today:
`redactCommand(['issue','create','-bsecret'])` returns its input. The
function has no caller yet; the first wrapper that calls `checkContact`
(spec 099 AC-8) will call it on every refusal, and then a refused body,
title or field would be written verbatim to `contacts/log.jsonl`. This spec
fixes the function before that caller exists.

### The rule, and why it is this one

*(agent's call)* `redactCommand` cannot know which of gh's short flags are
boolean: that depends on the subcommand (`-f` is `--fill`, a boolean, in
`pr create` and `--raw-field`, a value, in `api`), and the function is given
only the argv. So the rule for a single-dash argument longer than two
characters treats any of the four content letters (`b`, `t`, `f`, `F`) in
it as the start of a content value, and omits everything after the first
one. It errs toward omitting too much: when the letter was really part of
another flag's attached value (`-lbug`, a label `bug`), the log shows
`-lb<omitted>` and loses that label, which costs nothing, since the log is a
record of the attempt and its `party` is a field of its own (spec 083 AC-1).

*(agent's call)* An argument *can take the next one as its value* when it is
one of the ten flags of spec 083 AC-1, or a single-dash group (as above) whose
last character is a content letter (`-wb VALUE`). Whenever an argument can,
the next argument is replaced by `<omitted>`, whatever it looks like and
whether or not the first argument was itself omitted or shortened. There is no
exception for a next argument that looks like a flag, because the function
cannot tell which reading is right, and this rule is safe under each:

- in `gh api … -Xpost -if title=x`, `-Xpost` is an attached method and only
  looks like a group ending in `t`; `-if` is omitted as its possible value,
  and because `-if` can itself take a value, `title=x` is omitted too;
- in `pr create -fb secret` and `pr create -f -b secret`, `-f` is the boolean
  `--fill`, so the content value belongs to the `b` after it, and `secret` is
  omitted (today the second form writes it to the log).

The cost is that a flag name or a harmless argument is sometimes omitted
(`-Xpost -f title=x` logs as `-Xpost <omitted> <omitted>`), which loses
nothing the log is for.

## 2. Out of scope

- The list of content-carrying flags of spec 083 AC-1: unchanged. Its short
  forms are `-b`, `-t`, `-f` and `-F`; `--input` and the other long forms
  have no other spelling that pflag accepts (cobra does not expand
  abbreviated long flags).
- The `--flag=value` and separate-argument forms: they omit everything they
  omit today, and their existing test is unchanged. The one difference is
  that an omitted value which can itself take a value now omits the argument
  after it too (section 1).
- The `--` end-of-flags marker: arguments after it are treated by the same
  rules (a positional that looks like a short group may lose its tail, which
  only omits more).
- Calling `redactCommand`: the gate that will call it, `checkContact`, the
  `gh` shim, `appendContactLog`, the contacts log's schema and `contacts
  log`: unchanged.

## 3. Acceptance criteria

Below, a *group* is an argument that starts with one `-` (not `--`), is at
least three characters long, has an ASCII letter as its second character and
has `b`, `t`, `f` or `F` somewhere after the dash; those four are the
*content letters*. An argument *can take a value* when it equals one of the
ten flags of spec 083 AC-1 or is a group whose last character is a content
letter. Each criterion is a call of `redactCommand` on
`['issue', 'create', ...args]`, and the result is
`['issue', 'create', ...expected]`.

- AC-1. **A content short flag's attached value is omitted.** Given the
  args in the left column, then the result is the right column:

  | args | expected |
  |---|---|
  | `-bsecret` | `-b<omitted>` |
  | `-b=secret` | `-b=<omitted>` |
  | `-tTitle` | `-t<omitted>` |
  | `-fk=v` | `-f<omitted>` |
  | `-Fkey=@file` | `-F<omitted>` |
  | `-wbsecret` | `-wb<omitted>` |
  | `-wb=secret` | `-wb=<omitted>` |
  | `-lbug` | `-lb<omitted>` |

  That is: for a group that does not follow an argument that can take a value
  (AC-2), and whose first content letter is not its last character, the
  result keeps the argument up to and including that letter and then
  `=<omitted>` when the next character is `=`, or `<omitted>` otherwise.
- AC-2. **The argument after one that can take a value is omitted.** Given
  `-wb secret`, then the result is `-wb <omitted>` (two elements). Given
  `-wb -lsecret`, `-wb -tT` or `-wb --body=B`, then the result is
  `-wb <omitted>`. That is: every argument that follows an argument that can
  take a value is replaced by `<omitted>`, whatever it is. A group that can
  take a value and follows no such argument is kept as it is when its first
  content letter is its last character, and shortened by AC-1 otherwise.
- AC-3. **An omitted or shortened argument that can take a value still omits
  the next one.** Given the args in the left column, then the result is the
  right column (spaces separate elements):

  | args | expected |
  |---|---|
  | `-wb --title T` | `-wb <omitted> <omitted>` |
  | `-Xpost -f title=x` | `-Xpost <omitted> <omitted>` |
  | `-Xpost -if title=x` | `-Xpost <omitted> <omitted>` |
  | `-Ro/edit -wb secret` | `-Ro/edit <omitted> <omitted>` |
  | `-fb secret` | `-f<omitted> <omitted>` |
  | `-f -b secret` | `-f <omitted> <omitted>` |
- AC-4. **Other single-dash arguments are unchanged.** Given each of `-w`,
  `-`, `-5`, `-a@me`, `-Ro/r`, `--web`, `--repo=o/r` and `-R o/r` (two
  elements), then the result equals the args.
- AC-5. **Today's forms are unchanged.** Given each of the ten flags of spec
  083 AC-1 followed by `secret`, then the result is the flag followed by
  `<omitted>`; given `-b --title`, then the result is `-b <omitted>`; given
  `--body=secret --title=t`, then the result is `--body=<omitted>
  --title=<omitted>`; given `-b` as the last argument, then the result is
  `-b`.
- AC-6. **The earlier text is marked.** Spec 083 AC-1 carries the mark of
  section 4 after its `AC-1.` number, before spec 099's mark, with the
  earlier text unchanged after it.

## 4. Amendments to earlier specs

- [083-contact-records-leave-the-action-log](../083-contact-records-leave-the-action-log/spec.md)
  AC-1 is marked `Amended by [159-redact-attached-short-flag-values](../159-redact-attached-short-flag-values/spec.md) AC-1: a content-carrying short flag's value is also omitted when attached to it (`-bVALUE`, `-b=VALUE`) or to a group of short flags (`-wbVALUE`, `-wb VALUE`), by the rules of AC-1 to AC-3 there.`
  The criterion's requirement (every content-carrying flag's value omitted)
  is unchanged; the mark names the forms it covers.

## 5. Interfaces and files

This spec's implementation:

- `tools/scheduler/src/contacts/log.ts`: `redactCommand` decides each
  position of the argv on its own: `<omitted>` when the argument before it,
  as given, can take a value (AC-2, AC-3); otherwise the long `=` form as
  today, or a group shortened by AC-1; otherwise the argument unchanged. A
  helper (not exported) implements "can take a value" as defined at the head
  of section 3; the four content letters are derived from `CONTENT_FLAGS`
  (its two-character entries), not listed a second time. The doc comment
  names spec 083 AC-1 and this spec.
- `tools/scheduler/test/contacts-log.test.ts`: the `redactCommand (AC-1)`
  describe block keeps its case and gains one case per criterion AC-1 to
  AC-5 of this spec, with the tables and pairs above as data.
- `specs/083-contact-records-leave-the-action-log/spec.md`: the mark of
  section 4 (in the spec PR).
- The `## Children` section of `docs/delivery-system-design.md` lists this
  spec (in the spec PR).

`tools/scheduler/` is a sensitive path, listed here so the scope gate
accepts the implementation PR and the security review runs. The change
touches no gate's decision, bound, label rule or permission: `redactCommand`
only shapes a record, it omits at least as much as before for every argv,
and `agents/sensitive-paths.txt`, the review criteria, the schemas and the
agent files are unchanged.

## 6. Verification

`pnpm test` from the repository root, which runs the scheduler's tests, and
`pnpm -F @panelator/scheduler typecheck`, which CI runs on the PR:

- AC-1 to AC-4: the new `contacts-log.test.ts` cases pass. On `main` every
  AC-1, AC-2 and AC-3 case fails: `redactCommand` returns most of those args
  unchanged, and omits less than the expected result for the rest. AC-4
  passes on `main` already and guards against the new rules touching an
  argument they should not.
- AC-5: the existing case and the new AC-5 case pass.
- AC-6: by reading spec 083 AC-1.

## 7. Open decisions

None.
