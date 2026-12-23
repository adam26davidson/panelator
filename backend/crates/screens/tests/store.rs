//! The store against a real Postgres, each test in a database of its own (spec 217 AC-23, first
//! bullet): AC-2's constraints, AC-4, the revision rule and the two writers of AC-16, the screen
//! limit, apply's transaction and AC-18 after an edit and after a delete.

use panelator_screens::{BoardKey, HelloOutcome, MAX_SCREENS, ResolvedApplied, Store, StoreError};
use panelator_wire::{Panel, ScreenConfig};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

const PANEL: Panel = Panel {
    width: 64,
    height: 32,
};

fn config(placements: usize) -> ScreenConfig {
    let placements: Vec<_> = (0..placements)
        .map(|i| {
            json!({
                "id": format!("p{i}"),
                "widget": { "namespace": "example", "name": "dot", "version": "1.0.0" },
                "x": i, "y": 0, "width": 1, "height": 1, "z": 0, "config": {}
            })
        })
        .collect();
    serde_json::from_value(
        json!({ "panel": { "width": 64, "height": 32 }, "placements": placements }),
    )
    .expect("a screen config")
}

fn resolved(placements: usize) -> ResolvedApplied {
    ResolvedApplied {
        config: config(placements),
        frames: Vec::new(),
    }
}

const ACCOUNT: Uuid = Uuid::from_u128(1);

fn key(n: u8) -> BoardKey {
    let mut k = [n; 65];
    k[0] = 4;
    k
}

/// A claimed board named `name` of the test account, its key made from the name's first byte.
async fn board(store: &Store, pool: &PgPool, name: &str) -> Uuid {
    sqlx::query(
        "INSERT INTO accounts (id, email, created_at, last_login_at) VALUES ($1, 'a@x.y', now(), now()) ON CONFLICT DO NOTHING",
    )
    .bind(ACCOUNT)
    .execute(pool)
    .await
    .expect("account");
    let k = key(name.as_bytes()[0]);
    store.hello(&k, "0.1.0", &PANEL).await.expect("hello");
    store.claim(ACCOUNT, &k, name).await.expect("claim").id
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_constraints_hold(pool: PgPool) {
    let k = "decode('04' || repeat('11', 64), 'hex')";
    let bad = [
        format!("INSERT INTO boards (id, public_key, firmware_version, width, height) VALUES (gen_random_uuid(), {k}, '1', 0, 1)"),
        format!("INSERT INTO boards (id, public_key, firmware_version, width, height) VALUES (gen_random_uuid(), {k}, '1', 1, 16385)"),
        format!("INSERT INTO boards (id, public_key, firmware_version, width, height) VALUES (gen_random_uuid(), {k}, '', 1, 1)"),
        "INSERT INTO boards (id, public_key, firmware_version, width, height) VALUES (gen_random_uuid(), decode('04', 'hex'), '1', 1, 1)".to_owned(),
        // A name without an account.
        format!("INSERT INTO boards (id, public_key, name, firmware_version, width, height) VALUES (gen_random_uuid(), {k}, 'a', '1', 1, 1)"),
    ];
    for sql in bad {
        assert!(
            sqlx::query(sqlx::AssertSqlSafe(sql.clone()))
                .execute(&pool)
                .await
                .is_err(),
            "{sql}"
        );
    }
    let store = Store::from_pool(pool.clone());
    let id = board(&store, &pool, "kitchen").await;
    for (name, revision) in [
        ("", 1),
        (&"x".repeat(65) as &str, 1),
        ("a\u{7}b", 1),
        ("ok", 0),
    ] {
        let r = sqlx::query(
            "INSERT INTO screens (id, board_id, name, config, revision) VALUES (gen_random_uuid(), $1, $2, '{}', $3)",
        )
        .bind(id)
        .bind(name)
        .bind(revision)
        .execute(&pool)
        .await;
        assert!(r.is_err(), "{name:?} {revision}");
    }
    store
        .create_screen(id, &"é".repeat(64), &config(0))
        .await
        .expect("64 characters");
    // Deleting a board deletes its screens.
    sqlx::query("DELETE FROM boards WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await
        .expect("delete");
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM screens")
        .fetch_one(&pool)
        .await
        .expect("count");
    assert_eq!(left, 0);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_hello_creates_then_updates_one_board(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let id = board(&store, &pool, "kitchen").await;
    let first = store.boards(ACCOUNT).await.expect("boards");
    assert_eq!(first.len(), 1);
    let bigger = Panel {
        width: 128,
        height: 64,
    };
    let again = store
        .hello(&key(b'k'), "0.2.0", &bigger)
        .await
        .expect("hello");
    assert_eq!(
        again,
        HelloOutcome::Board {
            id,
            name: Some("kitchen".into()),
            applied: None,
            timezone: "UTC".into(),
        }
    );
    board(&store, &pool, "hall").await;
    let boards = store.boards(ACCOUNT).await.expect("boards");
    assert_eq!(
        boards.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(),
        ["hall", "kitchen"]
    );
    let kitchen = &boards[1];
    assert_eq!(kitchen.id, first[0].id);
    assert_eq!(kitchen.firmware_version, "0.2.0");
    assert_eq!(kitchen.panel, bigger);
    assert!(kitchen.last_hello_at >= first[0].last_hello_at);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn revisions_and_two_writers(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, "kitchen").await;
    let s = store
        .create_screen(b, "one", &config(0))
        .await
        .expect("create");
    assert_eq!(s.revision, 1);
    assert!(matches!(
        store.create_screen(b, "one", &config(0)).await,
        Err(StoreError::NameTaken)
    ));
    let (one, two) = (config(1), config(2));
    let (x, y) = tokio::join!(
        store.replace_screen(b, s.id, 1, "x", &one),
        store.replace_screen(b, s.id, 1, "y", &two),
    );
    assert!(
        x.is_ok() != y.is_ok(),
        "exactly one of two writers wins: {x:?} {y:?}"
    );
    let lost = if x.is_ok() { y } else { x };
    assert!(matches!(lost, Err(StoreError::Stale(2))), "{lost:?}");
    assert_eq!(store.screen(b, s.id).await.expect("screen").revision, 2);
    assert!(matches!(
        store.replace_screen(b, s.id, 1, "z", &config(0)).await,
        Err(StoreError::Stale(2))
    ));
    let other = board(&store, &pool, "hall").await;
    assert!(matches!(
        store.screen(other, s.id).await,
        Err(StoreError::NotFound)
    ));
    assert!(matches!(
        store.replace_screen(other, s.id, 2, "z", &config(0)).await,
        Err(StoreError::NotFound)
    ));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn at_most_32_screens(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, "kitchen").await;
    let creations = (0..MAX_SCREENS + 4).map(|i| {
        let store = store.clone();
        async move { store.create_screen(b, &format!("s{i}"), &config(0)).await }
    });
    let results = futures_join_all(creations).await;
    let made = results.iter().filter(|r| r.is_ok()).count();
    assert_eq!(made, usize::try_from(MAX_SCREENS).expect("small"));
    assert!(
        results
            .iter()
            .filter_map(|r| r.as_ref().err())
            .all(|e| matches!(e, StoreError::TooMany))
    );
}

async fn futures_join_all<F: std::future::Future + Send + 'static>(
    futures: impl Iterator<Item = F>,
) -> Vec<F::Output>
where
    F::Output: Send + 'static,
{
    let handles: Vec<_> = futures.map(tokio::spawn).collect();
    let mut out = Vec::new();
    for h in handles {
        out.push(h.await.expect("task"));
    }
    out
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn apply_copies_and_survives_edit_and_delete(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, "kitchen").await;
    assert!(store.applied(b).await.expect("applied").is_none());
    let s = store
        .create_screen(b, "one", &config(1))
        .await
        .expect("create");
    assert!(matches!(
        store.apply(b, s.id, 2, &PANEL).await,
        Err(StoreError::Stale(1))
    ));
    let other_panel = Panel {
        width: 1,
        height: 1,
    };
    assert!(matches!(
        store.apply(b, s.id, 1, &other_panel).await,
        Err(StoreError::PanelChanged)
    ));
    assert!(store.applied(b).await.expect("applied").is_none());
    let at = store.apply(b, s.id, 1, &PANEL).await.expect("apply");
    let applied = store.applied(b).await.expect("applied").expect("some");
    assert_eq!(applied.screen_id, Some(s.id));
    assert_eq!(applied.applied_at, at);
    assert_eq!(applied.config, config(1));
    assert_eq!(
        store.applied_by_key(&key(b'k')).await.expect("by key"),
        Some(resolved(1))
    );
    assert_eq!(
        store
            .hello(&key(b'k'), "0.1.0", &PANEL)
            .await
            .expect("hello"),
        HelloOutcome::Board {
            id: b,
            name: Some("kitchen".into()),
            applied: Some(resolved(1)),
            timezone: "UTC".into(),
        }
    );

    // An edit after the apply does not change what the board was sent.
    store
        .replace_screen(b, s.id, 1, "one", &config(3))
        .await
        .expect("edit");
    assert_eq!(
        store
            .applied(b)
            .await
            .expect("applied")
            .expect("some")
            .config,
        config(1)
    );

    // A delete keeps the applied config and clears the screen's id.
    store.delete_screen(b, s.id).await.expect("delete");
    assert!(matches!(
        store.delete_screen(b, s.id).await,
        Err(StoreError::NotFound)
    ));
    let after = store.applied(b).await.expect("applied").expect("some");
    assert_eq!(after.screen_id, None);
    assert_eq!(after.config, config(1));
    let row = store.board(ACCOUNT, b).await.expect("board");
    assert_eq!(row.applied_screen_id, None);
    assert_eq!(row.applied_at, Some(at));
}

// An apply must not read an old MVCC snapshot while a writer is replacing the checked revision.
#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn apply_waits_for_a_concurrent_screen_write(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, "kitchen").await;
    let s = store
        .create_screen(b, "one", &config(0))
        .await
        .expect("create");
    let mut edit = pool.begin().await.expect("begin edit");
    sqlx::query("UPDATE screens SET revision = 2 WHERE id = $1")
        .bind(s.id)
        .execute(&mut *edit)
        .await
        .expect("uncommitted edit");
    let applying = store.clone();
    let apply = tokio::spawn(async move { applying.apply(b, s.id, 1, &PANEL).await });
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let blocked: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0)",
            )
            .fetch_one(&pool)
            .await
            .expect("blocked sessions");
            if blocked || apply.is_finished() {
                break;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("apply finishes or waits on the edit");
    edit.commit().await.expect("commit edit");
    assert!(matches!(
        apply.await.expect("apply task"),
        Err(StoreError::Stale(2))
    ));
    assert!(store.applied(b).await.expect("applied").is_none());
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn health_answers(pool: PgPool) {
    Store::from_pool(pool).health().await.expect("health");
    assert!(matches!(
        Store::from_pool(
            sqlx::postgres::PgPoolOptions::new()
                .acquire_timeout(std::time::Duration::from_secs(1))
                .connect_lazy("postgres://x@127.0.0.1:1/x")
                .expect("lazy")
        )
        .health()
        .await,
        Err(StoreError::Unavailable(_))
    ));
}

/// A config whose one placement's config is `inner` (spec 392).
fn with_inner(inner: &serde_json::Value) -> ScreenConfig {
    serde_json::from_value(json!({
        "panel": { "width": 64, "height": 32 },
        "placements": [{
            "id": "p0",
            "widget": { "namespace": "example", "name": "dot", "version": "1.0.0" },
            "x": 0, "y": 0, "width": 1, "height": 1, "z": 0, "config": inner
        }]
    }))
    .expect("a screen config")
}

/// U+0000 in string values only: top level, nested, in an array, in an object in an array.
fn nul_in_values() -> serde_json::Value {
    json!({
        "text": "a\u{0}b",
        "nested": { "deep": "\u{0}" },
        "list": ["x\u{0}", { "k": "\u{0}y" }],
        "literal": "\\u0000",
        "control": "\u{1}\n",
        "wide": "héllo ✓"
    })
}

/// U+0000 in object member names only.
fn nul_in_names() -> serde_json::Value {
    json!({
        "a\u{0}b": 1,
        "nested": { "\u{0}": true },
        "list": [{ "k\u{0}": "v" }],
        "\\u0000": "literal",
        "ctl\u{1}": "\n"
    })
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_config_columns_are_json(pool: PgPool) {
    for (table, column, nullable) in [
        ("screens", "config", "NO"),
        ("boards", "applied_config", "YES"),
        ("boards", "applied_resolved", "YES"),
    ] {
        let (kind, null): (String, String) = sqlx::query_as(
            "SELECT data_type, is_nullable FROM information_schema.columns
             WHERE table_name = $1 AND column_name = $2",
        )
        .bind(table)
        .bind(column)
        .fetch_one(&pool)
        .await
        .expect("column");
        assert_eq!(
            (kind.as_str(), null.as_str()),
            ("json", nullable),
            "{table}.{column}"
        );
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn u0000_round_trips_through_create_and_replace(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, "kitchen").await;
    for (i, inner) in [nul_in_values(), nul_in_names()].iter().enumerate() {
        let c = with_inner(inner);
        let made = store
            .create_screen(b, &format!("s{i}"), &c)
            .await
            .expect("create");
        assert_eq!(made.revision, 1);
        assert_eq!(made.config, c);
        assert_eq!(store.screen(b, made.id).await.expect("read").config, c);
        let other = with_inner(&json!({ "again": inner }));
        let replaced = store
            .replace_screen(b, made.id, 1, &format!("s{i}"), &other)
            .await
            .expect("replace");
        assert_eq!(replaced.revision, 2);
        assert_eq!(replaced.config, other);
        assert_eq!(store.screen(b, made.id).await.expect("read").config, other);
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn u0000_survives_apply_the_raw_fallback_edit_and_delete(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let b = board(&store, &pool, "kitchen").await;
    let c = with_inner(&nul_in_values());
    let s = store.create_screen(b, "one", &c).await.expect("create");
    store.apply(b, s.id, 1, &PANEL).await.expect("apply");
    assert_eq!(store.applied(b).await.expect("a").expect("some").config, c);
    let both = Some(ResolvedApplied {
        config: c.clone(),
        frames: Vec::new(),
    });
    assert_eq!(store.applied_by_key(&key(b'k')).await.expect("key"), both);

    // A resolved config that differs from the raw one.
    let r = with_inner(&nul_in_names());
    store
        .apply_resolved(b, s.id, 1, &PANEL, &r, &[])
        .await
        .expect("apply resolved");
    let applied = store.applied(b).await.expect("a").expect("some");
    assert_eq!(applied.config, c);
    let resolved_only = Some(ResolvedApplied {
        config: r.clone(),
        frames: Vec::new(),
    });
    assert_eq!(
        store.applied_by_key(&key(b'k')).await.expect("key"),
        resolved_only
    );
    let HelloOutcome::Board { applied: hello, .. } = store
        .hello(&key(b'k'), "0.1.0", &PANEL)
        .await
        .expect("hello")
    else {
        panic!("a board")
    };
    assert_eq!(hello, resolved_only);

    // With no resolved snapshot the raw one is read.
    sqlx::query("UPDATE boards SET applied_resolved = NULL WHERE id = $1")
        .bind(b)
        .execute(&pool)
        .await
        .expect("null");
    assert_eq!(store.applied_by_key(&key(b'k')).await.expect("key"), both);
    let HelloOutcome::Board { applied: hello, .. } = store
        .hello(&key(b'k'), "0.1.0", &PANEL)
        .await
        .expect("hello")
    else {
        panic!("a board")
    };
    assert_eq!(hello, both);

    // An edit leaves the snapshots; a delete clears only the screen id.
    store
        .replace_screen(b, s.id, 1, "one", &config(2))
        .await
        .expect("edit");
    assert_eq!(store.applied(b).await.expect("a").expect("some").config, c);
    store.delete_screen(b, s.id).await.expect("delete");
    let after = store.applied(b).await.expect("a").expect("some");
    assert_eq!((after.screen_id, after.config), (None, c));
    assert_eq!(store.applied_by_key(&key(b'k')).await.expect("key"), both);
}
