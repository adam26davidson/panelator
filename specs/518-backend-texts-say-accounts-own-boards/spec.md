# 518. The Compose file, the server crate's module documentation and the backend README say accounts own boards

Status: written 2026-12-26 for issue #1586, three texts of the v0 build
design's backend parts that still describe the backend before board claiming
(spec 232, built: issue #443 closed); a spec derived from its parent design
needs no maintainer approval (delivery-system design section 11). It marks no
other spec: no criterion of a landed spec asks for the stale sentences.
Class: debt. Domain: backend (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md) and
its children [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md)
(AC-5: a board is authenticated by its key; AC-8: a board is claimed into an
account by a short code; AC-9: an account sees only its boards, and the start
warning on a non-loopback address says anyone who can reach it can create an
account and claim any board whose code they can see),
[231-backend-accounts-and-login](../231-backend-accounts-and-login/spec.md)
(the API is behind a session) and
[217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md)
AC-21 (the Compose file).

## 1. Goal

Three texts still describe the backend as it was before spec 232: boards
belong to no account, every signed-in account reads and changes every board's
screens, and anyone who can reach the address can connect as any board.

- `backend/compose.yaml` lines 15-16 (header comment): "Boards belong to no
  account yet: every account sees every board, and anyone who can reach the
  address can create an account and connect as any board; do not publish it
  where others can."
- `backend/crates/server/src/lib.rs` lines 4-6 (module documentation):
  "Boards belong to no account until the board identity child: every
  signed-in account can read and change every screen, and anyone who can
  reach the address can connect as any board."
- `backend/README.md` lines 101-103: "Boards belong to no account yet, so
  every account sees every board: keep the backend on a loopback address or a
  network you trust (see `crates/server/README.md`)."

None of that holds on `main`. `Store::boards(account)` and
`Store::board(account, id)` in `backend/crates/screens/src/lib.rs` filter by
the account, every board route of `backend/crates/server/src/api.rs` reads its
board through `store.board(account, id)`, and the relay authenticates each
board by its key (spec 232 AC-5). `backend/crates/server/README.md` already
says so under "Accounts own boards", and keeps one caution: anyone who can
reach the address can create an account and claim any board whose code they
can see. The listener's start warning on a non-loopback address
(`backend/crates/server/src/lib.rs`, `serve`) says the same.

This spec brings the three texts in line with that README: accounts own
boards, a board is its key and is claimed into an account by its code, and the
remaining caution with its advice not to expose the backend carelessly. Text
only: no behaviour, option, default or log line changes.

## 2. Out of scope

- Any change to behaviour: the store, the API, the relay, the listener's
  warning, the Compose services, their variables and defaults.
- `backend/crates/server/README.md`, which is already right.
- Goal and history text of earlier specs (spec 231 section 1, spec 232
  section 1), which describe the state of their own time and ask nothing of
  these files.
- The rest of the Compose header and of the README, including what spec 515
  adds to the Compose header.

## 3. Acceptance criteria

- AC-1. **The Compose header.** Given `backend/compose.yaml`, when its header
  comment is read, then the two lines that began "Boards belong to no account
  yet" are replaced by comment text saying that accounts own boards (a board
  is claimed into an account by its code, spec 232) and that anyone who can
  reach the address can create an account and claim any board whose code they
  can see, so it is not to be published where others can reach it. The text
  stays comment lines (each begins `#`) in the header, before `name:`, and no
  other line of the file changes.

- AC-2. **The server crate's module documentation.** Given
  `backend/crates/server/src/lib.rs`, when its `//!` module documentation is
  read, then the sentence that began "Boards belong to no account until the
  board identity child" is replaced by text saying that a board is its key
  and is claimed into an account by a short code (spec 232), that an account
  reads and changes only its own boards, and that anyone who can reach the
  address can create an account and claim any board whose code they can see.
  Only `//!` lines change; no code, item or other comment in the file
  changes.

- AC-3. **The backend README.** Given `backend/README.md`, when the paragraph
  on the Compose variables is read, then the sentence that began "Boards
  belong to no account yet" is replaced by text saying that accounts own
  boards and that anyone who can reach the address can create an account and
  claim any board whose code they can see, so the backend stays on a loopback
  address or a network you trust, still pointing to
  `crates/server/README.md`. No other paragraph of the file changes.

- AC-4. **No stale text left.** Given the three files above after the change,
  when each is searched for "belong to no account", "every account sees every
  board", "every signed-in account can read and change every screen" and
  "connect as any board", then none of them holds any of these phrases.

- AC-5. **Nothing else changes.** Given the pull request, when its list of
  changed files is read, then it holds `backend/compose.yaml`,
  `backend/crates/server/src/lib.rs` and `backend/README.md` and no other
  file.

## 4. Interfaces and files

Changed, not sensitive:

- `backend/compose.yaml` — header comment only (AC-1).
- `backend/crates/server/src/lib.rs` — `//!` module documentation only (AC-2).
- `backend/README.md` — one sentence of the Compose paragraph (AC-3).

No sensitive path is changed or added. The searches for tests that pin these
texts (the phrases of AC-4 and the file names across `*.test.*`, `*.rs`,
`backend/compose-smoke.sh` and `tools/`) found none that asserts the stale
sentences: `backend/compose-smoke.sh` starts the Compose file and checks its
answers, not its comments, so no test changes.

## 5. Verification

- The review, by reading the head: the three texts say what AC-1 to AC-3 ask
  and agree with the "Accounts own boards" paragraph of
  `backend/crates/server/README.md`; none of the three files holds a phrase
  of AC-4 (the scope is these three files only: earlier specs keep their
  history text).
- The review, on the list of changed files it is handed: exactly the three
  files of AC-5.
- The review, on the diff: in `backend/compose.yaml` only lines that begin `#`
  change; in `backend/crates/server/src/lib.rs` only lines that begin `//!`
  change.
- CI's required `test` check: the implement stage runs `pnpm test:affected`,
  which selects the whole suite because the diff touches `backend/`; the
  backend still builds and its tests pass, as a comment-only change leaves
  them.

## 6. Open decisions

None.
