//! The fixtures of `schemas/product/fixtures/` (spec 210 AC-9), defined as Rust values so that every
//! file of that directory is the emitter's output. The widgets are invented: they fix no namespace
//! for built-in widgets.

use ciborium::Value as Cbor;
use serde_json::{Value, json};

use crate::emit::{
    BACKEND_MESSAGE_SCHEMA, BOARD_MESSAGE_SCHEMA, SCREEN_CONFIG_SCHEMA, WIDGET_MANIFEST_SCHEMA,
    pretty,
};
use crate::{
    Auth, BackendMessage, BoardMessage, BoardPlacement, BoardScreen, Challenge, ClaimCode, Claimed,
    ConfigPush, Hello, LogLevel, LogLine, Panel, ScreenConfig, Time, WidgetError, WidgetErrorKind,
    WidgetLogs, WidgetManifest, WidgetRef, base64url, encode,
};

/// The public key of the fixtures' test board: 65 bytes, base64url. Its private half is a test
/// constant of the relay crate's tests.
pub const FIXTURE_PUBLIC_KEY: &str =
    "BKEiUEqcCJUIIYwimgpDM6gRlCw0UOWVyO2qftUHDhrcrzKSNHGFLvMgn7tBnCuo6AL1JGtKuZwOHBGHm4LtXAI";
/// A signature by that key (ECDSA P-256 over SHA-256, `r` then `s`) over the bytes of
/// `panelator-relay-auth-v1`, `0x00` and the nonce of [`fixture_nonce`] (spec 232 AC-5).
pub const FIXTURE_SIGNATURE: &str =
    "6gGeugAX99JTuhK95LCw7chnNJlMT_vt9RBfQgf_kFMtNM2NvAaDybDr0gom-UMhM9wFPrlQ-i0c10UedwgI8Q";

/// The `screen` of the report fixtures: the SHA-256 of `config-push-three-placements.cbor`, which
/// this crate cannot compute; a test of the relay crate holds the two equal.
pub const FIXTURE_SCREEN_DIGEST: &str =
    "ee5a25cdc8de8841d2e7ecf8f9e2d1a053a1319f2150480567a6f61f22141f6e";

/// The nonce of the `challenge` fixture: the bytes 0 to 31.
///
/// # Panics
/// Never: an index below 32 fits a byte.
#[must_use]
pub fn fixture_nonce() -> [u8; 32] {
    std::array::from_fn(|i| u8::try_from(i).expect("below 256"))
}

/// What a receiver does with a fixture.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Expect {
    /// Accepted. For a `.cbor` fixture, `value` is the `.json` file of the value it decodes to and
    /// `encoding` the `.cbor` file of that value's encoding.
    Accept {
        /// The `.json` file of the value a `.cbor` fixture decodes to.
        value: Option<String>,
        /// The `.cbor` file `encode` writes for that value.
        encoding: Option<String>,
    },
    /// Refused, with the error kind of spec 210 AC-6, or `validate` for a JSON fixture a type's
    /// `validate` refuses.
    Reject(&'static str),
}

/// One fixture file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fixture {
    /// Its file name under `schemas/product/fixtures/`.
    pub file: String,
    /// The file name of its schema under `schemas/product/`.
    pub schema: &'static str,
    /// Exact relay wire tag; rejected fixtures supply their intended tag explicitly.
    /// Non-relay fixtures have no message classification.
    pub message_type: Option<String>,
    /// What a receiver does with it.
    pub expect: Expect,
    /// Its bytes.
    pub bytes: Vec<u8>,
}

fn accept_json(file: &str, schema: &'static str, bytes: Vec<u8>) -> Fixture {
    let message_type = if matches!(schema, BACKEND_MESSAGE_SCHEMA | BOARD_MESSAGE_SCHEMA) {
        let value: Value = serde_json::from_slice(&bytes).expect("an accepted JSON fixture");
        Some(
            value["type"]
                .as_str()
                .filter(|tag| !tag.is_empty())
                .expect("an accepted relay fixture has a wire type")
                .to_owned(),
        )
    } else {
        None
    };
    Fixture {
        file: file.into(),
        schema,
        message_type,
        expect: Expect::Accept {
            value: None,
            encoding: None,
        },
        bytes,
    }
}

fn reject(file: &str, schema: &'static str, kind: &'static str, bytes: Vec<u8>) -> Fixture {
    Fixture {
        file: file.into(),
        schema,
        expect: Expect::Reject(kind),
        message_type: None,
        bytes,
    }
}

/// Classify invalid bytes at their definition, without trying to decode them.
fn reject_message(
    file: &str,
    schema: &'static str,
    message_type: &str,
    kind: &'static str,
    bytes: Vec<u8>,
) -> Fixture {
    assert!(matches!(
        schema,
        BACKEND_MESSAGE_SCHEMA | BOARD_MESSAGE_SCHEMA
    ));
    assert!(!message_type.is_empty());
    Fixture {
        message_type: Some(message_type.into()),
        ..reject(file, schema, kind, bytes)
    }
}

/// A `.cbor` fixture and its `.json` twin, both accepted.
fn message_pair(stem: &str, schema: &'static str, json: Vec<u8>, cbor: Vec<u8>) -> [Fixture; 2] {
    let twin = accept_json(&format!("{stem}.json"), schema, json);
    [
        Fixture {
            file: format!("{stem}.cbor"),
            schema,
            message_type: twin.message_type.clone(),
            expect: Expect::Accept {
                value: Some(format!("{stem}.json")),
                encoding: Some(format!("{stem}.cbor")),
            },
            bytes: cbor,
        },
        twin,
    ]
}

fn widget(name: &str, version: &str) -> Value {
    json!({ "namespace": "example", "name": name, "version": version })
}

fn screen(value: &Value) -> ScreenConfig {
    serde_json::from_value(value.clone()).expect("a fixture screen config has the right shape")
}

/// The accepted screen configs, by stem.
#[must_use]
pub fn screen_configs() -> Vec<(&'static str, ScreenConfig)> {
    let empty = json!({ "panel": { "width": 64, "height": 32 }, "placements": [] });
    let one = json!({
        "panel": { "width": 64, "height": 32 },
        "placements": [{
            "id": "clock", "widget": widget("digital-clock", "1.0.0"),
            "x": 0, "y": 0, "width": 64, "height": 32, "z": 0,
            "config": { "format": "24h" }
        }]
    });
    let three = json!({
        "panel": { "width": 128, "height": 64 },
        "placements": [
            {
                "id": "backdrop", "widget": widget("gradient", "0.2.0"),
                "x": 0, "y": 0, "width": 128, "height": 64, "z": -5,
                "config": {}
            },
            {
                "id": "weather", "widget": widget("weather-ticker", "0.3.1-beta.1"),
                "x": 8, "y": 4, "width": 96, "height": 32, "z": 1,
                "config": {
                    "city": "Zürich",
                    "units": { "temperature": "celsius", "wind": "km/h" },
                    "thresholds": [-10, 0, 25.5, 1e-7],
                    "colours": [{ "name": "cold", "rgb": [0, 128, 255] }, { "name": "hot", "rgb": [255, 64, 0] }],
                    "scroll_speed": 1.25,
                    "label": "Météo ☀",
                    "show_icon": true,
                    "note": null
                }
            },
            {
                "id": "clock-2", "widget": widget("digital-clock", "1.0.0"),
                "x": 64, "y": 32, "width": 64, "height": 32, "z": 1,
                "config": { "format": "12h", "offset_minutes": 90 }
            }
        ]
    });
    vec![
        ("screen-config-empty", screen(&empty)),
        ("screen-config-one-placement", screen(&one)),
        ("screen-config-three-placements", screen(&three)),
    ]
}

fn manifest(value: &Value) -> WidgetManifest {
    serde_json::from_value(value.clone()).expect("a fixture manifest has the right shape")
}

fn fixed_manifest() -> Value {
    json!({
        "namespace": "example", "name": "digital-clock", "version": "1.0.0",
        "license": "MIT", "abi": "0.1",
        "size": {
            "min": { "width": 64, "height": 32 },
            "max": { "width": 64, "height": 32 },
            "default": { "width": 64, "height": 32 },
            "resizable": false
        },
        "update_hz": 1, "feeds": [], "events": [], "storage_bytes": 0,
        "config_schema": {
            "type": "object",
            "properties": { "format": { "enum": ["12h", "24h"] } },
            "additionalProperties": false
        }
    })
}

/// The accepted manifests, by stem.
#[must_use]
pub fn manifests() -> Vec<(&'static str, WidgetManifest)> {
    let resizable = json!({
        "namespace": "example", "name": "weather-ticker", "version": "0.3.1-beta.1",
        "license": "Apache-2.0 OR MIT", "abi": "0.1",
        "size": {
            "min": { "width": 32, "height": 16 },
            "max": { "width": 256, "height": 64 },
            "default": { "width": 96, "height": 32 },
            "resizable": true
        },
        "update_hz": 30,
        "feeds": [{ "name": "weather" }, { "name": "forecast" }],
        "events": [{ "name": "tapped" }, { "name": "alert-raised" }],
        "storage_bytes": 4096,
        "config_schema": {
            "type": "object",
            "properties": {
                "city": { "type": "string", "maxLength": 64 },
                "units": {
                    "type": "object",
                    "properties": {
                        "temperature": { "enum": ["celsius", "fahrenheit"] },
                        "wind": { "type": "string" }
                    }
                },
                "thresholds": { "type": "array", "items": { "type": "number" } }
            },
            "required": ["city"]
        },
        "config_ui": null
    });
    vec![
        ("widget-manifest-fixed-size", manifest(&fixed_manifest())),
        ("widget-manifest-resizable", manifest(&resizable)),
    ]
}

fn hello() -> BoardMessage {
    BoardMessage::Hello(Hello {
        firmware_version: "0.2.0-dev+g1a2b3c4".into(),
        panel: Panel {
            width: 128,
            height: 64,
        },
        assets: None,
    })
}

fn push(screen: BoardScreen) -> BackendMessage {
    BackendMessage::ConfigPush(ConfigPush { screen })
}

/// Every map of a CBOR value with its members in reverse order.
fn reversed(value: Cbor) -> Cbor {
    match value {
        Cbor::Map(entries) => Cbor::Map(
            entries
                .into_iter()
                .rev()
                .map(|(k, v)| (k, reversed(v)))
                .collect(),
        ),
        Cbor::Array(items) => Cbor::Array(items.into_iter().map(reversed).collect()),
        other => other,
    }
}

fn cbor_value<T: serde::Serialize>(value: &T) -> Cbor {
    Cbor::serialized(value).expect("a fixture is a CBOR value")
}

fn cbor_bytes(value: &Cbor) -> Vec<u8> {
    let mut out = Vec::new();
    ciborium::into_writer(value, &mut out).expect("a CBOR value encodes");
    out
}

/// Sets member `name` of a CBOR map, or removes it when `to` is `None`.
fn set_member(value: &mut Cbor, name: &str, to: Option<Cbor>) {
    let Cbor::Map(entries) = value else {
        panic!("not a map")
    };
    let i = entries
        .iter()
        .position(|(k, _)| k.as_text() == Some(name))
        .expect("the member");
    match to {
        Some(v) => entries[i].1 = v,
        None => {
            entries.remove(i);
        }
    }
}

fn member<'a>(value: &'a mut Cbor, name: &str) -> &'a mut Cbor {
    let Cbor::Map(entries) = value else {
        panic!("not a map")
    };
    &mut entries
        .iter_mut()
        .find(|(k, _)| k.as_text() == Some(name))
        .expect("the member")
        .1
}

/// Screen configs, their pushes and push-specific malformed encodings.
fn screen_fixtures() -> Vec<Fixture> {
    let mut out = Vec::new();
    for (stem, screen) in screen_configs() {
        out.push(accept_json(
            &format!("{stem}.json"),
            SCREEN_CONFIG_SCHEMA,
            pretty(&screen),
        ));
        let board = BoardScreen::from_screen_config(&screen).expect("an accepted screen config");
        let message = push(board);
        let stem = stem.replace("screen-config", "config-push");
        out.extend(message_pair(
            &stem,
            BACKEND_MESSAGE_SCHEMA,
            pretty(&message),
            encode(&message),
        ));
        if stem == "config-push-three-placements" {
            out.push(Fixture {
                file: format!("{stem}-reordered.cbor"),
                schema: BACKEND_MESSAGE_SCHEMA,
                message_type: out.last().expect("the accepted twin").message_type.clone(),
                expect: Expect::Accept {
                    value: Some(format!("{stem}.json")),
                    encoding: Some(format!("{stem}.cbor")),
                },
                bytes: cbor_bytes(&reversed(cbor_value(&message))),
            });
            let canonical = encode(&message);
            let mut trailing = canonical.clone();
            trailing.push(0x00);
            out.push(reject_message(
                "config-push-trailing-byte.cbor",
                BACKEND_MESSAGE_SCHEMA,
                "config_push",
                "trailing-bytes",
                trailing,
            ));
            out.push(reject_message(
                "config-push-truncated.cbor",
                BACKEND_MESSAGE_SCHEMA,
                "config_push",
                "malformed",
                canonical[..canonical.len() - 5].to_vec(),
            ));
            let mut text_x = cbor_value(&message);
            let Cbor::Array(placements) = member(member(&mut text_x, "screen"), "placements")
            else {
                panic!("placements")
            };
            set_member(&mut placements[0], "x", Some(Cbor::Text("0".into())));
            out.push(reject_message(
                "config-push-text-x.cbor",
                BACKEND_MESSAGE_SCHEMA,
                "config_push",
                "shape",
                cbor_bytes(&text_x),
            ));
        }
    }
    out
}

/// Every fixture, in the order of their file names.
///
/// # Panics
/// Never: the fixtures are fixed values of the right shape.
#[must_use]
pub fn all() -> Vec<Fixture> {
    let mut out = screen_fixtures();
    for (stem, manifest) in manifests() {
        out.push(accept_json(
            &format!("{stem}.json"),
            WIDGET_MANIFEST_SCHEMA,
            pretty(&manifest),
        ));
    }
    let hello = hello();
    out.extend(message_pair(
        "hello",
        BOARD_MESSAGE_SCHEMA,
        pretty(&hello),
        encode(&hello),
    ));
    let mut no_panel = cbor_value(&hello);
    set_member(&mut no_panel, "panel", None);
    out.push(reject_message(
        "hello-without-panel.cbor",
        BOARD_MESSAGE_SCHEMA,
        "hello",
        "shape",
        cbor_bytes(&no_panel),
    ));
    let telemetry = Cbor::Map(vec![
        (Cbor::Text("type".into()), Cbor::Text("telemetry".into())),
        (Cbor::Text("uptime_s".into()), Cbor::Integer(3600.into())),
    ]);
    out.push(reject_message(
        "telemetry.cbor",
        BOARD_MESSAGE_SCHEMA,
        "telemetry",
        "unknown-type",
        cbor_bytes(&telemetry),
    ));
    out.push(reject_message(
        "config-push-17-placements.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "config_push",
        "limit",
        encode(&push(seventeen())),
    ));
    out.extend(rejected_json());
    out.extend(report_fixtures());
    out.extend(identity_fixtures());
    out.extend(api_fixtures());
    out.extend(asset_fixtures());
    out.sort_by(|a, b| a.file.cmp(&b.file));
    out
}

/// The fixtures of spec 232 AC-1: each new message, and the three rejected.
/// A `time` fixture's stem and message: 2027-01-01T00:00:00Z.
fn time_message(stem: &'static str, timezone: &str, rule: &str) -> (&'static str, BackendMessage) {
    (
        stem,
        BackendMessage::Time(Time {
            unix_ms: 1_798_761_600_000,
            timezone: timezone.into(),
            rule: rule.into(),
        }),
    )
}

#[allow(clippy::too_many_lines)] // one value per fixture, written out
fn identity_fixtures() -> Vec<Fixture> {
    let auth = Auth {
        public_key: FIXTURE_PUBLIC_KEY.into(),
        signature: FIXTURE_SIGNATURE.into(),
    };
    let mut out = Vec::new();
    let board = BoardMessage::Auth(auth.clone());
    out.extend(message_pair(
        "auth",
        BOARD_MESSAGE_SCHEMA,
        pretty(&board),
        encode(&board),
    ));
    let backend = [
        (
            "challenge",
            BackendMessage::Challenge(Challenge {
                nonce: base64url(&fixture_nonce()),
            }),
        ),
        (
            "claim-code",
            BackendMessage::ClaimCode(ClaimCode {
                code: "7K2M-9QXD".into(),
            }),
        ),
        (
            "claimed",
            BackendMessage::Claimed(Claimed {
                name: "Kitchen panel".into(),
            }),
        ),
        ("factory-reset", BackendMessage::FactoryReset),
        time_message(
            "time-europe-berlin",
            "Europe/Berlin",
            "CET-1CEST,M3.5.0,M10.5.0/3",
        ),
        time_message("time-america-sao-paulo", "America/Sao_Paulo", "<-03>3"),
        time_message("time-asia-kolkata", "Asia/Kolkata", "IST-5:30"),
    ];
    for (stem, message) in &backend {
        out.extend(message_pair(
            stem,
            BACKEND_MESSAGE_SCHEMA,
            pretty(message),
            encode(message),
        ));
    }
    let short_key = BoardMessage::Auth(Auth {
        public_key: FIXTURE_PUBLIC_KEY[..86].into(),
        ..auth.clone()
    });
    out.push(reject_message(
        "auth-short-public-key.cbor",
        BOARD_MESSAGE_SCHEMA,
        "auth",
        "limit",
        encode(&short_key),
    ));
    // The last character of an 86-character signature carries four unused bits; "B" sets one.
    let mut loose = FIXTURE_SIGNATURE.to_owned();
    loose.pop();
    loose.push('B');
    let loose = BoardMessage::Auth(Auth {
        signature: loose,
        ..auth
    });
    out.push(reject_message(
        "auth-non-canonical-signature.cbor",
        BOARD_MESSAGE_SCHEMA,
        "auth",
        "limit",
        encode(&loose),
    ));
    let long = time_message("", "Europe/Berlin", &"A".repeat(65)).1;
    out.push(reject_message(
        "time-rule-too-long.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "time",
        "limit",
        encode(&long),
    ));
    let spaced = time_message("", "Europe/Berlin", "CET -1").1;
    out.push(reject_message(
        "time-rule-space.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "time",
        "limit",
        encode(&spaced),
    ));
    let mut text_ms = cbor_value(&time_message("", "Europe/Berlin", "CET-1").1);
    set_member(
        &mut text_ms,
        "unix_ms",
        Some(Cbor::Text("1798761600000".into())),
    );
    out.push(reject_message(
        "time-unix-ms-text.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "time",
        "shape",
        cbor_bytes(&text_ms),
    ));
    out.push(reject_message(
        "claim-code-lower-case.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "claim_code",
        "limit",
        encode(&BackendMessage::ClaimCode(ClaimCode {
            code: "7k2m-9qxd".into(),
        })),
    ));
    out
}

/// A board screen of 17 one-LED placements, one more than a screen holds.
fn seventeen() -> BoardScreen {
    BoardScreen {
        panel: Panel {
            width: 128,
            height: 64,
        },
        placements: (0..17u16)
            .map(|i| BoardPlacement {
                id: format!("p{i}"),
                widget: WidgetRef {
                    namespace: "example".into(),
                    name: "dot".into(),
                    version: "1.0.0".into(),
                },
                x: i,
                y: 0,
                width: 1,
                height: 1,
                z: 0,
                config: "{}".into(),
            })
            .collect(),
    }
}

/// The JSON fixtures a type's `validate` refuses; each has the right shape.
fn rejected_json() -> Vec<Fixture> {
    let placement = |id: &str, x: u16, width: u16| {
        json!({
            "id": id, "widget": widget("dot", "1.0.0"),
            "x": x, "y": 0, "width": width, "height": 8, "z": 0, "config": {}
        })
    };
    let duplicate = screen(&json!({
        "panel": { "width": 128, "height": 64 },
        "placements": [placement("a", 0, 8), placement("a", 16, 8)]
    }));
    let outside = screen(&json!({
        "panel": { "width": 128, "height": 64 },
        "placements": [placement("wide", 100, 40)]
    }));
    let mut too_big = fixed_manifest();
    too_big["name"] = "too-big".into();
    too_big["size"]["default"]["width"] = 65.into();
    too_big["size"]["resizable"] = true.into();
    vec![
        reject(
            "screen-config-duplicate-id.json",
            SCREEN_CONFIG_SCHEMA,
            "validate",
            pretty(&duplicate),
        ),
        reject(
            "screen-config-outside-panel.json",
            SCREEN_CONFIG_SCHEMA,
            "validate",
            pretty(&outside),
        ),
        reject(
            "widget-manifest-default-above-max.json",
            WIDGET_MANIFEST_SCHEMA,
            "validate",
            pretty(&manifest(&too_big)),
        ),
    ]
}

/// One accepted JSON fixture of each API body (spec 217 AC-13).
#[allow(clippy::too_many_lines)] // one value per fixture, written out
fn line(placement: &str, level: LogLevel, text: &str) -> LogLine {
    LogLine {
        placement: placement.into(),
        level,
        text: text.into(),
    }
}

fn widget_error(placement: &str, error: WidgetErrorKind, detail: &str) -> BoardMessage {
    BoardMessage::WidgetError(WidgetError {
        screen: FIXTURE_SCREEN_DIGEST.into(),
        placement: placement.into(),
        error,
        detail: detail.into(),
    })
}

/// The fixtures of spec 348 AC-2.
fn report_fixtures() -> Vec<Fixture> {
    let logs = |lines: Vec<LogLine>| {
        BoardMessage::WidgetLogs(WidgetLogs {
            screen: FIXTURE_SCREEN_DIGEST.into(),
            lines,
        })
    };
    let four = logs(vec![
        line("backdrop", LogLevel::Debug, "frame 1 drawn"),
        line("weather", LogLevel::Info, "Z\u{fc}rich: 4 \u{b0}C"),
        line("weather", LogLevel::Warn, "no forecast yet"),
        line("backdrop", LogLevel::Error, ""),
    ]);
    let mut out = Vec::new();
    for (stem, message) in [
        ("widget-logs", four.clone()),
        (
            "widget-error-overruns",
            widget_error("weather", WidgetErrorKind::Overruns, ""),
        ),
        (
            "widget-error-load",
            widget_error("clock-2", WidgetErrorKind::Load, "import"),
        ),
    ] {
        out.extend(message_pair(
            stem,
            BOARD_MESSAGE_SCHEMA,
            pretty(&message),
            encode(&message),
        ));
    }
    let limit = |file: &str, tag: &str, bytes: Vec<u8>| {
        reject_message(file, BOARD_MESSAGE_SCHEMA, tag, "limit", bytes)
    };
    let one = line("weather", LogLevel::Info, "tick");
    out.push(limit(
        "widget-logs-no-lines.cbor",
        "widget_logs",
        encode(&logs(Vec::new())),
    ));
    out.push(limit(
        "widget-logs-17-lines.cbor",
        "widget_logs",
        encode(&logs(vec![one.clone(); 17])),
    ));
    out.push(limit(
        "widget-logs-long-text.cbor",
        "widget_logs",
        encode(&logs(vec![line(
            "weather",
            LogLevel::Info,
            &"x".repeat(257),
        )])),
    ));
    let text = |name: &str| Some(Cbor::Text(name.into()));
    let mut level = cbor_value(&logs(vec![one]));
    let Cbor::Array(lines) = member(&mut level, "lines") else {
        panic!("lines")
    };
    set_member(&mut lines[0], "level", text("fatal"));
    out.push(limit(
        "widget-logs-unknown-level.cbor",
        "widget_logs",
        cbor_bytes(&level),
    ));
    let error = widget_error("weather", WidgetErrorKind::Trap, "");
    let mut unknown = cbor_value(&error);
    set_member(&mut unknown, "error", text("crashed"));
    out.push(limit(
        "widget-error-unknown-error.cbor",
        "widget_error",
        cbor_bytes(&unknown),
    ));
    let mut no_screen = cbor_value(&error);
    set_member(&mut no_screen, "screen", None);
    out.push(reject_message(
        "widget-error-without-screen.cbor",
        BOARD_MESSAGE_SCHEMA,
        "widget_error",
        "shape",
        cbor_bytes(&no_screen),
    ));
    out
}

#[allow(clippy::too_many_lines)] // one value per fixture, written out
fn api_fixtures() -> Vec<Fixture> {
    use crate::api::{
        Account, ApiError, AppliedScreen, ApplyRequest, ApplyResult, Board, BoardApplied,
        BoardList, BoardLiveEvent, BoardReports, BoardTimezone, ClaimRequest, EmailLoginRequest,
        EmailVerifyRequest, FactoryResetResult, LoginKind, LoginMethods, Screen, ScreenList,
        ScreenSummary, ScreenWrite, TimezoneList, TimezoneResult, TimezoneZone, WidgetErrorReport,
        WidgetList, WidgetLogLine,
    };
    use crate::emit::{
        API_ACCOUNT_SCHEMA, API_APPLIED_SCREEN_SCHEMA, API_APPLY_REQUEST_SCHEMA,
        API_APPLY_RESULT_SCHEMA, API_BOARD_LIST_SCHEMA, API_BOARD_LIVE_EVENT_SCHEMA,
        API_BOARD_REPORTS_SCHEMA, API_BOARD_SCHEMA, API_BOARD_TIMEZONE_SCHEMA,
        API_CLAIM_REQUEST_SCHEMA, API_EMAIL_LOGIN_REQUEST_SCHEMA, API_EMAIL_VERIFY_REQUEST_SCHEMA,
        API_ERROR_SCHEMA, API_FACTORY_RESET_RESULT_SCHEMA, API_LOGIN_METHODS_SCHEMA,
        API_SCREEN_LIST_SCHEMA, API_SCREEN_SCHEMA, API_SCREEN_WRITE_SCHEMA,
        API_TIMEZONE_LIST_SCHEMA, API_TIMEZONE_RESULT_SCHEMA, API_WIDGET_LIST_SCHEMA,
    };
    const BOARD_ID: &str = "0b7c6f1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f";
    const SCREEN_ID: &str = "5f4e3d2c-1b0a-4f9e-8d7c-6b5a49382716";
    const AT: &str = "2026-12-10T09:30:00Z";
    let config = screen_configs()
        .into_iter()
        .find(|(stem, _)| *stem == "screen-config-one-placement")
        .expect("the one-placement fixture")
        .1;
    let board = Board {
        id: BOARD_ID.into(),
        name: "kitchen".into(),
        firmware_version: "0.4.1".into(),
        panel: config.panel.clone(),
        connected: true,
        last_hello_at: AT.into(),
        applied: Some(BoardApplied {
            screen_id: Some(SCREEN_ID.into()),
            applied_at: AT.into(),
        }),
    };
    let mut away = board.clone();
    away.id = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d".into();
    away.name = "hall".into();
    away.connected = false;
    away.applied = None;
    let screen = Screen {
        id: SCREEN_ID.into(),
        board_id: BOARD_ID.into(),
        name: "Morning".into(),
        revision: 3,
        config: config.clone(),
        created_at: "2026-12-09T18:00:00Z".into(),
        updated_at: AT.into(),
    };
    let mut stale = ApiError::new("stale", "the screen is at revision 4, not 3");
    stale.revision = Some(4);
    let mut invalid = ApiError::new("invalid", "the screen config has 1 problem");
    invalid.problems = Some(vec![crate::Problem::new(
        "/config/placements/0/widget",
        "example/digital-clock 1.0.0 is not in the catalogue",
    )]);
    let failed = WidgetErrorReport {
        placement: "weather".into(),
        error: WidgetErrorKind::Load,
        detail: "import".into(),
        reported_at: AT.into(),
    };
    let written = WidgetLogLine {
        placement: "weather".into(),
        level: LogLevel::Warn,
        text: "no forecast yet".into(),
        received_at: AT.into(),
    };
    let reports = BoardReports {
        errors: vec![failed.clone()],
        logs: vec![written.clone()],
    };
    let none = BoardReports {
        errors: Vec::new(),
        logs: Vec::new(),
    };
    let event = |file: &str, event: BoardLiveEvent| {
        accept_json(file, API_BOARD_LIVE_EVENT_SCHEMA, pretty(&event))
    };
    vec![
        accept_json(
            "api-board-reports.json",
            API_BOARD_REPORTS_SCHEMA,
            pretty(&reports),
        ),
        accept_json(
            "api-board-reports-empty.json",
            API_BOARD_REPORTS_SCHEMA,
            pretty(&none),
        ),
        event(
            "api-board-live-event-reports.json",
            BoardLiveEvent::Reports { reports },
        ),
        event(
            "api-board-live-event-widget-logs.json",
            BoardLiveEvent::WidgetLogs {
                lines: vec![written],
            },
        ),
        event(
            "api-board-live-event-widget-errors.json",
            BoardLiveEvent::WidgetErrors {
                errors: vec![failed],
            },
        ),
        accept_json(
            "api-board-list.json",
            API_BOARD_LIST_SCHEMA,
            pretty(&BoardList {
                boards: vec![away, board.clone()],
            }),
        ),
        accept_json("api-board.json", API_BOARD_SCHEMA, pretty(&board)),
        accept_json(
            "api-screen-list.json",
            API_SCREEN_LIST_SCHEMA,
            pretty(&ScreenList {
                screens: vec![ScreenSummary {
                    id: SCREEN_ID.into(),
                    name: "Morning".into(),
                    revision: 3,
                    updated_at: AT.into(),
                    applied: true,
                }],
            }),
        ),
        accept_json("api-screen.json", API_SCREEN_SCHEMA, pretty(&screen)),
        accept_json(
            "api-screen-write.json",
            API_SCREEN_WRITE_SCHEMA,
            pretty(&ScreenWrite {
                name: "Morning".into(),
                config: config.clone(),
                revision: None,
            }),
        ),
        accept_json(
            "api-screen-write-revision.json",
            API_SCREEN_WRITE_SCHEMA,
            pretty(&ScreenWrite {
                name: "Morning".into(),
                config: config.clone(),
                revision: Some(3),
            }),
        ),
        accept_json(
            "api-apply-request.json",
            API_APPLY_REQUEST_SCHEMA,
            pretty(&ApplyRequest { revision: 3 }),
        ),
        accept_json(
            "api-apply-result.json",
            API_APPLY_RESULT_SCHEMA,
            pretty(&ApplyResult {
                applied_at: AT.into(),
                pushed: true,
            }),
        ),
        accept_json(
            "api-applied-screen.json",
            API_APPLIED_SCREEN_SCHEMA,
            pretty(&AppliedScreen {
                screen_id: Some(SCREEN_ID.into()),
                applied_at: AT.into(),
                config,
            }),
        ),
        accept_json(
            "api-widget-list.json",
            API_WIDGET_LIST_SCHEMA,
            pretty(&WidgetList {
                widgets: manifests().into_iter().map(|(_, m)| m).collect(),
            }),
        ),
        accept_json(
            "api-error.json",
            API_ERROR_SCHEMA,
            pretty(&ApiError::new("not_found", "no board has that id")),
        ),
        accept_json("api-error-stale.json", API_ERROR_SCHEMA, pretty(&stale)),
        accept_json("api-error-invalid.json", API_ERROR_SCHEMA, pretty(&invalid)),
        accept_json(
            "api-email-login-request.json",
            API_EMAIL_LOGIN_REQUEST_SCHEMA,
            pretty(&EmailLoginRequest {
                email: "person@example.com".into(),
            }),
        ),
        accept_json(
            "api-email-verify-request.json",
            API_EMAIL_VERIFY_REQUEST_SCHEMA,
            pretty(&EmailVerifyRequest {
                token: "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c".into(),
            }),
        ),
        accept_json(
            "api-login-methods.json",
            API_LOGIN_METHODS_SCHEMA,
            pretty(&LoginMethods {
                email: true,
                google: true,
                github: false,
            }),
        ),
        accept_json(
            "api-claim-request.json",
            API_CLAIM_REQUEST_SCHEMA,
            pretty(&ClaimRequest {
                code: "7k2m 9qxd".into(),
                name: "Kitchen panel".into(),
            }),
        ),
        accept_json(
            "api-factory-reset-result.json",
            API_FACTORY_RESET_RESULT_SCHEMA,
            pretty(&FactoryResetResult { sent: true }),
        ),
        accept_json(
            "api-board-timezone.json",
            API_BOARD_TIMEZONE_SCHEMA,
            pretty(&BoardTimezone {
                timezone: "Europe/Berlin".into(),
            }),
        ),
        accept_json(
            "api-timezone-result.json",
            API_TIMEZONE_RESULT_SCHEMA,
            pretty(&TimezoneResult {
                timezone: "Europe/Berlin".into(),
                sent: true,
            }),
        ),
        accept_json(
            "api-timezone-list.json",
            API_TIMEZONE_LIST_SCHEMA,
            pretty(&TimezoneList {
                zones: vec![
                    TimezoneZone {
                        name: "Asia/Kolkata".into(),
                        utc_offset_s: 19800,
                    },
                    TimezoneZone {
                        name: "Europe/Berlin".into(),
                        utc_offset_s: 3600,
                    },
                ],
            }),
        ),
        accept_json(
            "api-account.json",
            API_ACCOUNT_SCHEMA,
            pretty(&Account {
                id: "7d1c2b3a-4e5f-4a6b-8c9d-0e1f2a3b4c5d".into(),
                email: "person@example.com".into(),
                created_at: AT.into(),
                logins: vec![LoginKind::Email, LoginKind::Google],
            }),
        ),
    ]
}

const ASSET_UUID: &str = "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11";

fn asset_name() -> String {
    format!("{ASSET_UUID}-64x32-cover")
}

/// The fixtures of spec 349 AC-4 and AC-20.
#[allow(clippy::too_many_lines)] // one value per fixture, written out
fn asset_fixtures() -> Vec<Fixture> {
    use crate::api::{Asset, AssetBudget, AssetList};
    use crate::emit::{
        API_ASSET_LIST_SCHEMA, API_ASSET_SCHEMA, IMAGE_ASSET_SCHEMA, IMAGE_FRAMES_SCHEMA,
    };
    use crate::{AssetBegin, AssetChunk, AssetDrop, AssetOutcome, AssetResult, Fit, HeldAsset};
    use crate::{ImageAsset, ImageFrames};

    let sha = base64url(&std::array::from_fn::<u8, 32, _>(|i| {
        u8::try_from(255 - i).expect("below 256")
    }));
    let begin = AssetBegin {
        name: asset_name(),
        width: 64,
        height: 32,
        frames: 2,
        bytes: 64 * 32 * 3 * 2,
        sha256: sha,
    };
    let held = |assets: Vec<HeldAsset>| {
        BoardMessage::Hello(Hello {
            firmware_version: "0.2.0-dev+g1a2b3c4".into(),
            panel: Panel {
                width: 128,
                height: 64,
            },
            assets: Some(assets),
        })
    };
    let mut out = Vec::new();
    let mut pair = |stem: &str, schema: &'static str, json: Vec<u8>, cbor: Vec<u8>| {
        out.extend(message_pair(stem, schema, json, cbor));
    };
    let hello_entries = held(vec![
        HeldAsset {
            name: asset_name(),
            bytes: 12288,
        },
        HeldAsset {
            name: "0b8e5a2c-1d3f-4a6b-9c7d-8e9f0a1b2c3d-32x32-contain".into(),
            bytes: 3072,
        },
    ]);
    pair(
        "hello-assets",
        BOARD_MESSAGE_SCHEMA,
        pretty(&hello_entries),
        encode(&hello_entries),
    );
    let hello_empty = held(Vec::new());
    pair(
        "hello-assets-empty",
        BOARD_MESSAGE_SCHEMA,
        pretty(&hello_empty),
        encode(&hello_empty),
    );
    let result = BoardMessage::AssetResult(AssetResult {
        name: asset_name(),
        result: AssetOutcome::NoSpace,
    });
    pair(
        "asset-result",
        BOARD_MESSAGE_SCHEMA,
        pretty(&result),
        encode(&result),
    );
    let begin_message = BackendMessage::AssetBegin(begin.clone());
    pair(
        "asset-begin",
        BACKEND_MESSAGE_SCHEMA,
        pretty(&begin_message),
        encode(&begin_message),
    );
    let chunk = BackendMessage::AssetChunk(AssetChunk {
        offset: 16384,
        data: (0..=255u8).cycle().take(300).collect(),
    });
    pair(
        "asset-chunk",
        BACKEND_MESSAGE_SCHEMA,
        pretty(&chunk),
        encode(&chunk),
    );
    let drop = BackendMessage::AssetDrop(AssetDrop {
        names: vec![
            asset_name(),
            "0b8e5a2c-1d3f-4a6b-9c7d-8e9f0a1b2c3d-32x32-contain".into(),
        ],
    });
    pair(
        "asset-drop",
        BACKEND_MESSAGE_SCHEMA,
        pretty(&drop),
        encode(&drop),
    );

    let bad_begin = BackendMessage::AssetBegin(AssetBegin {
        bytes: begin.bytes + 1,
        ..begin
    });
    out.push(reject_message(
        "asset-begin-bytes-not-the-product.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "asset_begin",
        "limit",
        encode(&bad_begin),
    ));
    let mut text_data = cbor_value(&chunk);
    set_member(&mut text_data, "data", Some(Cbor::Text("AAEC".into())));
    out.push(reject_message(
        "asset-chunk-data-text.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "asset_chunk",
        "shape",
        cbor_bytes(&text_data),
    ));
    out.push(reject_message(
        "asset-drop-empty.cbor",
        BACKEND_MESSAGE_SCHEMA,
        "asset_drop",
        "limit",
        encode(&BackendMessage::AssetDrop(AssetDrop { names: Vec::new() })),
    ));
    let twice = held(vec![
        HeldAsset {
            name: asset_name(),
            bytes: 12288,
        },
        HeldAsset {
            name: asset_name(),
            bytes: 12288,
        },
    ]);
    out.push(reject_message(
        "hello-assets-name-twice.cbor",
        BOARD_MESSAGE_SCHEMA,
        "hello",
        "limit",
        encode(&twice),
    ));

    out.push(accept_json(
        "image-asset.json",
        IMAGE_ASSET_SCHEMA,
        pretty(&ImageAsset {
            asset: ASSET_UUID.into(),
            fit: Fit::Cover,
        }),
    ));
    out.push(accept_json(
        "image-frames.json",
        IMAGE_FRAMES_SCHEMA,
        pretty(&ImageFrames {
            name: asset_name(),
            width: 64,
            height: 32,
            frames: 4,
            delays_ms: vec![100, 200],
        }),
    ));
    let asset = Asset {
        id: ASSET_UUID.into(),
        name: "party.gif".into(),
        width: 120,
        height: 90,
        frames: 4,
        delays_ms: vec![100, 200],
        created_at: "2026-12-10T09:30:00Z".into(),
        applied: true,
    };
    out.push(accept_json(
        "api-asset.json",
        API_ASSET_SCHEMA,
        pretty(&asset),
    ));
    out.push(accept_json(
        "api-asset-list.json",
        API_ASSET_LIST_SCHEMA,
        pretty(&AssetList {
            assets: vec![asset],
            budget: AssetBudget {
                asset_bytes: 3_000_000,
                board_bytes: 3_500_000,
                used_bytes: 12288,
            },
        }),
    ));
    out
}
