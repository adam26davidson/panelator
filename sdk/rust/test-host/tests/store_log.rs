//! The key-value store and the log imports (spec 374), through small WAT modules.

mod common;

use common::Wat;
use panelator_test_host::host::{Instance, KvStore, Setup};
use std::fmt::Write as _;

const IMPORTS: &str = r#"
(import "panelator" "kv_get" (func $kv_get (param i32 i32 i32 i32) (result i32)))
(import "panelator" "kv_set" (func $kv_set (param i32 i32 i32 i32) (result i32)))
(import "panelator" "kv_delete" (func $kv_delete (param i32 i32) (result i32)))
(import "panelator" "log" (func $log (param i32 i32 i32) (result i32)))
(import "panelator" "draw_pixel" (func $draw_pixel (param i32 i32 i32)))
"#;

/// Memory: `k` at 0, `a b` at 8, a 33-byte key at 16, `panelator` at 64, a text of 0x41 at 100,
/// bytes that are not UTF-8 at 2000, text `a\tb\nc\x7f` at 2010, a buffer at 4096.
fn module(calls: &[&str], update: &str) -> Vec<u8> {
    let mut init = String::new();
    for (i, c) in calls.iter().enumerate() {
        let _ = write!(
            init,
            "(call $draw_pixel (i32.const {i}) (i32.const 0) {c}) "
        );
    }
    Wat {
        version: 3,
        hz: 60,
        imports: IMPORTS.into(),
        data: r#"(data (i32.const 0) "k") (data (i32.const 8) "a b")
(data (i32.const 16) "abcdefghijklmnopqrstuvwxyz0123456")
(data (i32.const 64) "panelator") (data (i32.const 2000) "\ff\fe")
(data (i32.const 2010) "a\09b\0ac\7f")"#
            .into(),
        init: init + "(drop (i32.const 0))",
        update: update.into(),
        ..Wat::default()
    }
    .bytes()
}

fn setup(store: KvStore) -> Setup {
    Setup {
        store,
        ..Setup::minimal_wide()
    }
}

trait Wide {
    fn minimal_wide() -> Setup;
}
impl Wide for Setup {
    fn minimal_wide() -> Setup {
        Setup {
            width: 64,
            height: 1,
            ..Setup::minimal()
        }
    }
}

fn run_init(calls: &[&str], store: KvStore) -> (Vec<i32>, Instance) {
    let mut i = Instance::new(&module(calls, ""), setup(store)).unwrap();
    i.init(0, 0).unwrap();
    let r = (0..calls.len())
        .map(|n| i.layer().pixels[n].cast_signed())
        .collect();
    (r, i)
}

fn results(calls: &[&str]) -> Vec<i32> {
    run_init(calls, KvStore::new()).0
}

fn set(key: (i32, i32), len: i32) -> String {
    format!(
        "(call $kv_set (i32.const {}) (i32.const {}) (i32.const 100) (i32.const {len}))",
        key.0, key.1
    )
}
fn get(key: (i32, i32), cap: i32) -> String {
    format!(
        "(call $kv_get (i32.const {}) (i32.const {}) (i32.const 4096) (i32.const {cap}))",
        key.0, key.1
    )
}
fn del(key: (i32, i32)) -> String {
    format!(
        "(call $kv_delete (i32.const {}) (i32.const {}))",
        key.0, key.1
    )
}
fn logc(level: i32, ptr: i32, len: i32) -> String {
    format!("(call $log (i32.const {level}) (i32.const {ptr}) (i32.const {len}))")
}

const K: (i32, i32) = (0, 1);
const SPACE: (i32, i32) = (8, 3);
const K33: (i32, i32) = (16, 33);
const K32: (i32, i32) = (16, 32);

fn trap_of(call: &str) -> String {
    let mut i = Instance::new(&module(&[call], ""), setup(KvStore::new())).unwrap();
    i.init(0, 0).expect_err("trap")
}

#[test]
fn the_range_rule_traps_for_every_range_of_the_four_functions() {
    let past = 65536;
    for call in [
        format!("(call $kv_get (i32.const {past}) (i32.const 1) (i32.const 0) (i32.const 0))"),
        "(call $kv_get (i32.const 0) (i32.const -1) (i32.const 0) (i32.const 0))".to_string(),
        format!("(call $kv_get (i32.const 0) (i32.const 1) (i32.const {past}) (i32.const 1))"),
        "(call $kv_get (i32.const 0) (i32.const 1) (i32.const 0) (i32.const -1))".into(),
        "(call $kv_get (i32.const 0) (i32.const 1) (i32.const 65537) (i32.const 0))".into(),
        // the whole buffer, not the bytes copied: the key has no entry
        format!(
            "(call $kv_get (i32.const 0) (i32.const 1) (i32.const {}) (i32.const 2))",
            past - 1
        ),
        format!("(call $kv_set (i32.const {past}) (i32.const 1) (i32.const 0) (i32.const 0))"),
        format!("(call $kv_set (i32.const 0) (i32.const 1) (i32.const {past}) (i32.const 1))"),
        "(call $kv_set (i32.const 0) (i32.const 1) (i32.const 0) (i32.const -1))".into(),
        "(call $kv_set (i32.const 0) (i32.const -1) (i32.const 0) (i32.const 0))".into(),
        "(call $kv_set (i32.const 65537) (i32.const 0) (i32.const 0) (i32.const 0))".into(),
        "(call $kv_set (i32.const 0) (i32.const 1) (i32.const 65537) (i32.const 0))".into(),
        // a bad key does not hide a bad range
        format!("(call $kv_set (i32.const 8) (i32.const 3) (i32.const {past}) (i32.const 1))"),
        format!("(call $kv_delete (i32.const {past}) (i32.const 1))"),
        "(call $kv_delete (i32.const 0) (i32.const -1))".into(),
        "(call $kv_delete (i32.const 65537) (i32.const 0))".into(),
        format!("(call $log (i32.const 9) (i32.const {past}) (i32.const 1))"),
        "(call $log (i32.const 1) (i32.const 0) (i32.const -1))".into(),
        "(call $log (i32.const 1) (i32.const 65537) (i32.const 0))".into(),
    ] {
        let e = trap_of(&call);
        assert!(e.contains("outside the module's memory"), "{call}: {e}");
    }
    // an empty range at the end of memory is inside
    let r = results(&[
        &format!(
            "(call $kv_get (i32.const 0) (i32.const 1) (i32.const {}) (i32.const 0))",
            65536
        ),
        &logc(1, 65536, 0),
    ]);
    assert_eq!(r, [-1, 0]);
}

#[test]
fn kv_get_returns_the_whole_length_and_copies_what_fits() {
    let pa = "(call $kv_set (i32.const 0) (i32.const 1) (i32.const 64) (i32.const 9))";
    let (r, i) = run_init(&[pa, &get(K, 4), &get(K, 0), &get(K, 20)], KvStore::new());
    assert_eq!(r, [0, 9, 9, 9]);
    assert_eq!(i.store()[b"k".as_slice()], b"panelator");
    // Inspect the module's actual buffer through draw_pixel, including untouched bytes after
    // the copy. A store snapshot alone cannot tell whether kv_get wrote the right prefix.
    for cap in [0, 4, 20] {
        let mut update = String::new();
        for n in 0..20 {
            write!(
                update,
                "(call $draw_pixel (i32.const {n}) (i32.const 0) (i32.load8_u (i32.const {})))",
                4096 + n
            )
            .unwrap();
        }
        let w = Wat {
            version: 3,
            imports: IMPORTS.into(),
            data: r#"(data (i32.const 0) "k") (data (i32.const 64) "panelator")"#.into(),
            init: format!(
                "(memory.fill (i32.const 4096) (i32.const 170) (i32.const 20)) (drop {pa}) (drop {})",
                get(K, cap)
            ),
            update,
            ..Wat::default()
        };
        let mut i = Instance::new(&w.bytes(), setup(KvStore::new())).unwrap();
        i.init(0, 0).unwrap();
        i.update(0, 0, 0).unwrap();
        let mut want = [170u32; 20];
        let copied = usize::try_from(cap).unwrap().min(9);
        for (out, byte) in want.iter_mut().zip(&b"panelator"[..copied]) {
            *out = u32::from(*byte);
        }
        assert_eq!(&i.layer().pixels[..20], &want, "cap {cap}");
    }
    assert_eq!(
        results(&[&get(K, 4), &get(SPACE, 4), &get(K33, 4)]),
        [-1, -2, -2]
    );
}

#[test]
fn kv_set_checks_in_order_and_a_failed_set_changes_nothing() {
    // not valid key before a too-long value; too-long value before a full store
    assert_eq!(
        results(&[
            &set(SPACE, 1025),
            &set(K33, 0),
            &set(K, 1025),
            &set(K, 1024)
        ]),
        [-2, -2, -3, 0]
    );
    let mut full = KvStore::new();
    for n in 0..4 {
        full.insert(format!("e{n}").into_bytes(), vec![1; 1022]);
    }
    // 4 * 1024 = 4096 bytes: full
    let (r, i) = run_init(
        &[
            &set(K, 1025),
            &set(K, 0),
            &set(K, 1),
            &set(K33, 5),
            &set(SPACE, 5),
        ],
        full.clone(),
    );
    assert_eq!(r, [-3, -4, -4, -2, -2]);
    assert!(i.store() == &full, "a failed set changes nothing");
    // exactly 4096 bytes: a replace of the same length is 0, one byte longer is -4
    let mut exact = KvStore::new();
    exact.insert(b"k".to_vec(), vec![7; 1024]);
    for n in 0..3 {
        exact.insert(format!("e{n}").into_bytes(), vec![1; 1021]);
    }
    exact.insert(b"f".to_vec(), vec![1; 1]);
    assert_eq!(
        exact.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>(),
        4096
    );
    let (r, _) = run_init(&[&set(K, 1024)], exact.clone());
    assert_eq!(r, [0]);
    let (r, i) = run_init(
        &[&set(K, 1024), &set(K, 1023), &set(K, 1024)],
        exact.clone(),
    );
    assert_eq!(r, [0, 0, 0]);
    assert_eq!(i.store().len(), exact.len());
    exact.insert(b"k".to_vec(), vec![7; 1023]);
    let (r, i) = run_init(&[&set(K, 1024)], exact.clone());
    assert_eq!(r, [0]);
    assert_eq!(i.store()[b"k".as_slice()].len(), 1024);
    let (r, i) = run_init(&[&set(K, 1024), &set((0, 1), 1024)], i.store().clone());
    assert_eq!(r, [0, 0]);
    // one byte longer than the space there is
    let mut tight = i.store().clone();
    tight.insert(b"k".to_vec(), vec![7; 1023]);
    tight.insert(b"f".to_vec(), vec![1; 2]);
    let (r, i) = run_init(&[&set(K, 1024)], tight.clone());
    assert_eq!(r, [-4]);
    assert_eq!(
        i.store()[b"k".as_slice()],
        vec![7; 1023],
        "a failed set changes nothing"
    );
}

#[test]
fn one_byte_over_4096_and_the_sixty_fifth_entry_are_full() {
    let mut s = KvStore::new();
    s.insert(b"a".to_vec(), vec![0; 1024]);
    s.insert(b"b".to_vec(), vec![0; 1024]);
    s.insert(b"c".to_vec(), vec![0; 1024]);
    s.insert(b"d".to_vec(), vec![0; 1020]);
    assert_eq!(
        s.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>(),
        4096
    );
    let (r, _) = run_init(&[&set(K, 1), &set(K, 0), &set((0, 1), 0)], s.clone());
    // `k` is new: even an empty value costs its key's byte
    assert_eq!(r, [-4, -4, -4]);
    let (r, _) = run_init(&[&del((0, 1)), &get((0, 1), 0)], s);
    assert_eq!(r, [-1, -1]);
    let mut s = KvStore::new();
    for n in 0..64 {
        s.insert(format!("k{n:02}").into_bytes(), vec![]);
    }
    let (r, i) = run_init(&[&set(K, 0), &set(K32, 0)], s);
    assert_eq!(r, [-4, -4]);
    assert_eq!(i.store().len(), 64);
}

#[test]
fn an_empty_value_is_an_entry_and_delete_frees_at_once() {
    let (r, i) = run_init(
        &[
            &set(K, 0),
            &get(K, 0),
            &del(K),
            &del(K),
            &get(K, 0),
            &del(SPACE),
        ],
        KvStore::new(),
    );
    assert_eq!(r, [0, 0, 0, -1, -1, -2]);
    assert!(i.store().is_empty());
    let mut s = KvStore::new();
    for n in 0..64 {
        s.insert(format!("k{n:02}").into_bytes(), vec![]);
    }
    // The existing key at memory 16 is `abc`: remove it from a 64-entry store, then the
    // freed count is usable by a different key in the very next call.
    s.remove(b"k00".as_slice());
    s.insert(b"abc".to_vec(), vec![]);
    let (r, i) = run_init(&[&del((16, 3)), &set(K, 0)], s);
    assert_eq!(r, [0, 0]);
    assert_eq!(i.store().len(), 64);
    let mut full = KvStore::new();
    for key in [b"a", b"b", b"c"] {
        full.insert(key.to_vec(), vec![0; 1024]);
    }
    full.insert(b"k".to_vec(), vec![0; 1020]);
    let (r, i) = run_init(&[&del(K), &set(K, 1020)], full);
    assert_eq!(r, [0, 0], "the bytes are free at once too");
    assert_eq!(panelator_test_host::host::store_bytes(i.store()), 4096);
}

#[test]
fn a_store_is_one_placements_and_a_run_can_start_from_what_an_earlier_one_left() {
    use panelator_test_host::scene::{Scene, run, run_from};

    // Both placements use the same module. Each reads before setting: the first placement
    // has already set k when the second reads, so a shared store would show 9, not -1.
    let w = Wat {
        version: 3,
        imports: IMPORTS.into(),
        data: r#"(data (i32.const 0) "k") (data (i32.const 64) "panelator")"#.into(),
        init: format!(
            "(call $draw_pixel (i32.const 0) (i32.const 0) (i32.or (i32.shl (i32.add {} (i32.const 2)) (i32.const 24)) (i32.const 255))) (drop (call $kv_set (i32.const 0) (i32.const 1) (i32.const 64) (i32.const 9)))",
            get(K, 0)
        ),
        ..Wat::default()
    }.bytes();
    let placements = (0..2).map(|x| format!(
        r#"{{"module":"m","x":{x},"y":0,"width":1,"height":1,"z":0,"opacity":255,"config":{{}},"seed":1,"store":{{}}}}"#
    )).collect::<Vec<_>>().join(",");
    let json = format!(
        r#"{{"abi":"0.3","panel":{{"width":2,"height":1}},"start_unix_ms":0,"utc_offset_s":0,"ticks":[0],"assets":[],"placements":[{placements}]}}"#
    );
    let scene = Scene::from_json("restart", &json, std::path::Path::new(".")).unwrap();
    let mut load = |_: &str| Ok(w.clone());
    let first = run(&scene, &mut load, 10_000_000);
    assert!(first.error.is_none(), "{:?}", first.error);
    assert_eq!(first.frames[0].1.rgb, [1, 0, 0, 1, 0, 0]); // Missing (-1) + 2
    for store in &first.stores {
        assert_eq!(store[b"k".as_slice()], b"panelator");
    }
    let second = run_from(&scene, &mut load, 10_000_000, Some(first.stores.clone()));
    assert!(second.error.is_none(), "{:?}", second.error);
    assert_eq!(second.frames[0].1.rgb, [11, 0, 0, 11, 0, 0]); // length 9 + 2
    let fresh = run(&scene, &mut load, 10_000_000);
    assert!(fresh.error.is_none());
    assert_eq!(fresh.frames, first.frames);
}

#[test]
fn a_run_hands_back_successful_store_changes_even_when_a_later_call_traps() {
    use panelator_test_host::scene::{Scene, run};

    let scene = Scene::from_json(
        "trap",
        r#"{
        "abi":"0.3","panel":{"width":1,"height":1},"start_unix_ms":0,
        "utc_offset_s":0,"ticks":[0],"assets":[],"placements":[{
            "module":"m","x":0,"y":0,"width":1,"height":1,"z":0,
            "opacity":255,"config":{},"seed":1,"store":{}
        }]
    }"#,
        std::path::Path::new("."),
    )
    .unwrap();
    let set = "(drop (call $kv_set (i32.const 0) (i32.const 1) (i32.const 64) (i32.const 9)))";
    for (init, update) in [
        (format!("{set} unreachable"), ""),
        (set.to_string(), "unreachable"),
    ] {
        let wasm = Wat {
            version: 3,
            imports: IMPORTS.into(),
            data: r#"(data (i32.const 0) "k") (data (i32.const 64) "panelator")"#.into(),
            init,
            update: update.into(),
            ..Wat::default()
        }
        .bytes();
        let r = run(&scene, &mut |_| Ok(wasm.clone()), 1_000_000);
        assert!(r.error.is_some());
        assert_eq!(
            r.stores.len(),
            1,
            "the error must not discard the placement's store"
        );
        assert_eq!(r.stores[0][b"k".as_slice()], b"panelator");
    }
}

#[test]
fn log_checks_in_order_and_takes_from_the_allowance_only_when_it_takes() {
    let bad_utf8 = logc(1, 2000, 2);
    let mut calls = vec![
        logc(-1, 0, 1),
        logc(4, 0, 1),
        logc(9, 2000, 2), // level before text
        bad_utf8.clone(),
        logc(1, 100, 0),
    ];
    let (r, i) = run_init(
        &calls.iter().map(String::as_str).collect::<Vec<_>>(),
        KvStore::new(),
    );
    assert_eq!(r, [-2, -2, -2, -3, 0]);
    drop(i);
    // 256 bytes taken, 257 refused: the text is 0x00 bytes at 4096.. (zeros are one line)
    calls = vec![logc(1, 4096, 256), logc(1, 4096, 257)];
    let (r, _) = run_init(
        &calls.iter().map(String::as_str).collect::<Vec<_>>(),
        KvStore::new(),
    );
    assert_eq!(r, [0, -3]);
}

#[test]
fn log_turns_control_bytes_into_spaces_and_keeps_the_order_and_the_level() {
    let mut i = Instance::new(
        &module(&[&logc(3, 2010, 6), &logc(0, 1, 0)], ""),
        setup(KvStore::new()),
    )
    .unwrap();
    i.init(0, 0).unwrap();
    let lines = i.take_log();
    assert_eq!(lines.len(), 2);
    assert_eq!((lines[0].level, lines[0].text.as_str()), (3, "a b c "));
    assert_eq!((lines[1].level, lines[1].text.as_str()), (0, ""));
    assert!(i.take_log().is_empty());
}

#[test]
fn a_refused_or_dropped_call_takes_nothing_and_the_allowance_stops_at_16() {
    // 16 calls are taken; the 17th is dropped; refused calls of an empty allowance say -1 only
    // when the call is otherwise good
    let mut calls: Vec<String> = (0..16).map(|_| logc(1, 100, 0)).collect();
    calls.push(logc(1, 100, 0));
    calls.push(logc(7, 100, 0));
    calls.push(logc(1, 2000, 2));
    let (r, _) = run_init(
        &calls.iter().map(String::as_str).collect::<Vec<_>>(),
        KvStore::new(),
    );
    assert_eq!(&r[15..], [0, -1, -2, -3]);
    // Spend the initial allowance, then after 2000 ticks with no update the allowance has
    // recovered to 16, no more. Refill must not depend on whether an update is due.
    let w = Wat {
        version: 3,
        hz: 0,
        imports: IMPORTS.into(),
        init: format!("(drop {})", logc(1, 0, 0)).repeat(16),
        update: format!("(drop {})", logc(1, 0, 0)).repeat(17),
        ..Wat::default()
    };
    let mut i = Instance::new(&w.bytes(), setup(KvStore::new())).unwrap();
    i.init(0, 0).unwrap();
    assert_eq!(i.take_log().len(), 16);
    for t in 0..2000 {
        i.begin_tick(t);
    }
    i.update(2000, 0, 0).unwrap();
    assert_eq!(i.take_log().len(), 16);
}

#[test]
fn the_allowance_of_ac_8_gives_its_table() {
    let mut calls = String::new();
    for n in 0..4 {
        write!(
            calls,
            "(call $draw_pixel (i32.const {n}) (i32.const 0) {})",
            logc(1, 0, 0)
        )
        .unwrap();
    }
    let w = Wat {
        version: 3,
        hz: 60,
        imports: IMPORTS.into(),
        update: calls,
        ..Wat::default()
    };
    let mut i = Instance::new(&w.bytes(), setup(KvStore::new())).unwrap();
    let (mut taken, mut dropped) = (0, 0);
    let mut want = vec![
        (0, 4, 0),
        (3, 16, 0),
        (4, 16, 4),
        (59, 16, 224),
        (60, 17, 227),
        (61, 17, 231),
        (600, 26, 2378),
    ]
    .into_iter()
    .peekable();
    for t in 0..=600 {
        i.begin_tick(t);
        i.update(t, 0, 0).unwrap();
        taken += i.take_log().len();
        for &result in &i.layer().pixels[..4] {
            assert!(
                [0, u32::MAX].contains(&result),
                "unexpected log result {result}"
            );
            dropped += usize::from(result == u32::MAX);
        }
        if want.peek().is_some_and(|w| w.0 == t) {
            assert_eq!((t, taken, dropped), want.next().unwrap());
        }
    }
}

#[test]
fn a_module_stating_an_earlier_minor_cannot_import_a_later_function() {
    for (version, import, name, since) in [
        (
            2,
            r#"(import "panelator" "kv_get" (func (param i32 i32 i32 i32) (result i32)))"#,
            "kv_get",
            "0.2",
        ),
        (
            1,
            r#"(import "panelator" "log" (func (param i32 i32 i32) (result i32)))"#,
            "log",
            "0.1",
        ),
    ] {
        let w = Wat {
            version,
            imports: import.into(),
            ..Wat::default()
        };
        let e = common::err(&w);
        assert!(
            e.contains(name) && e.contains(since) && e.contains("0.3"),
            "{e}"
        );
    }
}
