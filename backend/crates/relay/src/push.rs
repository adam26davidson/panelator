//! The screen the stub pushes to a board that greets it (spec 224 AC-17): a screen config as JSON, read once at start,
//! validated, converted to the board's form and encoded as a config push by the wire crate.

use std::path::Path;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use panelator_wire::{
    ASSET_CHUNK_BYTES, AssetBegin, AssetChunk, AssetDrop, BackendMessage, BoardScreen, ConfigPush,
    HeldAsset, MAX_ASSET_BYTES, MAX_HELD_ASSETS, MAX_SCREEN_ASSETS, MAX_UNIX_MS, ScreenConfig,
    Time, base64url, encode, is_asset_name,
};
use std::sync::Arc;

use crate::cli::ServeArgs;

use crate::sha256::sha256_hex;

/// One encoded config push and its digest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Push {
    /// The bytes of the message.
    pub bytes: Bytes,
    /// Their SHA-256, 64 hex digits.
    pub sha256: String,
}

/// Reads and encodes a screen config file.
///
/// # Errors
/// The text of the problems: the file is unreadable, is not a screen config, or fails its validation.
pub fn load(path: &Path) -> Result<Push, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    from_json(&text).map_err(|e| format!("{}: {e}", path.display()))
}

/// Encodes the screen config in `text` as a config push.
///
/// # Errors
/// The text of the problems.
pub fn from_json(text: &str) -> Result<Push, String> {
    let screen: ScreenConfig =
        serde_json::from_str(text).map_err(|e| format!("not a screen config: {e}"))?;
    let board = BoardScreen::from_screen_config(&screen).map_err(|problems| {
        problems
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("; ")
    })?;
    let bytes = encode(&BackendMessage::ConfigPush(ConfigPush { screen: board }));
    let sha256 = sha256_hex(&bytes);
    Ok(Push {
        bytes: Bytes::from(bytes),
        sha256,
    })
}

// The stub's assets (spec 376 AC-17): test equipment for the rig. A board whose hello lists assets is sent an
// `asset_drop` of the `--drop-asset` names it lists, then each `--push-asset` it does not list.

/// One asset to push: its begin and its bytes.
#[derive(Debug, Clone)]
pub struct PushedAsset {
    /// The begin message's content.
    pub begin: AssetBegin,
    /// The frames' bytes.
    pub data: Arc<Vec<u8>>,
}

/// The assets the stub sends and the names it drops.
#[derive(Debug, Clone, Default)]
pub struct AssetConfig {
    /// `--push-asset`, in the order given.
    pub push: Vec<PushedAsset>,
    /// `--drop-asset`, in the order given.
    pub drop: Vec<String>,
}

impl AssetConfig {
    /// Builds a configuration from raw bytes already checked by the caller or by [`Self::new`].
    ///
    /// # Errors
    /// The problem, naming the option, when a name or size is outside spec 376 AC-2, a length is not the product, or
    /// a name is given twice.
    pub fn new(
        push: Vec<(String, u32, u32, u32, Vec<u8>)>,
        drop: Vec<String>,
    ) -> Result<Self, String> {
        if push.len() > MAX_SCREEN_ASSETS {
            return Err(format!(
                "--push-asset is given more than {MAX_SCREEN_ASSETS} times"
            ));
        }
        if drop.len() > MAX_HELD_ASSETS {
            return Err(format!(
                "--drop-asset is given more than {MAX_HELD_ASSETS} times"
            ));
        }
        let mut pushed = Vec::new();
        for (i, (name, width, height, frames, data)) in push.into_iter().enumerate() {
            let option = "--push-asset";
            if !is_asset_name(&name) {
                return Err(format!(
                    "{option}: the name {name:?} does not match ^[a-z0-9][a-z0-9-]{{0,63}}$"
                ));
            }
            if !(1..=4096).contains(&width) || !(1..=4096).contains(&height) {
                return Err(format!(
                    "{option} {name}: the width and height must be 1 to 4096"
                ));
            }
            if !(1..=512).contains(&frames) {
                return Err(format!("{option} {name}: the frames must be 1 to 512"));
            }
            let product = u64::from(width) * u64::from(height) * 3 * u64::from(frames);
            if product > MAX_ASSET_BYTES as u64 {
                return Err(format!(
                    "{option} {name}: {product} bytes is above {MAX_ASSET_BYTES}"
                ));
            }
            if data.len() as u64 != product {
                return Err(format!(
                    "{option} {name}: the file holds {} bytes, not {product}",
                    data.len()
                ));
            }
            if pushed.iter().any(|p: &PushedAsset| p.begin.name == name) {
                return Err(format!(
                    "{option}: the name {name} is given twice (argument {})",
                    i + 1
                ));
            }
            let sha = crate::sha256::sha256_hex(&data);
            let digest: Vec<u8> = (0..32)
                .map(|k| u8::from_str_radix(&sha[2 * k..2 * k + 2], 16).unwrap_or(0))
                .collect();
            pushed.push(PushedAsset {
                begin: AssetBegin {
                    name,
                    width,
                    height,
                    frames,
                    bytes: u32::try_from(product).unwrap_or(0),
                    sha256: base64url(&digest),
                },
                data: Arc::new(data),
            });
        }
        for (i, name) in drop.iter().enumerate() {
            if !is_asset_name(name) {
                return Err(format!(
                    "--drop-asset: the name {name:?} does not match ^[a-z0-9][a-z0-9-]{{0,63}}$"
                ));
            }
            if drop[..i].contains(name) {
                return Err(format!("--drop-asset: the name {name} is given twice"));
            }
        }
        Ok(Self { push: pushed, drop })
    }

    /// Reads the options. `Ok(None)` without either.
    ///
    /// # Errors
    /// The problem, naming the option.
    pub fn from_args(args: &ServeArgs) -> Result<Option<Self>, String> {
        if args.push_asset.is_empty() && args.drop_asset.is_empty() {
            return Ok(None);
        }
        let mut push = Vec::new();
        for a in &args.push_asset {
            let data = std::fs::read(&a.file).map_err(|e| {
                format!(
                    "--push-asset {}: cannot read {}: {e}",
                    a.name,
                    a.file.display()
                )
            })?;
            push.push((a.name.clone(), a.width, a.height, a.frames, data));
        }
        Self::new(push, args.drop_asset.clone()).map(Some)
    }

    /// The names of `--drop-asset` that the hello lists, in the order given.
    #[must_use]
    pub fn drops(&self, held: &[HeldAsset]) -> Vec<String> {
        self.drop
            .iter()
            .filter(|n| held.iter().any(|h| &h.name == *n))
            .cloned()
            .collect()
    }

    /// The assets of `--push-asset` that the hello does not list, in the order given.
    #[must_use]
    pub fn pushes(&self, held: &[HeldAsset]) -> Vec<PushedAsset> {
        self.push
            .iter()
            .filter(|p| !held.iter().any(|h| h.name == p.begin.name))
            .cloned()
            .collect()
    }
}

impl PushedAsset {
    /// The encoded begin.
    #[must_use]
    pub fn begin_frame(&self) -> Bytes {
        Bytes::from(encode(&BackendMessage::AssetBegin(self.begin.clone())))
    }

    /// The encoded chunks, each of at most 16384 bytes, in order from offset 0.
    pub fn chunk_frames(&self) -> impl Iterator<Item = Bytes> + '_ {
        self.data
            .chunks(ASSET_CHUNK_BYTES)
            .enumerate()
            .map(|(i, c)| {
                Bytes::from(encode(&BackendMessage::AssetChunk(AssetChunk {
                    offset: u32::try_from(i * ASSET_CHUNK_BYTES).unwrap_or(0),
                    data: c.to_vec(),
                })))
            })
    }
}

/// The encoded `asset_drop` of `names`.
#[must_use]
pub fn drop_frame(names: &[String]) -> Bytes {
    Bytes::from(encode(&BackendMessage::AssetDrop(AssetDrop {
        names: names.to_vec(),
    })))
}

#[cfg(test)]
mod asset_tests {
    use super::*;

    fn one(name: &str, w: u32, h: u32, f: u32, len: usize) -> Result<AssetConfig, String> {
        AssetConfig::new(vec![(name.into(), w, h, f, vec![7; len])], vec![])
    }

    #[test]
    fn limits_name_the_option() {
        one("a", 2, 2, 1, 12).unwrap();
        one("a", 4096, 1, 1, 12288).unwrap();
        for (name, w, h, f, len) in [
            ("A", 2, 2, 1, 12),
            ("", 2, 2, 1, 12),
            ("-a", 2, 2, 1, 12),
            (&"a".repeat(65)[..], 2, 2, 1, 12),
            ("a", 0, 2, 1, 0),
            ("a", 4097, 1, 1, 12291),
            ("a", 2, 2, 0, 0),
            ("a", 2, 2, 513, 6156),
            ("a", 2, 2, 1, 11),
            ("a", 1000, 1000, 2, 6_000_000),
        ] {
            let e = one(name, w, h, f, len).unwrap_err();
            assert!(e.contains("--push-asset"), "{name} {w}x{h}x{f}: {e}");
        }
        let e = AssetConfig::new(
            vec![
                ("a".into(), 1, 1, 1, vec![0; 3]),
                ("a".into(), 1, 1, 1, vec![0; 3]),
            ],
            vec![],
        )
        .unwrap_err();
        assert!(e.contains("--push-asset") && e.contains("twice"), "{e}");
        let e = AssetConfig::new(vec![], vec!["x".into(), "x".into()]).unwrap_err();
        assert!(e.contains("--drop-asset"), "{e}");
        let e = AssetConfig::new(vec![], vec!["X".into()]).unwrap_err();
        assert!(e.contains("--drop-asset"), "{e}");
        let many: Vec<String> = (0..65).map(|i| format!("n{i}")).collect();
        assert!(AssetConfig::new(vec![], many[..64].to_vec()).is_ok());
        assert!(AssetConfig::new(vec![], many).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"{"panel":{"width":64,"height":32},"placements":[{"id":"a","widget":{"namespace":"panelator","name":"clock","version":"0.1.0"},"x":0,"y":0,"width":64,"height":32,"z":0,"config":{}}]}"#;

    #[test]
    fn a_good_screen_is_a_decodable_push() {
        let push = from_json(GOOD).unwrap();
        let message = panelator_wire::decode_backend_message(&push.bytes).unwrap();
        let BackendMessage::ConfigPush(p) = message else {
            panic!("expected a config push, got {message:?}")
        };
        assert_eq!(p.screen.placements[0].config, "{}");
        assert_eq!(push.sha256, sha256_hex(&push.bytes));
    }

    #[test]
    fn problems_are_named() {
        assert!(from_json("{").unwrap_err().contains("not a screen config"));
        let outside = GOOD.replace(
            "\"width\":64,\"height\":32},\"pl",
            "\"width\":10,\"height\":32},\"pl",
        );
        let error = from_json(&outside).unwrap_err();
        assert!(error.contains("panel"), "{error}");
    }
}

// The stub's `time` message (spec 247 AC-11): test equipment for the rig. With `--time` the stub sends each board one
// `time` after the frames it sends after the hello, with the zone and rule it was given (no tz database).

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
mod time_tests {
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
