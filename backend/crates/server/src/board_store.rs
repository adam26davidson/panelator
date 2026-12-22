//! The store behind the relay's trait (spec 217 section 4, spec 232 AC-5).

use std::sync::Arc;

use bytes::Bytes;
use panelator_assets::{AssetStore, StoreError as FileError};
use panelator_relay::service::{
    Applied, AppliedFrames, BoardKey, BoardStore, BoxFuture, StoreError, Welcome, Zone,
};
use panelator_screens::{HelloOutcome, ResolvedApplied, Store};
use panelator_wire::Hello;

use crate::tz;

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

/// The screen store as the relay sees it, with the storage the applied frames are read from.
pub struct RelayStore(pub Store, pub Option<Arc<dyn AssetStore>>);

fn applied_of(r: ResolvedApplied) -> Applied {
    Applied {
        config: r.config,
        frames: r
            .frames
            .into_iter()
            .map(|f| AppliedFrames {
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
                .map(|r| r.map(applied_of))
                .map_err(|e| StoreError(e.to_string()))
        })
    }

    fn read_frames<'a>(
        &'a self,
        key: &'a BoardKey,
        name: &'a str,
        start: u64,
        len: u64,
    ) -> BoxFuture<'a, Result<Bytes, StoreError>> {
        Box::pin(async move {
            let files = self
                .1
                .as_ref()
                .ok_or_else(|| StoreError("no asset storage".into()))?;
            let row = self
                .0
                .applied_frames_of_key(key, name)
                .await
                .map_err(|e| StoreError(e.to_string()))?
                .ok_or_else(|| StoreError("the frames are not applied".into()))?;
            files
                .read_range(&row.key, start, len)
                .await
                .map_err(|e: FileError| StoreError(e.to_string()))
        })
    }
}
