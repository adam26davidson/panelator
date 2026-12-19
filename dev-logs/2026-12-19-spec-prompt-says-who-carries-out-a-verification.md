# The spec prompt says who carries out a verification

Spec 308, issue #643.

- `agents/stages/spec.md` has a new paragraph, **Who carries out a verification.**,
  between **The spec's field set.** and **Sensitive paths in section 4.** Only
  lines were added.
- One new test in `tools/scheduler/test/stages.test.ts` holds the paragraph. With
  the prompt as on `main` it failed, alone (102 passed, 1 failed); with the
  paragraph added `stages.test.ts` and `contacts.test.ts` passed (114 of 114).

Decisions the spec records: the paragraph is in the stage prompt and not the spec
profile; the spec review gets no new criterion; landed specs are not rewritten.
