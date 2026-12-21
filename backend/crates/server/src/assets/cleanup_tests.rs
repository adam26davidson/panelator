//! Regression for an error observed after a recording transaction committed.

use super::*;

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_ambiguous_recording_error_cannot_delete_a_committed_file(pool: sqlx::PgPool) {
    let db = Store::from_pool(pool);
    let now = OffsetDateTime::now_utc();
    let account = db
        .sign_in_identity("google", "test", Some("a@x.y"), now, &[1; 32], now)
        .await
        .unwrap()
        .unwrap();
    let panel = Panel {
        width: 64,
        height: 32,
    };
    let key = [4; 65];
    db.hello(&key, "1", &panel).await.unwrap();
    let board = db.claim(account.id, &key, "b").await.unwrap().id;
    let dir = tempfile::tempdir().unwrap();
    let files = Arc::new(panelator_assets::FileStore::new(dir.path()).unwrap());
    let assets = Assets::new(db.clone(), Some(files.clone()), Workers::default());
    let committed = assets.write(board, vec![1, 2, 3]).await.unwrap();
    db.add_asset(&NewAsset {
        board,
        name: "image".into(),
        width: 1,
        height: 1,
        frames: 1,
        delays_ms: Vec::new(),
        file_bytes: 3,
        key: committed.clone(),
    })
    .await
    .unwrap();
    let unfinished = assets.write(board, vec![9]).await.unwrap();
    // The caller knows only that recording returned an error, not whether it committed.
    assets
        .discard(&[committed.clone(), unfinished.clone()])
        .await;
    assert_eq!(files.read(&committed, 0..3).await.unwrap(), [1, 2, 3]);
    assert!(files.read(&unfinished, 0..1).await.is_err());
    assert!(db.due_keys().await.unwrap().is_empty());
}

/// A store whose deletes of the keys in `hung` never finish.
#[derive(Debug)]
struct HangingStore {
    hung: std::collections::HashSet<String>,
    deleted: std::sync::Mutex<Vec<String>>,
}

#[async_trait::async_trait]
impl AssetStore for HangingStore {
    async fn put(&self, _: &str, _: Vec<u8>) -> Result<(), panelator_assets::StoreError> {
        Ok(())
    }
    async fn read(
        &self,
        _: &str,
        _: std::ops::Range<u64>,
    ) -> Result<Vec<u8>, panelator_assets::StoreError> {
        Ok(Vec::new())
    }
    async fn delete(&self, key: &str) -> Result<(), panelator_assets::StoreError> {
        if self.hung.contains(key) {
            std::future::pending::<()>().await;
        }
        self.deleted.lock().unwrap().push(key.to_owned());
        Ok(())
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_sweep_passes_keys_that_hang_to_those_after_them(pool: sqlx::PgPool) {
    let db = Store::from_pool(pool);
    let board = Uuid::new_v4();
    // The hung keys sort first, and there are more than a request's bound could reach.
    let mut keys: Vec<String> = (0..30)
        .map(|_| format!("boards/{board}/{}", Uuid::new_v4()))
        .collect();
    keys.sort();
    let hung: std::collections::HashSet<String> = keys[..26].iter().cloned().collect();
    for key in &keys {
        db.list_key(key).await.unwrap();
    }
    db.expedite_keys(&keys).await.unwrap();
    let files = Arc::new(HangingStore {
        hung,
        deleted: std::sync::Mutex::new(Vec::new()),
    });
    let mut assets = Assets::new(db.clone(), Some(files.clone()), Workers::default());
    assets.sweep_key = Duration::from_secs(3);
    assets.delete_due().await;
    let mut deleted = files.deleted.lock().unwrap().clone();
    deleted.sort();
    assert_eq!(deleted, keys[26..].to_vec());
    // Those that hung stay listed, for the next sweep.
    assert_eq!(db.due_keys().await.unwrap(), keys[..26].to_vec());
}
