//! The screen the stub pushes to a board that greets it (spec 224 AC-17): a screen config as JSON, read once at start,
//! validated, converted to the board's form and encoded as a config push by the wire crate.

use std::path::Path;

use bytes::Bytes;
use panelator_wire::{BackendMessage, BoardScreen, ConfigPush, ScreenConfig, encode};

use crate::sha256::sha256_hex;

/// One encoded config push and its digest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Push {
    /// The bytes of the message.
    pub bytes: Bytes,
    /// Their SHA-256, 64 hex digits.
    pub sha256: String,
}

/// Reads and encodes a screen config file.
///
/// # Errors
/// The text of the problems: the file is unreadable, is not a screen config, or fails its validation.
pub fn load(path: &Path) -> Result<Push, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    from_json(&text).map_err(|e| format!("{}: {e}", path.display()))
}

/// Encodes the screen config in `text` as a config push.
///
/// # Errors
/// The text of the problems.
pub fn from_json(text: &str) -> Result<Push, String> {
    let screen: ScreenConfig =
        serde_json::from_str(text).map_err(|e| format!("not a screen config: {e}"))?;
    let board = BoardScreen::from_screen_config(&screen).map_err(|problems| {
        problems
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("; ")
    })?;
    let bytes = encode(&BackendMessage::ConfigPush(ConfigPush { screen: board }));
    let sha256 = sha256_hex(&bytes);
    Ok(Push {
        bytes: Bytes::from(bytes),
        sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"{"panel":{"width":64,"height":32},"placements":[{"id":"a","widget":{"namespace":"panelator","name":"clock","version":"0.1.0"},"x":0,"y":0,"width":64,"height":32,"z":0,"config":{}}]}"#;

    #[test]
    fn a_good_screen_is_a_decodable_push() {
        let push = from_json(GOOD).unwrap();
        let message = panelator_wire::decode_backend_message(&push.bytes).unwrap();
        let BackendMessage::ConfigPush(p) = message else {
            panic!("expected a config push, got {message:?}")
        };
        assert_eq!(p.screen.placements[0].config, "{}");
        assert_eq!(push.sha256, sha256_hex(&push.bytes));
    }

    #[test]
    fn problems_are_named() {
        assert!(from_json("{").unwrap_err().contains("not a screen config"));
        let outside = GOOD.replace(
            "\"width\":64,\"height\":32},\"pl",
            "\"width\":10,\"height\":32},\"pl",
        );
        let error = from_json(&outside).unwrap_err();
        assert!(error.contains("panel"), "{error}");
    }
}
