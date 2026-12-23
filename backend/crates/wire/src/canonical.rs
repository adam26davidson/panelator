//! A placement's config as a widget reads it (spec 210 AC-7, ADR 0018): the canonical form of
//! RFC 8785, the JSON Canonicalization Scheme. Written again here, to agree with the test host's
//! `config::canonical` (`sdk/rust/test-host/src/config.rs`), so the backend computes the bytes a
//! widget reads through `config_read`.

use std::fmt::Write;

use serde_json::{Map, Value};

use crate::config_depth::{MAX_DEPTH, too_deep};

/// The RFC 8785 form of a config object: no whitespace, the members of every object in ascending
/// order of their names as UTF-16 code units, strings and numbers written as ECMAScript writes them.
///
/// # Errors
/// If a number is not a finite double or the config nests more than 64 objects and arrays, so the
/// document is not a config.
pub fn canonical_json(config: &Map<String, Value>) -> Result<String, String> {
    let mut out = String::new();
    object(&mut out, config, 1)?;
    Ok(out)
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

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::canonical_json;

    fn canon(value: &Value) -> String {
        canonical_json(value.as_object().expect("an object")).expect("a config")
    }

    /// The image widget's placements (spec 384 AC-9), members in canonical order.
    fn image_scene_config(scene: &str, index: usize) -> &'static str {
        match (scene, index) {
            ("image-default.json", 0) => {
                r#"{"image":{"delays_ms":[],"frames":1,"height":32,"name":"image-still-64x32-contain","width":64}}"#
            }
            ("image-default.json", 1) => {
                r#"{"image":{"delays_ms":[100,200],"frames":3,"height":32,"name":"image-gif-64x32-cover","width":64}}"#
            }
            ("image-default.json" | "image-minimum.json", 2) => "{}",
            ("image-default.json", 3) => {
                r#"{"image":{"asset":"6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11","fit":"cover"}}"#
            }
            ("image-minimum.json", 0) => {
                r#"{"image":{"delays_ms":[],"frames":1,"height":8,"name":"image-still-8x8-stretch","width":8}}"#
            }
            ("image-minimum.json", 1) => {
                r#"{"image":{"delays_ms":[20],"frames":5,"height":8,"name":"image-gif-8x8-contain","width":8}}"#
            }
            ("image-minimum.json", 3) => {
                r#"{"image":{"delays_ms":[],"frames":1,"height":8,"name":"image-missing-8x8-contain","width":8}}"#
            }
            other => {
                panic!("no expected text for the image placement {other:?}: add it to this test")
            }
        }
    }

    /// The configs of the scenes under `sdk/conformance/scenes/`, with their expected text.
    #[test]
    fn conformance_scene_configs() {
        let dir = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../sdk/conformance/scenes"
        );
        // The clock's placements have configs of their own: keyed by scene file and index.
        let clock = |scene: &str, index: usize| match (scene, index) {
            ("clock-default.json" | "clock-minimum.json", 0) | ("clock-formats.json", 4) => "{}",
            ("clock-formats.json", 0) => {
                r#"{"date_format":"mdy","hour_format":"12h","show_seconds":false}"#
            }
            ("clock-formats.json", 1) => r#"{"date_format":"dmy","hour_format":"12h"}"#,
            ("clock-formats.json", 2) => r#"{"hour_format":"12h","show_date":false}"#,
            ("clock-formats.json", 3) => r#"{"show_date":false}"#,
            ("clock-formats.json", 5) => r#"{"show_date":false,"show_seconds":false}"#,
            ("clock-zones.json", 0) => r#"{"timezone":"board"}"#,
            ("clock-zones.json", 1) => r#"{"timezone":"UTC"}"#,
            ("clock-zones.json", 2) => r#"{"timezone":"America/New_York"}"#,
            ("clock-zones.json", 3) => r#"{"timezone":"Asia/Kolkata"}"#,
            ("clock-zones.json", 4) => r#"{"timezone":"Australia/Lord_Howe"}"#,
            ("clock-zones.json", 5) => r#"{"timezone":"Mars/Olympus"}"#,
            other => {
                panic!("no expected text for the clock placement {other:?}: add it to this test")
            }
        };
        // The ABI 0.2 modules: keyed by scene file and index, in the canonical order of the members.
        let conf = |scene: &str, index: usize| match (scene, index) {
            ("conf-fonts.json", 0) => "{\"font\":3,\"text\":\"Grüße かな 東京\"}",
            ("conf-fonts.json", 1) => "{\"font\":3,\"text\":\"[\\t] [\u{301}] [\u{1f600}]\"}",
            ("conf-fonts.json", 2) => "{\"font\":4,\"text\":\"Abc 123 → ╔═╗\"}",
            ("conf-fonts.json", 3) => "{\"font\":2,\"text\":\"Grüße かな 東京\"}",
            ("conf-scroll.json", 0) => {
                "{\"content\":[160,18],\"scroll\":[-30,0],\"text\":\"Grüße, 東京 12:34\"}"
            }
            ("conf-scroll.json", 1) => {
                "{\"content\":[60,64],\"scroll\":[0,-7],\"text\":\"上り 7\"}"
            }
            ("conf-scroll.json", 2) => {
                "{\"scroll\":[20,10],\"scroll_at_60\":[-20,-10],\"text\":\"↘ ↖\"}"
            }
            ("conf-fade.json", 1) => {
                "{\"fade\":[[0,45]],\"fade_at_60\":[[255,30]],\"text\":\"out 45, in 30\"}"
            }
            ("conf-fade.json", 2) => "{\"fade\":[[0,0],[255,90]],\"text\":\"in 90 at 128\"}",
            ("conf-fade.json", 3) => {
                "{\"content\":[160,18],\"fade\":[[0,90]],\"scroll\":[-30,0],\"text\":\"Grüße, 東京 12:34\"}"
            }
            // The ABI 0.3 modules (spec 374).
            ("conf-store-full.json", 0) => {
                r#"{"ops":[{"cap":32,"key":"kept","op":"get"},{"byte":97,"key":"a","len":1024,"op":"set"},{"byte":98,"key":"b","len":1024,"op":"set"},{"byte":99,"key":"c","len":1024,"op":"set"},{"byte":100,"key":"d","len":998,"op":"set"},{"byte":101,"key":"e","len":0,"op":"set"},{"byte":100,"key":"d","len":999,"op":"set"},{"cap":0,"key":"d","op":"get"},{"byte":68,"key":"d","len":998,"op":"set"},{"key":"a","op":"delete"},{"key":"a","op":"delete"},{"cap":32,"key":"a","op":"get"},{"byte":101,"key":"e","len":1024,"op":"set"}]}"#
            }
            ("conf-store-full.json", 1) => {
                r#"{"ops":[{"cap":32,"key":"kept","op":"get"},{"count":64,"op":"fill"},{"byte":107,"key":"k64","len":0,"op":"set"},{"byte":107,"key":"k00","len":8,"op":"set"},{"key":"k00","op":"delete"},{"byte":107,"key":"k64","len":0,"op":"set"}]}"#
            }
            ("conf-store-oversize.json", 0) => {
                r#"{"ops":[{"byte":118,"key":"v","len":1024,"op":"set"},{"byte":118,"key":"v","len":1025,"op":"set"},{"cap":0,"key":"v","op":"get"},{"byte":119,"key":"w","len":1025,"op":"set"},{"cap":32,"key":"w","op":"get"},{"key":"abcdefghijklmnopqrstuvwxyz012345","op":"set","text":"x"},{"key":"abcdefghijklmnopqrstuvwxyz0123456","op":"set","text":"x"},{"key":"a b","op":"set","text":"x"},{"key":"é","op":"set","text":"x"},{"byte":120,"key":"a b","len":1025,"op":"set"},{"cap":32,"key":"abcdefghijklmnopqrstuvwxyz0123456","op":"get"},{"key":"t","op":"set","text":"panelator"},{"cap":4,"key":"t","op":"get"},{"cap":32,"key":"t","op":"get"},{"key":"","op":"set","text":"x"}]}"#
            }
            ("conf-log-flood.json", 0) => r#"{"burst":4}"#,
            ("conf-log-flood.json", 1) => r#"{"probe":true}"#,
            other => panic!("no expected text for the placement {other:?}: add it to this test"),
        };
        let expected = |scene: &str, index: usize, module: &str| match module {
            "conf-text" | "conf-motion" | "conf-store" | "conf-log" => conf(scene, index),
            "spike-clock" | "spike-image" => "{}",
            "spike-scroll" => r#"{"text":"panelator 60 Hz"}"#,
            "clock" => clock(scene, index),
            "image" => image_scene_config(scene, index),
            other => panic!("no expected text for the scene module {other}: add it to this test"),
        };
        let mut seen = 0;
        let mut entries: Vec<_> = std::fs::read_dir(dir).expect("the scenes").collect();
        entries.sort_by_key(|e| e.as_ref().map(std::fs::DirEntry::path).ok());
        for entry in entries {
            let path = entry.expect("an entry").path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let scene: Value =
                serde_json::from_str(&std::fs::read_to_string(&path).expect("read")).expect("json");
            let file = path.file_name().and_then(|f| f.to_str()).expect("a name");
            let placements = scene["placements"].as_array().expect("placements");
            for (index, placement) in placements.iter().enumerate() {
                let module = placement["module"].as_str().expect("module");
                assert_eq!(
                    canon(&placement["config"]),
                    expected(file, index, module),
                    "{}",
                    path.display()
                );
                seen += 1;
            }
        }
        assert!(seen >= 37, "read {seen} placements");
    }

    /// RFC 8785 section 3.2.3: sorting by UTF-16 code units.
    #[test]
    fn rfc8785_sorting() {
        let input: Value = serde_json::from_str(
            r#"{"\u20ac": "Euro Sign", "\r": "Carriage Return", "\ufb33": "Hebrew Letter Dalet With Dagesh", "1": "One", "\ud83d\ude00": "Emoji: Grinning Face", "\u0080": "Control", "\u00f6": "Latin Small Letter O With Diaeresis"}"#,
        )
        .expect("json");
        assert_eq!(
            canon(&input),
            "{\"\\r\":\"Carriage Return\",\"1\":\"One\",\"\u{80}\":\"Control\",\"\u{f6}\":\"Latin Small Letter O With Diaeresis\",\"\u{20ac}\":\"Euro Sign\",\"\u{1f600}\":\"Emoji: Grinning Face\",\"\u{fb33}\":\"Hebrew Letter Dalet With Dagesh\"}"
        );
    }

    /// RFC 8785 section 3.2.2 and 3.2.3's example: whitespace, literals, numbers and strings.
    #[test]
    fn rfc8785_example() {
        let input: Value = serde_json::from_str(
            r#"{"numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001], "string": "\u20ac$\u000F\u000aA'\u0042\u0022\u005c\\\"\/", "literals": [null, true, false]}"#,
        )
        .expect("json");
        assert_eq!(
            canon(&input),
            r#"{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}"#
        );
    }

    /// RFC 8785 Appendix B: the IEEE 754 doubles and their ECMAScript text.
    #[test]
    fn rfc8785_appendix_b() {
        let cases: [(u64, &str); 21] = [
            (0x0000_0000_0000_0000, "0"),
            (0x8000_0000_0000_0000, "0"),
            (0x0000_0000_0000_0001, "5e-324"),
            (0x8000_0000_0000_0001, "-5e-324"),
            (0x7fef_ffff_ffff_ffff, "1.7976931348623157e+308"),
            (0xffef_ffff_ffff_ffff, "-1.7976931348623157e+308"),
            (0x4340_0000_0000_0000, "9007199254740992"),
            (0xc340_0000_0000_0000, "-9007199254740992"),
            (0x4430_0000_0000_0000, "295147905179352830000"),
            (0x44b5_2d02_c7e1_4af5, "9.999999999999997e+22"),
            (0x44b5_2d02_c7e1_4af6, "1e+23"),
            (0x44b5_2d02_c7e1_4af7, "1.0000000000000001e+23"),
            (0x444b_1ae4_d6e2_ef4e, "999999999999999700000"),
            (0x444b_1ae4_d6e2_ef4f, "999999999999999900000"),
            (0x444b_1ae4_d6e2_ef50, "1e+21"),
            (0x3eb0_c6f7_a0b5_ed8c, "9.999999999999997e-7"),
            (0x3eb0_c6f7_a0b5_ed8d, "0.000001"),
            (0x41b3_de43_5555_5553, "333333333.3333332"),
            (0x41b3_de43_5555_5554, "333333333.33333325"),
            (0x41b3_de43_5555_5555, "333333333.3333333"),
            (0x41b3_de43_5555_5556, "333333333.3333334"),
        ];
        for (bits, text) in cases {
            let x = f64::from_bits(bits);
            let config = json!({ "n": x });
            assert_eq!(canon(&config), format!("{{\"n\":{text}}}"), "{bits:#018x}");
        }
        let more: [(u64, &str); 4] = [
            (0x41b3_de43_5555_5557, "333333333.33333343"),
            (0xbecb_f647_612f_3696, "-0.0000033333333333333333"),
            (0x4314_3ff3_c1cb_0959, "1424953923781206.2"),
            (0x3ff0_0000_0000_0000, "1"),
        ];
        for (bits, text) in more {
            let config = json!({ "n": f64::from_bits(bits) });
            assert_eq!(canon(&config), format!("{{\"n\":{text}}}"), "{bits:#018x}");
        }
    }
}
