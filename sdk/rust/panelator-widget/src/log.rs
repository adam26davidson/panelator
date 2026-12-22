//! The log import (widget ABI 0.3; every item here needs [`Abi::V0_3`]).
//!
//! A widget writes one line of UTF-8 with a level; a host takes at most 16 lines at once from
//! each placement and regains one a second, and drops the rest ([`LogError::Dropped`]).
//!
//! On the build machine's own target the lines are collected for each thread, with no rate, and
//! [`take_host_lines`] hands them to a test.
//!
//! [`Abi::V0_3`]: crate::Abi::V0_3

/// The longest line the host takes, in bytes. [`write`] cuts a longer text to this.
pub const MAX_LINE_BYTES: usize = 256;

/// The level of a line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    /// 0.
    Debug = 0,
    /// 1.
    Info = 1,
    /// 2.
    Warn = 2,
    /// 3.
    Error = 3,
}

/// Why a line was not taken.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LogError {
    /// -1: the placement's allowance of lines is used up; the line is dropped.
    Dropped,
    /// -2 or -3: the host refused the line (an unknown level, or a text over 256 bytes).
    Refused,
}

/// The longest prefix of `text` of at most [`MAX_LINE_BYTES`] bytes that ends between two
/// characters.
fn cut(text: &str) -> &str {
    if text.len() <= MAX_LINE_BYTES {
        return text;
    }
    let mut end = MAX_LINE_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn result(r: i32) -> Result<(), LogError> {
    match r {
        0 => Ok(()),
        -1 => Err(LogError::Dropped),
        _ => Err(LogError::Refused),
    }
}

/// Writes one line. A text over 256 bytes is cut to its longest prefix of at most 256 bytes that
/// ends between two characters: given 255 ASCII bytes followed by `é`, the host is given 255
/// bytes. The host turns each control byte (`0x00` to `0x1F`, `0x7F`) into a space. Needs
/// [`Abi::V0_3`](crate::Abi::V0_3).
///
/// # Errors
/// [`LogError::Dropped`] when the placement's allowance is used up, [`LogError::Refused`] when
/// the host refuses the line.
pub fn write(level: Level, text: &str) -> Result<(), LogError> {
    result(imp::write(level as i32, cut(text).as_bytes()))
}

/// Writes a line at [`Level::Debug`]; see [`write`].
///
/// # Errors
/// As [`write`].
pub fn debug(text: &str) -> Result<(), LogError> {
    write(Level::Debug, text)
}

/// Writes a line at [`Level::Info`]; see [`write`].
///
/// # Errors
/// As [`write`].
pub fn info(text: &str) -> Result<(), LogError> {
    write(Level::Info, text)
}

/// Writes a line at [`Level::Warn`]; see [`write`].
///
/// # Errors
/// As [`write`].
pub fn warn(text: &str) -> Result<(), LogError> {
    write(Level::Warn, text)
}

/// Writes a line at [`Level::Error`]; see [`write`].
///
/// # Errors
/// As [`write`].
pub fn error(text: &str) -> Result<(), LogError> {
    write(Level::Error, text)
}

#[cfg(target_arch = "wasm32")]
mod imp {
    use crate::{len_arg, ptr_arg, sys};

    pub fn write(level: i32, text: &[u8]) -> i32 {
        // SAFETY: the host reads `text.len()` bytes at `text`, a range of this module's memory.
        unsafe { sys::log(level, ptr_arg(text.as_ptr()), len_arg(text.len())) }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use super::{Level, MAX_LINE_BYTES};
    use std::cell::RefCell;
    use std::string::String;
    use std::vec::Vec;

    std::thread_local! {
        pub static LINES: RefCell<Vec<(Level, String)>> = const { RefCell::new(Vec::new()) };
    }

    pub fn write(level: i32, text: &[u8]) -> i32 {
        let level = match level {
            0 => Level::Debug,
            1 => Level::Info,
            2 => Level::Warn,
            3 => Level::Error,
            _ => return -2,
        };
        let Ok(text) = core::str::from_utf8(text) else {
            return -3;
        };
        if text.len() > MAX_LINE_BYTES {
            return -3;
        }
        let text = text
            .chars()
            .map(|c| if c < ' ' || c == '\u{7f}' { ' ' } else { c })
            .collect();
        LINES.with_borrow_mut(|l| l.push((level, text)));
        0
    }
}

/// The lines this thread wrote on the build machine's target, in order; empties the list. For
/// unit tests of a widget's logic.
#[cfg(not(target_arch = "wasm32"))]
pub fn take_host_lines() -> std::vec::Vec<(Level, std::string::String)> {
    imp::LINES.with_borrow_mut(std::mem::take)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_return_code_has_its_error() {
        assert_eq!(result(0), Ok(()));
        assert_eq!(result(-1), Err(LogError::Dropped));
        assert_eq!(result(-2), Err(LogError::Refused));
        assert_eq!(result(-3), Err(LogError::Refused));
    }

    #[test]
    fn a_text_over_256_bytes_is_cut_between_two_characters() {
        let long = "x".repeat(257);
        assert_eq!(cut(&long).len(), 256);
        let exact = "x".repeat(256);
        assert_eq!(cut(&exact).len(), 256);
        let straddle = std::format!("{}é", "x".repeat(255));
        assert_eq!(straddle.len(), 257);
        assert_eq!(cut(&straddle).len(), 255);
        let fits = std::format!("{}é", "x".repeat(254));
        assert_eq!(cut(&fits).len(), 256);
        assert_eq!(cut(""), "");
    }

    #[test]
    fn the_host_stand_in_takes_the_cut_line_with_spaces_for_controls() {
        take_host_lines();
        let straddle = std::format!("{}é", "x".repeat(255));
        write(Level::Warn, &straddle).unwrap();
        info("a\tb\nc\u{7f}").unwrap();
        debug("").unwrap();
        error("e").unwrap();
        let lines = take_host_lines();
        assert_eq!(lines[0].0, Level::Warn);
        assert_eq!(lines[0].1.len(), 255);
        assert_eq!((lines[1].0, lines[1].1.as_str()), (Level::Info, "a b c "));
        assert_eq!(lines[2], (Level::Debug, std::string::String::new()));
        assert_eq!(lines[3].0, Level::Error);
        assert!(take_host_lines().is_empty());
    }
}
