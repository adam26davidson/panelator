# 0034. The browser's live channel is one server-sent event stream per board

Status: accepted
Date: 2026-12-20
Decided by: the spec stage of issue #908 (delivery-system design section 3: a
large decision with one clearly right answer, recorded with its reasoning).
Carried by
[specs/348-backend-widget-reports/spec.md](../../specs/348-backend-widget-reports/spec.md).

## Context

The web app has only asked the backend questions so far: JSON requests under
`/api/v0/`, some repeated on a timer. Milestone 4 needs the first thing that
is followed as it happens, a board's widget log lines and widget errors.
Milestone 7 gives the web app a board's state and telemetry over the same
channel (`backend-live-control-and-telemetry`), and milestone 6 adds a live
channel for feed values beside it (`backend-feed-framework`). The transport,
the shape of what it carries and the way a client recovers are written into
every one of those children, so they are decided once.

What is already fixed: a session in a `SameSite=Lax` cookie and an origin
rule over every request under `/api/` (specs 217 and 231), one HTTP/1.1
listener (spec 217 AC-6), a development proxy for `/api/` (`web/`), and
minimal retention (product spec 5.6).

## Decision

1. **Server-sent events over an ordinary `GET`**:
   `GET /api/v0/boards/{board}/live` answers `text/event-stream`. What the
   browser sends to the backend stays an ordinary request.
2. **One stream per board, carrying every live kind of that board.** Each
   event's data is one JSON object tagged by `type`, a variant of one Rust
   enum (`BoardLiveEvent`), with a schema and a generated TypeScript type as
   every other body. A later child adds a variant, not a route. A client
   ignores a `type` it does not know, since a page may be older than the
   backend.
3. **A stream starts with the whole current state, and the events after it
   are changes to that state.** A client that reconnects starts again from
   the state it is given; there is no replay and no event id. A client too
   slow for the changes is given the whole state again.
4. **A stream ends after 5 minutes at the latest**, and the browser's
   `EventSource` opens the next one by itself. Each opening is a request like
   any other, so the session and the board's owner are checked again at least
   that often.
5. **A page holds at most one stream, and closes it while it is hidden.**
   Over HTTP/1.1 a browser opens at most six connections to one host, over
   all its tabs, and an open stream takes one.

## Alternatives considered

- **A WebSocket.** It carries messages both ways and is outside the limit of
  six. But nothing planned needs the browser's side of it: live-edit patches
  are debounced to a few hundred milliseconds and are requests that each want
  an answer. It would need its own reconnection in the web app, its own shape
  for a refusal in place of the API's statuses and error body, and an upgrade
  through the development proxy. If a later child needs low-latency traffic
  from the browser, the events of decision 2 move to a socket unchanged.
- **Polling the reports.** It needs no channel, but a log followed by polling
  is either late or wasteful, and telemetry and feeds would each poll too.
- **One stream per account.** One connection would serve a page that shows
  several boards. The pages that follow something live show one board, and
  the list of boards already refreshes on a timer, so every event would carry
  a board's id and every stream every board's traffic for a page that does
  not exist.
- **One route per kind.** Each kind would take another of the six
  connections on the same page.
- **Replay from `Last-Event-ID`.** It needs numbered events kept for clients
  that left. What a board's state holds is small, so sending it whole is
  simpler and cannot leave a gap.

## Consequences

- The web app follows a board with the browser's `EventSource` and needs no
  new dependency.
- A signed-out or expired session can go on reading a stream it opened for up
  to 5 minutes. A released board's streams end at once.
- State carried on the channel has to stay small enough to send whole.
- A proxy in front of the backend must not buffer `text/event-stream`.
