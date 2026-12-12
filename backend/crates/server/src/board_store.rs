//! The store behind the relay's trait (spec 217 section 4).

use panelator_relay::service::{BoardStore, BoxFuture, StoreError};
use panelator_screens::Store;
use panelator_wire::{Hello, ScreenConfig};

/// The screen store as the relay sees it.
pub struct RelayStore(pub Store);

impl BoardStore for RelayStore {
    fn hello<'a>(
        &'a self,
        name: &'a str,
        hello: &'a Hello,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>> {
        Box::pin(async move {
            self.0
                .hello(name, &hello.firmware_version, &hello.panel)
                .await
                .map_err(|e| StoreError(e.to_string()))
        })
    }

    fn applied<'a>(
        &'a self,
        name: &'a str,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>> {
        Box::pin(async move {
            self.0
                .applied_by_name(name)
                .await
                .map_err(|e| StoreError(e.to_string()))
        })
    }
}
