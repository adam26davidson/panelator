//! The relay round trips of product spec 13 (spec 210 AC-13), over every entry of
//! `schemas/product/fixtures/index.json`.

use std::path::{Path, PathBuf};

use panelator_wire::{
    BackendMessage, BoardMessage, ScreenConfig, WidgetManifest, decode_backend_message,
    decode_board_message, encode,
};
use serde_json::Value;

fn fixtures_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../schemas/product/fixtures")
}

fn read(name: &str) -> Vec<u8> {
    std::fs::read(fixtures_dir().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn pretty<T: serde::Serialize>(value: &T) -> Vec<u8> {
    let mut bytes = serde_json::to_vec_pretty(value).expect("serialise");
    bytes.push(b'\n');
    bytes
}

/// Parses, validates and serialises a JSON fixture: `Ok` with its bytes again, or the error kind.
fn json_round_trip(schema: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
    let text = std::str::from_utf8(bytes).map_err(|e| e.to_string())?;
    match schema {
        "screen-config.schema.json" => {
            let v: ScreenConfig = serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            v.validate().map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        "widget-manifest.schema.json" => {
            let v: WidgetManifest =
                serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            v.validate().map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        "board-message.schema.json" => {
            let v: BoardMessage = serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            match &v {
                BoardMessage::Hello(hello) => hello.validate(),
                BoardMessage::Auth(auth) => auth.validate(),
                BoardMessage::WidgetLogs(m) => m.validate(),
                BoardMessage::WidgetError(m) => m.validate(),
                BoardMessage::AssetResult(m) => m.validate(),
            }
            .map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        "backend-message.schema.json" => {
            let v: BackendMessage =
                serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            match &v {
                BackendMessage::ConfigPush(push) => push.screen.validate(),
                BackendMessage::Challenge(m) => m.validate(),
                BackendMessage::ClaimCode(m) => m.validate(),
                BackendMessage::Claimed(m) => m.validate(),
                BackendMessage::FactoryReset => Ok(()),
                BackendMessage::Time(m) => m.validate(),
                BackendMessage::AssetBegin(m) => m.validate(),
                BackendMessage::AssetChunk(m) => m.validate(),
                BackendMessage::AssetDrop(m) => m.validate(),
            }
            .map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        "image-asset.schema.json" => {
            let v: panelator_wire::ImageAsset =
                serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            v.validate().map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        "image-frames.schema.json" => {
            let v: panelator_wire::ImageFrames =
                serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            v.validate().map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        other if other.starts_with("api-") => api_round_trip(other, text),
        other => Err(format!("unknown schema {other}")),
    }
}

/// Decodes a CBOR fixture: `Ok` with the value as JSON and its encoding, or the error kind.
fn cbor_decode(schema: &str, bytes: &[u8]) -> Result<(Vec<u8>, Vec<u8>), &'static str> {
    match schema {
        "board-message.schema.json" => decode_board_message(bytes)
            .map(|m| (pretty(&m), encode(&m)))
            .map_err(|e| e.kind()),
        "backend-message.schema.json" => decode_backend_message(bytes)
            .map(|m| (pretty(&m), encode(&m)))
            .map_err(|e| e.kind()),
        other => panic!("a CBOR fixture of the schema {other}"),
    }
}

/// Metadata classifies even malformed relay fixtures without decoding them (spec 410 AC-1).
#[test]
fn emitted_index_classifies_every_relay_fixture() {
    let files = panelator_wire::emit::files();
    let index = files
        .iter()
        .find(|f| f.path == "fixtures/index.json")
        .expect("index");
    let index: Value = serde_json::from_slice(&index.bytes).expect("index JSON");
    for entry in index["fixtures"].as_array().expect("fixtures") {
        let file = entry["file"].as_str().expect("file");
        let relay = matches!(
            entry["schema"].as_str(),
            Some("backend-message.schema.json" | "board-message.schema.json")
        );
        if relay {
            assert!(
                entry["message_type"]
                    .as_str()
                    .is_some_and(|tag| !tag.is_empty()),
                "{file}: message_type must be a nonempty string"
            );
        } else {
            assert!(
                entry.get("message_type").is_none(),
                "{file}: non-relay message_type"
            );
        }
    }
}

#[test]
fn round_trip() {
    let index: Value = serde_json::from_slice(&read("index.json")).expect("the index");
    let entries = index["fixtures"].as_array().expect("fixtures");
    assert!(entries.len() >= 20, "{} entries", entries.len());
    for entry in entries {
        let file = entry["file"].as_str().expect("file");
        let schema = entry["schema"].as_str().expect("schema");
        let bytes = read(file);
        let accept = entry["expect"] == "accept";
        if Path::new(file).extension().and_then(|e| e.to_str()) == Some("cbor") {
            let result = cbor_decode(schema, &bytes);
            if accept {
                let (json, encoded) =
                    result.unwrap_or_else(|kind| panic!("{file}: refused, {kind}"));
                let value = entry["value"].as_str().expect("value");
                let encoding = entry["encoding"].as_str().expect("encoding");
                assert_eq!(json, read(value), "{file} decodes to the value of {value}");
                assert_eq!(
                    encoded,
                    read(encoding),
                    "{file}'s value encodes to {encoding}"
                );
            } else {
                assert_eq!(result.err(), entry["error"].as_str(), "{file}");
            }
        } else {
            let result = json_round_trip(schema, &bytes);
            if accept {
                assert_eq!(result.as_deref(), Ok(bytes.as_slice()), "{file}");
            } else {
                assert_eq!(result.err().as_deref(), entry["error"].as_str(), "{file}");
            }
        }
    }
}

/// Parses and serialises a fixture of an API body (spec 217 AC-13).
fn api_round_trip(schema: &str, text: &str) -> Result<Vec<u8>, String> {
    use panelator_wire::api::{
        Account, ApiError, AppliedScreen, ApplyRequest, ApplyResult, Board, BoardList,
        BoardLiveEvent, BoardReports, BoardTimezone, ClaimRequest, EmailLoginRequest,
        EmailVerifyRequest, FactoryResetResult, LoginMethods, Screen, ScreenList, ScreenWrite,
        TimezoneList, TimezoneResult, WidgetList,
    };
    fn go<T: serde::de::DeserializeOwned + serde::Serialize>(
        text: &str,
    ) -> Result<Vec<u8>, String> {
        let v: T = serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
        Ok(pretty(&v))
    }
    match schema {
        "api-board-list.schema.json" => go::<BoardList>(text),
        "api-board.schema.json" => go::<Board>(text),
        "api-screen-list.schema.json" => go::<ScreenList>(text),
        "api-screen.schema.json" => go::<Screen>(text),
        "api-screen-write.schema.json" => go::<ScreenWrite>(text),
        "api-apply-request.schema.json" => go::<ApplyRequest>(text),
        "api-apply-result.schema.json" => go::<ApplyResult>(text),
        "api-applied-screen.schema.json" => go::<AppliedScreen>(text),
        "api-widget-list.schema.json" => go::<WidgetList>(text),
        "api-error.schema.json" => go::<ApiError>(text),
        "api-email-login-request.schema.json" => go::<EmailLoginRequest>(text),
        "api-email-verify-request.schema.json" => go::<EmailVerifyRequest>(text),
        "api-login-methods.schema.json" => go::<LoginMethods>(text),
        "api-account.schema.json" => go::<Account>(text),
        "api-claim-request.schema.json" => go::<ClaimRequest>(text),
        "api-board-timezone.schema.json" => go::<BoardTimezone>(text),
        "api-timezone-result.schema.json" => go::<TimezoneResult>(text),
        "api-timezone-list.schema.json" => go::<TimezoneList>(text),
        "api-factory-reset-result.schema.json" => go::<FactoryResetResult>(text),
        "api-board-reports.schema.json" => go::<BoardReports>(text),
        "api-board-live-event.schema.json" => go::<BoardLiveEvent>(text),
        "api-asset.schema.json" => go::<panelator_wire::api::Asset>(text),
        "api-asset-list.schema.json" => go::<panelator_wire::api::AssetList>(text),
        other => Err(format!("unknown schema {other}")),
    }
}
