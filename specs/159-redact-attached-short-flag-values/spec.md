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

*(agent's call)* When the first content letter is the argument's last
character, the value may be the next argument (`-wb VALUE`), so the next
argument is omitted too, with one exception: if the next argument is itself
a content-carrying flag (`--title`, `-f`, `--body=…`, `-tT`), it is left for
the loop to handle as a flag. Without the exception, `gh api … -Xpost -f
title=x` would lose its `-f` to the `t` that ends `-Xpost` (an attached
method, not a group) and then write `title=x` unredacted; with it, `-f`
omits `title=x` as today. When the content letter really was a group's last
flag and its value is a flag name (`-wb --title T`), the log shows the
literal `--title` and omits `T`, which leaks no content.

The two-character forms keep today's meaning exactly: `-b value` omits the
next argument whatever it is, since pflag gives it to `-b` whatever it is
(a body such as `- item` starts with a dash).

## 2. Out of scope

- The list of content-carrying flags of spec 083 AC-1: unchanged. Its short
  forms are `-b`, `-t`, `-f` and `-F`; `--input` and the other long forms
  have no other spelling that pflag accepts (cobra does not expand
  abbreviated long flags).
- The `--flag=value` and separate-argument forms: unchanged, as are their
  tests.
- The `--` end-of-flags marker: arguments after it are treated by the same
  rules (a positional that looks like a short group may lose its tail, which
  only omits more).
- Calling `redactCommand`: the gate that will call it, `checkContact`, the
  `gh` shim, `appendContactLog`, the contacts log's schema and `contacts
  log`: unchanged.

## 3. Acceptance criteria

"Content flag" below means an argument that equals one of the ten flags of
spec 083 AC-1, an argument starting with `--` whose part before its first
`=` is one of them, or a single-dash argument of three or more characters
whose second character is `b`, `t`, `f` or `F`. Each criterion is a call of
`redactCommand` on `['issue', 'create', ...args]`, and the result is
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

  That is: for an argument that starts with one `-` (not `--`), whose second
  character is an ASCII letter, which is at least three characters long and
  in which some character after the dash is `b`, `t`, `f` or `F`, and where
  the first such character is not the last character, the result keeps the
  argument up to and including that character and then `=<omitted>` when
  the next character is `=`, or `<omitted>` otherwise.
- AC-2. **A group ending in a content letter omits the next argument.**
  Given `-wb secret`, then the result is `-wb <omitted>` (two elements).
  Given `-wb -lsecret`, then the result is `-wb <omitted>`. That is: for an
  argument as in AC-1 whose first content letter is its last character, the
  argument is kept as it is, and the next argument, when there is one and it
  is not a content flag, is replaced by `<omitted>` and not examined further.
- AC-3. **A content flag after such a group is handled as a flag.** Given
  `-wb --title T`, then the result is `-wb --title <omitted>`. Given `-Xpost
  -f title=x`, then the result is `-Xpost -f <omitted>`. Given `-wb
  --body=B`, then the result is `-wb --body=<omitted>`. Given `-wb -tT`,
  then the result is `-wb -t<omitted>`.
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

- `tools/scheduler/src/contacts/log.ts`: `redactCommand` gains the rules of
  AC-1 to AC-3, after its two existing branches (the long `=` form, then an
  exact content flag with its next argument), so those keep their meaning
  (AC-5). A helper `isContentFlag(arg)` (not exported) implements the
  definition at the head of section 3 and is used for AC-2's exception; the
  four short letters are derived from `CONTENT_FLAGS` (its two-character
  entries), not listed a second time. The doc comment names spec 083 AC-1
  and this spec.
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

- AC-1 to AC-4: the new `contacts-log.test.ts` cases pass. On `main` the
  AC-1 and AC-2 cases and AC-3's `-wb -tT` fail, since `redactCommand`
  returns those args unchanged; AC-3's other three cases and AC-4 pass on
  `main` already, and guard against the new rules consuming a content flag
  or touching an argument they should not.
- AC-5: the existing case and the new AC-5 case pass.
- AC-6: by reading spec 083 AC-1.

## 7. Open decisions

None.
