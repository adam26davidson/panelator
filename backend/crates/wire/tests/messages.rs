//! The relay messages, their CBOR form and the config push's conversion (spec 210 AC-6, AC-7).

use ciborium::Value as Cbor;
use panelator_wire::{
    BackendMessage, BoardMessage, BoardScreen, DecodeError, Hello, Panel, ScreenConfig,
    decode_backend_message, decode_board_message, encode, fixtures,
};
use serde_json::json;

fn hello() -> BoardMessage {
    BoardMessage::Hello(Hello {
        firmware_version: "1.0".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
        assets: None,
    })
}

fn cbor(value: &Cbor) -> Vec<u8> {
    let mut out = Vec::new();
    ciborium::into_writer(value, &mut out).expect("encodes");
    out
}

fn text(s: &str) -> Cbor {
    Cbor::Text(s.into())
}

#[test]
fn exact_bytes_of_a_hello() {
    let mut want = vec![0xa3, 0x64];
    want.extend(b"type");
    want.push(0x65);
    want.extend(b"hello");
    want.push(0x70);
    want.extend(b"firmware_version");
    want.push(0x63);
    want.extend(b"1.0");
    want.push(0x65);
    want.extend(b"panel");
    want.extend([0xa2, 0x65]);
    want.extend(b"width");
    want.extend([0x18, 64, 0x66]);
    want.extend(b"height");
    want.extend([0x18, 32]);
    assert_eq!(encode(&hello()), want);
    assert_eq!(decode_board_message(&want), Ok(hello()));
}

#[test]
fn members_in_any_order() {
    let value = Cbor::Map(vec![
        (
            text("panel"),
            Cbor::Map(vec![
                (text("height"), 32.into()),
                (text("width"), 64.into()),
            ]),
        ),
        (text("firmware_version"), text("1.0")),
        (text("type"), text("hello")),
    ]);
    assert_eq!(decode_board_message(&cbor(&value)), Ok(hello()));
}

fn kind<T>(result: Result<T, DecodeError>) -> &'static str {
    result.err().map_or("ok", |e| e.kind())
}

#[test]
fn error_kinds() {
    let good = encode(&hello());
    assert_eq!(
        kind(decode_board_message(&good[..good.len() - 1])),
        "malformed"
    );
    assert_eq!(kind(decode_board_message(&[0xff])), "malformed");
    let mut trailing = good.clone();
    trailing.push(0);
    assert_eq!(
        decode_board_message(&trailing),
        Err(DecodeError::TrailingBytes(1))
    );
    let other = cbor(&Cbor::Map(vec![(text("type"), text("telemetry"))]));
    assert_eq!(
        decode_board_message(&other),
        Err(DecodeError::UnknownType("telemetry".into()))
    );
    let config_push = cbor(&Cbor::Map(vec![(text("type"), text("config_push"))]));
    assert_eq!(kind(decode_board_message(&config_push)), "unknown-type");
    assert_eq!(kind(decode_backend_message(&good)), "unknown-type");

    let shape = |value: Cbor| match decode_board_message(&cbor(&value)) {
        Err(DecodeError::Shape { field, .. }) => field,
        other => panic!("{other:?}"),
    };
    let panel = Cbor::Map(vec![
        (text("width"), 64.into()),
        (text("height"), 32.into()),
    ]);
    assert_eq!(
        shape(Cbor::Map(vec![(text("firmware_version"), text("1"))])),
        "/type"
    );
    assert_eq!(
        shape(Cbor::Map(vec![
            (text("type"), text("hello")),
            (text("firmware_version"), text("1"))
        ])),
        "/panel"
    );
    assert_eq!(
        shape(Cbor::Map(vec![
            (text("type"), text("hello")),
            (text("firmware_version"), 1.into()),
            (text("panel"), panel.clone()),
        ])),
        "/firmware_version"
    );
    assert_eq!(
        shape(Cbor::Map(vec![
            (text("type"), text("hello")),
            (text("firmware_version"), text("1")),
            (text("panel"), panel.clone()),
            (text("extra"), Cbor::Bool(true)),
        ])),
        "/extra"
    );
    assert_eq!(
        shape(Cbor::Map(vec![
            (text("type"), text("hello")),
            (text("firmware_version"), text("1")),
            (
                text("panel"),
                Cbor::Map(vec![
                    (text("width"), 70000.into()),
                    (text("height"), 1.into())
                ])
            ),
        ])),
        "/panel/width"
    );

    let limit = |version: &str, width: u16| match decode_board_message(&encode(
        &BoardMessage::Hello(Hello {
            firmware_version: version.into(),
            panel: Panel { width, height: 1 },
            assets: None,
        }),
    )) {
        Err(DecodeError::Limit(problems)) => {
            problems.into_iter().map(|p| p.pointer).collect::<Vec<_>>()
        }
        other => panic!("{other:?}"),
    };
    assert_eq!(limit("", 1), ["/firmware_version"]);
    assert_eq!(limit("é", 1), ["/firmware_version"]);
    assert_eq!(limit(&"v".repeat(65), 1), ["/firmware_version"]);
    assert_eq!(limit("1.0", 0), ["/panel/width"]);
    assert_eq!(limit("1.0", 16385), ["/panel/width"]);
}

#[test]
fn config_push_limits() {
    let three = &fixtures::screen_configs()[2].1;
    let mut screen = BoardScreen::from_screen_config(three).expect("valid");
    screen.placements[1].width = 5000;
    screen.placements[0].id = "A_B".into();
    let push = BackendMessage::ConfigPush(panelator_wire::ConfigPush { screen });
    match decode_backend_message(&encode(&push)) {
        Err(DecodeError::Limit(problems)) => {
            let got: Vec<_> = problems.iter().map(|p| p.pointer.as_str()).collect();
            assert!(got.contains(&"/screen/placements/0/id"), "{got:?}");
            assert!(got.contains(&"/screen/placements/1/width"), "{got:?}");
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn conversion() {
    for (stem, screen) in fixtures::screen_configs() {
        let board = BoardScreen::from_screen_config(&screen).expect(stem);
        assert_eq!(board.panel, screen.panel);
        assert_eq!(board.placements.len(), screen.placements.len());
        for (b, s) in board.placements.iter().zip(&screen.placements) {
            assert_eq!(
                (&b.id, &b.widget, b.x, b.y, b.width, b.height, b.z),
                (&s.id, &s.widget, s.x, s.y, s.width, s.height, s.z)
            );
            assert_eq!(
                b.config,
                panelator_wire::canonical_json(&s.config).expect("canonical")
            );
        }
        assert_eq!(board.validate(), Ok(()));
    }
    let three = &fixtures::screen_configs()[2].1;
    let board = BoardScreen::from_screen_config(three).expect("valid");
    assert_eq!(
        board.placements[1].config,
        r#"{"city":"Zürich","colours":[{"name":"cold","rgb":[0,128,255]},{"name":"hot","rgb":[255,64,0]}],"label":"Météo ☀","note":null,"scroll_speed":1.25,"show_icon":true,"thresholds":[-10,0,25.5,1e-7],"units":{"temperature":"celsius","wind":"km/h"}}"#
    );
    let bad: ScreenConfig = serde_json::from_value(json!({
        "panel": { "width": 16, "height": 16 },
        "placements": [{
            "id": "a", "widget": { "namespace": "example", "name": "dot", "version": "1.0.0" },
            "x": 10, "y": 0, "width": 8, "height": 8, "z": 0, "config": {}
        }]
    }))
    .expect("shape");
    let problems = BoardScreen::from_screen_config(&bad).expect_err("refused");
    assert_eq!(problems, bad.validate().expect_err("refused"));
}
