# 0030. A wider installation scope is asked about once and the maintainer's answer is recorded; the scope check's verdict never reads the record

Status: accepted
Date: 2026-12-17
Decided by: the spec stage of issue #574 (delivery-system design section 3:
a decision with one clearly right answer, recorded with its reasoning).
Amends [ADR 0014](0014-github-first-contact-enforced-by-installation-scope.md)
(the sentence "once per day while it lasts"). Carried by
[specs/281-contact-scope-asked-once-and-answer-recorded/spec.md](../../specs/281-contact-scope-asked-once-and-answer-recorded/spec.md).

## Context

ADR 0014 enforces first contact on GitHub by the App installation's scope and
has the scheduler verify that scope at start-up and daily. A failure is sent
to the maintainer "once per day while it lasts".

Only the maintainer can widen the installation, and only to repositories of
their own account (ADR 0014). From 2026-11-26 the installation has reached
`adam26davidson/char-matrix-dashboard` as well as `adam26davidson/panelator`.
The notice was sent seven times in ten days with the same text. It is an
alert, so it takes no reply, and nothing records whether the wider scope is a
mistake or the maintainer's choice. The charter reflection of 2026-12-05
found the group recurring and filed issue #574.

A daily repeat serves the case ADR 0014 had in mind, a scope widened by
accident and not yet noticed. It does not serve a scope the maintainer chose:
there the repeat carries no information, and a notice that is always there
stops being read, which is worse for the accidental case too.

Options considered:

1. **Keep the daily notice.** No change to the enforcement, and the cost the
   reflection measured.
2. **Let a recorded answer make the check pass.** The notice stops, and so
   does every other sign of the wider scope: `--check-auth` and the
   credential check's input would call a scope `ok` that reaches a second
   repository. The enforcement of ADR 0014 would then depend on a state file.
3. **Ask once per distinct scope, record the maintainer's answer with a
   term, and leave the check's verdict alone** (chosen).

## Decision

- `checkInstallationScope` decides as ADR 0014 says and reads no record. A
  scope other than the configured repository alone is `failed` wherever the
  result is shown, whatever the maintainer has answered.
- The check also reports what it found (the installations, the selection and
  the repository list), so that one scope can be told from another.
- The first time a distinct wider scope is found, the maintainer is asked
  once: narrow it, or keep it until a date or until an issue closes. The
  question carries Telegram buttons and takes a reply; a command on the host
  records the same answer.
- The answer is recorded in the scheduler's state. Only the maintainer's
  chat and the host's command line write it; no action kind and no agent
  does. A kept scope always has a term.
- The question is sent again when the scope changes, when the term ends, or
  when the scope was narrowed and is wider again. It is not sent otherwise,
  answered or not.
- A check that could not run is a different condition and keeps its own
  notice.

## Consequences

- A widened scope still reaches the maintainer within a day and at the next
  restart, once. ADR 0014's consequence "the check makes a widened scope
  visible within a day and at the next restart" holds.
- A recorded answer changes how often the maintainer is asked and nothing
  else. It approves no contact and tells no stage that the token reaches
  another repository; `first_contact_needs_approval` and `checkContact` are
  untouched.
- An unanswered question is not repeated. The scope stays `failed` in the
  credential check's input and in `--check-auth`, so the condition is not
  lost, but the system does not ask a second time for a scope it has
  already asked about.
- A term that names an issue is judged when the scope is judged; a closed or
  missing issue ends it, and the question returns.
