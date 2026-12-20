//! The bodies of a board's reports (spec 348 AC-7) and the live stream of them as server-sent events
//! (AC-8, ADR 0034). The relay keeps the reports and ends a follower; this module only writes them.

use axum::body::Body;
use axum::http::{HeaderValue, header};
use axum::response::{IntoResponse, Response};
use bytes::Bytes;
use panelator_relay::reports::{Change, ErrorReport, Follower, LineReport, Next, Reports};
use panelator_wire::api::{BoardLiveEvent, BoardReports, WidgetErrorReport, WidgetLogLine};
use time::OffsetDateTime;

use crate::api::stamp;

fn at(unix_ms: u64) -> String {
    let t = OffsetDateTime::from_unix_timestamp_nanos(i128::from(unix_ms) * 1_000_000)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    stamp(t)
}

fn errors(errors: Vec<ErrorReport>) -> Vec<WidgetErrorReport> {
    errors
        .into_iter()
        .map(|e| WidgetErrorReport {
            placement: e.placement,
            error: e.error,
            detail: e.detail,
            reported_at: at(e.reported_at_ms),
        })
        .collect()
}

fn lines(lines: Vec<LineReport>) -> Vec<WidgetLogLine> {
    lines
        .into_iter()
        .map(|l| WidgetLogLine {
            placement: l.placement,
            level: l.level,
            text: l.text,
            received_at: at(l.received_at_ms),
        })
        .collect()
}

/// The API's form of what the relay holds.
pub(crate) fn reports_body(reports: Reports) -> BoardReports {
    BoardReports {
        errors: errors(reports.errors),
        logs: lines(reports.logs),
    }
}

fn event(change: Change) -> BoardLiveEvent {
    match change {
        Change::Reports(reports) => BoardLiveEvent::Reports {
            reports: reports_body(reports),
        },
        Change::Lines(added) => BoardLiveEvent::WidgetLogs {
            lines: lines(added),
        },
        Change::Errors(all) => BoardLiveEvent::WidgetErrors {
            errors: errors(all),
        },
    }
}

/// The stream of `follower`: `retry: 1000` before the first event, each event one `data` line of
/// JSON with no name and no id, a comment when idle; it completes when the follower ends.
pub(crate) fn stream(follower: Follower) -> Response {
    let chunks =
        futures_util::stream::unfold((follower, true), |(mut follower, first)| async move {
            let mut chunk = String::new();
            if first {
                chunk.push_str("retry: 1000\n");
            }
            match follower.next().await? {
                Next::Change(change) => {
                    // JSON escapes every line break, so the data is one line.
                    let data = serde_json::to_string(&event(change)).ok()?;
                    chunk.push_str("data: ");
                    chunk.push_str(&data);
                    chunk.push_str("\n\n");
                }
                Next::Idle => chunk.push_str(":\n\n"),
            }
            Some((
                Ok::<_, std::convert::Infallible>(Bytes::from(chunk)),
                (follower, false),
            ))
        });
    (
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/event-stream"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        Body::from_stream(chunks),
    )
        .into_response()
}
