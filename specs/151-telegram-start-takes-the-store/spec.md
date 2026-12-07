# 151. `startTelegram`, `telegramCheck` and `telegramCredentials` take the credential store as a required argument, so no caller can read the plain Telegram file once the store holds `telegram-bot`

Status: written 2026-12-07 from the delivery-system design for issue #322;
specs derived from that design need no maintainer approval (design section 11).
Amends [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
section 5 (the signatures of `telegramCredentials`, `startTelegram` and
`telegramCheck`, and the test files the build touches). Spec 072 is built
(issue #139 closed), so the mark is a plain one, and this spec's own build
changes the code (section 5).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Credentials": kept in an encrypted store on the laptop) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
AC-1 (the Telegram credentials are read from the store once `telegram-bot` is
set, and the file is not read) and section 5 (the signatures amended here);
[007-telegram-channel](../007-telegram-channel/spec.md) AC-1 (the credentials
file, as spec 072 amends it).

## 1. Goal

Spec 072 section 5 gives `startTelegram(cfg, store, log, baseUrl?)`,
`telegramCheck(cfg, store, baseUrl?)` and `telegramCredentials(path, store)`.
The build of spec 072 (issue #139, PR #278) shipped
`startTelegram(cfg, log, baseUrl?, store?)`,
`telegramCheck(cfg, baseUrl?, store?)` and `telegramCredentials(path, store?)`:
section 5 left out `tools/scheduler/test/service-helpers.test.ts`, which calls
both start functions, so the scope gate refused the edit that file needed, and
the rescue run moved the store to a trailing optional argument so the test ran
unchanged. With the store optional, a caller that leaves it out reads
`telegram.credentials_path` even when the index holds `telegram-bot`, which
spec 072 AC-1 exists to stop. Both production callers in `bin/scheduler.ts`
pass the store today, so the behaviour on the laptop is right; the gap is the
API that lets a later caller get it wrong, and the spec and code disagreeing.

After this spec the three functions take the store as a required argument in
spec 072's order, every caller passes it, and spec 072 section 5 names
`service-helpers.test.ts` through this spec's mark.

*(agent's call)* The issue offers two settlements: amend spec 072 to the
shipped signatures, or make the store required in the spec's order and list
the test file. The second is taken. Amending the spec would record an API in
which leaving out the store silently reads the plain file, the case spec 072
AC-1 rules out; a required argument makes the type checker refuse such a
caller. The cost is a handful of call sites in one package's tests and one
binary, all named in section 5.

## 2. Out of scope

- What the functions do with the store: the source rule, the off reasons, the
  shape check and the no-fallback rule stay as spec 072 AC-1 says.
- The plain-files reminder (spec 072 AC-2 to AC-6, spec 150) and the set of
  credentials read from the store (spec 072 AC-2).
- `appPrivateKey` and `appPrivateKeySource` (spec 069 AC-9, spec 072 AC-2),
  whose store argument is already required.
- Any change to the scope gate or to how a plan's file scope is derived.

## 3. Acceptance criteria

- AC-1. **The store is required, in spec 072's order.** Given
  `tools/scheduler/src/telegram/credentials.ts` and
  `tools/scheduler/src/service/telegram-start.ts`, then their exported
  signatures are `telegramCredentials(path: string, store: CredentialStore)`,
  `startTelegram(cfg: Config, store: CredentialStore, log: (r:
  Record<string, unknown>) => void, baseUrl?: string)` and
  `telegramCheck(cfg: Config, store: CredentialStore, baseUrl?: string)`, and
  none accepts `undefined` for the store: the scheduler package's type check
  (`pnpm -F @panelator/scheduler typecheck`, a step of CI's `ci.yml`) fails on
  a call without the store. The "without a store, the file" branch of
  `telegramCredentials` is removed: the file is read only when the store's
  index does not hold `telegram-bot`, and a store whose index cannot be read
  turns Telegram off with `stored telegram-bot credential unreadable`, as
  today.
- AC-2. **Every caller passes the store.** Given `tools/scheduler/bin/scheduler.ts`,
  then `telegram-check`, the firmware-promote channel and the service's start
  call `telegramCheck(cfg, credStore)` and `startTelegram(cfg, credStore,
  log)` (with their existing log functions), and `telegramCredentials` is
  called with `credStore` as today. Given `tools/scheduler/test/telegram.test.ts`
  and `tools/scheduler/test/service-helpers.test.ts`, then every call passes a
  `CredentialStore` in the new position.
- AC-3. **The file case still reads the file, through an empty store.** Given
  `service-helpers.test.ts`'s case "fails closed for missing/unauthorized
  credentials and never logs the token", when it runs with a `CredentialStore`
  over an empty temporary directory (no `index.json`, so the index holds no
  `telegram-bot`), then it asserts what it asserts today: off while the file is
  missing, a channel and `bot @test_bot, chat 42` once the file is written, the
  connected message sent, a failing `sendMessage` rejected, and no
  `PRIVATE-TOKEN` in the log.
- AC-4. **Spec 072 AC-1's cases hold unchanged.** Given `telegram.test.ts`'s
  "Telegram credentials from the store (spec 072 AC-1)" cases, when they call
  `startTelegram(t.cfg, t.store, t.log)`, then they pass as today: the stored
  secret with the file absent (`source` is `store`), off with the reason and no
  token in the log for a blob that will not decrypt or has the wrong shape,
  and the file while the index has no entry (`source` is `file`).
- AC-5. **The earlier text is marked.** Spec 072 section 5 carries the mark of
  section 4 as a block quote under its heading, after spec 150's mark, with
  the earlier text unchanged after it.

## 4. Amendments to earlier specs

The mark reads `Amended by [151-telegram-start-takes-the-store](../151-telegram-start-takes-the-store/spec.md) AC-k:`
followed by the clause below:

- [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
  section 5, with AC-1: the store is a required argument of
  `telegramCredentials`, `startTelegram` and `telegramCheck` in the order this
  section gives, and the build also changes
  `tools/scheduler/test/service-helpers.test.ts`, which calls both start
  functions.

## 5. Interfaces and files

- `tools/scheduler/src/telegram/credentials.ts`: `telegramCredentials(path,
  store)` with `store: CredentialStore` required; the `!!store &&` guard and
  the `store!` assertion go, and the doc comment drops "without a store, the
  file".
- `tools/scheduler/src/service/telegram-start.ts`: `startTelegram(cfg, store,
  log, baseUrl?)` and `telegramCheck(cfg, store, baseUrl?)`, the store
  required; the doc comment drops "`store` absent reads the file". The bodies
  are otherwise unchanged.
- `tools/scheduler/bin/scheduler.ts`: the three calls of AC-2 in the new
  argument order (`telegramCheck(cfg, credStore)`, `startTelegram(cfg,
  credStore, log)` in the firmware-promote channel, and `startTelegram(cfg,
  credStore, rec => serviceLog.write(rec))` at service start).
- `tools/scheduler/test/service-helpers.test.ts`: the Telegram startup case
  builds a `CredentialStore` over an empty directory under its temporary
  directory and passes it to each `startTelegram` and `telegramCheck` call in
  the new position (AC-3).
- `tools/scheduler/test/telegram.test.ts`: the three spec 072 AC-1 cases call
  `startTelegram(t.cfg, t.store, t.log)` (AC-4).
- `tools/scheduler/test/bin.test.ts` is unchanged: its ordering check matches
  the text `await startTelegram(` and `await telegramCredentials(`, which the
  new calls keep.
- `specs/072-plain-credential-file-reminder/spec.md`: the mark of section 4.
- The `## Children` section of `docs/delivery-system-design.md` lists this
  spec.

`tools/scheduler/` and `docs/delivery-system-design.md` are sensitive paths,
listed here so the scope gate accepts them and the security review runs.
`agents/sensitive-paths.txt`, the gates, the review criteria, the schemas and
the agent files are unchanged.

## 6. Verification

`pnpm test` from the repository root, which runs the scheduler's tests, and
`pnpm -F @panelator/scheduler typecheck`, which CI runs on the PR:

- AC-1, AC-2: the type check passes with every call in the new order; a call
  that leaves out the store would not compile (checked by reading the
  signatures: no `?` and no `| undefined` on the store parameter).
- AC-3: `service-helpers.test.ts`'s Telegram startup case passes with an
  empty store.
- AC-4: `telegram.test.ts`'s three spec 072 AC-1 cases pass.
- `bin.test.ts`'s startup-order check passes unchanged.

On the laptop, after this merges and the service restarts on `main`:
Telegram connects as before, and `panelator-scheduler telegram-check` prints
`bot @<name>, chat <id>` with `telegram.json` deleted (the store holds
`telegram-bot`).

## 7. Open decisions

None.
