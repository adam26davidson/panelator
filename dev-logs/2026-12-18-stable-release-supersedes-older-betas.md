# A stable release supersedes the older beta builds (spec 296, issue #633)

## What changed

- `criteria`: `latest` is false when a descendant is stable, however it became stable (promote.ts).
- `promotionStep` sweeps the records at every tick: a beta release a recorded stable release descends from is
  marked `superseded`, with one `firmware-superseded` service-log record. It is given every recorded stable release.
- `readStep` resolves true when it listed; the scheduler promotes only at such a tick (`releaseTick` passes it on).
- `tools/README.md` says it. Tests in firmware-loop, firmware-releases.

## Test against main's promote.ts (before)

```
   × a stable release supersedes the older beta builds (spec 296) > records an older beta superseded by a newer build published as stable 531ms
     → expected { tag: 'firmware-v1', …(9) } to match object { channel: 'beta', …(1) }
AssertionError: expected { tag: 'firmware-v1', …(9) } to match object { channel: 'beta', …(1) }
- Expected
+ Received
-   "channel": "beta",
-   "promoted_by": "superseded",
+   "channel": "stable",
+   "promoted_by": "scheduler",
    261|     expect(rec[0]).toMatchObject({ channel: "beta", promoted_by: "supe…
```

## After

`pnpm exec vitest run tools/scheduler/test/firmware-loop.test.ts -t "spec 296"`: 7 passed.

## To check after the merge

After the scheduler restarts, quote the first tick's service-log line with its `firmware` field and any
`firmware-superseded` record that tick wrote. Not done: it exists only after the merge.
