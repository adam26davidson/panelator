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
            let BoardMessage::Hello(hello) = &v;
            hello.validate().map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
        "backend-message.schema.json" => {
            let v: BackendMessage =
                serde_json::from_str(text).map_err(|e| format!("parse: {e}"))?;
            let BackendMessage::ConfigPush(push) = &v;
            push.screen.validate().map_err(|_| "validate".to_string())?;
            Ok(pretty(&v))
        }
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
