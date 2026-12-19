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
| `specs/README.md` (5.9 KB) | 15 | nothing the prompt does not say, except two rules: a tooling spec may name a top design as its parent, and a spec that would contradict its parent is a change to the parent first |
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

## 3. What a run costs, and what handing the lookups over saves

A fit of the sixteen runs' token counts to their cost gives about $15 per
million cache-write tokens, $37.50 per million output tokens and $0.30 per
million cache-read tokens (largest error $0.11). For the median run
($3.46; 33,000 output tokens, 107,700 cache-write tokens, 1.9 million
cache-read tokens):

| Part | About |
|---|---|
| Output: reasoning, the spec's text, commands | $1.24 |
| That output written back to the cache | $0.85 |
| Cache reads, 17 to 34 turns over a growing context | $0.57 |
| Tool results written to the cache (about 110,000 characters) | $0.45 |
| The first turn: the harness's context and the prompt | $0.31 |

In the run of #635 the spec's text was about 5,800 of the 34,300 output
tokens, the commands about 4,800, and the rest, about 70%, reasoning and
messages.

The lookups of section 2 returned at most a median of 34,000 characters,
about 9,500 tokens: $0.14 written to the cache and about $0.04 read again in
later turns. They also took turns: three to five in the runs read in detail,
each about $0.09 (the context read again, and the turn's own output). So the
estimate is $0.3 to $0.6 a run, and a median near $3. The two lists the
driver hands over cost about 600 tokens, under $0.02.

The measure of issue #1310 is a median under $2. Reading cannot reach it:
with every lookup of section 2 gone and no subject file read at all (no
tool result written to the cache or read again), the median run would
still cost about $2.80. The remainder is the output and the
first turn, which the stage's `effort: high`, its model and the length of
the prompt set.

## 4. The correction track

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
