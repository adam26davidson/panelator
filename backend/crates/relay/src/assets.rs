//! The asset side of a connection (spec 349 AC-16 to AC-18): what the board holds, what a screen
//! needs, and the plan that gives the frames to send.

use std::collections::{HashMap, HashSet};

use panelator_wire::{BOARD_ASSET_BYTES, ScreenConfig};

/// The frames an applied screen names, as the store gives them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppliedFrames {
    /// Their name on the wire.
    pub name: String,
    /// A frame's width.
    pub width: u32,
    /// A frame's height.
    pub height: u32,
    /// The number of frames.
    pub frames: u32,
    /// Their size in bytes.
    pub bytes: u32,
    /// The SHA-256 of their bytes.
    pub sha256: [u8; 32],
}

/// A board's applied screen as it is pushed: the resolved config and the frames it names, each
/// once, in the order the screen names them.
#[derive(Clone, Debug, PartialEq)]
pub struct Applied {
    /// The config with each image reference replaced by its frames.
    pub config: ScreenConfig,
    /// The frames it names.
    pub frames: Vec<AppliedFrames>,
}

impl From<ScreenConfig> for Applied {
    fn from(config: ScreenConfig) -> Self {
        Self {
            config,
            frames: Vec::new(),
        }
    }
}

/// What one connection knows of the board's assets.
#[derive(Default)]
pub(crate) struct AssetState {
    /// Held: what the hello listed, with what this connection sent and without what it dropped.
    pub held: HashMap<String, u32>,
    /// The names this connection began to send.
    pub sent: HashSet<String>,
    /// The asset being sent now.
    pub sending: Option<String>,
    /// The board refused the asset being sent now.
    pub refused: bool,
    /// The names whose refusal since their last begin has been warned of (spec 530 AC-1).
    pub warned: HashSet<String>,
}

/// The work for one applied screen.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Plan {
    /// Indexes into the screen's frames of those to send, in order.
    pub missing: Vec<usize>,
    /// Held names the screen does not use.
    pub stale: Vec<String>,
    /// Whether the drop goes before the first begin.
    pub drop_first: bool,
}

impl AssetState {
    /// The begin of `name` on this connection: it is sent, under way and not refused, and its
    /// next refusal is warned of (spec 530 AC-1).
    pub fn begin(&mut self, name: &str) {
        self.sent.insert(name.to_owned());
        self.sending = Some(name.to_owned());
        self.refused = false;
        self.warned.remove(name);
    }

    /// AC-16: what to send for `frames`, leaving out the names in `gave_up`.
    pub fn plan(&self, frames: &[AppliedFrames], gave_up: &HashSet<String>) -> Plan {
        let named: HashSet<&str> = frames.iter().map(|f| f.name.as_str()).collect();
        let missing: Vec<usize> = frames
            .iter()
            .enumerate()
            .filter(|(_, f)| !self.held.contains_key(&f.name) && !gave_up.contains(&f.name))
            .map(|(i, _)| i)
            .collect();
        let mut stale: Vec<String> = self
            .held
            .keys()
            .filter(|n| !named.contains(n.as_str()))
            .cloned()
            .collect();
        stale.sort();
        let held_bytes: u64 = self.held.values().map(|b| u64::from(*b)).sum();
        let missing_bytes: u64 = missing.iter().map(|i| u64::from(frames[*i].bytes)).sum();
        let drop_first = !stale.is_empty() && held_bytes + missing_bytes > BOARD_ASSET_BYTES as u64;
        Plan {
            missing,
            stale,
            drop_first,
        }
    }
}
