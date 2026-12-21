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
