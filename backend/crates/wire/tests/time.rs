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

fn accepted(t: &Time) -> bool {
    let bytes = encode(&BackendMessage::Time(t.clone()));
    let decoded = decode_backend_message(&bytes);
    assert_eq!(t.validate().is_ok(), decoded.is_ok(), "{t:?}");
    if let Err(e) = &decoded {
        assert_eq!(e.kind(), "limit", "{t:?}");
    }
    decoded.is_ok()
}

#[test]
fn unix_ms_range() {
    assert!(accepted(&time(0, "UTC", "UTC0")));
    assert!(accepted(&time(MAX_UNIX_MS, "UTC", "UTC0")));
    assert!(!accepted(&time(MAX_UNIX_MS + 1, "UTC", "UTC0")));
}

#[test]
fn timezone_limits() {
    assert!(accepted(&time(1, "A", "UTC0")));
    assert!(accepted(&time(1, &"a".repeat(MAX_TIMEZONE_BYTES), "UTC0")));
    assert!(!accepted(&time(1, "", "UTC0")));
    assert!(!accepted(&time(
        1,
        &"a".repeat(MAX_TIMEZONE_BYTES + 1),
        "UTC0"
    )));
    assert!(accepted(&time(1, "Etc/GMT+5_x-y", "UTC0")));
    assert!(!accepted(&time(1, "Europe Berlin", "UTC0")));
    assert!(!accepted(&time(1, "Europe/Berlín", "UTC0")));
}

#[test]
fn rule_limits() {
    assert!(accepted(&time(1, "UTC", "!")));
    assert!(accepted(&time(1, "UTC", &"~".repeat(MAX_TZ_RULE_BYTES))));
    assert!(!accepted(&time(1, "UTC", "")));
    assert!(!accepted(&time(
        1,
        "UTC",
        &"~".repeat(MAX_TZ_RULE_BYTES + 1)
    )));
    assert!(!accepted(&time(1, "UTC", "a b")));
    assert!(!accepted(&time(1, "UTC", "a\u{7f}")));
}

#[test]
fn members_in_any_order_and_shape() {
    use ciborium::Value as C;
    let t = |k: &str| C::Text(k.into());
    let enc = |v: C| {
        let mut out = Vec::new();
        ciborium::into_writer(&v, &mut out).unwrap();
        out
    };
    let ordered = enc(C::Map(vec![
        (t("rule"), t("UTC0")),
        (t("unix_ms"), C::Integer(5.into())),
        (t("type"), t("time")),
        (t("timezone"), t("UTC")),
    ]));
    assert_eq!(
        decode_backend_message(&ordered),
        Ok(BackendMessage::Time(time(5, "UTC", "UTC0")))
    );
    let missing = enc(C::Map(vec![
        (t("type"), t("time")),
        (t("unix_ms"), C::Integer(5.into())),
    ]));
    assert!(matches!(
        decode_backend_message(&missing),
        Err(DecodeError::Shape { .. })
    ));
    let extra = enc(C::Map(vec![
        (t("type"), t("time")),
        (t("unix_ms"), C::Integer(5.into())),
        (t("timezone"), t("UTC")),
        (t("rule"), t("UTC0")),
        (t("more"), C::Integer(1.into())),
    ]));
    assert!(matches!(
        decode_backend_message(&extra),
        Err(DecodeError::Shape { .. })
    ));
    let negative = enc(C::Map(vec![
        (t("type"), t("time")),
        (t("unix_ms"), C::Integer((-1).into())),
        (t("timezone"), t("UTC")),
        (t("rule"), t("UTC0")),
    ]));
    assert!(matches!(
        decode_backend_message(&negative),
        Err(DecodeError::Shape { .. })
    ));
}
