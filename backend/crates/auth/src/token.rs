//! Secret tokens (spec 231 section 3, Terms): 32 bytes from the operating system's random source,
//! written base64url without padding. Only the SHA-256 digest is stored.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};

/// A token's SHA-256 digest, what the store keeps.
pub type TokenHash = [u8; 32];

/// 32 random bytes written base64url without padding.
///
/// # Panics
/// When the operating system has no random source, which no request can recover from.
#[must_use]
pub fn new_token() -> String {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).expect("the operating system's random source");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// The digest of a token as the client wrote it.
#[must_use]
pub fn hash(token: &str) -> TokenHash {
    Sha256::digest(token.as_bytes()).into()
}

/// The PKCE `S256` challenge of a verifier.
#[must_use]
pub fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}
