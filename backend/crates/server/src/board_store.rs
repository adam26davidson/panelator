//! The store behind the relay's trait (spec 217 section 4, spec 232 AC-5).

use panelator_relay::service::{BoardKey, BoardStore, BoxFuture, StoreError, Welcome, Zone};

use crate::tz;
use panelator_screens::{HelloOutcome, Store};
use panelator_wire::{Hello, ScreenConfig};

/// The zone `timezone` with its rule from the tz database. A name the database lacks (a tz
/// release dropped it) is read as `UTC`, so a board is never left without a rule.
fn zone_of(timezone: String) -> Zone {
    if let Some(rule) = tz::rule(&timezone) {
        Zone {
            rule: rule.to_owned(),
            timezone,
        }
    } else {
        tracing::warn!(%timezone, "a timezone the tz database lacks; sending UTC");
        Zone {
            timezone: "UTC".into(),
            rule: "UTC0".into(),
        }
    }
}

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

    fn zone<'a>(&'a self, key: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
        Box::pin(async move {
            let timezone = self
                .0
                .timezone_by_key(key)
                .await
                .map_err(|e| StoreError(e.to_string()))?
                .ok_or_else(|| StoreError("no board has the key".into()))?;
            Ok(zone_of(timezone))
        })
    }
}
