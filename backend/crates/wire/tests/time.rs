//! The `time` message's limits (spec 233 AC-1, AC-15): both ends of each range accepted, one past
//! each end refused as `limit`, through `validate` and `decode_backend_message`.

use panelator_wire::{
    BackendMessage, DecodeError, MAX_TIMEZONE_BYTES, MAX_TZ_RULE_BYTES, MAX_UNIX_MS, Time,
    decode_backend_message, encode,
};

fn time(unix_ms: u64, timezone: &str, rule: &str) -> Time {
    Time {
        unix_ms,
        timezone: timezone.into(),
        rule: rule.into(),
    }
}

fn check(t: &Time, ok: bool) {
    let message = BackendMessage::Time(t.clone());
    assert_eq!(t.validate().is_ok(), ok, "validate {t:?}");
    let decoded = decode_backend_message(&encode(&message));
    if ok {
        assert_eq!(decoded, Ok(message), "decode {t:?}");
    } else {
        assert!(
            matches!(decoded, Err(DecodeError::Limit(_))),
            "decode {t:?}: {decoded:?}"
        );
    }
}

#[test]
fn unix_ms_range() {
    check(&time(0, "UTC", "UTC0"), true);
    check(&time(MAX_UNIX_MS, "UTC", "UTC0"), true);
    check(&time(MAX_UNIX_MS + 1, "UTC", "UTC0"), false);
}

#[test]
fn timezone_limits() {
    check(&time(1, "A", "UTC0"), true);
    check(&time(1, &"a".repeat(MAX_TIMEZONE_BYTES), "UTC0"), true);
    check(&time(1, &"a".repeat(MAX_TIMEZONE_BYTES + 1), "UTC0"), false);
    check(&time(1, "", "UTC0"), false);
    check(&time(1, "Etc/GMT+5", "UTC0"), true);
    for bad in ["a b", "a.b", "é", "a\n"] {
        check(&time(1, bad, "UTC0"), false);
    }
}

#[test]
fn rule_limits() {
    check(&time(1, "UTC", "U"), true);
    check(&time(1, "UTC", &"U".repeat(MAX_TZ_RULE_BYTES)), true);
    check(&time(1, "UTC", &"U".repeat(MAX_TZ_RULE_BYTES + 1)), false);
    check(&time(1, "UTC", ""), false);
    check(&time(1, "UTC", "a b"), false);
    check(&time(1, "UTC", "a\u{7f}"), false);
    check(&time(1, "UTC", "<-03>3"), true);
    check(&time(1, "UTC", "~!"), true);
}

#[test]
fn members_in_any_order_and_shape_errors() {
    use ciborium::Value as C;
    let t = |s: &str| C::Text(s.into());
    let bytes = |entries: Vec<(C, C)>| {
        let mut out = Vec::new();
        ciborium::into_writer(&C::Map(entries), &mut out).unwrap();
        out
    };
    let reordered = bytes(vec![
        (t("rule"), t("UTC0")),
        (t("unix_ms"), C::Integer(5.into())),
        (t("timezone"), t("UTC")),
        (t("type"), t("time")),
    ]);
    assert_eq!(
        decode_backend_message(&reordered),
        Ok(BackendMessage::Time(time(5, "UTC", "UTC0")))
    );
    let missing = bytes(vec![
        (t("type"), t("time")),
        (t("unix_ms"), C::Integer(5.into())),
    ]);
    assert_eq!(
        decode_backend_message(&missing).unwrap_err().kind(),
        "shape"
    );
    let unknown = bytes(vec![
        (t("type"), t("time")),
        (t("unix_ms"), C::Integer(5.into())),
        (t("timezone"), t("UTC")),
        (t("rule"), t("UTC0")),
        (t("extra"), C::Integer(1.into())),
    ]);
    assert_eq!(
        decode_backend_message(&unknown).unwrap_err().kind(),
        "shape"
    );
    let negative = bytes(vec![
        (t("type"), t("time")),
        (t("unix_ms"), C::Integer((-1).into())),
        (t("timezone"), t("UTC")),
        (t("rule"), t("UTC0")),
    ]);
    assert_eq!(
        decode_backend_message(&negative).unwrap_err().kind(),
        "shape"
    );
}
