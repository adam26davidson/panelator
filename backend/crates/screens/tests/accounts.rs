//! The account tables against a real Postgres (spec 231 AC-18, first bullet): AC-2's constraints,
//! the cascade and the catalogue test of AC-14, single use of a link and of an attempt under two
//! concurrent requests, AC-15's deletions.

use panelator_screens::{LinkOutcome, Store};
use panelator_wire::api::LoginKind;
use sqlx::PgPool;
use time::{Duration, OffsetDateTime};

fn now() -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(1_800_000_000).expect("a time")
}

fn h(n: u8) -> Vec<u8> {
    vec![n; 32]
}

async fn link(store: &Store, email: &str, n: u8, at: OffsetDateTime) -> LinkOutcome {
    store
        .create_login_link(email, &h(n), at, at + Duration::minutes(15), 5, 500)
        .await
        .expect("a link")
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_constraints_hold(pool: PgPool) {
    let bad = [
        "INSERT INTO accounts (id, email, created_at, last_login_at) VALUES (gen_random_uuid(), 'A@x.y', now(), now())",
        "INSERT INTO sessions (id, account_id, token_hash, created_at, last_seen_at, expires_at) VALUES (gen_random_uuid(), gen_random_uuid(), '\\x00', now(), now(), now())",
        "INSERT INTO login_links (id, email, token_hash, created_at, expires_at) VALUES (gen_random_uuid(), 'a@x.y', '\\x00', now(), now())",
        "INSERT INTO oauth_attempts (id, provider, state_hash, pkce_verifier, created_at, expires_at) VALUES (gen_random_uuid(), 'facebook', decode(repeat('00', 32), 'hex'), 'v', now(), now())",
    ];
    for sql in bad {
        assert!(sqlx::query(sql).execute(&pool).await.is_err(), "{sql}");
    }
    let store = Store::from_pool(pool.clone());
    let a = store
        .sign_in_identity("google", "sub-1", Some("a@x.y"), now(), &h(1), now())
        .await
        .expect("sign in")
        .expect("an account");
    for (provider, subject) in [
        ("facebook", "s".to_string()),
        ("github", String::new()),
        ("github", "s".repeat(256)),
    ] {
        let r = sqlx::query("INSERT INTO login_identities (account_id, provider, subject, created_at) VALUES ($1, $2, $3, now())")
            .bind(a.id)
            .bind(provider)
            .bind(subject)
            .execute(&pool)
            .await;
        assert!(r.is_err(), "{provider}");
    }
    let dup = sqlx::query("INSERT INTO login_identities (account_id, provider, subject, created_at) VALUES ($1, 'google', 'sub-1', now())")
        .bind(a.id)
        .execute(&pool)
        .await;
    assert!(dup.is_err(), "unique (provider, subject)");
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn every_account_column_cascades(pool: PgPool) {
    // AC-14: a later child that gives an account something to own is held to delete-account.
    let rows: Vec<(String, String, bool)> = sqlx::query_as(
        r"SELECT c.table_name::text, c.column_name::text,
                  EXISTS (
                    SELECT 1 FROM pg_constraint k
                    JOIN pg_class t ON t.oid = k.conrelid
                    JOIN pg_namespace n ON n.oid = t.relnamespace
                    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (k.conkey)
                    WHERE k.contype = 'f' AND k.confdeltype = 'c'
                      AND k.confrelid = 'accounts'::regclass
                      AND n.nspname = c.table_schema AND t.relname = c.table_name
                      AND a.attname = c.column_name
                  )
           FROM information_schema.columns c
           WHERE c.table_schema = current_schema()
             AND (c.column_name = 'account_id' OR c.column_name LIKE '%\_account\_id')",
    )
    .fetch_all(&pool)
    .await
    .expect("the catalogue");
    assert!(
        rows.len() >= 2,
        "the catalogue query finds the columns: {rows:?}"
    );
    let wrong: Vec<_> = rows.iter().filter(|r| !r.2).collect();
    assert!(
        wrong.is_empty(),
        "these columns lack a foreign key to accounts with ON DELETE CASCADE: {wrong:?}"
    );
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn delete_account_wipes_everything(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let a = store
        .sign_in_identity(
            "github",
            "42",
            Some("a@x.y"),
            now(),
            &h(1),
            now() + Duration::days(30),
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(a.logins, vec![LoginKind::Email, LoginKind::Github]);
    let b = store
        .sign_in_identity(
            "github",
            "43",
            Some("b@x.y"),
            now(),
            &h(2),
            now() + Duration::days(30),
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(link(&store, "a@x.y", 3, now()).await, LinkOutcome::Created);
    assert_eq!(link(&store, "b@x.y", 4, now()).await, LinkOutcome::Created);
    assert!(store.delete_account(a.id).await.unwrap().is_some());
    assert!(store.delete_account(a.id).await.unwrap().is_none());
    for (table, left) in [
        ("login_identities", 1),
        ("sessions", 1),
        ("login_links", 1),
        ("accounts", 1),
    ] {
        let n: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(n, left, "{table}");
    }
    assert!(store.account(b.id).await.unwrap().is_some());
    assert!(store.find_session(&h(1), now()).await.unwrap().is_none());
    // The address can sign up again as a new account.
    let again = store
        .sign_in_identity(
            "google",
            "9",
            Some("a@x.y"),
            now(),
            &h(5),
            now() + Duration::days(30),
        )
        .await
        .unwrap()
        .unwrap();
    assert_ne!(again.id, a.id);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_link_is_used_once_under_two_requests(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    assert_eq!(link(&store, "a@x.y", 1, now()).await, LinkOutcome::Created);
    let go = |n: u8| {
        let store = store.clone();
        async move {
            store
                .consume_login_link(
                    &h(1),
                    now() + Duration::minutes(1),
                    &h(n),
                    now() + Duration::days(30),
                )
                .await
                .unwrap()
        }
    };
    let (x, y) = tokio::join!(tokio::spawn(go(10)), tokio::spawn(go(11)));
    let wins = [x.unwrap(), y.unwrap()]
        .iter()
        .filter(|r| r.is_some())
        .count();
    assert_eq!(wins, 1);
    let accounts: i64 = sqlx::query_scalar("SELECT count(*) FROM accounts")
        .fetch_one(&pool)
        .await
        .unwrap();
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!((accounts, sessions), (1, 1));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_expired_or_unknown_link_signs_nobody_in(pool: PgPool) {
    let store = Store::from_pool(pool);
    link(&store, "a@x.y", 1, now()).await;
    let late = now() + Duration::minutes(15);
    assert!(
        store
            .consume_login_link(&h(1), late, &h(9), late)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        store
            .consume_login_link(&h(2), now(), &h(9), late)
            .await
            .unwrap()
            .is_none()
    );
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn link_limits(pool: PgPool) {
    let store = Store::from_pool(pool);
    for n in 0..5 {
        assert_eq!(link(&store, "a@x.y", n, now()).await, LinkOutcome::Created);
    }
    assert_eq!(
        link(&store, "a@x.y", 50, now()).await,
        LinkOutcome::AddressLimit
    );
    assert_eq!(
        link(&store, "a@x.y", 51, now() + Duration::minutes(61)).await,
        LinkOutcome::Created
    );
    let r = store
        .create_login_link("b@x.y", &h(60), now(), now(), 5, 5)
        .await
        .unwrap();
    assert_eq!(r, LinkOutcome::GlobalLimit);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_attempt_is_taken_once_under_two_requests(pool: PgPool) {
    let store = Store::from_pool(pool);
    store
        .create_attempt(
            "google",
            &h(1),
            "verifier",
            now(),
            now() + Duration::minutes(10),
        )
        .await
        .unwrap();
    let go = || {
        let store = store.clone();
        async move { store.take_attempt(&h(1)).await.unwrap() }
    };
    let (x, y) = tokio::join!(tokio::spawn(go()), tokio::spawn(go()));
    let got: Vec<_> = [x.unwrap(), y.unwrap()].into_iter().flatten().collect();
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].provider, "google");
    assert_eq!(got[0].pkce_verifier, "verifier");
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn identities_link_by_verified_address_and_never_move(pool: PgPool) {
    let store = Store::from_pool(pool);
    let t = now();
    let exp = t + Duration::days(30);
    let by_link = store
        .consume_login_link(&h(1), t, &h(2), exp)
        .await
        .unwrap();
    assert!(by_link.is_none());
    link(&store, "a@x.y", 1, t).await;
    let a = store
        .consume_login_link(&h(1), t, &h(2), exp)
        .await
        .unwrap()
        .unwrap();
    let g = store
        .sign_in_identity("google", "s1", Some("a@x.y"), t, &h(3), exp)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(g.id, a.id);
    assert_eq!(g.logins, vec![LoginKind::Email, LoginKind::Google]);
    // The identity wins over a changed address; it does not move.
    let g2 = store
        .sign_in_identity("google", "s1", Some("other@x.y"), t, &h(4), exp)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(g2.id, a.id);
    // An unknown identity with no verified address is refused.
    assert!(
        store
            .sign_in_identity("github", "7", None, t, &h(5), exp)
            .await
            .unwrap()
            .is_none()
    );
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_sweep_deletes_what_expired(pool: PgPool) {
    let store = Store::from_pool(pool.clone());
    let t = now();
    store
        .sign_in_identity(
            "google",
            "s",
            Some("a@x.y"),
            t,
            &h(1),
            t + Duration::days(30),
        )
        .await
        .unwrap();
    store
        .sign_in_identity(
            "google",
            "s",
            Some("a@x.y"),
            t,
            &h(2),
            t + Duration::days(1),
        )
        .await
        .unwrap();
    link(&store, "a@x.y", 3, t).await;
    link(&store, "a@x.y", 4, t + Duration::minutes(50)).await;
    store
        .create_attempt("github", &h(5), "v", t, t + Duration::minutes(10))
        .await
        .unwrap();
    store
        .create_attempt(
            "github",
            &h(6),
            "v",
            t + Duration::minutes(50),
            t + Duration::minutes(60),
        )
        .await
        .unwrap();
    let swept = store.sweep(t + Duration::days(2), &[]).await.unwrap();
    assert_eq!((swept.sessions, swept.links, swept.attempts), (1, 2, 2));
    let swept = store.sweep(t + Duration::minutes(70), &[]).await.unwrap();
    assert_eq!((swept.sessions, swept.links, swept.attempts), (0, 0, 0));
    let first = store.sweep(t + Duration::minutes(5), &[]).await.unwrap();
    assert_eq!(first.links, 0);
    let identities: i64 = sqlx::query_scalar("SELECT count(*) FROM login_identities")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(identities, 1);
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn sessions_expire_and_slide(pool: PgPool) {
    let store = Store::from_pool(pool);
    let t = now();
    store
        .sign_in_identity(
            "google",
            "s",
            Some("a@x.y"),
            t,
            &h(1),
            t + Duration::days(30),
        )
        .await
        .unwrap();
    assert!(
        store
            .find_session(&h(1), t + Duration::days(29))
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        store
            .find_session(&h(1), t + Duration::days(30))
            .await
            .unwrap()
            .is_none()
    );
    store
        .touch_session(&h(1), t + Duration::days(29), t + Duration::days(59))
        .await
        .unwrap();
    let s = store
        .find_session(&h(1), t + Duration::days(40))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(s.last_seen_at, t + Duration::days(29));
    store.delete_session(&h(1)).await.unwrap();
    assert!(store.find_session(&h(1), t).await.unwrap().is_none());
}
