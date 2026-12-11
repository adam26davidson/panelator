//! A problem: one validation failure, with a JSON Pointer to the offending value and a message
//! naming the rule.

use std::fmt;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// One entry of a list of validation failures. A validation that fails returns every problem it
/// finds, not only the first.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Problem {
    /// The JSON Pointer (RFC 6901) to the offending value, `""` for the whole value.
    pub pointer: String,
    /// What is wrong, naming the rule.
    pub message: String,
}

impl Problem {
    /// A problem at `pointer`.
    pub fn new(pointer: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            pointer: pointer.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let pointer = if self.pointer.is_empty() {
            "(the value)"
        } else {
            &self.pointer
        };
        write!(f, "{pointer}: {}", self.message)
    }
}

/// Collects problems as a validation walks a value.
#[derive(Default)]
pub(crate) struct Problems(pub(crate) Vec<Problem>);

impl Problems {
    pub(crate) fn push(&mut self, pointer: impl Into<String>, message: impl Into<String>) {
        self.0.push(Problem::new(pointer, message));
    }

    /// An integer within `min..=max`.
    pub(crate) fn range(&mut self, pointer: &str, value: i64, min: i64, max: i64) {
        if value < min || value > max {
            self.push(
                pointer,
                format!("must be an integer from {min} to {max}, is {value}"),
            );
        }
    }

    /// Text that the pattern `matcher` accepts, named `pattern` in the message.
    pub(crate) fn pattern(
        &mut self,
        pointer: &str,
        text: &str,
        pattern: &str,
        matcher: fn(&str) -> bool,
    ) {
        if !matcher(text) {
            self.push(pointer, format!("must match {pattern}, is {text:?}"));
        }
    }

    /// Text of `min..=max` bytes.
    pub(crate) fn bytes(&mut self, pointer: &str, text: &str, min: usize, max: usize) {
        let len = text.len();
        if len < min || len > max {
            self.push(
                pointer,
                format!("must be {min} to {max} bytes long, is {len}"),
            );
        }
    }

    /// An array of at most `max` items.
    pub(crate) fn items(&mut self, pointer: &str, len: usize, max: usize) {
        if len > max {
            self.push(pointer, format!("must have at most {max} items, has {len}"));
        }
    }

    pub(crate) fn finish(self) -> Result<(), Vec<Problem>> {
        if self.0.is_empty() {
            Ok(())
        } else {
            Err(self.0)
        }
    }
}

/// `^[a-z0-9][a-z0-9-]{0,<rest>}$`.
pub(crate) fn short_name(text: &str, rest: usize) -> bool {
    let bytes = text.as_bytes();
    let first = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    !bytes.is_empty()
        && bytes.len() <= rest + 1
        && first(&bytes[0])
        && bytes[1..].iter().all(|c| first(c) || *c == b'-')
}

/// `^[a-z0-9][a-z0-9-]{0,31}$`: a placement id, a feed or an event name.
pub(crate) const ID_PATTERN: &str = "^[a-z0-9][a-z0-9-]{0,31}$";
pub(crate) fn is_id(text: &str) -> bool {
    short_name(text, 31)
}

/// `^[a-z0-9][a-z0-9-]{0,38}$`: a widget's namespace or name.
pub(crate) const NAME_PATTERN: &str = "^[a-z0-9][a-z0-9-]{0,38}$";
pub(crate) fn is_name(text: &str) -> bool {
    short_name(text, 38)
}
