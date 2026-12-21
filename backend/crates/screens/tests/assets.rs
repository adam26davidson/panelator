//! The asset records of spec 349 AC-7, AC-8, AC-10 and AC-15 against a real Postgres.

use panelator_screens::{
    BoardKey, FramesRow, FramesWrite, MAX_UPLOADS, NewAsset, Store, StoreError,
};
use panelator_wire::{Panel, ScreenConfig};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

const PANEL: Panel = Panel {
    width: 64,
    height: 32,
};
const ACCOUNT: Uuid = Uuid::from_u128(1);

fn key(n: u8) -> BoardKey {
    let mut k = [n; 65];
    k[0] = 4;
    k
}

fn config() -> ScreenConfig {
    serde_json::from_value(json!({ "panel": { "width": 64, "height": 32 }, "placements": [] }))
        .expect("a screen config")
}

async fn board(store: &Store, pool: &PgPool, n: u8) -> Uuid {
    sqlx::query(
        "INSERT INTO accounts (id, email, created_at, last_login_at) VALUES ($1, 'a@x.y', now(), now()) ON CONFLICT DO NOTHING",
    )
    .bind(ACCOUNT)
    .execute(pool)
    .await
    .unwrap();
    let k = key(n);
    store.hello(&k, "0.1.0", &PANEL).await.unwrap();
    store
        .claim(ACCOUNT, &k, &format!("board{n}"))
        .await
        .unwrap()
        .id
}

fn bkey(board: Uuid) -> String {
    format!("boards/{board}/{}", Uuid::new_v4())
}

async fn upload(store: &Store, board: Uuid, bytes: i64) -> Result<(Uuid, String), StoreError> {
    let (id, key) = (Uuid::new_v4(), bkey(board));
    store.reserve_key(&key).await.unwrap();
    let new = NewAsset {
        id,
        name: "a.png".into(),
        format: "png".into(),
        width: 4,
        height: 4,
        frames: 1,
        delays_ms: vec![],
        file_bytes: bytes,
        key: key.clone(),
    };
    store.record_upload(board, &new).await?;
    Ok((id, key))
}

async fn trash(pool: &PgPool) -> Vec<(String, bool)> {
    sqlx::query_as::<_, (String, bool)>("SELECT key, due_at <= now() FROM asset_trash ORDER BY key")
        .fetch_all(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_lists_after_an_asset_a_board_and_an_account_are_deleted(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    let (id, k) = upload(&store, b, 100).await.unwrap();
    assert!(
        trash(&pool).await.is_empty(),
        "the recording took the key off the list"
    );
    let keys = store.delete_asset(b, id).await.unwrap();
    assert_eq!(keys, vec![k.clone()]);
    assert_eq!(trash(&pool).await, vec![(k, true)]);
    store.remove_keys(&keys).await.unwrap();

    // A board's release lists its uploads and applied frames.
    let (_, k1) = upload(&store, b, 100).await.unwrap();
    let (_, keys) = store.release_with_keys(ACCOUNT, b).await.unwrap();
    assert_eq!(keys, vec![k1.clone()]);
    assert_eq!(trash(&pool).await, vec![(k1, true)]);

    // An account's deletion lists its boards' files.
    let b2 = board(&store, &pool, 2).await;
    let (_, k2) = upload(&store, b2, 100).await.unwrap();
    let (_, files) = store
        .delete_account_with_keys(ACCOUNT)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(files, vec![k2]);
    assert_eq!(trash(&pool).await.len(), 2);
    assert_eq!(store.due_keys(None, 10).await.unwrap().len(), 2);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_write_that_never_finished_stays_listed_and_becomes_due(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    let k = bkey(b);
    store.reserve_key(&k).await.unwrap();
    assert_eq!(
        trash(&pool).await,
        vec![(k.clone(), false)],
        "an hour ahead"
    );
    assert!(store.due_keys(None, 10).await.unwrap().is_empty());
    assert_eq!(
        store.make_due(&[k.clone(), "other".into()]).await.unwrap(),
        vec![k.clone()]
    );
    assert_eq!(store.due_keys(None, 10).await.unwrap(), vec![k]);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_library_limits_hold_for_two_uploads_at_once(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    for _ in 0..MAX_UPLOADS - 1 {
        upload(&store, b, 10).await.unwrap();
    }
    let (r1, r2) = tokio::join!(upload(&store, b, 10), upload(&store, b, 10));
    let full = [&r1, &r2]
        .iter()
        .filter(|r| matches!(r, Err(StoreError::LibraryFull)))
        .count();
    assert_eq!((r1.is_ok(), r2.is_ok()), (r1.is_ok(), r2.is_ok()));
    assert_eq!(full, 1, "exactly one of the two passes: {r1:?} {r2:?}");
    // Bytes: a board is also limited by the size of its files.
    let b2 = board(&store, &pool, 2).await;
    upload(&store, b2, 60_000_000).await.unwrap();
    assert!(matches!(
        upload(&store, b2, 10_000_000).await,
        Err(StoreError::LibraryFull)
    ));
}

fn frames(asset: Uuid, name: &str, board: Uuid, bytes: u32) -> FramesRow {
    FramesRow {
        name: name.into(),
        asset_id: asset,
        width: 4,
        height: 4,
        frames: 1,
        bytes,
        sha256: [7; 32],
        key: bkey(board),
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn apply_records_the_frames_and_delete_asset_refuses_what_is_applied(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    let (asset, _) = upload(&store, b, 100).await.unwrap();
    let s = store.create_screen(b, "main", &config()).await.unwrap();
    let f = frames(asset, "one", b, 48);
    store.reserve_key(&f.key).await.unwrap();
    let write = [FramesWrite {
        row: f.clone(),
        new: true,
    }];
    let (_, due) = store
        .apply_resolved(b, s.id, 1, &PANEL, &config(), &write)
        .await
        .unwrap();
    assert!(due.is_empty());
    assert_eq!(store.applied_frames(b).await.unwrap(), vec![f.clone()]);
    assert!(trash(&pool).await.is_empty());
    assert!(matches!(
        store.delete_asset(b, asset).await,
        Err(StoreError::InUse)
    ));
    let list = store.asset_list(b).await.unwrap();
    assert_eq!((list.used_bytes, list.assets[0].1), (48, true));
    // Applying again with nothing drops the frames and lists their key.
    let (_, due) = store
        .apply_resolved(b, s.id, 1, &PANEL, &config(), &[])
        .await
        .unwrap();
    assert_eq!(due, vec![f.key]);
    store.delete_asset(b, asset).await.unwrap();
    // An asset deleted meanwhile is `AssetGone`; a kept frames that is gone is `FramesChanged`.
    let write = [FramesWrite {
        row: frames(asset, "two", b, 48),
        new: true,
    }];
    assert!(matches!(
        store
            .apply_resolved(b, s.id, 1, &PANEL, &config(), &write)
            .await,
        Err(StoreError::AssetGone(_))
    ));
    let (asset2, _) = upload(&store, b, 100).await.unwrap();
    let write = [FramesWrite {
        row: frames(asset2, "three", b, 48),
        new: false,
    }];
    assert!(matches!(
        store
            .apply_resolved(b, s.id, 1, &PANEL, &config(), &write)
            .await,
        Err(StoreError::FramesChanged)
    ));
    assert!(matches!(
        store
            .apply_resolved(b, s.id, 2, &PANEL, &config(), &[])
            .await,
        Err(StoreError::Stale(1))
    ));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_apply_and_the_delete_of_the_applied_screen_do_not_deadlock(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    for _ in 0..40 {
        let s = store
            .create_screen(b, &format!("s{}", Uuid::new_v4()), &config())
            .await
            .unwrap();
        store.apply(b, s.id, 1, &PANEL).await.unwrap();
        let (a, d) = tokio::join!(
            store.apply(b, s.id, 1, &PANEL),
            store.delete_screen(b, s.id)
        );
        for r in [a.map(|_| ()), d] {
            match r {
                Ok(()) | Err(StoreError::NotFound) => {}
                other => panic!("neither may fail with a deadlock: {other:?}"),
            }
        }
        let _ = store.delete_screen(b, s.id).await;
    }
}
