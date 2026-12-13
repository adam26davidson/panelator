//! The stub's `time` (spec 247 AC-11): after the frames it sends after a board's hello, one `time` message, for the rig
//! to show a board taking the time. Test equipment: the stub keeps no tz database and sends the zone and rule it was
//! given.

use std::time::{Instant, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use panelator_wire::{BackendMessage, MAX_UNIX_MS, Time, encode};

use crate::cli::ServeArgs;

/// The zone of `--time` without `--time-zone`.
pub const DEFAULT_ZONE: &str = "UTC";
/// The rule of `--time` without `--time-rule`.
pub const DEFAULT_RULE: &str = "UTC0";

/// What the stub sends as the time.
#[derive(Debug, Clone)]
pub struct TimeConfig {
    /// The time at `started`, or `None` for the host's clock at each send.
    pub start_ms: Option<u64>,
    /// The zone name.
    pub timezone: String,
    /// The zone's POSIX TZ rule.
    pub rule: String,
    /// When the stub started.
    pub started: Instant,
}

/// A `time` frame and the fields its event reports.
#[derive(Debug, Clone)]
pub struct TimeFrame {
    /// The time sent.
    pub unix_ms: u64,
    /// The encoded message.
    pub bytes: Bytes,
}

impl TimeConfig {
    /// Reads the options. `Ok(None)` without `--time` and without its siblings.
    ///
    /// # Errors
    /// The problem, when a sibling is given without `--time` or a value is refused by the wire crate.
    pub fn from_args(args: &ServeArgs) -> Result<Option<Self>, String> {
        let given: Vec<&str> = [
            ("--time-start-ms", args.time_start_ms.is_some()),
            ("--time-zone", args.time_zone.is_some()),
            ("--time-rule", args.time_rule.is_some()),
        ]
        .into_iter()
        .filter_map(|(name, on)| on.then_some(name))
        .collect();
        if !args.time {
            return match given.first() {
                Some(name) => Err(format!("{name} needs --time")),
                None => Ok(None),
            };
        }
        let config = Self {
            start_ms: args.time_start_ms,
            timezone: args
                .time_zone
                .clone()
                .unwrap_or_else(|| DEFAULT_ZONE.to_owned()),
            rule: args
                .time_rule
                .clone()
                .unwrap_or_else(|| DEFAULT_RULE.to_owned()),
            started: Instant::now(),
        };
        let probe = config.message(0);
        probe.validate().map_err(|problems| {
            let text = problems
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join("; ");
            format!(
                "--time-zone {:?} or --time-rule {:?} is refused: {text}",
                config.timezone, config.rule
            )
        })?;
        Ok(Some(config))
    }

    fn message(&self, unix_ms: u64) -> Time {
        Time {
            unix_ms,
            timezone: self.timezone.clone(),
            rule: self.rule.clone(),
        }
    }

    /// The time now: the start time plus the monotonic time since the stub started, or the host's clock.
    #[must_use]
    pub fn now_ms(&self) -> u64 {
        let ms = match self.start_ms {
            Some(start) => start.saturating_add(
                u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX),
            ),
            None => SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX)),
        };
        ms.min(MAX_UNIX_MS)
    }

    /// The frame, with the time read now.
    #[must_use]
    pub fn frame(&self) -> TimeFrame {
        let unix_ms = self.now_ms();
        TimeFrame {
            unix_ms,
            bytes: Bytes::from(encode(&BackendMessage::Time(self.message(unix_ms)))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::{Cli, Command};
    use clap::Parser;

    fn args(extra: &[&str]) -> ServeArgs {
        let mut a = vec!["x", "serve", "--tls-cert", "c", "--tls-key", "k"];
        a.extend_from_slice(extra);
        match Cli::try_parse_from(a).unwrap().command {
            Command::Serve(s) => s,
            Command::GenCert(_) => unreachable!(),
        }
    }

    #[test]
    fn nothing_given_is_no_time() {
        assert!(TimeConfig::from_args(&args(&[])).unwrap().is_none());
    }

    #[test]
    fn defaults_and_given_values() {
        let c = TimeConfig::from_args(&args(&["--time"])).unwrap().unwrap();
        assert_eq!((c.timezone.as_str(), c.rule.as_str()), ("UTC", "UTC0"));
        assert_eq!(c.start_ms, None);
        let c = TimeConfig::from_args(&args(&[
            "--time",
            "--time-start-ms",
            "5000",
            "--time-zone",
            "Asia/Kolkata",
            "--time-rule",
            "IST-5:30",
        ]))
        .unwrap()
        .unwrap();
        assert_eq!(c.start_ms, Some(5000));
        assert!(c.now_ms() >= 5000);
        let frame = c.frame();
        let BackendMessage::Time(t) = panelator_wire::decode_backend_message(&frame.bytes).unwrap()
        else {
            panic!()
        };
        assert_eq!(
            (t.timezone.as_str(), t.rule.as_str()),
            ("Asia/Kolkata", "IST-5:30")
        );
        assert_eq!(t.unix_ms, frame.unix_ms);
    }

    #[test]
    fn siblings_need_time_and_bad_values_are_named() {
        for extra in [
            &["--time-start-ms", "1"][..],
            &["--time-zone", "UTC"],
            &["--time-rule", "UTC0"],
        ] {
            let e = TimeConfig::from_args(&args(extra)).unwrap_err();
            assert!(e.contains("needs --time") && e.contains(extra[0]), "{e}");
        }
        for extra in [
            &["--time", "--time-zone", "Not A Zone"][..],
            &["--time", "--time-zone", ""],
            &["--time", "--time-rule", "has space"],
            &["--time", "--time-rule", ""],
        ] {
            let e = TimeConfig::from_args(&args(extra)).unwrap_err();
            assert!(
                e.contains("--time-zone") && e.contains("--time-rule"),
                "{e}"
            );
        }
        let long = "R".repeat(65);
        assert!(TimeConfig::from_args(&args(&["--time", "--time-rule", &long])).is_err());
    }

    #[test]
    fn the_host_clock_is_the_default() {
        let c = TimeConfig::from_args(&args(&["--time"])).unwrap().unwrap();
        let now = u64::try_from(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis(),
        )
        .unwrap();
        assert!(c.now_ms().abs_diff(now) < 5000);
    }
}
