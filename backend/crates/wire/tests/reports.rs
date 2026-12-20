//! The limits and shapes of `widget_logs` and `widget_error` (spec 348 AC-1).

use ciborium::Value as Cbor;
use panelator_wire::{
    BoardMessage, DecodeError, LogLevel, LogLine, MAX_ERROR_DETAIL_BYTES, MAX_LOG_LINES,
    MAX_LOG_TEXT_BYTES, WidgetError, WidgetErrorKind, WidgetLogs, decode_board_message, encode,
};

fn digest() -> String {
    "0f".repeat(32)
}

fn line(placement: &str, text: &str) -> LogLine {
    LogLine {
        placement: placement.into(),
        level: LogLevel::Info,
        text: text.into(),
    }
}

fn logs(screen: &str, lines: Vec<LogLine>) -> BoardMessage {
    BoardMessage::WidgetLogs(WidgetLogs {
        screen: screen.into(),
        lines,
    })
}

fn error(placement: &str, detail: &str) -> BoardMessage {
    BoardMessage::WidgetError(WidgetError {
        screen: digest(),
        placement: placement.into(),
        error: WidgetErrorKind::Missing,
        detail: detail.into(),
    })
}

/// Decodes the encoding of `message`: `Ok` when it comes back equal, else the error kind.
fn kind(message: &BoardMessage) -> Result<(), &'static str> {
    match decode_board_message(&encode(message)) {
        Ok(back) => {
            assert_eq!(&back, message);
            Ok(())
        }
        Err(e) => Err(e.kind()),
    }
}

#[test]
fn each_limit_at_both_ends() {
    let d = digest();
    let ok = Ok(());
    let limit = Err("limit");
    // The number of lines.
    assert_eq!(kind(&logs(&d, vec![])), limit);
    assert_eq!(kind(&logs(&d, vec![line("a", "")])), ok);
    assert_eq!(kind(&logs(&d, vec![line("a", ""); MAX_LOG_LINES])), ok);
    assert_eq!(
        kind(&logs(&d, vec![line("a", ""); MAX_LOG_LINES + 1])),
        limit
    );
    // A text, in bytes: "é" is two.
    let full = "é".repeat(MAX_LOG_TEXT_BYTES / 2);
    assert_eq!(kind(&logs(&d, vec![line("a", &full)])), ok);
    assert_eq!(kind(&logs(&d, vec![line("a", &format!("{full}x"))])), limit);
    // A detail.
    let full = "~".repeat(MAX_ERROR_DETAIL_BYTES);
    assert_eq!(kind(&error("a", "")), ok);
    assert_eq!(kind(&error("a", " ")), ok);
    assert_eq!(kind(&error("a", &full)), ok);
    assert_eq!(kind(&error("a", &format!("{full} "))), limit);
    for detail in ["\x1f", "\x7f", "é"] {
        assert_eq!(kind(&error("a", detail)), limit, "{detail:?}");
    }
    // A placement id.
    for (id, expected) in [
        (String::new(), limit),
        ("a".into(), ok),
        ("a".repeat(32), ok),
        ("a".repeat(33), limit),
        ("-a".into(), limit),
        ("A".into(), limit),
    ] {
        assert_eq!(kind(&error(&id, "")), expected, "{id:?}");
        assert_eq!(kind(&logs(&d, vec![line(&id, "")])), expected, "{id:?}");
    }
    // A screen's digest.
    for (screen, expected) in [
        ("0".repeat(63), limit),
        ("9".repeat(64), ok),
        ("f".repeat(64), ok),
        ("f".repeat(65), limit),
        ("g".repeat(64), limit),
        ("F".repeat(64), limit),
    ] {
        assert_eq!(kind(&logs(&screen, vec![line("a", "")])), expected);
    }
}

#[test]
fn every_level_and_error_reads_back() {
    for level in [
        LogLevel::Debug,
        LogLevel::Info,
        LogLevel::Warn,
        LogLevel::Error,
    ] {
        let mut one = line("a", "t");
        one.level = level;
        assert_eq!(kind(&logs(&digest(), vec![one])), Ok(()));
    }
    for error in [
        WidgetErrorKind::Overruns,
        WidgetErrorKind::Trap,
        WidgetErrorKind::Load,
        WidgetErrorKind::Missing,
    ] {
        let message = BoardMessage::WidgetError(WidgetError {
            screen: digest(),
            placement: "a".into(),
            error,
            detail: String::new(),
        });
        assert_eq!(kind(&message), Ok(()));
    }
}

fn map(members: &[(&str, Cbor)]) -> Cbor {
    Cbor::Map(
        members
            .iter()
            .map(|(k, v)| (Cbor::Text((*k).into()), v.clone()))
            .collect(),
    )
}

fn decode(value: &Cbor) -> Result<BoardMessage, DecodeError> {
    let mut bytes = Vec::new();
    ciborium::into_writer(value, &mut bytes).expect("encode");
    decode_board_message(&bytes)
}

fn text(t: &str) -> Cbor {
    Cbor::Text(t.into())
}

#[test]
fn members_in_any_order_and_of_the_wrong_shape() {
    let line = map(&[
        ("text", text("t")),
        ("level", text("info")),
        ("placement", text("a")),
    ]);
    let members = [
        ("lines", Cbor::Array(vec![line])),
        ("screen", text(&digest())),
        ("type", text("widget_logs")),
    ];
    assert_eq!(
        decode(&map(&members)),
        Ok(logs(&digest(), vec![self::line("a", "t")]))
    );
    let shape = |value: Cbor| assert_eq!(decode(&value).map_err(|e| e.kind()), Err("shape"));
    shape(map(&members[1..]));
    shape(map(&[members.as_slice(), &[("more", text(""))]].concat()));
    let with_line = |line: Cbor| {
        map(&[
            ("type", text("widget_logs")),
            ("screen", text(&digest())),
            ("lines", Cbor::Array(vec![line])),
        ])
    };
    shape(with_line(text("a")));
    // An unknown level does not hide a shape fault after it.
    shape(with_line(map(&[
        ("placement", text("a")),
        ("level", text("fatal")),
        ("text", Cbor::Integer(1.into())),
    ])));
    shape(with_line(map(&[
        ("placement", text("a")),
        ("level", Cbor::Integer(1.into())),
        ("text", text("")),
    ])));
    let error = [
        ("type", text("widget_error")),
        ("screen", text(&digest())),
        ("placement", text("a")),
        ("error", text("trap")),
        ("detail", text("")),
    ];
    assert!(decode(&map(&error)).is_ok());
    for missing in 1..error.len() {
        let mut members = error.to_vec();
        members.remove(missing);
        shape(map(&members));
    }
}

#[test]
fn a_problem_does_not_quote_a_reported_text() {
    let secret = "s3cret".repeat(50);
    for message in [
        logs(&digest(), vec![line("a", &secret)]),
        error("a", &secret),
    ] {
        let refused = decode_board_message(&encode(&message)).expect_err("too long");
        assert!(!refused.to_string().contains("s3cret"));
    }
}
