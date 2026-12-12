//! Board identity against a real Postgres (spec 232 AC-3, AC-8, AC-10, AC-12, AC-13).

use panelator_screens::{BoardKey, HelloOutcome, Store, StoreError};
use panelator_wire::{Panel, ScreenConfig};
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

const PANEL: Panel = Panel {
    width: 64,
    height: 32,
};

fn key(n: u8) -> BoardKey {
    let mut k = [n; 65];
    k[0] = 4;
    k
}

async fn account(pool: &PgPool, n: u128) -> Uuid {
    let id = Uuid::from_u128(n);
    sqlx::query(
        "INSERT INTO accounts (id, email, created_at, last_login_at) VALUES ($1, $2, now(), now())",
    )
    .bind(id)
    .bind(format!("a{n}@x.y"))
    .execute(pool)
    .await
    .expect("account");
    id
}

async fn count(pool: &PgPool, table: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
        .fetch_one(pool)
        .await
        .expect("count")
}

fn config() -> ScreenConfig {
    serde_json::from_value(serde_json::json!({
        "panel": { "width": 64, "height": 32 }, "placements": []
    }))
    .expect("config")
}

/// A claimed board with one screen, applied.
async fn full_board(store: &Store, account: Uuid, k: u8, name: &str) -> Uuid {
    store.hello(&key(k), "1", &PANEL).await.expect("hello");
    let row = store.claim(account, &key(k), name).await.expect("claim");
    let s = store
        .create_screen(row.id, "one", &config())
        .await
        .expect("screen");
    store.apply(row.id, s.id, 1, &PANEL).await.expect("apply");
    row.id
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_new_key_is_an_unclaimed_board(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let out = store.hello(&key(1), "1", &PANEL).await.expect("hello");
    assert!(matches!(out, HelloOutcome::Board { name: None, .. }));
    assert_eq!(count(&pool, "boards").await, 1);
    // An unclaimed board is nobody's.
    let a = account(&pool, 1).await;
    assert!(store.boards(a).await.expect("boards").is_empty());
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn constraints_of_the_claim(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    store.hello(&key(1), "1", &PANEL).await.expect("hello");
    store.hello(&key(2), "1", &PANEL).await.expect("hello");
    for bad in ["", " x", "x ", "tab\t", &"x".repeat(33), "é"] {
        let r = store.claim(a, &key(1), bad).await;
        assert!(r.is_err(), "{bad:?}");
    }
    store.claim(a, &key(1), "kitchen").await.expect("claim");
    // The name is unique within the account, not across accounts.
    assert!(matches!(
        store.claim(a, &key(2), "kitchen").await,
        Err(StoreError::NameTaken)
    ));
    let b = account(&pool, 2).await;
    store
        .claim(b, &key(2), "kitchen")
        .await
        .expect("another account");
    // A claimed board is not claimed again.
    assert!(matches!(
        store.claim(b, &key(1), "other").await,
        Err(StoreError::NotFound)
    ));
    let bad_key = sqlx::query("INSERT INTO released_keys (public_key) VALUES ('\\x04')")
        .execute(&pool)
        .await;
    assert!(bad_key.is_err());
    // Deleting an account deletes the boards it still has (the cascade of spec 231 AC-14).
    sqlx::query("DELETE FROM accounts WHERE id = $1")
        .bind(a)
        .execute(&pool)
        .await
        .expect("delete");
    assert_eq!(count(&pool, "boards").await, 1);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn two_claims_of_one_board_one_wins(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    let b = account(&pool, 2).await;
    store.hello(&key(1), "1", &PANEL).await.expect("hello");
    let k = key(1);
    let (x, y) = tokio::join!(store.claim(a, &k, "one"), store.claim(b, &k, "two"));
    let results = [x, y];
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(
        results
            .iter()
            .filter(|r| matches!(r, Err(StoreError::NotFound)))
            .count(),
        1
    );
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn release_keeps_only_the_key(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    let b = account(&pool, 2).await;
    let board = full_board(&store, a, 1, "kitchen").await;
    // Not the owner: nothing changes.
    assert!(matches!(
        store.release(b, board).await,
        Err(StoreError::NotFound)
    ));
    assert_eq!(count(&pool, "boards").await, 1);
    assert_eq!(store.release(a, board).await.expect("release"), key(1));
    assert_eq!(count(&pool, "boards").await, 0);
    assert_eq!(count(&pool, "screens").await, 0);
    assert_eq!(count(&pool, "released_keys").await, 1);
    assert!(matches!(
        store.board(a, board).await,
        Err(StoreError::NotFound)
    ));
    // The released key is sent a reset, and no board is made.
    assert_eq!(
        store.hello(&key(1), "1", &PANEL).await.expect("hello"),
        HelloOutcome::Released
    );
    assert_eq!(count(&pool, "boards").await, 0);
    store.reset_sent(&key(1)).await.expect("sent");
    let sent: Option<OffsetDateTime> =
        sqlx::query_scalar("SELECT reset_sent_at FROM released_keys")
            .fetch_one(&pool)
            .await
            .expect("row");
    assert!(sent.is_some());
    // A new key is a new unclaimed board.
    assert!(matches!(
        store.hello(&key(9), "1", &PANEL).await.expect("hello"),
        HelloOutcome::Board { name: None, .. }
    ));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn delete_account_releases_every_board(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    let b = account(&pool, 2).await;
    full_board(&store, a, 1, "one").await;
    full_board(&store, a, 2, "two").await;
    full_board(&store, b, 3, "three").await;
    let mut keys = store
        .delete_account(a)
        .await
        .expect("delete")
        .expect("some");
    keys.sort_unstable();
    assert_eq!(keys, vec![key(1), key(2)]);
    assert_eq!(count(&pool, "boards").await, 1);
    assert_eq!(count(&pool, "screens").await, 1);
    assert_eq!(count(&pool, "released_keys").await, 2);
    // Only the keys stay: the table has no column that links to an account.
    let columns: Vec<String> = sqlx::query_scalar(
        "SELECT column_name::text FROM information_schema.columns WHERE table_name = 'released_keys' ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .expect("columns");
    assert_eq!(columns, ["public_key", "released_at", "reset_sent_at"]);
    assert_eq!(
        store.hello(&key(2), "1", &PANEL).await.expect("hello"),
        HelloOutcome::Released
    );
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_sweep_keeps_what_is_held(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    let t = OffsetDateTime::now_utc();
    for n in 1..=4 {
        store.hello(&key(n), "1", &PANEL).await.expect("hello");
    }
    store.claim(a, &key(4), "mine").await.expect("claim");
    sqlx::query("UPDATE boards SET last_hello_at = now() - interval '31 days'")
        .execute(&pool)
        .await
        .expect("age");
    sqlx::query(
        "UPDATE boards SET last_hello_at = now() - interval '29 days' WHERE public_key = $1",
    )
    .bind(key(3).as_slice())
    .execute(&pool)
    .await
    .expect("age");
    // Key 1 is connected; 2 is stale and unclaimed; 3 is recent; 4 is claimed.
    for (n, sent) in [(7u8, Some(40)), (8, Some(10)), (9, None)] {
        sqlx::query("INSERT INTO released_keys (public_key, reset_sent_at) VALUES ($1, now() - make_interval(days => $2))")
            .bind(key(n).as_slice())
            .bind(sent)
            .execute(&pool)
            .await
            .expect("released");
    }
    let swept = store.sweep(t, &[key(1)]).await.expect("sweep");
    assert_eq!((swept.boards, swept.released_keys), (1, 1));
    assert_eq!(count(&pool, "boards").await, 3);
    assert_eq!(count(&pool, "released_keys").await, 2);
    let swept = store
        .sweep(t + Duration::hours(1), &[])
        .await
        .expect("sweep");
    assert_eq!((swept.boards, swept.released_keys), (1, 0));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_board_reads_utc_until_its_timezone_is_set(pool: PgPool) {
    // Spec 233 AC-5: every board the store creates reads UTC.
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    store.hello(&key(1), "1", &PANEL).await.expect("hello");
    let row = store.claim(a, &key(1), "kitchen").await.expect("claim");
    assert_eq!(store.board_timezone(a, row.id).await.expect("read"), "UTC");
    assert_eq!(
        store.timezone_by_key(&key(1)).await.expect("read"),
        Some("UTC".into())
    );
    let set = store
        .set_timezone(a, row.id, "Europe/Berlin")
        .await
        .expect("set");
    assert_eq!(set, key(1));
    assert_eq!(
        store.board_timezone(a, row.id).await.expect("read"),
        "Europe/Berlin"
    );
    match store.hello(&key(1), "1", &PANEL).await.expect("hello") {
        HelloOutcome::Board { timezone, .. } => assert_eq!(timezone, "Europe/Berlin"),
        HelloOutcome::Released => panic!("released"),
    }
    assert_eq!(store.timezone_by_key(&key(9)).await.expect("read"), None);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn another_accounts_board_has_no_timezone_to_read_or_set(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    let b = account(&pool, 2).await;
    store.hello(&key(1), "1", &PANEL).await.expect("hello");
    let row = store.claim(a, &key(1), "kitchen").await.expect("claim");
    assert!(matches!(
        store.board_timezone(b, row.id).await,
        Err(StoreError::NotFound)
    ));
    assert!(matches!(
        store.set_timezone(b, row.id, "Asia/Kolkata").await,
        Err(StoreError::NotFound)
    ));
    assert_eq!(store.board_timezone(a, row.id).await.expect("read"), "UTC");
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_column_refuses_an_empty_or_65_byte_name(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = account(&pool, 1).await;
    store.hello(&key(1), "1", &PANEL).await.expect("hello");
    let row = store.claim(a, &key(1), "kitchen").await.expect("claim");
    assert!(store.set_timezone(a, row.id, "").await.is_err());
    assert!(
        store
            .set_timezone(a, row.id, &"a".repeat(65))
            .await
            .is_err()
    );
    assert!(store.set_timezone(a, row.id, &"a".repeat(64)).await.is_ok());
}

#[sqlx::test(migrations = false)]
async fn a_board_created_before_the_migration_reads_utc(pool: PgPool) {
    // The store's migrations up to spec 232's, then a board, then the rest.
    panelator_screens::MIGRATOR
        .run_to(20_261_213_000_000, &pool)
        .await
        .expect("earlier migrations");
    sqlx::query("INSERT INTO boards (id, public_key, firmware_version, width, height) VALUES ($1, $2, '1', 64, 32)")
        .bind(Uuid::from_u128(5))
        .bind(key(5).as_slice())
        .execute(&pool)
        .await
        .expect("board");
    panelator_screens::MIGRATOR
        .run(&pool)
        .await
        .expect("migrate");
    let before: String = sqlx::query_scalar("SELECT timezone FROM boards WHERE id = $1")
        .bind(Uuid::from_u128(5))
        .fetch_one(&pool)
        .await
        .expect("timezone");
    assert_eq!(before, "UTC");
    let store = Store::from_pool(pool);
    store.hello(&key(6), "1", &PANEL).await.expect("hello");
    assert_eq!(
        store.timezone_by_key(&key(6)).await.expect("read"),
        Some("UTC".into())
    );
}
