//! Spec 349 AC-7, AC-8 and AC-10: the records of uploads and frames, the limits, and the files to
//! delete.

use panelator_screens::{BoardKey, FramesRow, NewAsset, Resolved, Store, StoreError};
use panelator_wire::{Panel, ScreenConfig};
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
    serde_json::from_value(serde_json::json!({
        "panel": { "width": 64, "height": 32 }, "placements": []
    }))
    .expect("config")
}

async fn board(store: &Store, pool: &PgPool, n: u8) -> Uuid {
    sqlx::query(
        "INSERT INTO accounts (id, email, created_at, last_login_at) VALUES ($1, 'a@x.y', now(), now()) ON CONFLICT DO NOTHING",
    )
    .bind(ACCOUNT)
    .execute(pool)
    .await
    .expect("account");
    store.hello(&key(n), "1", &PANEL).await.expect("hello");
    store
        .claim(ACCOUNT, &key(n), &format!("b{n}"))
        .await
        .expect("claim")
        .id
}

fn new_asset(board: Uuid, key: &str, file_bytes: u64) -> NewAsset {
    NewAsset {
        board,
        name: "rain".into(),
        width: 4,
        height: 2,
        frames: 3,
        delays_ms: vec![100],
        file_bytes,
        key: key.into(),
    }
}

async fn upload(store: &Store, board: Uuid, key: &str) -> Uuid {
    store.list_key(key).await.expect("list");
    store
        .add_asset(&new_asset(board, key, 10))
        .await
        .expect("add")
        .id
}

fn frames(asset: Uuid, key: &str) -> FramesRow {
    FramesRow {
        name: format!("{asset}-1x1-contain"),
        asset,
        width: 1,
        height: 1,
        frames: 1,
        bytes: 3,
        sha256: [7; 32],
        key: key.into(),
    }
}

async fn apply(
    store: &Store,
    board: Uuid,
    screen: Uuid,
    rows: &[(FramesRow, bool)],
) -> Result<(), StoreError> {
    let config = config();
    let resolved = Resolved {
        config: &config,
        frames: rows,
    };
    store
        .apply_resolved(board, screen, 1, &PANEL, Some(resolved))
        .await
        .map(drop)
}

async fn screen(store: &Store, board: Uuid) -> Uuid {
    store
        .create_screen(board, "s", &config())
        .await
        .expect("screen")
        .id
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_unfinished_write_stays_listed(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    store.list_key("boards/x/never").await.expect("list");
    assert!(store.due_keys().await.expect("due").is_empty());
    sqlx::query("UPDATE asset_trash SET due_at = now()")
        .execute(&pool)
        .await
        .expect("an hour passes");
    assert_eq!(store.due_keys().await.expect("due"), ["boards/x/never"]);
    // A write whose key is due may have lost its file.
    let late = store.add_asset(&new_asset(b, "boards/x/never", 1)).await;
    assert!(matches!(late, Err(StoreError::Other(_))), "{late:?}");
    store.unlist_key("boards/x/never").await.expect("unlist");
    assert!(store.due_keys().await.expect("due").is_empty());
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_asset_in_use_stays_and_a_deleted_one_is_listed(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    let other = board(&store, &pool, 2).await;
    let used = upload(&store, b, "used").await;
    let spare = upload(&store, b, "spare").await;
    let s = screen(&store, b).await;
    store.list_key("f1").await.expect("list");
    apply(&store, b, s, &[(frames(used, "f1"), true)])
        .await
        .expect("apply");

    let rows = store.assets(b).await.expect("assets");
    assert_eq!(rows.iter().filter(|a| a.applied).count(), 1);
    assert_eq!(
        store
            .frames_by_key(&key(1), &frames(used, "f1").name)
            .await
            .expect("by key"),
        Some(frames(used, "f1"))
    );
    let sent = store
        .applied_by_key(&key(1))
        .await
        .expect("applied")
        .expect("one");
    assert_eq!(sent.frames, [frames(used, "f1")]);
    assert!(matches!(
        store.delete_asset(b, used).await,
        Err(StoreError::InUse)
    ));
    assert!(matches!(
        store.delete_asset(other, spare).await,
        Err(StoreError::NotFound)
    ));
    store.delete_asset(b, spare).await.expect("delete");
    assert_eq!(store.due_keys().await.expect("due"), ["spare"]);

    // Kept frames keep their file; dropped ones list it.
    apply(&store, b, s, &[(frames(used, "f1"), false)])
        .await
        .expect("apply");
    assert_eq!(store.due_keys().await.expect("due"), ["spare"]);
    assert!(matches!(
        apply(&store, b, s, &[(frames(spare, "f2"), true)]).await,
        Err(StoreError::AssetMissing)
    ));
    assert_eq!(store.applied_frames(b).await.expect("frames").len(), 1);
    apply(&store, b, s, &[]).await.expect("apply");
    assert_eq!(store.due_keys().await.expect("due"), ["f1", "spare"]);
    assert!(matches!(
        apply(&store, b, s, &[(frames(used, "f1"), false)]).await,
        Err(StoreError::FramesGone)
    ));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_released_board_and_a_deleted_account_list_their_files(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    for n in [1, 2] {
        let b = board(&store, &pool, n).await;
        let a = upload(&store, b, &format!("a{n}")).await;
        let s = screen(&store, b).await;
        store.list_key(&format!("f{n}")).await.expect("list");
        apply(&store, b, s, &[(frames(a, &format!("f{n}")), true)])
            .await
            .expect("apply");
    }
    let first = store.boards(ACCOUNT).await.expect("boards")[0].id;
    store.release(ACCOUNT, first).await.expect("release");
    assert_eq!(store.due_keys().await.expect("due"), ["a1", "f1"]);
    store.delete_account(ACCOUNT).await.expect("delete");
    assert_eq!(
        store.due_keys().await.expect("due"),
        ["a2", "f2", "a1", "f1"],
        "those listed last first"
    );
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn only_a_key_still_listed_is_discarded(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    // Recorded, whatever its caller was told.
    upload(&store, b, "recorded").await;
    store.list_key("not-recorded").await.expect("list");
    store.list_key("another").await.expect("list");
    store
        .discard_keys(&["recorded".into(), "not-recorded".into()])
        .await
        .expect("discard");
    assert_eq!(store.due_keys().await.expect("due"), ["not-recorded"]);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn deleting_a_screen_locks_its_board_first(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, 1).await;
    let s = screen(&store, b).await;
    apply(&store, b, s, &[]).await.expect("apply");
    // As an apply does: the board's row, then the screen's.
    let mut tx = pool.begin().await.expect("begin");
    sqlx::query("SELECT id FROM boards FOR UPDATE")
        .execute(&mut *tx)
        .await
        .expect("the board");
    let deleting = tokio::spawn({
        let store = store.clone();
        async move { store.delete_screen(b, s).await }
    });
    let waiting = "SELECT count(*) FROM pg_stat_activity
                   WHERE datname = current_database() AND wait_event_type = 'Lock'";
    while sqlx::query_scalar::<_, i64>(waiting)
        .fetch_one(&pool)
        .await
        .expect("activity")
        == 0
    {
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    sqlx::query("SELECT id FROM screens FOR UPDATE NOWAIT")
        .execute(&mut *tx)
        .await
        .expect("the delete does not hold the screen");
    tx.commit().await.expect("commit");
    deleting.await.expect("joins").expect("deleted");
    assert!(matches!(
        store.delete_screen(b, s).await,
        Err(StoreError::NotFound)
    ));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn two_uploads_cannot_both_pass_a_limit(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    for (n, count, bytes) in [(1, 31, 10), (2, 1, 67_108_864 - 15)] {
        let b = board(&store, &pool, n).await;
        for i in 0..count {
            let key = format!("{n}-{i}");
            store.list_key(&key).await.expect("list");
            store
                .add_asset(&new_asset(b, &key, bytes))
                .await
                .expect("add");
        }
        let (x, y) = (format!("{n}-x"), format!("{n}-y"));
        store.list_key(&x).await.expect("list");
        store.list_key(&y).await.expect("list");
        let (x, y) = (new_asset(b, &x, 10), new_asset(b, &y, 10));
        let (x, y) = tokio::join!(store.add_asset(&x), store.add_asset(&y));
        assert_eq!(u8::from(x.is_ok()) + u8::from(y.is_ok()), 1);
        let refused = x.err().or(y.err());
        assert!(
            matches!(refused, Some(StoreError::LibraryFull)),
            "{refused:?}"
        );
    }
}
