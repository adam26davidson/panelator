# 153. The capability-closed marker counts only in a comment the App wrote, so another account's comment cannot suppress the scheduler's closing comment

Status: written 2026-12-07 from the delivery-system design for issue #337;
specs derived from that design need no maintainer approval (design section 11).
Amends [014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-6
(whose comment makes the closing comment idempotent; AC-8 refers to AC-6 for
the same rule). Spec 014 is built (issues #33 and #26 closed), so the mark is a
plain one, and this spec's own build changes the code (section 5).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the findings filer), section 3 item 3 ("What agents cannot do":
credentials and access, the capability question) and section 10 ("Small work
skips layers": a bug spec hangs directly off a top design);
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-6 and
AC-8 (the capability issue's closing comment and its marker);
[076-one-marker-neutraliser](../076-one-marker-neutraliser/spec.md) section 2
(which left this case out of scope and reported it as a finding).

## 1. Goal

The advisory capability issue (spec 014 AC-6) is closed in two places: the
findings filer's `closeCapability` in `tools/scheduler/src/filer/apply.ts`
(an advisory succeeded, or nothing is held any more) and the service loop's
`#answerCapability` in `tools/scheduler/src/service/loop.ts` (the maintainer
answered the capability question, spec 014 AC-8). Each posts a closing comment
carrying `<!-- panelator-capability-closed -->` unless the issue already has a
comment carrying that marker, so a close that failed after commenting does not
comment twice. Both guards today accept the marker in a comment by any
account. A comment by the maintainer or anyone else that quotes the marker, by
accident or on purpose, makes the scheduler close the issue without its
explanation ("Answered: ... retries the held security findings" or the filer's
closing text).

The capability issue itself is recognised only when the App wrote it
(`isCapabilityIssue`, `filer/input.ts`), and every other comment-marker lookup
in the scheduler (`latestBlockedBy`, the children scan's blocked and unblocked
checks, the findings filer's blocked check, the reflection's pointer comment,
question adoption, the Telegram answer) also requires the App's bot login as
the comment's author. After this spec the two capability-closing guards do
the same: only a comment whose author is the App's bot login and whose body
carries the marker counts as the closing comment already posted.

*(agent's call)* The check is one exported predicate in `filer/input.ts`,
beside `CAPABILITY_CLOSED_MARKER` and `isCapabilityIssue`, used by both call
sites, so the two guards cannot drift apart again. The predicate takes the
bot login as an argument, as `isCapabilityIssue` does; both callers already
hold it (`FilerDeps.botLogin`, the loop's `d.botLogin`).

## 2. Out of scope

- When the capability issue is closed, how it is found, what the closing
  comments say, and the order of the close, label removal, events and
  records in `#answerCapability` (spec 014 AC-6, AC-8). Unchanged.
- The marker's text and which writers append it. Unchanged.
- The neutralising of panelator markers in model-written text (spec 076).
  This spec does not neutralise the maintainer's or anyone else's comments;
  it ignores the marker in them.
- Other comment-marker lookups, which already check the author.

## 3. Acceptance criteria

- AC-1. **One predicate decides whether the closing comment was posted.**
  Given `tools/scheduler/src/filer/input.ts`, then it exports
  `hasCapabilityClosedComment(comments: { author: string; body: string }[],
  botLogin: string): boolean`, true exactly when some comment has
  `author === botLogin` and a body containing `CAPABILITY_CLOSED_MARKER`.
  Given `closeCapability` in `filer/apply.ts` and `#answerCapability` in
  `service/loop.ts`, then each decides whether to post its closing comment by
  calling this predicate on the issue's comments with its bot login, and
  neither matches `CAPABILITY_CLOSED_MARKER` in comments any other way.
- AC-2. **The filer comments when only another account carried the marker.**
  Given a capability issue to be closed by the filer (the last held ref
  discarded, or an advisory succeeding while something is held under it) whose
  only comment carrying `<!-- panelator-capability-closed -->` is by an
  account other than the bot login, when the batch is applied, then the filer
  posts its closing comment with the marker once and closes the issue.
- AC-3. **The filer still does not comment twice.** Given the same issue whose
  comments include one by the bot login carrying the marker, when the batch is
  applied, then the filer closes the issue and posts no comment (spec 014
  AC-6 as today).
- AC-4. **The answer path comments when only another account carried the
  marker.** Given a paused capability question on a capability issue, the
  maintainer's answer, and a comment by the maintainer (or any account other
  than the bot login) carrying `<!-- panelator-capability-closed -->`, when
  the tick handles the answer, then the scheduler posts its "Answered: ..."
  comment with the marker once and closes the issue, with the label removal,
  events, records and log line of spec 014 AC-8 unchanged.
- AC-5. **The answer path still does not comment twice.** Given the same
  question whose issue already has a comment by the bot login carrying the
  marker (a close that failed after commenting), when the tick handles the
  answer, then no comment is posted and the issue is closed.
- AC-6. **The earlier text is marked.** Spec 014 AC-6 carries the mark of
  section 4 after its `AC-6.` number and after spec 076's mark, before its
  bold title, with the earlier text unchanged after it.

## 4. Amendments to earlier specs

The mark reads `Amended by [153-capability-closed-marker-from-the-app](../153-capability-closed-marker-from-the-app/spec.md) AC-1:`
followed by the clause below:

- [014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-6:
  the closing comment counts as already posted only when a comment by the
  App's bot login carries the marker; the marker in another account's comment
  is ignored.

## 5. Interfaces and files

- `tools/scheduler/src/filer/input.ts`: export `hasCapabilityClosedComment`
  (AC-1), with a doc comment naming spec 014 AC-6 and this spec.
- `tools/scheduler/src/filer/apply.ts`: `closeCapability` calls
  `hasCapabilityClosedComment(await d.gh.listComments(n), d.botLogin)` in
  place of the bare marker match; the import gains the predicate.
- `tools/scheduler/src/service/loop.ts`: `#answerCapability` calls
  `hasCapabilityClosedComment(await d.gh.listComments(rec.issue), d.botLogin)`
  in place of the bare marker match; the import from `../filer/input.ts`
  takes the predicate in place of `CAPABILITY_CLOSED_MARKER` if nothing else
  in the file uses the constant.
- `tools/scheduler/test/filer.test.ts`: the case "discarding the last held ref
  closes the capability issue; a close already commented is not commented
  again" gives its mocked comment `author: 'bot'` (the setup's bot login), so
  it covers AC-3; a new case covers AC-2 with the same comment under another
  author, expecting one `comment` call carrying the marker and the close.
- `tools/scheduler/test/loop-2.test.ts`: beside "closes a capability-hold
  issue on the maintainer's answer instead of resuming it (spec 014 AC-8)",
  one case for AC-4 (the maintainer's comment carries the marker; one POST to
  the issue's comments, carrying the marker, and the close) and one for AC-5
  (a `BOT_LOGIN` comment carries the marker; no POST to the comments, and the
  close).
- `specs/014-filer-batch-integrity/spec.md`: the mark of section 4.
- The `## Children` section of `docs/delivery-system-design.md` lists this
  spec.

`tools/scheduler/` and `docs/delivery-system-design.md` are sensitive paths,
listed here so the scope gate accepts them and the security review runs.
`agents/sensitive-paths.txt`, the gates, the review criteria, the schemas and
the agent files are unchanged.

## 6. Verification

`pnpm test` from the repository root, which runs the scheduler's tests, and
`pnpm -F @panelator/scheduler typecheck`, which CI runs on the PR:

- AC-1: by reading the two call sites and by `grep -rn
  "includes(CAPABILITY_CLOSED_MARKER)" tools/scheduler/src`, which matches
  only inside `hasCapabilityClosedComment`.
- AC-2, AC-3: the two `filer.test.ts` cases pass.
- AC-4, AC-5: the two `loop-2.test.ts` cases pass, and the existing spec 014
  AC-8 case passes unchanged.
- AC-6: by reading spec 014 AC-6.

## 7. Open decisions

None.
