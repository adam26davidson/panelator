//! The stub's `time` message (spec 247 AC-11): test equipment for the rig. With `--time` the stub sends each board one
//! `time` after the frames it sends after the hello. It keeps no tz database and sends the zone and rule it was given.

use std::time::{Instant, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use panelator_wire::{BackendMessage, MAX_UNIX_MS, Time, encode};

use crate::cli::ServeArgs;

/// What the stub sends as `time`.
#[derive(Debug, Clone)]
pub struct TimeConfig {
    /// The `unix_ms` at the stub's start; the host's clock when absent.
    pub start_ms: Option<u64>,
    /// The zone name sent.
    pub timezone: String,
    /// The POSIX TZ rule sent.
    pub rule: String,
    started: Instant,
}

/// One `time` frame and what it holds.
#[derive(Debug, Clone)]
pub struct TimeFrame {
    /// The encoded message.
    pub bytes: Bytes,
    /// Its `unix_ms`.
    pub unix_ms: u64,
}

impl TimeConfig {
    /// A configuration whose clock starts now.
    #[must_use]
    pub fn new(start_ms: Option<u64>, timezone: String, rule: String) -> Self {
        Self {
            start_ms,
            timezone,
            rule,
            started: Instant::now(),
        }
    }

    /// Reads the options. `Ok(None)` without `--time` and without its siblings.
    ///
    /// # Errors
    /// The problem, when a sibling is given without `--time` or a value is refused by the wire crate.
    pub fn from_args(args: &ServeArgs) -> Result<Option<Self>, String> {
        let siblings = [
            ("--time-start-ms", args.time_start_ms.is_some()),
            ("--time-zone", args.time_zone.is_some()),
            ("--time-rule", args.time_rule.is_some()),
        ];
        if !args.time {
            return match siblings.iter().find(|(_, given)| *given) {
                Some((name, _)) => Err(format!("{name} needs --time")),
                None => Ok(None),
            };
        }
        let config = Self::new(
            args.time_start_ms,
            args.time_zone.clone().unwrap_or_else(|| "UTC".to_string()),
            args.time_rule.clone().unwrap_or_else(|| "UTC0".to_string()),
        );
        let probe = Time {
            unix_ms: config.start_ms.unwrap_or(0),
            timezone: config.timezone.clone(),
            rule: config.rule.clone(),
        };
        if config.start_ms.is_some_and(|ms| ms > MAX_UNIX_MS) {
            return Err(format!("--time-start-ms is above {MAX_UNIX_MS}"));
        }
        if let Err(problems) = probe.validate() {
            let text: Vec<String> = problems.iter().map(ToString::to_string).collect();
            return Err(format!("--time-zone or --time-rule: {}", text.join("; ")));
        }
        Ok(Some(config))
    }

    /// The frame to send now: the start time plus the stub's monotonic time since it started, or the host's clock.
    #[must_use]
    pub fn frame(&self) -> TimeFrame {
        let unix_ms = match self.start_ms {
            Some(start) => {
                start.saturating_add(u64::try_from(self.started.elapsed().as_millis()).unwrap_or(0))
            }
            None => SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0)),
        }
        .min(MAX_UNIX_MS);
        let bytes = Bytes::from(encode(&BackendMessage::Time(Time {
            unix_ms,
            timezone: self.timezone.clone(),
            rule: self.rule.clone(),
        })));
        TimeFrame { bytes, unix_ms }
    }
}

#[cfg(test)]
mod tests {
    use clap::Parser;

    use super::*;
    use crate::cli::{Cli, Command};

    fn read(extra: &[&str]) -> Result<Option<TimeConfig>, String> {
        let mut args = vec!["stub", "serve", "--tls-cert", "c", "--tls-key", "k"];
        args.extend_from_slice(extra);
        match Cli::try_parse_from(args)
            .map_err(|e| e.to_string())?
            .command
        {
            Command::Serve(s) => TimeConfig::from_args(&s),
            Command::GenCert(_) => unreachable!(),
        }
    }

    #[test]
    fn no_option_no_time_and_the_defaults_are_utc() {
        assert!(read(&[]).unwrap().is_none());
        let c = read(&["--time"]).unwrap().unwrap();
        assert_eq!((c.timezone.as_str(), c.rule.as_str()), ("UTC", "UTC0"));
        assert!(c.start_ms.is_none());
    }

    #[test]
    fn each_refused_option_names_the_problem() {
        for (args, want) in [
            (vec!["--time-zone", "UTC"], "--time-zone needs --time"),
            (vec!["--time-rule", "UTC0"], "--time-rule needs --time"),
            (vec!["--time-start-ms", "5"], "--time-start-ms needs --time"),
            (vec!["--time", "--time-zone", "Not Valid"], "--time-zone"),
            (vec!["--time", "--time-zone", ""], "--time-zone"),
            (vec!["--time", "--time-rule", "a b"], "--time-rule"),
            (
                vec!["--time", "--time-rule", &"A".repeat(65)],
                "--time-rule",
            ),
            (
                vec!["--time", "--time-start-ms", "9007199254740992"],
                "--time-start-ms",
            ),
        ] {
            let e = read(&args).unwrap_err();
            assert!(e.contains(want), "{args:?}: {e}");
        }
    }

    #[test]
    fn the_frame_is_a_time_message_that_runs_on_from_the_start() {
        let c = read(&[
            "--time",
            "--time-start-ms",
            "1000",
            "--time-zone",
            "Asia/Kolkata",
            "--time-rule",
            "IST-5:30",
        ])
        .unwrap()
        .unwrap();
        let first = c.frame();
        std::thread::sleep(std::time::Duration::from_millis(30));
        let second = c.frame();
        assert!(second.unix_ms >= first.unix_ms + 30);
        let BackendMessage::Time(t) =
            panelator_wire::decode_backend_message(&second.bytes).unwrap()
        else {
            panic!("not a time message")
        };
        assert_eq!(
            (t.unix_ms, t.timezone.as_str(), t.rule.as_str()),
            (second.unix_ms, "Asia/Kolkata", "IST-5:30")
        );
    }
}
