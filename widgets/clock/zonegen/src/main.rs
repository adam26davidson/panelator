//! Generates the clock's zone table, `widgets/clock/src/zones.rs` (spec 216 AC-5, AC-6).
//!
//! `cargo run -p clock-zonegen [zoneinfo directory]` (default `/usr/share/zoneinfo`). The directory
//! holds `zone1970.tab`, `tzdata.zi` (whose first line names the release) and the zones' `TZif`
//! files. The table holds `UTC` and every zone of `zone1970.tab` whose footer rule gives, at every
//! full hour UTC from 2027-01-01 to 2036-12-31, the offset its `TZif` data gives; the comparison
//! evaluates the rule with the clock crate's own `zone::offset_at`. The zones left out are printed
//! and named in the file's header. Two runs on the same directory write the same bytes.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clock::zone::{Dst, Rule, Transition, offset_at};

/// 2027-01-01T00:00:00Z.
const FROM: i64 = 1_798_761_600;
/// 2037-01-01T00:00:00Z: the comparison covers every full hour before it.
const UNTIL: i64 = 2_114_380_800;

fn main() -> ExitCode {
    let dir = std::env::args_os()
        .nth(1)
        .map_or_else(|| PathBuf::from("/usr/share/zoneinfo"), PathBuf::from);
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/zones.rs");
    match generate(&dir) {
        Ok((text, left_out)) => {
            if let Err(e) = std::fs::write(&out, text) {
                eprintln!("clock-zonegen: {}: {e}", out.display());
                return ExitCode::from(1);
            }
            println!("wrote {}", out.display());
            println!("zones left out: {}", left_out.join(", "));
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("clock-zonegen: {e}");
            ExitCode::from(1)
        }
    }
}

fn read(path: &Path) -> Result<Vec<u8>, String> {
    std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))
}

/// The table's source text and the names of the zones left out.
fn generate(dir: &Path) -> Result<(String, Vec<String>), String> {
    let zi = String::from_utf8_lossy(&read(&dir.join("tzdata.zi"))?).into_owned();
    let release = zi
        .lines()
        .next()
        .and_then(|l| l.strip_prefix("# version "))
        .ok_or("tzdata.zi: no `# version` first line")?
        .trim()
        .to_owned();
    let tab = String::from_utf8_lossy(&read(&dir.join("zone1970.tab"))?).into_owned();
    let mut names: Vec<String> = vec!["UTC".to_owned()];
    for line in tab.lines() {
        if line.starts_with('#') || line.trim().is_empty() {
            continue;
        }
        let name = line
            .split('\t')
            .nth(2)
            .ok_or_else(|| format!("zone1970.tab: no zone name in {line:?}"))?;
        names.push(name.to_owned());
    }
    names.sort();
    names.dedup();
    let mut kept: Vec<(String, Rule)> = Vec::new();
    let mut left_out = Vec::new();
    for name in names {
        let tzif = Tzif::parse(&read(&dir.join(&name))?).map_err(|e| format!("{name}: {e}"))?;
        match parse_rule(&tzif.footer) {
            Some(rule) if agrees(&tzif, &rule) => kept.push((name, rule)),
            _ => left_out.push(name),
        }
    }
    Ok((render(&release, &kept, &left_out), left_out))
}

/// Whether the rule gives the `TZif` data's offset at every full hour of the compared range.
fn agrees(tzif: &Tzif, rule: &Rule) -> bool {
    (FROM..UNTIL)
        .step_by(3600)
        .all(|t| offset_at(rule, t) == tzif.offset_at(t, rule))
}

/// The 64-bit data of a `TZif` file (version 2 or later) and its footer.
struct Tzif {
    transitions: Vec<i64>,
    /// The index into `offsets` of the type each transition starts.
    types: Vec<usize>,
    offsets: Vec<i32>,
    footer: String,
}

fn be32(b: &[u8], at: usize) -> Result<u32, String> {
    b.get(at..at + 4)
        .map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| "truncated".to_owned())
}

fn be64(b: &[u8], at: usize) -> Result<i64, String> {
    b.get(at..at + 8)
        .map(|s| i64::from_be_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]))
        .ok_or_else(|| "truncated".to_owned())
}

/// The six counts of a `TZif` header at `at`: isutcnt, isstdcnt, leapcnt, timecnt, typecnt, charcnt.
fn counts(b: &[u8], at: usize) -> Result<[usize; 6], String> {
    if b.get(at..at + 4) != Some(b"TZif") {
        return Err("not a TZif file".to_owned());
    }
    let mut c = [0; 6];
    for (i, v) in c.iter_mut().enumerate() {
        *v = usize::try_from(be32(b, at + 20 + 4 * i)?).map_err(|e| e.to_string())?;
    }
    Ok(c)
}

impl Tzif {
    fn parse(b: &[u8]) -> Result<Tzif, String> {
        let [isut, isstd, leap, time, typ, chars] = counts(b, 0)?;
        if b.get(4).copied().unwrap_or(0) < b'2' {
            return Err("TZif version 1 has no footer".to_owned());
        }
        let v2 = 44 + time * 5 + typ * 6 + chars + leap * 8 + isstd + isut;
        let [isut, isstd, leap, time, typ, chars] = counts(b, v2)?;
        let mut at = v2 + 44;
        let mut transitions = Vec::with_capacity(time);
        for i in 0..time {
            transitions.push(be64(b, at + 8 * i)?);
        }
        at += 8 * time;
        let types = b
            .get(at..at + time)
            .ok_or("truncated")?
            .iter()
            .map(|&t| usize::from(t))
            .collect::<Vec<_>>();
        at += time;
        let mut offsets = Vec::with_capacity(typ);
        for i in 0..typ {
            offsets.push(be32(b, at + 6 * i)?.cast_signed());
        }
        if types.iter().any(|&t| t >= typ) {
            return Err("transition to an unknown type".to_owned());
        }
        at += typ * 6 + chars + leap * 12 + isstd + isut;
        let rest = b.get(at..).ok_or("truncated")?;
        let footer = rest
            .strip_prefix(b"\n")
            .and_then(|r| r.iter().position(|&c| c == b'\n').map(|n| &r[..n]))
            .ok_or("no footer")?;
        Ok(Tzif {
            transitions,
            types,
            offsets,
            footer: String::from_utf8_lossy(footer).into_owned(),
        })
    }

    /// The offset the `TZif` data gives at `t`: the transition table where it covers `t`, the
    /// footer's rule after the last transition.
    fn offset_at(&self, t: i64, footer: &Rule) -> i32 {
        match self.transitions.last() {
            Some(&last) if t < last => {
                let i = self.transitions.partition_point(|&x| x <= t);
                if i == 0 {
                    self.offsets.first().copied().unwrap_or(0)
                } else {
                    self.offsets[self.types[i - 1]]
                }
            }
            _ => offset_at(footer, t),
        }
    }
}

/// Parses a POSIX TZ string of the forms `TZif` footers use: `std offset [dst [offset] ,start[/time],end[/time]]`
/// with `Mm.w.d` dates. Other date forms (`Jn`, `n`) give `None`.
fn parse_rule(s: &str) -> Option<Rule> {
    let mut p = Parser {
        s: s.as_bytes(),
        i: 0,
    };
    p.name()?;
    let std = -p.offset(24)?;
    if p.done() {
        return Some(Rule { std, dst: None });
    }
    p.name()?;
    let offset = if p.peek() == Some(b',') {
        std + 3600
    } else {
        -p.offset(24)?
    };
    p.expect(b',')?;
    let start = p.transition()?;
    p.expect(b',')?;
    let end = p.transition()?;
    if !p.done() {
        return None;
    }
    Some(Rule {
        std,
        dst: Some(Dst { offset, start, end }),
    })
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.s.get(self.i).copied()
    }

    fn done(&self) -> bool {
        self.i == self.s.len()
    }

    fn expect(&mut self, c: u8) -> Option<()> {
        (self.peek() == Some(c)).then(|| self.i += 1)
    }

    fn name(&mut self) -> Option<()> {
        if self.peek() == Some(b'<') {
            let end = self.s[self.i..].iter().position(|&c| c == b'>')?;
            self.i += end + 1;
            return Some(());
        }
        let start = self.i;
        while self.peek().is_some_and(|c| c.is_ascii_alphabetic()) {
            self.i += 1;
        }
        (self.i - start >= 3).then_some(())
    }

    fn number(&mut self) -> Option<i32> {
        let start = self.i;
        let mut v: i32 = 0;
        while let Some(c) = self.peek().filter(u8::is_ascii_digit) {
            v = v.checked_mul(10)?.checked_add(i32::from(c - b'0'))?;
            self.i += 1;
        }
        (self.i > start).then_some(v)
    }

    /// `[+-]hh[:mm[:ss]]` in seconds, hours at most `max_hours`.
    fn offset(&mut self, max_hours: i32) -> Option<i32> {
        let sign = match self.peek() {
            Some(b'-') => {
                self.i += 1;
                -1
            }
            Some(b'+') => {
                self.i += 1;
                1
            }
            _ => 1,
        };
        let h = self.number()?;
        if h > max_hours {
            return None;
        }
        let mut v = h * 3600;
        if self.peek() == Some(b':') {
            self.i += 1;
            v += self.number()? * 60;
            if self.peek() == Some(b':') {
                self.i += 1;
                v += self.number()?;
            }
        }
        Some(sign * v)
    }

    fn transition(&mut self) -> Option<Transition> {
        self.expect(b'M')?;
        let month = self.number()?;
        self.expect(b'.')?;
        let week = self.number()?;
        self.expect(b'.')?;
        let weekday = self.number()?;
        let time = if self.peek() == Some(b'/') {
            self.i += 1;
            self.offset(167)?
        } else {
            7200
        };
        if !(1..=12).contains(&month) || !(1..=5).contains(&week) || !(0..=6).contains(&weekday) {
            return None;
        }
        Some(Transition {
            month: u8::try_from(month).ok()?,
            week: u8::try_from(week).ok()?,
            weekday: u8::try_from(weekday).ok()?,
            time,
        })
    }
}

/// An integer literal with `_` every three digits, as clippy's `unreadable_literal` asks.
fn lit(v: i32) -> String {
    let digits = v.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) && digits.len() > 4 {
            out.push('_');
        }
        out.push(c);
    }
    if v < 0 { format!("-{out}") } else { out }
}

fn render_transition(t: Transition) -> String {
    format!(
        "Transition {{ month: {}, week: {}, weekday: {}, time: {} }}",
        t.month,
        t.week,
        t.weekday,
        lit(t.time)
    )
}

fn render_rule(r: &Rule) -> String {
    match r.dst {
        None => format!("Rule {{ std: {}, dst: None }}", lit(r.std)),
        Some(d) => format!(
            "Rule {{ std: {}, dst: Some(Dst {{ offset: {}, start: {}, end: {} }}) }}",
            lit(r.std),
            lit(d.offset),
            render_transition(d.start),
            render_transition(d.end)
        ),
    }
}

fn render(release: &str, kept: &[(String, Rule)], left_out: &[String]) -> String {
    // Each distinct rule once, numbered in order of first use.
    let mut ids: BTreeMap<String, usize> = BTreeMap::new();
    let mut rules: Vec<String> = Vec::new();
    let mut zones = Vec::new();
    for (name, rule) in kept {
        let text = render_rule(rule);
        let id = *ids.entry(text.clone()).or_insert_with(|| {
            rules.push(text);
            rules.len() - 1
        });
        zones.push((name, id));
    }
    let mut s = String::new();
    s.push_str("//! The clock's zone table (spec 216 AC-5). Generated: do not edit.\n//!\n");
    let _ = writeln!(s, "//! tz database release: {release}.");
    s.push_str("//! Regenerate with `cargo run -p clock-zonegen [zoneinfo directory]` (default\n");
    s.push_str("//! `/usr/share/zoneinfo`).\n//!\n");
    let _ = writeln!(
        s,
        "//! {} zones, {} distinct rules. Zones of `zone1970.tab` left out, whose rule is not the\n\
         //! one their `TZif` data gives from 2027 to 2036 ({}):",
        kept.len(),
        rules.len(),
        left_out.len()
    );
    for name in left_out {
        let _ = writeln!(s, "//! - `{name}`");
    }
    s.push_str("\nuse crate::zone::{Dst, Rule, Transition};\n\n");
    for (i, r) in rules.iter().enumerate() {
        let _ = writeln!(s, "static R{i}: Rule = {r};");
    }
    s.push_str("\n/// The zones, by name in ascending byte order, with their rules.\n");
    let _ = writeln!(s, "pub static ZONES: [(&str, &Rule); {}] = [", zones.len());
    for (name, id) in &zones {
        let _ = writeln!(s, "    (\"{name}\", &R{id}),");
    }
    s.push_str("];\n\n");
    s.push_str(
        "/// The index in [`ZONES`] of the zone `name`, when the table has it.\n\
         #[must_use]\n\
         pub fn index(name: &str) -> Option<usize> {\n    \
         ZONES\n        \
         .binary_search_by(|(n, _)| n.as_bytes().cmp(name.as_bytes()))\n        \
         .ok()\n\
         }\n\n\
         /// The rule of the zone `name`, when the table has it.\n\
         #[must_use]\n\
         pub fn find(name: &str) -> Option<&'static Rule> {\n    \
         index(name).map(|i| ZONES[i].1)\n\
         }\n",
    );
    s
}

#[cfg(test)]
mod tests {
    use super::{lit, parse_rule};
    use clock::zone::{Dst, Rule, Transition};

    #[test]
    fn parses_footers() {
        assert_eq!(parse_rule("UTC0"), Some(Rule { std: 0, dst: None }));
        assert_eq!(
            parse_rule("IST-5:30"),
            Some(Rule {
                std: 19_800,
                dst: None
            })
        );
        assert_eq!(
            parse_rule("<-03>3"),
            Some(Rule {
                std: -10_800,
                dst: None
            })
        );
        assert_eq!(
            parse_rule("CET-1CEST,M3.5.0,M10.5.0/3"),
            Some(Rule {
                std: 3600,
                dst: Some(Dst {
                    offset: 7200,
                    start: Transition {
                        month: 3,
                        week: 5,
                        weekday: 0,
                        time: 7200
                    },
                    end: Transition {
                        month: 10,
                        week: 5,
                        weekday: 0,
                        time: 10_800
                    },
                }),
            })
        );
        assert_eq!(
            parse_rule("<+1030>-10:30<+11>-11,M10.1.0,M4.1.0").map(|r| r.dst.map(|d| d.offset)),
            Some(Some(39_600))
        );
        assert_eq!(
            parse_rule("<-02>2<-01>,M3.5.0/-1,M10.5.0/0").map(|r| r.dst.map(|d| d.start.time)),
            Some(Some(-3600))
        );
        assert_eq!(parse_rule("XXX3EDT4,0/0,J365/25"), None);
    }

    #[test]
    fn literals() {
        assert_eq!(lit(3600), "3600");
        assert_eq!(lit(-18_000), "-18_000");
        assert_eq!(lit(37_800), "37_800");
        assert_eq!(lit(0), "0");
    }
}
