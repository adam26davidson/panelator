//! A placement's config as a module reads it (the document's "Config"): the canonical form of
//! RFC 8785, the JSON Canonicalization Scheme.

use std::fmt::Write;

use serde::de::{self, DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Number, Value};

/// The most objects and arrays on a path from a config's root object, the root included (the
/// document's "Config").
pub const MAX_DEPTH: usize = 64;

fn too_deep() -> String {
    format!("config depth is over {MAX_DEPTH}")
}

/// The bytes `config_len` counts and `config_read` copies: no whitespace, the members of every
/// object in ascending order of their names as UTF-16 code units, strings and numbers written as
/// ECMAScript writes them. The order the map holds its members in does not matter.
///
/// # Errors
/// If a number is not a finite double or the config is deeper than [`MAX_DEPTH`], so the document
/// is not a config.
pub fn canonical(config: &Map<String, Value>) -> Result<Vec<u8>, String> {
    let mut out = String::new();
    object(&mut out, config, 1)?;
    Ok(out.into_bytes())
}

fn object(out: &mut String, map: &Map<String, Value>, depth: usize) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Err(too_deep());
    }
    let mut members: Vec<(&String, &Value)> = map.iter().collect();
    members.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    out.push('{');
    for (i, (name, v)) in members.into_iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        string(out, name);
        out.push(':');
        value(out, v, depth)?;
    }
    out.push('}');
    Ok(())
}

fn value(out: &mut String, v: &Value, depth: usize) -> Result<(), String> {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            // An integer becomes the nearest double too.
            let x = n
                .as_f64()
                .filter(|x| x.is_finite())
                .ok_or_else(|| format!("the number {n} is outside the range of a double"))?;
            number(out, x);
        }
        Value::String(s) => string(out, s),
        Value::Array(items) => {
            if depth >= MAX_DEPTH {
                return Err(too_deep());
            }
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                value(out, item, depth + 1)?;
            }
            out.push(']');
        }
        Value::Object(map) => object(out, map, depth + 1)?,
    }
    Ok(())
}

/// Reads a config object, refusing it at the first object or array past [`MAX_DEPTH`]. Every
/// member value is read as written, also one a repeated name overwrites.
///
/// # Errors
/// The deserializer's, or the depth fault.
pub(crate) fn deserialize_bounded<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<Map<String, Value>, D::Error> {
    d.deserialize_map(Root)
}

fn members<'de, A: MapAccess<'de>>(
    mut map: A,
    depth: usize,
) -> Result<Map<String, Value>, A::Error> {
    let mut out = Map::new();
    while let Some(name) = map.next_key::<String>()? {
        out.insert(name, map.next_value_seed(Bounded(depth))?);
    }
    Ok(out)
}

struct Root;

impl<'de> Visitor<'de> for Root {
    type Value = Map<String, Value>;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a map")
    }

    fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
        members(map, 1)
    }
}

/// A value inside a container of the given depth.
#[derive(Clone, Copy)]
struct Bounded(usize);

impl<'de> DeserializeSeed<'de> for Bounded {
    type Value = Value;

    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Value, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Bounded {
    type Value = Value;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a JSON value")
    }

    fn visit_unit<E>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }

    fn visit_bool<E>(self, v: bool) -> Result<Value, E> {
        Ok(Value::Bool(v))
    }

    fn visit_i64<E>(self, v: i64) -> Result<Value, E> {
        Ok(Value::Number(v.into()))
    }

    fn visit_u64<E>(self, v: u64) -> Result<Value, E> {
        Ok(Value::Number(v.into()))
    }

    fn visit_f64<E>(self, v: f64) -> Result<Value, E> {
        Ok(Number::from_f64(v).map_or(Value::Null, Value::Number))
    }

    fn visit_str<E>(self, v: &str) -> Result<Value, E> {
        Ok(Value::String(v.to_owned()))
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Value, A::Error> {
        if self.0 >= MAX_DEPTH {
            return Err(de::Error::custom(too_deep()));
        }
        let mut items = vec![];
        while let Some(item) = seq.next_element_seed(Bounded(self.0 + 1))? {
            items.push(item);
        }
        Ok(Value::Array(items))
    }

    fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Value, A::Error> {
        if self.0 >= MAX_DEPTH {
            return Err(de::Error::custom(too_deep()));
        }
        members(map, self.0 + 1).map(Value::Object)
    }
}

fn string(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\t' => out.push_str("\\t"),
            '\n' => out.push_str("\\n"),
            '\u{c}' => out.push_str("\\f"),
            '\r' => out.push_str("\\r"),
            '\0'..='\u{1f}' => {
                // Writing to a String cannot fail.
                let _ = write!(out, "\\u{:04x}", u32::from(c));
            }
            _ => out.push(c),
        }
    }
    out.push('"');
}

/// The shortest decimal digits that give `x` (positive, finite) back, and the power of ten of the
/// first. Of two equally near candidates ECMAScript takes the even one: exact formatting rounds
/// half to even, Rust's shortest form need not, so the exact rounding is taken when it gives `x`
/// back.
fn digits(x: f64) -> (String, i32) {
    let shortest = format!("{x:e}");
    let count = shortest
        .chars()
        .take_while(|c| *c != 'e')
        .filter(char::is_ascii_digit)
        .count();
    let exact = format!("{x:.*e}", count.saturating_sub(1));
    let round_trips = exact
        .parse::<f64>()
        .is_ok_and(|y| y.to_bits() == x.to_bits());
    let text = if round_trips { exact } else { shortest };
    let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
    let mut digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    digits.truncate(digits.trim_end_matches('0').len());
    (digits, exponent.parse().unwrap_or(0))
}

/// ECMAScript's `Number::toString` of a finite double.
fn number(out: &mut String, x: f64) {
    if x == 0.0 {
        // -0 too.
        out.push('0');
        return;
    }
    if x < 0.0 {
        out.push('-');
    }
    let (digits, exponent) = digits(x.abs());
    let k = i32::try_from(digits.len()).unwrap_or(i32::MAX);
    // The value is 0.<digits> times ten to the n.
    let n = exponent + 1;
    let zeros = |count: i32| "0".repeat(usize::try_from(count).unwrap_or(0));
    if k <= n && n <= 21 {
        out.push_str(&digits);
        out.push_str(&zeros(n - k));
    } else if 0 < n && n <= 21 {
        let (whole, fraction) = digits.split_at(usize::try_from(n).unwrap_or(0));
        out.push_str(whole);
        out.push('.');
        out.push_str(fraction);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        out.push_str(&zeros(-n));
        out.push_str(&digits);
    } else {
        let (first, rest) = digits.split_at(1);
        out.push_str(first);
        if !rest.is_empty() {
            out.push('.');
            out.push_str(rest);
        }
        // Writing to a String cannot fail.
        let _ = write!(out, "e{:+}", n - 1);
    }
}
