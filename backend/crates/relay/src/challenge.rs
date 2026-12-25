//! The stub's challenge mode (spec 235 AC-18): after a board's hello the stub sends a `challenge`, checks the
//! board's `auth` with the relay's own `verify_auth`, and then sends one more message when one was asked for.
//! While it waits for the `auth` the stub passes over a frame that is one definite-length CBOR byte string
//! (the test image's filler; spec 470, amending spec 235 AC-18); such frames do not extend the 10 seconds,
//! and any other frame that is not an `auth` closes the connection with 1008.

use std::time::Duration;

use bytes::Bytes;
use panelator_wire::{BackendMessage, Challenge, ClaimCode, Claimed, base64url, encode};
use ring::rand::{SecureRandom, SystemRandom};

use crate::cli::ServeArgs;
use crate::sha256::sha256_hex;

/// How long a board has to answer a challenge.
pub const AUTH_TIMEOUT: Duration = Duration::from_secs(10);

/// What the stub sends after a valid `auth`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Followup {
    /// `claim_code` with this code.
    ClaimCode(String),
    /// `claimed` with this name.
    Claimed(String),
    /// `factory_reset`.
    FactoryReset,
}

impl Followup {
    /// The message's `type`, as the `sent` event names it.
    #[must_use]
    pub fn type_name(&self) -> &'static str {
        match self {
            Self::ClaimCode(_) => "claim_code",
            Self::Claimed(_) => "claimed",
            Self::FactoryReset => "factory_reset",
        }
    }

    /// The encoded message.
    #[must_use]
    pub fn frame(&self) -> Bytes {
        let message = match self {
            Self::ClaimCode(code) => BackendMessage::ClaimCode(ClaimCode { code: code.clone() }),
            Self::Claimed(name) => BackendMessage::Claimed(Claimed { name: name.clone() }),
            Self::FactoryReset => BackendMessage::FactoryReset,
        };
        Bytes::from(encode(&message))
    }
}

/// The challenge mode's settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChallengeConfig {
    /// What to send after a valid `auth`.
    pub followup: Option<Followup>,
    /// How long a board has to answer.
    pub auth_timeout: Duration,
}

impl ChallengeConfig {
    /// Reads the options. `Ok(None)` without `--challenge` and without its siblings.
    ///
    /// # Errors
    /// The problem, when a sibling is given without `--challenge`, two siblings are given, or a value is invalid.
    pub fn from_args(args: &ServeArgs) -> Result<Option<Self>, String> {
        let given: Vec<&str> = [
            ("--claim-code", args.claim_code.is_some()),
            ("--claimed-name", args.claimed_name.is_some()),
            ("--factory-reset", args.factory_reset),
        ]
        .into_iter()
        .filter_map(|(name, on)| on.then_some(name))
        .collect();
        if given.len() > 1 {
            return Err(format!(
                "{} cannot be given together; choose one",
                given.join(" and ")
            ));
        }
        if !args.challenge {
            return match given.first() {
                Some(name) => Err(format!("{name} needs --challenge")),
                None => Ok(None),
            };
        }
        let followup = if let Some(code) = &args.claim_code {
            let message = ClaimCode { code: code.clone() };
            message
                .validate()
                .map_err(|p| format!("--claim-code {code:?} is not a claim code: {}", join(&p)))?;
            Some(Followup::ClaimCode(code.clone()))
        } else if let Some(name) = &args.claimed_name {
            let message = Claimed { name: name.clone() };
            message.validate().map_err(|p| {
                format!("--claimed-name {name:?} is not a board name: {}", join(&p))
            })?;
            Some(Followup::Claimed(name.clone()))
        } else {
            args.factory_reset.then_some(Followup::FactoryReset)
        };
        Ok(Some(Self {
            followup,
            auth_timeout: AUTH_TIMEOUT,
        }))
    }
}

fn join(problems: &[panelator_wire::Problem]) -> String {
    problems
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join("; ")
}

/// A challenge: 32 bytes from the operating system's random source, and the frame that carries them.
///
/// # Errors
/// The random source failed.
pub fn new_challenge() -> Result<(Vec<u8>, Bytes), String> {
    let mut nonce = vec![0u8; 32];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| "the operating system's random source failed".to_owned())?;
    let frame = encode(&BackendMessage::Challenge(Challenge {
        nonce: base64url(&nonce),
    }));
    Ok((nonce, Bytes::from(frame)))
}

/// The `key_sha256` of an event: the SHA-256 of the 65-byte point, 64 hex digits.
#[must_use]
pub fn key_sha256(key: &[u8]) -> String {
    sha256_hex(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::{Cli, Command};
    use clap::Parser;

    fn args(extra: &[&str]) -> ServeArgs {
        let mut a = vec!["x", "serve", "--tls-cert", "c", "--tls-key", "k"];
        a.extend_from_slice(extra);
        match Cli::try_parse_from(a).unwrap().command {
            Command::Serve(s) => s,
            Command::GenCert(_) => unreachable!(),
        }
    }

    fn err(extra: &[&str]) -> String {
        ChallengeConfig::from_args(&args(extra)).unwrap_err()
    }

    #[test]
    fn nothing_given_is_no_challenge_mode() {
        assert_eq!(ChallengeConfig::from_args(&args(&[])).unwrap(), None);
    }

    #[test]
    fn each_option_alone_with_challenge_is_read() {
        let get = |extra: &[&str]| {
            ChallengeConfig::from_args(&args(extra))
                .unwrap()
                .unwrap()
                .followup
        };
        assert_eq!(get(&["--challenge"]), None);
        assert_eq!(
            get(&["--challenge", "--claim-code", "0123-ABCD"]),
            Some(Followup::ClaimCode("0123-ABCD".into()))
        );
        assert_eq!(
            get(&["--challenge", "--claimed-name", "Kitchen"]),
            Some(Followup::Claimed("Kitchen".into()))
        );
        assert_eq!(
            get(&["--challenge", "--factory-reset"]),
            Some(Followup::FactoryReset)
        );
    }

    #[test]
    fn each_of_the_three_needs_challenge() {
        for extra in [
            &["--claim-code", "0123-ABCD"][..],
            &["--claimed-name", "x"],
            &["--factory-reset"],
        ] {
            assert!(err(extra).contains("needs --challenge"), "{extra:?}");
            assert!(err(extra).contains(extra[0]), "{extra:?}");
        }
    }

    #[test]
    fn two_together_and_invalid_values_are_named() {
        assert!(
            err(&[
                "--challenge",
                "--claim-code",
                "0123-ABCD",
                "--factory-reset"
            ])
            .contains("together")
        );
        assert!(
            err(&[
                "--challenge",
                "--claimed-name",
                "x",
                "--claim-code",
                "0123-ABCD"
            ])
            .contains("together")
        );
        for bad in ["0123ABCD", "0123-ABCI", "abcd-0123", "0123-ABCDE"] {
            assert!(
                err(&["--challenge", "--claim-code", bad]).contains("--claim-code"),
                "{bad}"
            );
        }
        for bad in ["", " x", "x ", "caf\u{e9}", &"x".repeat(33)] {
            assert!(
                err(&["--challenge", "--claimed-name", bad]).contains("--claimed-name"),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn challenges_are_32_random_bytes() {
        let (a, frame) = new_challenge().unwrap();
        let (b, _) = new_challenge().unwrap();
        assert_eq!((a.len(), a == b), (32, false));
        let panelator_wire::BackendMessage::Challenge(c) =
            panelator_wire::decode_backend_message(&frame).unwrap()
        else {
            panic!()
        };
        assert_eq!(panelator_wire::decode_base64url(&c.nonce, 32).unwrap(), a);
        assert_eq!(key_sha256(b"").len(), 64);
    }
}
