# Issue 1385: host-space investigation before the spec

This is the investigation evidence behind [spec.md](spec.md). Everything from
"Measurements read on 2026-12-21" to the end was written before the maintainer
answered; the section "After the maintainer's answer" records what was measured
afterwards.

## Measurements read on 2026-12-21 (UTC)

The first sources read were tools/scheduler/src/runner/host-space.ts,
tools/scheduler/src/service/sweep.ts and spec 323. The service log's latest
`disk-sweep-holders` and `disk-sweep-alarm` records were then read before
choosing a remedy. No cleanup, Docker pruning, flashing or service change was
performed.

- The latest alarm was logged at **2026-12-20T20:57:31.479Z**, with measurement
  time **20:57:16.647Z**. It reported **39,604,224 bytes free** (37.8 MiB),
  6,095,164 free inodes, 8,589,021,184 bytes walked in scheduler state and
  108,370,771,968 bytes used elsewhere. The measurement was not marked cut.
- Its preceding measurement, at **20:54:39.218Z**, had 1,802,133,504 bytes
  free. The alarm's change was **-1,762,529,280 free bytes**, with
  **+1,630,818,304 bytes in scheduler state** and **+131,710,976 elsewhere**.
  This particular fall was predominantly growth in scheduler state, not an
  inode shortage or predominantly growth elsewhere.
- The alarm named worktrees/issue-905 as **running**, holding
  **3,850,801,152 bytes** (3.59 GiB). Its backend/target held 2,606,645,248
  bytes and its root target held 1,037,639,680 bytes. The two targets are
  included in the worktree total, not additional to it. Nothing of that
  worktree was safe for the sweep to remove while the run was active.
- The most recent persisted report, at **2026-12-21T05:01:55.015Z**, had
  **2,579,656,704 bytes available** (2.40 GiB), **5,900,050,432 bytes in
  scheduler state** (5.49 GiB), and **108,519,690,240 bytes elsewhere**
  (101.07 GiB), again without a cut mark. All worktrees together held
  **2,354,503,680 bytes** (2.19 GiB). Run records held 3,264,122,880 bytes;
  deleting those records would be a retention-policy change, not reclaiming
  regenerable build output.
- As an intentionally over-generous bound on regenerable cleanup, adding
  **every worktree byte** to available space gives only **4,934,160,384
  bytes** (4.60 GiB). This is not permission to delete those worktrees:
  claimed, paused, blocked and running trees contain work that must be kept.
  Rebuilding the already-observed 3.59 GiB worktree from that bound would
  leave about **1.01 GiB**, before Docker build growth or any other writer.
  Even this impossible best-case cleanup cannot give that one worktree
  2 GiB of remaining headroom, the current urgent-sweep threshold.
- A direct `df -B1` read during this investigation reported root capacity
  123,310,477,312 bytes and available space 2,589,327,360 bytes. The temp
  filesystem is a separate tmpfs with 12,617,179,136 bytes available;
  free temp space does not give Docker or root worktrees more root space.
- Read-only `docker system df` reported images of 24.92 GB (8.322 GB
  reclaimable), containers of 1.793 GB (1.793 GB reclaimable), local volumes
  of 336.1 MB (336 MB reclaimable), and no build cache. These are Docker's
  own classifications, not authorization to delete anything, nor proof that
  an image or stopped container is unneeded. Their totals must not be added
  to the state measurement or taken as a partition of every byte elsewhere.

## What the sources establish

The existing preflight permits a stage with only 512 MiB available. The
urgent sweep begins below 2 GiB. Both apply without an allowance for the
remaining growth of concurrently running builds. A run's worktree is
protected from sweeping, as spec 323 AC-8 requires. Reducing the stale age
alone cannot reclaim an active build's output.

checkHostSpace is also used by the global host probe and by standing agents.
Simply raising MIN_FREE_BYTES for every caller would conflate a host unable
to write with a host that can run read-only work but cannot admit another
build. A prospective software fix should keep host/write-floor recovery
separate from build admission, serialize admission decisions, and defer a
build without consuming its issue's failure bounds. Floors and concurrency
policy are reversible agent decisions, not questions for the maintainer.

The tests already pinning the cited preflight include
 tools/scheduler/test/host-space.test.ts (including the exact 512 MiB error
message). The global probe and startup also consume these constants in
 tools/scheduler/src/service/host.ts and
 tools/scheduler/src/service/start-gate.ts. Those couplings must be taken
into account when the final spec names implementation scope and tests.

## Capability needed, not a request to choose policy

The current root filesystem has insufficient room to restore even the
observed single worktree while retaining the existing 2 GiB sweep headroom,
even under the unrealistically generous assumption that every current
worktree byte can first be recovered. The issue explicitly leaves freeing
space outside scheduler state to the maintainer. Scheduler admission and
safe cleanup can prevent unsafe launches, but cannot create that capacity.

Ask the maintainer to free roughly 8 GiB outside scheduler state (so root
has at least 10 GiB available), or provide another writable filesystem and
its path for the affected build storage. The 10 GiB target is initial room
for a guarded single build, not a promise that four builds fit or a final
admission-policy choice. Do not prescribe Docker volume/image pruning or
choose which of the maintainer's files to remove. Re-read the report and
filesystem on resumption; do not treat today's measurements as permanent.
The final spec will specify software admission independently of how the
maintainer supplies capacity. No change to a recorded maintainer decision
is proposed here.

## After the maintainer's answer

The maintainer chose the first option of question #7902388744: free space
outside scheduler state until root has at least 10 GiB available. Read again
on 2026-12-21 (UTC), without changing anything:

- The sweep report of **22:05:27.646Z** has **26,250,149,888 bytes free**
  (24.45 GiB) on the state directory's volume and 6,243,576 free inodes, with
  5,674,491,904 bytes walked in scheduler state and 85,074,755,584 bytes used
  elsewhere. Its change since 21:20:42.303Z is **+24,170,516,480 free bytes**
  and **-24,174,583,808 bytes elsewhere**: the room came from outside the
  state directory.
- A direct `df -B1 /` at 22:20Z reported 26,246,885,376 bytes available.
- The same report lists, on the temporary directory's volume (a tmpfs with
  6,412,591,104 bytes free), a directory `panelator-912-target` of 6.57 GiB:
  the Cargo output of one stage of issue 912, 5.6 GiB of it under `debug` and
  1.1 GiB under `release`. It is the largest build output of one stage
  measured so far and one of the two figures behind the 8 GiB reserve of
  spec.md. The sweep's list does not hold it; spec.md leaves it out of scope
  and the spec run reported it as a finding.
- This spec's own worktree, with its dependencies installed and no Cargo
  output, held 0.64 GiB.
