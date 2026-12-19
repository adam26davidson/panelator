# What sixteen Fable spec runs read (2026-12-18)

Read on 2026-12-19 from `runs/<run id>/events.jsonl`, `usage.json` and
`prompt.md` in the scheduler's state directory, for every spec run on
`claude-fable-5-2` that ended `ok` between 2026-12-18T02:28Z and 23:13Z:
sixteen runs for fifteen issues ($54.40, median $3.46).

## 1. The runs

"Read" is the characters of every tool result. "Rules" is the characters
returned by the commands that touched one of the lookups of section 2; it is
an upper bound, because one command often prints a rule and a subject file
together, and a command that touched two lookups is counted twice. "Turns"
is the number of model responses; "first write" is the response that first
wrote the spec.

| Issue | Cost | Output tokens | Cache-write tokens | Read | Rules (at most) | Turns | First write |
|---|---|---|---|---|---|---|---|
| #1251 | $4.21 | 36,732 | 130,121 | 171,643 | 34,900 | 34 | 27 |
| #1113 | $3.04 | 29,928 | 90,323 | 90,596 | 34,000 | 26 | 17 |
| #1191 | $3.39 | 37,894 | 96,561 | 88,594 | 29,800 | 21 | 15 |
| #624 | $3.50 | 32,766 | 112,452 | 140,071 | 44,000 | 21 | 14 |
| #625 | $3.51 | 35,253 | 105,991 | 108,966 | 30,400 | 25 | 17 |
| #626 | $3.71 | 32,757 | 126,283 | 168,628 | 75,600 | 20 | 14 |
| #1221 (write) | $4.05 | 40,343 | 125,210 | 146,860 | 19,600 | 24 | 19 |
| #627 | $3.50 | 33,042 | 114,005 | 145,946 | 22,800 | 19 | 13 |
| #633 | $2.96 | 30,384 | 93,880 | 104,412 | 35,800 | 17 | 13 |
| #634 | $3.42 | 33,695 | 107,043 | 127,200 | 76,600 | 21 | (by a shell command) |
| #635 | $3.23 | 34,341 | 92,177 | 87,689 | 64,500 | 26 | 20 |
| #636 | $3.53 | 28,870 | 120,427 | 163,796 | 34,800 | 22 | 14 |
| #1221 (answer) | $3.31 | 28,349 | 108,704 | 60,752 | 13,100 | 21 | 20 |
| #637 | $3.79 | 37,311 | 108,447 | 113,476 | 25,800 | 25 | 18 |
| #638 | $2.16 | 18,081 | 73,838 | 86,380 | 41,300 | 20 | 14 |
| #639 | $3.09 | 28,499 | 93,239 | 100,071 | 29,800 | 31 | 22 |

The first turn wrote 20,700 to 21,400 tokens to the cache in fourteen runs
(24,200 in one more): the harness's context and a prompt of 37 to 39 KB. The
answer run of #1221 had a 111 KB prompt and wrote 52,800.

## 2. The lookups every run made

Counted over the sixteen runs, by the commands each ran:

| What was looked up | Runs | The written spec used it for |
|---|---|---|
| `agents/sensitive-paths.txt` (1.2 KB) | 16 | naming the sensitive files in section 4 |
| `specs/README.md` (5.9 KB) | 15 | nothing the prompt does not say, except three rules: a tooling spec may name a top design as its parent, a spec that would contradict its parent is a change to the parent first, and a UI design section with screens holds the line `Screens: <name>, <name>` |
| a listing of `specs/`, `docs/decisions/` or `docs/designs/` | 16, one to four times each | the directory names of the specs it links; the number was already in the prompt |
| the parent's `## Children` (94 KB in the delivery-system design) | 15, up to five times and 28,800 characters | the form of the last bullet |
| the scope gate's or the spec parser's source | 7 | how section 4 is read, which the prompt's paragraph on sensitive paths says |
| `gh` (the issue, the open PRs, an earlier issue's state) | 16, two to six times each | whether an amended spec is built; opening the PR |

Three of the five runs the issue names, in detail:

- **#638** (`tools/README.md` lists four of seven profiles; $2.16). The
  issue cites `tools/README.md:68`. The run read it in its first turn, and
  then `agents/sensitive-paths.txt`, `specs/README.md`, spec 179 whole as a
  model (13.5 KB with the README), the head of spec 299 as a second model,
  four listings of `specs/`, and the scope gate's sources. The spec it wrote
  cites the README's sentence, the profile directories, the resolver, the
  plan-result schema and one test file.
- **#635** (nothing type-checks the design stories; $3.23). The run spent
  about seven of its 26 turns on a trial `tsconfig` for the stories, which the
  spec needed. It also read `specs/README.md` with the sensitive list (9.8
  KB), listed `specs/` four times, read the spec-scope gate and the scope
  gate, the head of spec 296 as a model, and three existing marks as models
  of a mark.
- **#625** (test ticks sweep the shared temporary directory; $3.51). Its
  commands named 39 subject files. The rules were the README (in a result
  of 8.3 KB), the sensitive list (in a result of 10.6 KB that held other
  files) and one listing of 7.8 KB.

The runs of #636 and #639 read the same rules; #639 also opened the spec
profile's own files, which its prompt held.

## 3. The subject files of the five named runs

Every file a run opened whole or by line range, apart from the two rule files
of section 2, in thousands of characters of the file's text at the commit
before the spec landed. "whole" means the whole file; the rest were line
ranges. These are upper bounds, because a command's output was often filtered
or cut before the model saw it. "Named" means the written spec cites the file
or spec. That is a proxy for use: a file can be needed and not named (spec 292
speaks of "the sweep" and `sweepVolumes` without the path of
`tools/scheduler/src/service/sweep.ts`, which explains the fault). Files a run
only searched are counted, not listed.

**#638**

- Named (26,526): `tools/README.md` 9.6, spec 109 4.8, `docs/delivery-system-design.md` 2.7, `tools/scheduler/src/profiles/resolve.ts` 2.1, spec 154 1.8, `agents/stages/plan.md` 1.6, spec 029 1.4, spec 001 1.1, `tools/scheduler/test/stages.test.ts` 0.8, `tools/scheduler/test/profiles.test.ts` 0.7.
- Not named (13,901): spec 179 7.7 whole, spec 299 4.1, `tools/scheduler/src/chain/driver.ts` 1.7, `schemas/scheduler/plan-result.json` 0.3.
- Only searched: 31 files.

**#625**

- Named (35,727): `tools/scheduler/test/e2e-10.test.ts` 5.7, spec 278 4.3, `tools/scheduler/test/helpers/e2e-routes.ts` 3.9, `tools/scheduler/test/e2e-sweep.test.ts` 3.9, spec 064 3.6, `docs/delivery-system-design.md` 2.6, `tools/scheduler/test/helpers/suite-projects.ts` 2.1 whole, `tools/scheduler/test/test-tmpdir.test.ts` 1.7 whole, `tools/scheduler/src/runner/host-space.ts` 1.7, `tools/scheduler/test/loop-6.test.ts` 1.3, `tools/scheduler/test/helpers/loop-harness.ts` 1.3, `tools/scheduler/src/service/loop.ts` 1.2, `tools/scheduler/test/helpers/test-tmpdir.ts` 1.1 whole, `tools/scheduler/test/e2e-5.test.ts` 1.0, `tools/scheduler/test/host-space.test.ts` 0.3.
- Not named (22,141): `tools/scheduler/src/service/sweep.ts` 12.2, spec 291 4.9, `tools/scheduler/src/actions/sweep-volume.ts` 3.3 whole, `tools/scheduler/test/bin.test.ts` 1.1, spec 088 0.7.
- Only searched: 34 files.

**#635**

- Named (34,361): spec 122 12.8 whole, `docs/delivery-system-design.md` 6.8, `.github/workflows/ci.yml` 3.2, `tools/scheduler/test/stages.test.ts` 2.3, `agents/stages/design.md` 1.8, `tools/design-stage/.storybook/main.ts` 1.6 whole, `pnpm-workspace.yaml` 1.4 whole, `tools/design-stage/package.json` 1.2 whole, `specs/241-web-login-and-boards/design/board-settings.stories.tsx` 1.0, `specs/221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx` 0.8, `web/tsconfig.json` 0.7 whole, `tools/design-stage/tsconfig.json` 0.5 whole, `package.json` 0.4 whole.
- Not named (4,940): `tools/scheduler/src/gates/spec-scope.ts` 1.5, spec 296 1.4, `tools/scheduler/src/gates/scope.ts` 1.3, `console/tsconfig.json` 0.5 whole, `tools/design-stage/knip.json` 0.3 whole, `tools/design-stage/src/css.d.ts` 0.0 whole.
- Only searched: 42 files.

**#636**

- Named (92,567): spec 298 20.6 whole, `tools/hil/test/workflows.test.ts` 15.4, `.github/workflows/ci.yml` 14.1 whole, spec 122 13.4 whole, `tools/scheduler/test/workspace-config.test.ts` 9.8, spec 244 6.0, spec 119 2.5, `docs/delivery-system-design.md` 2.5, spec 278 1.9, `pnpm-workspace.yaml` 1.4 whole, spec 115 1.1, spec 106 0.9, spec 263 0.7, `tools/hil/package.json` 0.7 whole, `tools/hardware-check/package.json` 0.5 whole, `tools/hil/tsconfig.json` 0.4 whole, `package.json` 0.4 whole, `tools/hardware-check/tsconfig.json` 0.4 whole.
- Not named (9,392): `tools/test-affected/src/select.ts` 2.6, `tools/scheduler/src/spec/parse.ts` 1.8, `tools/test-affected/test/select.test.ts` 1.6, `vitest.config.ts` 1.5 whole, spec 250 1.0, `tools/schema-types/package.json` 0.5 whole, `tools/test-affected/package.json` 0.4 whole.
- Only searched: 24 files.

**#639**

- Named (36,010): spec 298 12.8, spec 055 3.6, `web/checks.test.ts` 3.5 whole, `.github/workflows/ci.yml` 3.0, `docs/delivery-system-design.md` 2.7, `tools/scheduler/test/workspace-config.test.ts` 2.7, spec 051 2.4, spec 112 1.2, `tools/scheduler/test/console-package.test.ts` 1.2 whole, `pnpm-workspace.yaml` 0.9, `docs/design-tree.md` 0.6, `web/biome.json` 0.4 whole, `package.json` 0.4 whole, `console/biome.json` 0.3 whole, `tools/design-stage/biome.json` 0.2 whole.
- Not named (8,833): `agents/profiles/web-ui/review-criteria.md` 2.4 whole, spec 299 2.0, spec 286 1.6, `agents/stages/plan.md` 1.2, spec 279 1.0, `tools/scheduler/src/spec/parse.ts` 0.6, `agents/profiles/web-ui/profile.yaml` 0.1 whole.
- Only searched: 18 files.

In these five runs, 62% to 91% of the characters opened are in files the
written spec names. Some of the rest was needed (the sweep's two sources) and
some was a model of the form (specs 179, 296 and 299). The largest reads of
whole files are of specs: #636 opened specs 298 and 122 whole (34,000
characters) and #635 spec 122 (12,800), where AC-6 asks for the criterion's
range.

## 4. What a run costs, and what handing the lookups over saves

The prices are those of the strong-tier design (and of spec 305's reading):
per million tokens, $16 for a cache write, $40 for output, $0.20 for a cache
read and $8 for uncached input. They give the recorded `cost_usd` of fourteen
of the sixteen runs exactly; the other two recorded $0.04 and $0.11 more. Each
part below is computed for each run, and the figure is the median of the part,
so the parts do not add exactly to the median run ($3.46; 32,900 output
tokens, 107,700 cache-write tokens, 1.96 million cache-read tokens):

| Part | About |
|---|---|
| Output: reasoning, the spec's text, commands | $1.32 |
| That output written back to the cache (at most) | $0.53 |
| Tool results written to the cache (about 50,000 tokens) | $0.79 |
| Cache reads, 17 to 34 turns over a growing context | $0.39 |
| The first turn: the harness's context and the prompt | $0.33 |

Tool results are the cache writes left after the first turn and the output.
They come to about 2.4 characters a token (all sixteen runs together).

In the run of #635 the spec's text was about 5,800 of the 34,300 output
tokens, the commands about 4,800, and the rest, about 70%, reasoning and
messages.

The lookups of section 2 returned at most a median of 34,000 characters,
about 14,000 tokens: $0.23 written to the cache and about $0.05 read again in
later turns. They also took turns: three to five in the runs read in detail,
each about $0.09 (the context read again, and the turn's own output). So the
estimate is $0.4 to $0.7 a run, and a median of about $2.8 to $3.1. The two
lists the driver hands over cost about 600 tokens, under $0.02.

The measure of issue #1310 is a median under $2. Fewer reads cannot reach it:
with every tool result gone, written and read again, rules and subject alike,
the median run would still cost about $2.4. The remainder is the output,
writing it back and the first turn, which the stage's `effort: high`, its
model and the length of the prompt set. After the lookups, the subject
reading is still about $0.6 of the median run.

## 5. The correction track

Spec 200 AC-2 sends an issue to the correction track when its whole fix
makes a landed spec's text say what it already asks, or makes `main` or a
test do what a landed criterion already asks. Of the fifteen issues:

- fourteen changed what a landed criterion asks, and their specs carry the
  marks: specs 286, 287, 288, 291 to 300 and 302 wrote 28 `Amended by` marks
  between them;
- #638 changed a README and added a test, neither asked by a landed
  criterion (spec 301's status line says so).

None met the definition, so none went on the spec track by mistake. #1248,
the period's one correction-track chain ($2.73), is the kind the rule is
for; this period's findings were not of that kind.
