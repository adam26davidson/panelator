//! Versions (spec 210 AC-4): semantic versioning's core with an optional pre-release, no build
//! metadata, at most 64 bytes.

/// The pattern a version matches.
pub(crate) const VERSION_PATTERN: &str =
    r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$";

/// The longest version, in bytes.
pub(crate) const VERSION_MAX_BYTES: usize = 64;

/// A number without a leading zero: `0|[1-9][0-9]*`.
fn is_number(text: &str) -> bool {
    match text.as_bytes() {
        [b'0'] => true,
        [] | [b'0', ..] => false,
        digits => digits.iter().all(u8::is_ascii_digit),
    }
}

/// Whether `text` is a version: it matches the pattern of AC-4 and is at most 64 bytes long.
#[must_use]
pub fn is_version(text: &str) -> bool {
    if text.len() > VERSION_MAX_BYTES {
        return false;
    }
    let (core, pre) = match text.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (text, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|p| is_number(p))
        && pre.is_none_or(|p| {
            !p.is_empty()
                && p.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'-')
        })
}

/// `^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$`: an ABI version as spec 107 AC-2 writes it.
pub(crate) const ABI_PATTERN: &str = r"^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$";
pub(crate) fn is_abi(text: &str) -> bool {
    text.split_once('.')
        .is_some_and(|(major, minor)| [major, minor].iter().all(|p| p.len() <= 5 && is_number(p)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        for good in ["1.2.3", "0.1.0-beta.2", "0.0.0", "10.20.30-rc-1.x"] {
            assert!(is_version(good), "{good}");
        }
        for bad in [
            "1.2",
            "01.2.3",
            "1.2.3+abc",
            "1.2.3-",
            "1.2.3.4",
            "a.b.c",
            "1.02.3",
            "",
        ] {
            assert!(!is_version(bad), "{bad}");
        }
        assert!(!is_version(&format!("1.2.3-{}", "a".repeat(60))));
    }

    #[test]
    fn abis() {
        for good in ["0.1", "1.0", "99999.0"] {
            assert!(is_abi(good), "{good}");
        }
        for bad in ["0", "01.1", "100000.0", "1.2.3", "1.", ".1"] {
            assert!(!is_abi(bad), "{bad}");
        }
    }
}
