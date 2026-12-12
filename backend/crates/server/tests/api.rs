//! The server against a database and a WebSocket client playing the board (spec 217 AC-23, third
//! bullet): every route of AC-14 to AC-18 with its error codes, AC-7, AC-15 and the milestone path.

mod common;

use std::time::Duration;

use common::{
    Player, board, board_id, fixture, fixture_json, get, next_binary, reconnect, request,
    send_json, start, start_with,
};
use panelator_backend::catalogue::Catalogue;
use serde_json::{Value, json};
use sqlx::PgPool;

const WAIT: Duration = Duration::from_secs(3);
const NONE: Duration = Duration::from_millis(300);

fn one_placement() -> Value {
    fixture_json("screen-config-one-placement.json")
}

fn write(name: &str, config: &Value) -> Value {
    json!({ "name": name, "config": config })
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn boards_routes(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let empty = get(a, "/api/v0/boards").await;
    assert_eq!(
        (empty.status, empty.body.clone()),
        (200, json!({ "boards": [] }))
    );

    let ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let _hall = board(a, &backend.relay, "hall", 128, 64).await;
    let list = get(a, "/api/v0/boards").await;
    let boards = list.body["boards"].as_array().unwrap();
    assert_eq!(boards.len(), 2);
    assert_eq!(boards[0]["name"], "hall");
    let kitchen = &boards[1];
    assert_eq!(kitchen["panel"], json!({ "width": 64, "height": 32 }));
    assert_eq!(kitchen["firmware_version"], "0.4.1");
    assert_eq!(kitchen["connected"], true);
    assert_eq!(kitchen["applied"], Value::Null);
    let id = kitchen["id"].as_str().unwrap();
    assert!(uuid::Uuid::parse_str(id).is_ok() && id == id.to_lowercase());
    assert!(kitchen["last_hello_at"].as_str().unwrap().ends_with('Z'));

    let one = get(a, &format!("/api/v0/boards/{id}")).await;
    assert_eq!((one.status, &one.body), (200, kitchen));
    drop(ws);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        get(a, &format!("/api/v0/boards/{id}")).await.body["connected"],
        false
    );

    let missing = get(a, &format!("/api/v0/boards/{}", uuid::Uuid::new_v4())).await;
    assert_eq!(
        (missing.status, missing.body["error"].as_str()),
        (404, Some("not_found"))
    );
    let bad = get(a, "/api/v0/boards/not-a-uuid").await;
    assert_eq!(
        (bad.status, bad.body["error"].as_str()),
        (400, Some("bad_request"))
    );
    // A segment whose percent-decoding is not UTF-8 gets the same body.
    let not_utf8 = get(a, "/api/v0/boards/%FF").await;
    assert_eq!(
        (not_utf8.status, not_utf8.body["error"].as_str()),
        (400, Some("bad_request"))
    );
    assert!(not_utf8.body["message"].is_string());
    let nowhere = get(a, "/api/v0/nothing").await;
    assert_eq!(
        (nowhere.status, nowhere.body["error"].as_str()),
        (404, Some("not_found"))
    );
    let method = request(a, "DELETE", "/api/v0/boards", &[], None).await;
    assert_eq!(method.status, 405);
    assert!(method.body["message"].is_string());
    let health = get(a, "/healthz").await;
    assert_eq!(
        (health.status, health.body),
        (200, json!({ "status": "ok" }))
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn screens_routes(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let _ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let b = board_id(a, "kitchen").await;
    let screens = format!("/api/v0/boards/{b}/screens");

    let created = send_json(a, "POST", &screens, &write("Morning", &one_placement())).await;
    assert_eq!(created.status, 201, "{}", created.body);
    let s = created.body.clone();
    assert_eq!(s["revision"], 1);
    assert_eq!(s["board_id"], b.as_str());
    assert_eq!(s["config"], one_placement());
    let path = format!("{screens}/{}", s["id"].as_str().unwrap());

    let again = send_json(a, "POST", &screens, &write("Morning", &one_placement())).await;
    assert_eq!(
        (again.status, again.body["error"].as_str()),
        (409, Some("name_taken"))
    );
    let with_rev = send_json(
        a,
        "POST",
        &screens,
        &json!({ "name": "x", "config": one_placement(), "revision": 1 }),
    )
    .await;
    assert_eq!(with_rev.status, 400);
    let unknown = send_json(
        a,
        "POST",
        &screens,
        &json!({ "name": "x", "config": one_placement(), "colour": "red" }),
    )
    .await;
    assert_eq!(
        (unknown.status, unknown.body["error"].as_str()),
        (400, Some("bad_request"))
    );

    let not_utf8 = send_json(
        a,
        "PUT",
        &format!("{screens}/%C3%28"),
        &json!({ "name": "x", "config": one_placement(), "revision": 1 }),
    )
    .await;
    assert_eq!(
        (not_utf8.status, not_utf8.body["error"].as_str()),
        (400, Some("bad_request"))
    );

    let list = get(a, &screens).await;
    assert_eq!(list.body["screens"][0]["name"], "Morning");
    assert_eq!(list.body["screens"][0]["applied"], false);
    assert_eq!(get(a, &path).await.body, s);

    let mut evening = one_placement();
    evening["placements"][0]["config"]["format"] = json!("12h");
    let put = send_json(
        a,
        "PUT",
        &path,
        &json!({ "name": "Evening", "config": evening, "revision": 1 }),
    )
    .await;
    assert_eq!(put.status, 200, "{}", put.body);
    assert_eq!(put.body["revision"], 2);
    assert_eq!(put.body["name"], "Evening");
    let stale = send_json(
        a,
        "PUT",
        &path,
        &json!({ "name": "Late", "config": evening, "revision": 1 }),
    )
    .await;
    assert_eq!(stale.status, 409);
    assert_eq!(stale.body["error"], "stale");
    assert_eq!(stale.body["revision"], 2);
    let no_rev = send_json(a, "PUT", &path, &write("Late", &evening)).await;
    assert_eq!(no_rev.status, 400);

    // A screen asked for under another board is not found.
    let _hall = board(a, &backend.relay, "hall", 64, 32).await;
    let other = board_id(a, "hall").await;
    let elsewhere = format!(
        "/api/v0/boards/{other}/screens/{}",
        s["id"].as_str().unwrap()
    );
    assert_eq!(get(a, &elsewhere).await.status, 404);
    assert_eq!(
        request(a, "DELETE", &elsewhere, &[], None).await.status,
        404
    );
    assert_eq!(get(a, &format!("{screens}/zzz")).await.status, 400);
    assert_eq!(
        get(
            a,
            &format!("/api/v0/boards/{}/screens", uuid::Uuid::new_v4())
        )
        .await
        .status,
        404
    );

    // The limit of 32 screens.
    for i in 1..32 {
        let r = send_json(
            a,
            "POST",
            &screens,
            &write(
                &format!("s{i:02}"),
                &json!({ "panel": { "width": 64, "height": 32 }, "placements": [] }),
            ),
        )
        .await;
        assert_eq!(r.status, 201);
    }
    let full = send_json(a, "POST", &screens, &write("one more", &one_placement())).await;
    assert_eq!(
        (full.status, full.body["error"].as_str()),
        (409, Some("too_many"))
    );

    let deleted = request(a, "DELETE", &path, &[], None).await;
    assert_eq!(deleted.status, 204);
    assert_eq!(get(a, &path).await.status, 404);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_write_returns_every_problem(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let _ws = board(a, &backend.relay, "kitchen", 128, 64).await;
    let b = board_id(a, "kitchen").await;
    let config = json!({
        "panel": { "width": 64, "height": 32 },
        "placements": [
            { "id": "a", "widget": { "namespace": "example", "name": "nothing", "version": "1.0.0" },
              "x": 0, "y": 0, "width": 8, "height": 8, "z": 0, "config": {} },
            { "id": "b", "widget": { "namespace": "example", "name": "digital-clock", "version": "1.0.0" },
              "x": 0, "y": 0, "width": 32, "height": 32, "z": 0, "config": { "format": "1h" } },
            { "id": "b", "widget": { "namespace": "example", "name": "weather-ticker", "version": "0.3.1-beta.1" },
              "x": 0, "y": 0, "width": 40, "height": 16, "z": 1, "config": {} }
        ]
    });
    let r = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &write("bad\u{7}", &config),
    )
    .await;
    assert_eq!((r.status, r.body["error"].as_str()), (422, Some("invalid")));
    let pointers: Vec<&str> = r.body["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["pointer"].as_str().unwrap())
        .collect();
    for expected in [
        "/name",
        "/config/placements/2/id",
        "/config/panel",
        "/config/placements/0/widget",
        "/config/placements/1/width",
        "/config/placements/1/config/format",
        "/config/placements/2/config",
    ] {
        assert!(
            pointers.contains(&expected),
            "{expected} not in {pointers:?}"
        );
    }
    let empty = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &write(
            "",
            &json!({ "panel": { "width": 128, "height": 64 }, "placements": [] }),
        ),
    )
    .await;
    assert_eq!(empty.status, 422);
    assert_eq!(
        get(a, &format!("/api/v0/boards/{b}/screens")).await.body,
        json!({ "screens": [] })
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn apply_and_the_applied_screen(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let mut ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let b = board_id(a, "kitchen").await;
    let applied_path = format!("/api/v0/boards/{b}/applied");
    let none = get(a, &applied_path).await;
    assert_eq!(
        (none.status, none.body["error"].as_str()),
        (404, Some("not_found"))
    );

    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &write("Morning", &one_placement()),
    )
    .await
    .body;
    let path = format!("/api/v0/boards/{b}/screens/{}", s["id"].as_str().unwrap());
    // Saving sends nothing.
    assert_eq!(next_binary(&mut ws, NONE).await, None);

    let stale = send_json(
        a,
        "POST",
        &format!("{path}/apply"),
        &json!({ "revision": 2 }),
    )
    .await;
    assert_eq!(
        (stale.status, stale.body["revision"].clone()),
        (409, json!(1))
    );
    assert_eq!(get(a, &applied_path).await.status, 404);
    let bad = send_json(a, "POST", &format!("{path}/apply"), &json!({ "rev": 1 })).await;
    assert_eq!(bad.status, 400);

    let r = send_json(
        a,
        "POST",
        &format!("{path}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["pushed"], true);
    assert_eq!(
        next_binary(&mut ws, WAIT).await,
        Some(fixture("config-push-one-placement.cbor"))
    );
    let applied = get(a, &applied_path).await.body;
    assert_eq!(applied["screen_id"], s["id"]);
    assert_eq!(applied["applied_at"], r.body["applied_at"]);
    assert_eq!(applied["config"], one_placement());
    let listed = get(a, &format!("/api/v0/boards/{b}/screens")).await;
    assert_eq!(listed.body["screens"][0]["applied"], true);
    let board_now = get(a, &format!("/api/v0/boards/{b}")).await.body;
    assert_eq!(board_now["applied"]["screen_id"], s["id"]);

    // Applying again pushes again.
    let again = send_json(
        a,
        "POST",
        &format!("{path}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(again.status, 200);
    assert!(next_binary(&mut ws, WAIT).await.is_some());

    // An edit does not change what the board was sent; a delete keeps it and clears the id.
    let mut evening = one_placement();
    evening["placements"][0]["config"]["format"] = json!("12h");
    send_json(
        a,
        "PUT",
        &path,
        &json!({ "name": "Morning", "config": evening, "revision": 1 }),
    )
    .await;
    assert_eq!(next_binary(&mut ws, NONE).await, None);
    assert_eq!(get(a, &applied_path).await.body["config"], one_placement());
    assert_eq!(request(a, "DELETE", &path, &[], None).await.status, 204);
    assert_eq!(next_binary(&mut ws, NONE).await, None);
    let after = get(a, &applied_path).await.body;
    assert_eq!(
        (after["screen_id"].clone(), after["config"].clone()),
        (Value::Null, one_placement())
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn apply_checks_again_against_the_board_as_it_is(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let player = ws.player.clone();
    let b = board_id(a, "kitchen").await;
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &write("Morning", &one_placement()),
    )
    .await
    .body;
    drop(ws);
    // The board comes back with another panel.
    let _ws = reconnect(a, &backend.relay, &player, 128, 64).await;
    let path = format!(
        "/api/v0/boards/{b}/screens/{}/apply",
        s["id"].as_str().unwrap()
    );
    let r = send_json(a, "POST", &path, &json!({ "revision": 1 })).await;
    assert_eq!(
        (r.status, r.body["problems"][0]["pointer"].as_str()),
        (422, Some("/config/panel"))
    );
    assert_eq!(
        get(a, &format!("/api/v0/boards/{b}/applied")).await.status,
        404
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_milestone_path(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let push = fixture("config-push-one-placement.cbor");
    let mut ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let player = ws.player.clone();
    assert_eq!(next_binary(&mut ws, NONE).await, None);
    let b = board_id(a, "kitchen").await;
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &write("Morning", &one_placement()),
    )
    .await
    .body;
    let apply = format!(
        "/api/v0/boards/{b}/screens/{}/apply",
        s["id"].as_str().unwrap()
    );
    assert_eq!(
        send_json(a, "POST", &apply, &json!({ "revision": 1 }))
            .await
            .body["pushed"],
        true
    );
    assert_eq!(next_binary(&mut ws, WAIT).await, Some(push.clone()));

    // Disconnect, reconnect: the push again.
    drop(ws);
    tokio::time::sleep(Duration::from_millis(200)).await;
    let mut ws = reconnect(a, &backend.relay, &player, 64, 32).await;
    assert_eq!(next_binary(&mut ws, WAIT).await, Some(push));
    drop(ws);
    tokio::time::sleep(Duration::from_millis(200)).await;

    // Applied while away: arrives on the next hello.
    let mut evening = one_placement();
    evening["placements"][0]["config"]["format"] = json!("12h");
    let path = format!("/api/v0/boards/{b}/screens/{}", s["id"].as_str().unwrap());
    send_json(
        a,
        "PUT",
        &path,
        &json!({ "name": "Morning", "config": evening, "revision": 1 }),
    )
    .await;
    let away = send_json(
        a,
        "POST",
        &format!("{path}/apply"),
        &json!({ "revision": 2 }),
    )
    .await;
    assert_eq!(away.body["pushed"], false);
    let mut ws = reconnect(a, &backend.relay, &player, 64, 32).await;
    let got = next_binary(&mut ws, WAIT).await.expect("a push on hello");
    let expected = panelator_wire::encode(&panelator_wire::BackendMessage::ConfigPush(
        panelator_wire::ConfigPush {
            screen: panelator_wire::BoardScreen::from_screen_config(
                &serde_json::from_value(evening).unwrap(),
            )
            .unwrap(),
        },
    ));
    assert_eq!(got, expected);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn origins_media_types_and_sizes(pool: PgPool) {
    let dir = common::manifests_dir();
    let backend = start_with(pool, Some(dir.path()), &["http://editor.test:5173"]).await;
    let a = backend.addr;
    let own = format!("http://{a}");
    let ok = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("origin", own.as_str())],
        None,
    )
    .await;
    assert_eq!(ok.status, 200);
    assert!(ok.headers.get("access-control-allow-origin").is_none());
    let behind_proxy = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("origin", "https://panel.test"), ("host", "panel.test")],
        None,
    )
    .await;
    assert_eq!(behind_proxy.status, 200);
    let other_port = request(
        a,
        "GET",
        "/api/v0/boards",
        &[
            ("origin", "https://panel.test:8443"),
            ("host", "panel.test"),
        ],
        None,
    )
    .await;
    assert_eq!(
        (other_port.status, other_port.body["error"].as_str()),
        (403, Some("forbidden_origin"))
    );
    let foreign = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("origin", "http://evil.test")],
        None,
    )
    .await;
    assert_eq!(
        (foreign.status, foreign.body["error"].as_str()),
        (403, Some("forbidden_origin"))
    );
    let allowed = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("origin", "http://editor.test:5173")],
        None,
    )
    .await;
    assert_eq!(allowed.status, 200);
    assert_eq!(
        allowed.headers["access-control-allow-origin"],
        "http://editor.test:5173"
    );
    let preflight = request(
        a,
        "OPTIONS",
        "/api/v0/boards",
        &[
            ("origin", "http://editor.test:5173"),
            ("access-control-request-method", "POST"),
        ],
        None,
    )
    .await;
    assert_eq!(preflight.status, 204);
    assert_eq!(
        preflight.headers["access-control-allow-origin"],
        "http://editor.test:5173"
    );
    assert!(
        preflight.headers["access-control-allow-methods"]
            .to_str()
            .unwrap()
            .contains("PUT")
    );

    // A foreign origin changes nothing.
    let _ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let b = board_id(a, "kitchen").await;
    let screens = format!("/api/v0/boards/{b}/screens");
    let body = serde_json::to_vec(&write("x", &one_placement())).unwrap();
    let r = request(
        a,
        "POST",
        &screens,
        &[("origin", "http://evil.test")],
        Some(body.clone()),
    )
    .await;
    assert_eq!(r.status, 403);
    let r = request(
        a,
        "POST",
        &screens,
        &[
            ("content-type", "text/plain"),
            ("origin", "http://editor.test:5173"),
        ],
        Some(body),
    )
    .await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (415, Some("unsupported_media_type"))
    );
    assert_eq!(
        r.headers["access-control-allow-origin"],
        "http://editor.test:5173"
    );
    let big = vec![b' '; 1024 * 1024 + 1];
    let r = request(
        a,
        "POST",
        &screens,
        &[("origin", "http://editor.test:5173")],
        Some(big),
    )
    .await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (413, Some("payload_too_large"))
    );
    assert_eq!(
        r.headers["access-control-allow-origin"],
        "http://editor.test:5173"
    );
    assert_eq!(get(a, &screens).await.body, json!({ "screens": [] }));

    // A relay upgrade with any Origin but an allowed one is refused, its own included.
    for origin in [own.as_str(), "http://evil.test"] {
        let mut req =
            tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(
                format!("ws://{a}/relay"),
            )
            .unwrap();
        req.headers_mut().insert("origin", origin.parse().unwrap());
        let e = tokio_tungstenite::connect_async(req).await.unwrap_err();
        match e {
            tokio_tungstenite::tungstenite::Error::Http(r) => assert_eq!(r.status(), 403),
            other => panic!("{other}"),
        }
    }
    assert!(!backend.relay.is_connected(&Player::new().key));
    backend.stop().await;
}

#[tokio::test]
async fn the_catalogue() {
    let dir = common::manifests_dir();
    let catalogue = Catalogue::load(dir.path()).expect("the accepted fixtures load");
    let names: Vec<_> = catalogue.manifests().into_iter().map(|m| m.name).collect();
    assert_eq!(names, ["digital-clock", "weather-ticker"]);
    // A manifest directly in the directory counts too, and a duplicate stops the load.
    std::fs::write(
        dir.path().join("manifest.json"),
        fixture("widget-manifest-fixed-size.json"),
    )
    .unwrap();
    let e = Catalogue::load(dir.path()).err().expect("a duplicate");
    assert!(e.0.contains("manifest.json"), "{}", e.0);

    let bad = tempfile::tempdir().unwrap();
    std::fs::create_dir(bad.path().join("w")).unwrap();
    std::fs::write(
        bad.path().join("w/manifest.json"),
        fixture("widget-manifest-default-above-max.json"),
    )
    .unwrap();
    let e = Catalogue::load(bad.path()).err().expect("invalid");
    assert!(e.0.contains("w/manifest.json"), "{}", e.0);

    // A config_schema that refers outside itself does not compile.
    let mut outside = fixture_json("widget-manifest-fixed-size.json");
    outside["config_schema"] = json!({ "$ref": "https://example.com/schema.json" });
    std::fs::write(
        bad.path().join("w/manifest.json"),
        serde_json::to_vec(&outside).unwrap(),
    )
    .unwrap();
    assert!(Catalogue::load(bad.path()).is_err());
    let mut file_ref = fixture_json("widget-manifest-fixed-size.json");
    file_ref["config_schema"] = json!({ "$ref": "file:///etc/passwd" });
    std::fs::write(
        bad.path().join("w/manifest.json"),
        serde_json::to_vec(&file_ref).unwrap(),
    )
    .unwrap();
    assert!(Catalogue::load(bad.path()).is_err());
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn widgets_route(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let r = get(backend.addr, "/api/v0/widgets").await;
    assert_eq!(r.status, 200);
    let names: Vec<_> = r.body["widgets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w["name"].clone())
        .collect();
    assert_eq!(names, [json!("digital-clock"), json!("weather-ticker")]);
    backend.stop().await;
    let bare = start_with(pool, None, &[]).await;
    assert_eq!(
        get(bare.addr, "/api/v0/widgets").await.body,
        json!({ "widgets": [] })
    );
    bare.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_unreachable_store_is_unavailable(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    pool.close().await;
    let r = get(backend.addr, "/api/v0/boards").await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (503, Some("unavailable"))
    );
    let h = get(backend.addr, "/healthz").await;
    assert_eq!(h.status, 503);
    backend.stop().await;
}

/// The image's catalogue: every `widgets/*/manifest.json` of the repository loads (spec 217 AC-15,
/// AC-21).
#[tokio::test]
async fn the_built_in_manifests_load() {
    let widgets = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../widgets");
    let catalogue = Catalogue::load(&widgets).expect("the built-in manifests");
    let expected = std::fs::read_dir(&widgets)
        .unwrap()
        .filter(|e| e.as_ref().unwrap().path().join("manifest.json").is_file())
        .count();
    assert_eq!(catalogue.manifests().len(), expected);
}
