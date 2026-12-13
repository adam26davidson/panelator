//! The `time` message the stub sends to a board (spec 247 AC-11): test equipment. The stub keeps no tz database and
//! sends the zone and rule it was given.

use std::time::{Instant, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use panelator_wire::{BackendMessage, Time, encode};

use crate::cli::ServeArgs;

/// What `--time` asks for.
#[derive(Debug, Clone)]
pub struct TimeConfig {
    /// The time at `started`, when given; else the host's clock is read at each frame.
    start_ms: Option<u64>,
    /// The timezone name sent.
    zone: String,
    /// The rule sent.
    rule: String,
    /// When the stub started.
    started: Instant,
}

/// One encoded `time` message and what it says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimeFrame {
    /// The bytes.
    pub bytes: Bytes,
    /// Its `unix_ms`.
    pub unix_ms: u64,
    /// Its `timezone`.
    pub timezone: String,
    /// Its `rule`.
    pub rule: String,
}

fn join(problems: &[panelator_wire::Problem]) -> String {
    problems
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join("; ")
}

impl TimeConfig {
    /// Reads the options. `Ok(None)` without `--time` and without its siblings.
    ///
    /// # Errors
    /// The problem, when a sibling is given without `--time` or the zone or rule is refused by the wire crate.
    pub fn from_args(args: &ServeArgs) -> Result<Option<Self>, String> {
        if !args.time {
            let given = [
                ("--time-start-ms", args.time_start_ms.is_some()),
                ("--time-zone", args.time_zone.is_some()),
                ("--time-rule", args.time_rule.is_some()),
            ];
            return match given.into_iter().find(|(_, on)| *on) {
                Some((name, _)) => Err(format!("{name} needs --time")),
                None => Ok(None),
            };
        }
        let zone = args.time_zone.clone().unwrap_or_else(|| "UTC".to_owned());
        let rule = args.time_rule.clone().unwrap_or_else(|| "UTC0".to_owned());
        Self::new(args.time_start_ms, zone, rule).map(Some)
    }

    /// A configuration sending `zone` and `rule`, with `start_ms` at the stub's start or the host's clock.
    ///
    /// # Errors
    /// The problem, when the wire crate refuses the zone or the rule.
    pub fn new(start_ms: Option<u64>, zone: String, rule: String) -> Result<Self, String> {
        let probe = Time {
            unix_ms: 0,
            timezone: zone.clone(),
            rule: rule.clone(),
        };
        probe.validate().map_err(|p| {
            format!(
                "--time-zone {zone:?} or --time-rule {rule:?} is refused: {}",
                join(&p)
            )
        })?;
        Ok(Self {
            start_ms,
            zone,
            rule,
            started: Instant::now(),
        })
    }

    /// The message for now: the start time plus the time since the stub started, or the host's clock.
    #[must_use]
    pub fn frame(&self) -> TimeFrame {
        let unix_ms = match self.start_ms {
            Some(start) => {
                let since = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
                start.saturating_add(since).min(9_007_199_254_740_991)
            }
            None => SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0)),
        };
        let bytes = Bytes::from(encode(&BackendMessage::Time(Time {
            unix_ms,
            timezone: self.zone.clone(),
            rule: self.rule.clone(),
        })));
        TimeFrame {
            bytes,
            unix_ms,
            timezone: self.zone.clone(),
            rule: self.rule.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::{Cli, Command};
    use clap::Parser;

    fn args(extra: &[&str]) -> ServeArgs {
        let mut a = vec![
            "panelator-relay-stub",
            "serve",
            "--tls-cert",
            "c",
            "--tls-key",
            "k",
        ];
        a.extend_from_slice(extra);
        match Cli::try_parse_from(a).unwrap().command {
            Command::Serve(s) => s,
            Command::GenCert(_) => panic!("serve"),
        }
    }

    #[test]
    fn no_option_no_time() {
        assert!(TimeConfig::from_args(&args(&[])).unwrap().is_none());
    }

    #[test]
    fn the_defaults_are_utc() {
        let cfg = TimeConfig::from_args(&args(&["--time"])).unwrap().unwrap();
        let f = cfg.frame();
        assert_eq!((f.timezone.as_str(), f.rule.as_str()), ("UTC", "UTC0"));
        let BackendMessage::Time(t) = panelator_wire::decode_backend_message(&f.bytes).unwrap()
        else {
            panic!("time")
        };
        assert_eq!(t.unix_ms, f.unix_ms);
        assert!(f.unix_ms > 1_700_000_000_000);
    }

    #[test]
    fn the_start_time_runs_on() {
        let cfg = TimeConfig::from_args(&args(&["--time", "--time-start-ms", "1000"]))
            .unwrap()
            .unwrap();
        let first = cfg.frame().unix_ms;
        std::thread::sleep(std::time::Duration::from_millis(30));
        let second = cfg.frame().unix_ms;
        assert!((1000..1030).contains(&first), "{first}");
        assert!(second >= first + 30, "{first} {second}");
    }

    #[test]
    fn refused_values_and_siblings_without_time_are_named() {
        for extra in [
            &["--time", "--time-zone", "has space"][..],
            &["--time", "--time-rule", "has space"][..],
            &["--time", "--time-zone", ""][..],
        ] {
            let e = TimeConfig::from_args(&args(extra)).unwrap_err();
            assert!(e.contains("--time-zone"), "{e}");
        }
        for (extra, name) in [
            (&["--time-start-ms", "1"][..], "--time-start-ms"),
            (&["--time-zone", "UTC"][..], "--time-zone"),
            (&["--time-rule", "UTC0"][..], "--time-rule"),
        ] {
            let e = TimeConfig::from_args(&args(extra)).unwrap_err();
            assert!(e.contains(name) && e.contains("--time"), "{e}");
        }
    }
}
