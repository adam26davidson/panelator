//! The config columns' upgrade from JSONB to `json` (spec 392 AC-1, AC-4): rows written under the
//! earlier schema read the same afterwards, and the converted columns hold U+0000.

use std::borrow::Cow;

use panelator_screens::{MIGRATOR, ResolvedApplied, Store};
use panelator_wire::{Panel, ScreenConfig};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const PANEL: Panel = Panel {
    width: 64,
    height: 32,
};

fn cfg(inner: &Value) -> Value {
    json!({
        "panel": { "width": 64, "height": 32 },
        "placements": [{
            "id": "p0",
            "widget": { "namespace": "example", "name": "dot", "version": "1.0.0" },
            "x": 0, "y": 0, "width": 1, "height": 1, "z": 0, "config": inner
        }]
    })
}

fn screen_config(inner: &Value) -> ScreenConfig {
    serde_json::from_value(cfg(inner)).expect("a screen config")
}

fn board_key(n: u8) -> Vec<u8> {
    let mut k = vec![n; 65];
    k[0] = 4;
    k
}

async fn insert_board(pool: &PgPool, n: u128) -> Uuid {
    let id = Uuid::from_u128(n);
    sqlx::query(
        "INSERT INTO boards (id, public_key, firmware_version, width, height)
         VALUES ($1, $2, '1', 64, 32)",
    )
    .bind(id)
    .bind(board_key(u8::try_from(n).expect("small")))
    .execute(pool)
    .await
    .expect("a board");
    id
}

async fn insert_screen(pool: &PgPool, id: u128, board: Uuid, revision: i32, config: &Value) {
    sqlx::query(
        "INSERT INTO screens (id, board_id, name, config, revision)
         VALUES ($1, $2, $3, $4::text::jsonb, $5)",
    )
    .bind(Uuid::from_u128(id))
    .bind(board)
    .bind(format!("s{id}"))
    .bind(config.to_string())
    .bind(revision)
    .execute(pool)
    .await
    .expect("a screen");
}

async fn apply_old(
    pool: &PgPool,
    board: Uuid,
    screen: Option<u128>,
    raw: &Value,
    resolved: Option<&Value>,
) {
    sqlx::query(
        "UPDATE boards SET applied_config = $2::text::jsonb, applied_resolved = $3::text::jsonb,
                applied_at = now(), applied_screen_id = $4 WHERE id = $1",
    )
    .bind(board)
    .bind(raw.to_string())
    .bind(resolved.map(ToString::to_string))
    .bind(screen.map(Uuid::from_u128))
    .execute(pool)
    .await
    .expect("an applied snapshot");
}

/// Every value and stamp the test compares, as the database prints it.
async fn snapshot(pool: &PgPool) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let rows: Vec<(Uuid, i32, String, String)> = sqlx::query_as(
        "SELECT id, revision, created_at::text, updated_at::text FROM screens ORDER BY id",
    )
    .fetch_all(pool)
    .await
    .expect("screens");
    for (id, revision, created, updated) in rows {
        out.push((
            format!("screen {id}"),
            format!("{revision} {created} {updated}"),
        ));
    }
    let rows: Vec<(Uuid, Option<String>, Option<Uuid>)> =
        sqlx::query_as("SELECT id, applied_at::text, applied_screen_id FROM boards ORDER BY id")
            .fetch_all(pool)
            .await
            .expect("boards");
    for (id, at, screen) in rows {
        out.push((format!("board {id}"), format!("{at:?} {screen:?}")));
    }
    out
}

async fn values(pool: &PgPool) -> Vec<(Value, Option<Value>, Option<Value>)> {
    // `json` and `jsonb` both decode to `Value`; the cast to text avoids spelling differences.
    let rows: Vec<(Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT (SELECT config::text FROM screens WHERE board_id = boards.id ORDER BY id LIMIT 1),
                applied_config::text, applied_resolved::text
         FROM boards ORDER BY id",
    )
    .fetch_all(pool)
    .await
    .expect("values");
    rows.into_iter()
        .map(|(s, a, r)| {
            let p = |t: Option<String>| t.map(|t| serde_json::from_str::<Value>(&t).expect("json"));
            (p(s).unwrap_or(Value::Null), p(a), p(r))
        })
        .collect()
}

async fn column_types(pool: &PgPool) -> Vec<(String, String, String)> {
    sqlx::query_as(
        "SELECT column_name::text, data_type::text, is_nullable::text FROM information_schema.columns
         WHERE (table_name = 'screens' AND column_name = 'config')
            OR (table_name = 'boards' AND column_name IN ('applied_config', 'applied_resolved'))
         ORDER BY table_name, column_name",
    )
    .fetch_all(pool)
    .await
    .expect("columns")
}

#[sqlx::test(migrations = false)]
async fn configs_before_and_after_the_json_migration_read_the_same(pool: PgPool) {
    let all = MIGRATOR.migrations.to_vec();
    let at = all
        .iter()
        .position(|m| m.description.contains("screen config json"))
        .expect("the config migration");
    assert!(all[at].description.contains("screen config json"));
    let before = sqlx::migrate::Migrator {
        migrations: Cow::Owned(all[..at].to_vec()),
        ..sqlx::migrate::Migrator::DEFAULT
    };
    before.run(&pool).await.expect("earlier migrations");
    assert!(
        column_types(&pool)
            .await
            .iter()
            .all(|(_, kind, _)| kind == "jsonb")
    );

    let (raw, resolved) = (
        cfg(&json!({ "text": "raw", "n": 1 })),
        cfg(&json!({ "text": "res" })),
    );
    let b1 = insert_board(&pool, 1).await;
    insert_screen(&pool, 11, b1, 3, &raw).await;
    apply_old(&pool, b1, Some(11), &raw, Some(&resolved)).await;
    let _b2 = insert_board(&pool, 2).await; // nothing applied
    let b3 = insert_board(&pool, 3).await; // the applied screen was deleted
    apply_old(&pool, b3, None, &raw, Some(&resolved)).await;
    let b4 = insert_board(&pool, 4).await; // a raw snapshot only
    insert_screen(&pool, 41, b4, 1, &resolved).await;
    apply_old(&pool, b4, Some(41), &raw, None).await;

    let stamps = snapshot(&pool).await;
    let held = values(&pool).await;
    MIGRATOR.run(&pool).await.expect("every migration");

    assert_eq!(
        column_types(&pool).await,
        vec![
            ("applied_config".into(), "json".into(), "YES".into()),
            ("applied_resolved".into(), "json".into(), "YES".into()),
            ("config".into(), "json".into(), "NO".into()),
        ]
    );
    assert_eq!(snapshot(&pool).await, stamps);
    let after = values(&pool).await;
    assert_eq!(after, held);
    assert_eq!(
        after[0],
        (raw.clone(), Some(raw.clone()), Some(resolved.clone()))
    );
    assert_ne!(after[0].1, after[0].2);
    assert_eq!(after[1], (Value::Null, None, None));
    assert_eq!(
        after[2],
        (Value::Null, Some(raw.clone()), Some(resolved.clone()))
    );
    assert_eq!(after[3], (resolved.clone(), Some(raw.clone()), None));

    // U+0000 now goes in and out of each converted column.
    let store = Store::from_pool(pool.clone());
    let nul = screen_config(&json!({ "t": "a\u{0}b", "k\u{0}": [{ "x": "\u{0}" }] }));
    let made = store
        .create_screen(b2_id(), "nul", &nul)
        .await
        .expect("create");
    assert_eq!(
        store.screen(b2_id(), made.id).await.expect("read").config,
        nul
    );
    store
        .apply(b2_id(), made.id, 1, &PANEL)
        .await
        .expect("apply");
    let applied = store
        .applied(b2_id())
        .await
        .expect("applied")
        .expect("some");
    assert_eq!(applied.config, nul);

    let res = screen_config(&json!({ "r\u{0}": "\u{0}" }));
    store
        .apply_resolved(b2_id(), made.id, 1, &PANEL, &res, &[])
        .await
        .expect("apply resolved");
    let key: [u8; 65] = board_key(2).try_into().expect("65 bytes");
    assert_eq!(
        store.applied_by_key(&key).await.expect("by key"),
        Some(ResolvedApplied {
            config: res,
            frames: Vec::new()
        })
    );
    assert_eq!(
        store
            .applied(b2_id())
            .await
            .expect("applied")
            .expect("some")
            .config,
        nul
    );
}

fn b2_id() -> Uuid {
    Uuid::from_u128(2)
}
