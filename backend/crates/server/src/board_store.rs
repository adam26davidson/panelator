//! The store behind the relay's trait (spec 217 section 4, spec 232 AC-5).

use panelator_relay::service::{BoardKey, BoardStore, BoxFuture, StoreError, Welcome};
use panelator_screens::{HelloOutcome, Store};
use panelator_wire::{Hello, ScreenConfig};

/// The screen store as the relay sees it.
pub struct RelayStore(pub Store);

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
                    applied,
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

    fn applied<'a>(
        &'a self,
        key: &'a BoardKey,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>> {
        Box::pin(async move {
            self.0
                .applied_by_key(key)
                .await
                .map_err(|e| StoreError(e.to_string()))
        })
    }
}
