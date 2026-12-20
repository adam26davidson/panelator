//! The bound on a config's nesting (`docs/widget-abi.md`, "Config").

/// The most objects and arrays on a path from a config's root object, the root included.
pub(crate) const MAX_DEPTH: usize = 64;

pub(crate) fn too_deep() -> String {
    format!("config depth is over {MAX_DEPTH}")
}

/// Whether a config's text nests deeper than [`MAX_DEPTH`]. It counts what is written, so also a
/// value a repeated member name overwrites, without recursion; braces and brackets in strings are
/// no containers. It does not check the syntax.
pub(crate) fn text_too_deep(text: &str) -> bool {
    let (mut depth, mut quoted, mut escaped) = (0_usize, false, false);
    for byte in text.bytes() {
        if escaped {
            escaped = false;
        } else if quoted {
            escaped = byte == b'\\';
            quoted = byte != b'"';
        } else {
            match byte {
                b'"' => quoted = true,
                b'{' | b'[' => {
                    depth += 1;
                    if depth > MAX_DEPTH {
                        return true;
                    }
                }
                b'}' | b']' => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
    }
    false
}
