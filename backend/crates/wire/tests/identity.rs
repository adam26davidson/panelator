//! The identity messages of spec 232 AC-1 and AC-2: round trips, rejected fixtures and `validate`.

use panelator_wire::fixtures::{FIXTURE_PUBLIC_KEY, FIXTURE_SIGNATURE, fixture_nonce};
use panelator_wire::{
    Auth, BackendMessage, BoardMessage, Challenge, ClaimCode, Claimed, DecodeError, base64url,
    board_name_problems, decode_backend_message, decode_base64url, decode_board_message, encode,
};

fn auth(key: &str, signature: &str) -> Auth {
    Auth {
        public_key: key.into(),
        signature: signature.into(),
    }
}

#[test]
fn each_variant_round_trips() {
    let board = BoardMessage::Auth(auth(FIXTURE_PUBLIC_KEY, FIXTURE_SIGNATURE));
    assert_eq!(decode_board_message(&encode(&board)), Ok(board));
    for message in [
        BackendMessage::Challenge(Challenge {
            nonce: base64url(&fixture_nonce()),
        }),
        BackendMessage::ClaimCode(ClaimCode {
            code: "0123-ABCD".into(),
        }),
        BackendMessage::Claimed(Claimed { name: "a".into() }),
        BackendMessage::FactoryReset,
    ] {
        assert_eq!(decode_backend_message(&encode(&message)), Ok(message));
    }
}

#[test]
fn factory_reset_is_a_map_of_type_only() {
    let mut want = vec![0xa1, 0x64];
    want.extend(b"type");
    want.push(0x6d);
    want.extend(b"factory_reset");
    assert_eq!(encode(&BackendMessage::FactoryReset), want);
}

#[test]
fn base64url_is_canonical() {
    assert_eq!(base64url(&[0xfb, 0xff]), "-_8");
    assert_eq!(decode_base64url("-_8", 2), Some(vec![0xfb, 0xff]));
    // The unused bits of the last character are not zero.
    assert_eq!(decode_base64url("-_9", 2), None);
    assert_eq!(decode_base64url("-_8=", 2), None);
    assert_eq!(decode_base64url("-_+", 2), None);
    assert_eq!(decode_base64url("-_8", 3), None);
}

#[test]
fn auth_validate_refuses_each_break() {
    assert_eq!(
        auth(FIXTURE_PUBLIC_KEY, FIXTURE_SIGNATURE).validate(),
        Ok(())
    );
    let short = &FIXTURE_PUBLIC_KEY[..86];
    assert!(auth(short, FIXTURE_SIGNATURE).validate().is_err());
    // A key whose first byte is 0x03, with 65 bytes.
    let mut bytes = decode_base64url(FIXTURE_PUBLIC_KEY, 65).expect("a key");
    bytes[0] = 0x03;
    let problems = auth(&base64url(&bytes), FIXTURE_SIGNATURE)
        .validate()
        .expect_err("refused");
    assert_eq!(problems[0].pointer, "/public_key");
    let mut loose = FIXTURE_SIGNATURE.to_owned();
    loose.pop();
    loose.push('B');
    let problems = auth(FIXTURE_PUBLIC_KEY, &loose)
        .validate()
        .expect_err("refused");
    assert_eq!(problems[0].pointer, "/signature");
}

#[test]
fn rejected_values_decode_as_limit() {
    let bad = BoardMessage::Auth(auth(&FIXTURE_PUBLIC_KEY[..86], FIXTURE_SIGNATURE));
    assert!(matches!(
        decode_board_message(&encode(&bad)),
        Err(DecodeError::Limit(_))
    ));
    for code in ["7k2m-9qxd", "7K2M9QXD", "7K2U-9QXD", "7K2M-9QXD-"] {
        let bad = BackendMessage::ClaimCode(ClaimCode { code: code.into() });
        assert!(
            matches!(
                decode_backend_message(&encode(&bad)),
                Err(DecodeError::Limit(_))
            ),
            "{code}"
        );
    }
    let bad = BackendMessage::Challenge(Challenge {
        nonce: "AAAA".into(),
    });
    assert!(matches!(
        decode_backend_message(&encode(&bad)),
        Err(DecodeError::Limit(_))
    ));
}

#[test]
fn board_names() {
    for good in ["a", "Kitchen panel", &"x".repeat(32), "a  b", "~!"] {
        assert!(board_name_problems("/name", good).is_empty(), "{good:?}");
    }
    for bad in [
        "",
        " a",
        "a ",
        " ",
        &"x".repeat(33),
        "tab\there",
        "caf\u{e9}",
        "a\u{7f}",
    ] {
        let problems = board_name_problems("/name", bad);
        assert!(!problems.is_empty(), "{bad:?}");
        assert!(problems.iter().all(|p| p.pointer == "/name"));
        let claimed = BackendMessage::Claimed(Claimed { name: bad.into() });
        assert!(
            matches!(
                decode_backend_message(&encode(&claimed)),
                Err(DecodeError::Limit(_))
            ),
            "{bad:?}"
        );
    }
}
