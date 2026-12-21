//! The board's timezone in the store (spec 233 AC-5).

use std::borrow::Cow;

use panelator_screens::{BoardKey, HelloOutcome, MIGRATOR, Store, StoreError};
use panelator_wire::Panel;
use sqlx::PgPool;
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

#[sqlx::test(migrations = false)]
async fn a_board_before_and_after_the_migration_reads_utc(pool: PgPool) {
    let all = MIGRATOR.migrations.to_vec();
    // The timezone migration is the last but those after it (spec 349 adds the assets').
    let at = all
        .iter()
        .position(|m| m.description.contains("board timezone"))
        .expect("the timezone migration");
    let (last, earlier) = (&all[at], &all[..at]);
    assert!(
        last.description.contains("board timezone"),
        "{}",
        last.description
    );
    let before = sqlx::migrate::Migrator {
        migrations: Cow::Owned(earlier.to_vec()),
        ..sqlx::migrate::Migrator::DEFAULT
    };
    before.run(&pool).await.expect("earlier migrations");
    sqlx::query(
        "INSERT INTO boards (id, public_key, firmware_version, width, height)
         VALUES ($1, $2, '1', 64, 32)",
    )
    .bind(Uuid::from_u128(1))
    .bind(key(1).as_slice())
    .execute(&pool)
    .await
    .expect("a board before");
    MIGRATOR.run(&pool).await.expect("every migration");
    let store = Store::from_pool(pool.clone());
    assert_eq!(store.timezone_by_key(&key(1)).await.expect("before"), "UTC");
    let HelloOutcome::Board { timezone, .. } =
        store.hello(&key(2), "1", &PANEL).await.expect("hello")
    else {
        panic!("a board")
    };
    assert_eq!(timezone, "UTC");
    assert_eq!(store.timezone_by_key(&key(2)).await.expect("after"), "UTC");
    let too_long = "a".repeat(65);
    for bad in ["", too_long.as_str()] {
        let refused = sqlx::query("UPDATE boards SET timezone = $1")
            .bind(bad)
            .execute(&pool)
            .await;
        assert!(refused.is_err(), "{bad:?}");
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_timezone_is_read_and_set_by_its_owner_only(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let (a, b) = (account(&pool, 1).await, account(&pool, 2).await);
    store.hello(&key(1), "1", &PANEL).await.expect("hello");
    let board = store.claim(a, &key(1), "kitchen").await.expect("claim").id;
    assert_eq!(store.board_timezone(a, board).await.expect("read"), "UTC");
    let set = store
        .set_board_timezone(a, board, "Europe/Berlin")
        .await
        .expect("set");
    assert_eq!(set, key(1));
    assert_eq!(
        store.board_timezone(a, board).await.expect("read"),
        "Europe/Berlin"
    );
    assert_eq!(
        store.timezone_by_key(&key(1)).await.expect("by key"),
        "Europe/Berlin"
    );
    assert!(matches!(
        store.board_timezone(b, board).await,
        Err(StoreError::NotFound)
    ));
    assert!(matches!(
        store.set_board_timezone(b, board, "UTC").await,
        Err(StoreError::NotFound)
    ));
    assert!(matches!(
        store.board_timezone(a, Uuid::from_u128(99)).await,
        Err(StoreError::NotFound)
    ));
    assert_eq!(
        store.board_timezone(a, board).await.expect("unchanged"),
        "Europe/Berlin"
    );
}
