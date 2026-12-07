# 160. The `telegram-get-me` probe reports `unauthorized` only for a Bot API 401

Status: written 2026-12-07 from the delivery-system design for issue #343;
specs derived from that design need no maintainer approval (design section 11).
Amends [069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-4 (the probe's `failed: unauthorized on 401`), which carries a mark
(section 4); spec 069 is built (issue #131 closed), so the mark applies now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Credentials": the credential check tells the maintainer which
credential needs attention) and section 10 ("Small work skips layers": a bug
spec hangs directly off a top design);
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-4 (the `telegram-get-me` probe and its reasons) and AC-5 (`runCheck`
writes the reason to the index);
[089-non-json-auth-status-is-not-auth-error](../089-non-json-auth-status-is-not-auth-error/spec.md)
AC-1 (`TelegramApiError.bot_api` is true exactly for a Bot API error object)
and section 2 (which left this probe out of scope as a separate change).

## 1. Goal

The `telegram-get-me` credential probe says `unauthorized` only when the Bot
API itself refused the token. A 401 (or any other failed status) whose body is
not a Bot API error object, such as an HTML page from a captive portal or a
reverse proxy, did not come from Telegram, says nothing about the token, and is
reported as a connection failure that names the HTTP status.

### What is wrong today

`telegramGetMe` in `tools/scheduler/src/credentials/check.ts` maps every
`TelegramApiError` with `error_code` 401 to `failed: unauthorized`. Since spec
089, `TelegramClient.call` throws `TelegramApiError(status, "invalid response",
false)` for a body that is not JSON, and `TelegramApiError(status, ..., false)`
for a JSON object that is not a Bot API error object; only a Bot API error
object gives `bot_api: true`. The probe ignores `bot_api`, so a proxy's HTML 401
is stored in the index's `last_check` as `unauthorized` and shown by `cred set`
and `cred check`, pointing the maintainer at a token rotation that is not
needed. Spec 089 fixed the same confusion for the poller and left this probe
out of scope (its section 2).

### The fix

The probe reads `bot_api` before the code. *(agent's call)* The reason for a
non-Bot-API status is `connection failed (HTTP <status>, not a Bot API
response)`: it uses the words the poller uses for the same case (`getMe:
connection failed`, spec 089 AC-3) and keeps the status, which is what the
maintainer needs to recognise a proxy or portal. The check's status stays
`failed`: the credential could not be verified, and whether an unverified check
should count differently is not what the issue asks. A change of one
condition in one function, cheap to reverse; no ADR (design section 3, item 2).

## 2. Out of scope

- The poller, `isAuthError` and `TelegramClient`: unchanged (spec 089 built
  them).
- Whether a Bot API 404 (a malformed token) should also read `unauthorized`:
  the issue asks about 401 only, and spec 069 AC-4 gives any other Bot API
  status as `failed: <status>`, which stays.
- `telegram-check` (spec 007 AC-4) and the other probes in `check.ts`
  (`github-app`, `claude-login`, `console-github-oauth`, AWS): unchanged.
- What a failed check leads to (spec 030 AC-5's `credential_expiry`, the
  "Done" path of spec 030 AC-8): unchanged; they read `status`, and the reason
  is only carried as text.
- A thrown `fetch` (`TelegramApiError(0, "connection failed")`) and an error
  that is not a `TelegramApiError`: unchanged.

## 3. Acceptance criteria

"Given" states use the fake Telegram Bot API server of spec 007 section 6
(`tools/scheduler/test/helpers/fake-telegram.ts`), whose `fail(method, code,
times, body)` answers with a Bot API error object, or with `body` as
`text/html` when `body` is given (spec 089 section 5), and the
`telegram-get-me` test rig of `tools/scheduler/test/credentials.test.ts`. A
*Bot API error object* is as spec 089 section 3 defines it.

- AC-1. **Only a Bot API 401 is `unauthorized`.** Given `telegram-bot` set to
  a valid `{ bot_token, chat_id }` secret, when `runCheck` runs the
  `telegram-bot` entry's probe and `getMe` is answered:
  - with a Bot API error object with `error_code` 401, then the result is
    `{ status: "failed", reason: "unauthorized" }` (as today);
  - with an HTML body and HTTP status 401, or with a JSON `{}` body and HTTP
    status 401, then the result is `{ status: "failed", reason: "connection
    failed (HTTP 401, not a Bot API response)" }`;
  - with an HTML body and HTTP status 404 (or 502), then the reason is
    `connection failed (HTTP 404, not a Bot API response)` (or `HTTP 502`);
  - with a Bot API error object with another `error_code` (for example 404 or
    500), then the reason is that code as a string (`"404"`, `"500"`), as
    today;
  - not at all (the probe's `telegramBaseUrl` points at a local port with no
    listener, so `fetch` throws), then the reason is `connection failed`, as
    today.
  In each case the index's `last_check` holds the same result (spec 069 AC-5)
  and neither the result nor the index contains the token.
- AC-2. **The earlier text is marked.** Spec 069 AC-4 carries the mark of
  section 4, and its earlier text follows unchanged.

## 4. Amendments to earlier specs

- Spec 069 AC-4 is marked `Amended by
  [160-telegram-probe-unauthorized-only-from-bot-api](../160-telegram-probe-unauthorized-only-from-bot-api/spec.md)
  AC-1: ...`, with one clause saying `failed: unauthorized` is reported only
  for a Bot API error object with code 401, and a failed status whose body is
  not a Bot API error object is `failed: connection failed (HTTP <status>, not
  a Bot API response)`. The mark is in this spec's PR; this spec's build
  carries out the amended text, and spec 069 is already built, so the mark has
  no "applying once" clause.

## 5. Interfaces and files

- `tools/scheduler/src/credentials/check.ts`, `telegramGetMe`: in the `catch`,
  a `TelegramApiError` with `bot_api` false and a non-zero `error_code` returns
  `failed("connection failed (HTTP <error_code>, not a Bot API response)")`;
  with `bot_api` false and code 0 it returns `failed("connection failed")`
  (today's `String(e.error_code || e.description)` gives the same); with
  `bot_api` true it returns `unauthorized` for 401 and `String(e.error_code ||
  e.description)` otherwise, as today. The reason is built from the code
  alone, so it cannot contain the token. No other function changes.
- `tools/scheduler/test/credentials.test.ts`, `describe("the telegram-get-me
  probe (AC-4)")`: a test for AC-1 beside the existing one, using
  `t.tg!.fail("getMe", 401, 1, "<html>...</html>")` for the HTML cases and a
  JSON `"{}"` body for the JSON case, asserting each reason and that the index
  holds the same `last_check`. The existing test (Bot API 401 gives
  `unauthorized`) keeps passing unchanged.
- `specs/069-github-app-key-check-signs-with-the-stored-key/spec.md`: the mark
  of section 4, in this spec's PR.

No file outside `tools/scheduler/` and `specs/` is changed by the
implementation. `tools/scheduler/` is a sensitive path, so the security review
runs on the implementation PR as spec 006 AC-9 says. No schema, config key,
stage prompt, log record or state file format changes; the index's
`last_check` keeps its shape and only one reason's text differs.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the AC-1 test added and the existing `telegram-get-me` probe test and
  spec 089's tests passing unchanged.
- A grep of `tools/scheduler/src/credentials/check.ts` shows `telegramGetMe`
  reading `bot_api`.
- AC-2: spec 069 AC-4 begins with the mark of section 4.

## 7. Open decisions

None.
