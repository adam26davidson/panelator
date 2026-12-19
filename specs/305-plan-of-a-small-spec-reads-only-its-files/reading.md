# What seven plan runs read, and what their tasks used

This is the listing that issue #1192 asks the spec's stage to make first. It
was made on 2026-12-19 from `runs/<run id>/events.jsonl`, `input.json`,
`result.json` and `usage.json` in the scheduler's state directory. The five
runs the issue names come first. Two runs made after spec 300 took the shell
from the plan stage (#639 and #641) are added, to show that the pattern is
still there.

How to read the tables. "Read" is the number of characters the run's tool
calls returned. A reading is "used" when the returned tasks name the file, or
when it is a search for the callers and tests of a file the tasks change,
whatever the search found. It is "not needed" when it is one of these three
kinds, none of which a task depends on:

- **A, the scope gate's rules.** The list of sensitive paths, the source of
  the scope gate and the spec parser, and the specs that describe how
  section 4 is read. The driver has all of this already: it is what the gate
  itself runs on.
- **B, what follows from the domain.** The profiles under `agents/profiles/`,
  the design gate, the chain's use of `plan.domain` and what
  `pnpm test:affected` selects. The plan sets `domain` by a rule its prompt
  states in full; none of these readings changed a domain.
- **C, the spec again.** The spec's file, or a part of it, although the
  prompt holds its whole text.

A call that failed (a shell command the harness refused) is counted as not
needed and marked "refused".

## The five runs the issue names

| Run | Cost | Spec text in the prompt | Paths section 4 lists | Tool calls | Read | Not needed |
|---|---|---|---|---|---|---|
| #538 `538-plan-1-20261214T194406` | $1.69 | 31,768 | 37 | 21 | 63,846 | 28,414 (45%) |
| #539 `539-plan-1-20261214T200456` | $0.61 | 7,112 | 3 | 9 | 15,983 | 829 (5%) |
| #540 `540-plan-1-20261214T202122` | $1.48, cut by the session limit, then $1.29 to resume | 16,577 | 7 | 17 | 65,092 | about 19,400 (30%) |
| #541 `541-plan-1-20261214T225300` | $1.27 | 10,316 | 5 | 25 | 58,742 | 24,814 (42%) |
| #544 `544-plan-1-20261215T034909` | $0.78 | 13,666 | 2 | 9 | 28,878 | 2,008 (7%) |

**#538** (correction of spec 114; tasks change
`tools/scheduler/test/loop-7.test.ts` and spec 114's `spec.md`). Used: the
test file, the searches for `loop-7`, the host and sweep sources and the host
test, and two test helpers. Not needed, kind A: `agents/sensitive-paths.txt`
(1,281), `tools/scheduler/src/gates/scope.ts` (1,354),
`tools/scheduler/src/spec/parse.ts` (9,040), two searches of
`tools/scheduler/src/` for how the gate reads the section (1,127), and spec
200, searched and then read from line 96 (10,188 with the glob that found
it). Kind C: lines 405 to 479 of spec 114 (4,697). Refused: 727. The design's
reading of this run is confirmed. The question behind kind A was whether
`loop-7.test.ts`, which spec 114's section 4 does not name, is covered. It is,
because the section holds the backticked directory `tools/scheduler/`. The
gate's own list of the section's paths answers that in one line.

**#539** (spec 270; tasks change the three files section 4 lists). Used: the
three files and two searches of `web/`. Not needed, kind A: a search of
`agents/sensitive-paths.txt` (587). A search with a bad glob failed (242).

**#540** (spec 271; tasks change six of the seven files section 4 lists).
Used: the listed sources and tests under `web/simulator/src/`, the README and
the searches for callers. Not needed, kind A: `agents/sensitive-paths.txt`
(1,281). Kind B: two shell listings of `agents/profiles/` with the heads of
the web-ui profile's files and lines of `tools/test-affected/src/select.ts`
(8,180), a search of five specs for their `Class:`, `Domain:` and `Screens:`
lines (6,108), `tools/scheduler/src/gates/ui-design.ts` (1,339), two searches
of `tools/scheduler/src/` for `web-ui` and `.domain` (1,050) and a search of
`select.ts` (754). Refused: 727. The two shell listings also returned a few
lines that were used, so the total is approximate. This run's second cost,
$1.29 to resume after the limit with one tool call, is the window plan's
matter (spec 289), not the plan's reading.

**#541** (spec 272; tasks change the five files section 4 lists). Used: the
four existing listed files, searches for the button's callers, the e2e test
of the simulator and `web/checks.test.ts`. Also counted as used: the read of
`web/src/app/stories.test.tsx` (3,779), a check that no test pins the class
string. Not needed, kind C: the whole of spec 272 (10,968), which the prompt
held. Kind A: `agents/sensitive-paths.txt` (1,281). Kind B: a glob of
`agents/profiles/` (1,060), the web-ui profile's instructions, definition and
review criteria (5,171), `tools/scheduler/src/gates/ui-design.ts` (1,339),
two searches of `tools/scheduler/src/` (543), and
`tools/test-affected/src/select.ts`, searched and read (4,452).

**#544** (spec 275; tasks change the two files section 4 lists). Used:
`agents/stages/spec.md` and `tools/scheduler/test/stages.test.ts`, of which
it read lines 120 to 414 (18,262). Not needed, kind A:
`agents/sensitive-paths.txt` (1,281). Refused: 727.

## Two runs after spec 300

| Run | Cost | Spec text in the prompt | Paths section 4 lists | Tool calls | Read by Read and Grep | Not needed |
|---|---|---|---|---|---|---|
| #639 `639-plan-1-20261219T033115` | $0.67 | 13,791 | 4 | 16 | 12,863 | 4,892 (38%) |
| #641 `641-plan-1-20261219T034614` | $0.62 | 10,017 | 3 | 15 | 14,204 | 4,319 (30%) |

**#639**: kind A, `agents/sensitive-paths.txt`, searched and read (1,300);
kind B, the web-ui profile's instructions and definition and the backend
profile's instructions (3,219) with a search of `agents/` (16); kind C, a
search of its own spec (357). **#641**: kind A,
`agents/sensitive-paths.txt` (1,281); kind C, part of its own spec (3,038).

## What the listing shows

1. Every one of the seven runs opened `agents/sensitive-paths.txt`. The plan
   needs its content to make the sensitive-path statement its prompt asks
   for, and the prompt names the file without giving it.
2. Kind A beyond that file appeared once (#538, 21,709 characters), on a
   correction whose spec lists 37 paths. Kind B appeared in three of the four
   runs whose work lay in `web/`, and in none of the others. Kind C appeared
   in four of seven.
3. The number of paths section 4 lists does not predict the waste. The run
   with 37 listed paths and the run with 5 wasted the same share, and the
   runs with 2 and 3 wasted little. So a rule that applies only to a "small"
   spec would have missed #538 and gained nothing on #539 and #544.
4. The three kinds are answered by text the driver already holds or that the
   prompt can state: the gate's reading of section 4, the list of sensitive
   paths, the statement that the spec's text is whole, and the statement of
   what the plan's `domain` does not depend on.

## What to expect of the cost

A Fable run costs $16 per million tokens it writes to the cache (what it
reads for the first time, its own prompt included), $40 per million output
tokens and $0.20 per million tokens read from the cache (design section 2).
The four runs that read little they did not need (#539, #544, #639, #641)
cost $0.61 to $0.78 for 13,000 to 29,000 characters read. Their first turn
alone wrote 13,000 to 18,000 tokens ($0.21 to $0.29): the stage prompt, the
spec and the harness's own context. Their output was 3,700 to 4,900 tokens
($0.15 to $0.20).

With the reading that was not needed removed, #538, #541 and #540 would have
read about 35,000, 34,000 and 46,000 characters. By the four lean runs that
puts them near $0.80 to $1.00 in place of $1.27 to $1.69. Over the seven runs
the mean falls from $1.02 to about $0.76, and the spread narrows from
$0.61-$1.69 to about $0.58-$1.00. The median moves little, from $0.78 to
about $0.75, because the median run was already lean.

So this listing does not show the issue's measure (a median under $0.70)
reached by removing reading alone. What is left in a lean run is the first
turn and the output. Neither is reading that the tasks did not need, and
changing either is outside this issue: the stage's effort and model are kept
(ADR 0003, design section 3), and a shorter task description is a risk to the
implement stage that this listing gives no ground for. Spec 305 section 5
says how the measure is read after the build and what a miss means.
