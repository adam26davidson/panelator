//! The address rule (spec 231 AC-3).

/// The form that is stored, compared and mailed to, or `None` when the address is refused: after
/// trimming and lower-casing it is at most 254 bytes, holds exactly one `@` with at least one
/// character on each side and a `.` after it, and has no white space or control character.
#[must_use]
pub fn normalize(address: &str) -> Option<String> {
    let a = address.trim().to_lowercase();
    if a.len() > 254 || a.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let (local, domain) = a.split_once('@')?;
    if local.is_empty() || domain.is_empty() || domain.contains('@') || !domain.contains('.') {
        return None;
    }
    Some(a)
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn accepted() {
        assert_eq!(
            normalize("  Person@Example.COM ").as_deref(),
            Some("person@example.com")
        );
        assert_eq!(normalize("a@b.c").as_deref(), Some("a@b.c"));
        let long = format!("{}@x.y", "a".repeat(248));
        assert_eq!(normalize(&long).map(|s| s.len()), Some(252));
    }

    #[test]
    fn refused() {
        for bad in [
            "",
            "a",
            "a@",
            "@b.c",
            "a@b",
            "a@@b.c",
            "a@b@c.d",
            "a b@c.d",
            "a@b .c",
            "a@b.c\u{7}",
            "a\n@b.c",
            "a@b\u{a0}.c",
        ] {
            assert_eq!(normalize(bad), None, "{bad:?}");
        }
        let long = format!("{}@x.y", "a".repeat(251));
        assert_eq!(normalize(&long), None);
    }
}
