//! The store behind the relay's trait (spec 217 section 4, spec 232 AC-5).

use std::sync::Arc;

use panelator_relay::service::{
    Applied, AssetFrames, BoardKey, BoardStore, BoxFuture, StoreError, Welcome, Zone,
};
use panelator_screens::{HelloOutcome, Store};
use panelator_wire::Hello;

use crate::assets::Assets;
use crate::tz;

fn applied_of(applied: panelator_screens::Applied) -> Applied {
    Applied {
        config: applied.config,
        frames: applied
            .frames
            .into_iter()
            .map(|f| AssetFrames {
                name: f.name,
                width: f.width,
                height: f.height,
                frames: f.frames,
                bytes: f.bytes,
                sha256: f.sha256,
            })
            .collect(),
    }
}

/// The zone the relay sends for the timezone the store holds: the name and its rule. A name the
/// tz database no longer has (a release dropped it) is sent as `UTC` and logged.
fn zone_of(timezone: String) -> Zone {
    if let Some(rule) = tz::rule(&timezone) {
        return Zone { timezone, rule };
    }
    tracing::warn!(%timezone, "the tz database has no such zone; sending UTC");
    Zone {
        timezone: "UTC".into(),
        rule: "UTC0".into(),
    }
}

/// The screen store as the relay sees it.
pub struct RelayStore(pub Store, pub Arc<Assets>);

impl BoardStore for RelayStore {
    fn hello<'a>(
        &'a self,
        key: &'a BoardKey,
        hello: &'a Hello,
    ) -> BoxFuture<'a, Result<Welcome, StoreError>> {
        Box::pin(async move {
            let outcome = self
                .0
                .hello(key, &hello.firmware_version, &hello.panel)
                .await
                .map_err(|e| StoreError(e.to_string()))?;
            Ok(match outcome {
                HelloOutcome::Released => Welcome::Released,
                HelloOutcome::Board {
                    id,
                    name,
                    applied,
                    timezone,
                } => Welcome::Board {
                    id: id.to_string(),
                    name,
                    applied: applied.map(applied_of),
                    zone: zone_of(timezone),
                },
            })
        })
    }

    fn reset_sent<'a>(&'a self, key: &'a BoardKey) -> BoxFuture<'a, Result<(), StoreError>> {
        Box::pin(async move {
            self.0
                .reset_sent(key)
                .await
                .map_err(|e| StoreError(e.to_string()))
        })
    }

    fn zone<'a>(&'a self, key: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
        Box::pin(async move {
            self.0
                .timezone_by_key(key)
                .await
                .map(zone_of)
                .map_err(|e| StoreError(e.to_string()))
        })
    }

    fn applied<'a>(
        &'a self,
        key: &'a BoardKey,
    ) -> BoxFuture<'a, Result<Option<Applied>, StoreError>> {
        Box::pin(async move {
            self.0
                .applied_by_key(key)
                .await
                .map(|a| a.map(applied_of))
                .map_err(|e| StoreError(e.to_string()))
        })
    }

    fn read_frames<'a>(
        &'a self,
        key: &'a BoardKey,
        name: &'a str,
        offset: u64,
        len: usize,
    ) -> BoxFuture<'a, Result<Vec<u8>, StoreError>> {
        Box::pin(async move {
            self.1
                .read_frames(key, name, offset, len)
                .await
                .map_err(StoreError)
        })
    }
}
