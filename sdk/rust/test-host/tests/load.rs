//! Tests of the load rules of the document (modules written in WAT).

mod common;

use std::path::Path;

use common::{DRAW_PIXEL, Wat, err};
use panelator_test_host::abi::update_due;
use panelator_test_host::host::{Instance, Setup};

#[test]
fn a_conforming_module_loads_and_reports_its_declarations() {
    let i = Wat::default().load().unwrap();
    assert_eq!(
        (
            i.info.abi_version,
            i.info.update_hz,
            i.info.width,
            i.info.height
        ),
        (1, 1, 64, 32)
    );
    assert_eq!((i.info.memory_pages, i.info.memory_max_pages), (1, 4));
}

#[test]
fn a_different_major_or_a_greater_minor_fails_naming_both_versions() {
    for (v, text) in [
        (0x0001_0000, "1.0"),
        (0x0000_0004, "0.4"),
        (0x0002_0001, "2.1"),
    ] {
        let e = err(&Wat {
            version: v,
            ..Wat::default()
        });
        assert!(
            e.contains("abi version") && e.contains(text) && e.contains("0.3"),
            "{e}"
        );
    }
    assert!(
        Wat {
            version: 0,
            ..Wat::default()
        }
        .load()
        .is_ok(),
        "an older minor loads"
    );
}

#[test]
fn no_export_but_the_declarations_runs_before_the_version_is_accepted() {
    // A start-less module whose pn_init would trap if it ran: the version check comes first.
    let w = Wat {
        version: 0x0005_0000,
        init: "unreachable".into(),
        ..Wat::default()
    };
    assert!(err(&w).contains("5.0"));
}

#[test]
fn imports_are_checked_by_module_name_and_signature() {
    let e = err(&Wat {
        imports: r#"(import "env" "abort" (func))"#.into(),
        ..Wat::default()
    });
    assert!(e.contains("imports") && e.contains("env.abort"), "{e}");
    let e = err(&Wat {
        imports: r#"(import "panelator" "fetch_url" (func))"#.into(),
        ..Wat::default()
    });
    assert!(e.contains("panelator.fetch_url"), "{e}");
    let e = err(&Wat {
        imports: r#"(import "panelator" "draw_fill" (func (param i32 i32)))"#.into(),
        ..Wat::default()
    });
    assert!(
        e.contains("panelator.draw_fill") && e.contains("(i32,i32)->()"),
        "{e}"
    );
    let e = err(&Wat {
        imports: r#"(import "panelator" "memory" (memory 1))"#.into(),
        memory: String::new(),
        ..Wat::default()
    });
    assert!(e.contains("panelator.memory"), "{e}");
}

#[test]
fn exports_are_exactly_the_abi_with_its_signatures() {
    let e = err(&Wat {
        extra: r#"(func (export "helper"))"#.into(),
        ..Wat::default()
    });
    assert!(e.contains("exports") && e.contains("helper"), "{e}");
    let text = Wat::default().text().replace(
        r#"(func (export "pn_height") (result i32) (i32.const 32))"#,
        "",
    );
    let e = Instance::new(&wat::parse_str(text).unwrap(), Setup::minimal())
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("pn_height") && e.contains("missing"), "{e}");
    let text = Wat::default().text().replace(
        r#"(export "pn_update") (param i64)"#,
        r#"(export "pn_update") (param i32)"#,
    );
    let e = Instance::new(&wat::parse_str(text).unwrap(), Setup::minimal())
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("pn_update") && e.contains("(i32)->()"), "{e}");
    let e = err(&Wat {
        memory: "(memory 1)".into(),
        ..Wat::default()
    });
    assert!(e.contains("memory"), "{e}");
}

fn with_memory(limits: &str) -> Wat {
    Wat {
        memory: format!("(memory (export \"memory\") {limits})"),
        ..Wat::default()
    }
}

#[test]
fn a_memory_without_a_maximum_of_at_most_four_pages_is_refused() {
    for (limits, parts) in [
        ("1", &["1 page", "no maximum", "4 pages"][..]),
        ("4", &["4 page", "no maximum", "4 pages"]),
        ("5", &["5 page", "no maximum", "4 pages"]),
        ("1 5", &["initial 1", "maximum 5", "4 pages"]),
        ("1 65536", &["initial 1", "maximum 65536", "4 pages"]),
    ] {
        let e = with_memory(limits)
            .load()
            .err()
            .unwrap_or_else(|| panic!("memory {limits} loaded"));
        assert_eq!(e.rule, "memory", "memory {limits}: {e}");
        for p in parts {
            assert!(e.detail.contains(p), "memory {limits}: {p:?} not in {e}");
        }
    }
}

#[test]
fn a_memory_with_a_maximum_of_at_most_four_pages_loads() {
    for (limits, initial, max) in [("1 4", 1, 4), ("4 4", 4, 4), ("1 1", 1, 1)] {
        let i = with_memory(limits)
            .load()
            .unwrap_or_else(|e| panic!("memory {limits}: {e}"));
        assert_eq!(
            (i.info.memory_pages, i.info.memory_max_pages),
            (initial, max)
        );
    }
}

#[test]
fn the_refusal_comes_before_any_export_is_called() {
    // Every export traps, the declarations among them: the memory rule still answers.
    let text = with_memory("1").text().replace(
        "(result i32) (i32.const",
        "(result i32) unreachable (i32.const",
    );
    let e = Instance::new(&wat::parse_str(text).unwrap(), Setup::minimal())
        .err()
        .unwrap();
    assert_eq!(e.rule, "memory", "{e}");
}

#[test]
fn the_built_modules_declare_a_maximum_of_four_pages() {
    for name in [
        "spike-clock",
        "spike-scroll",
        "spike-image",
        "clock",
        "image",
    ] {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../target/widgets")
            .join(format!("{name}.wasm"));
        let bytes = std::fs::read(&path).unwrap_or_else(|e| {
            panic!("the widget modules are not built: run sdk/rust/build-widgets.sh ({name}: {e})")
        });
        let i = Instance::new(&bytes, Setup::minimal()).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(i.info.memory_max_pages, 4, "{name}");
    }
}

#[test]
fn the_document_says_a_module_declares_a_maximum() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../docs/widget-abi.md");
    let doc = std::fs::read_to_string(path).unwrap();
    let section = doc
        .split_once("\n## Module form and limits\n")
        .and_then(|(_, rest)| rest.split("\n## ").next())
        .expect("the section \"Module form and limits\"");
    let words = section.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(words.contains("declares a maximum"), "{words}");
}

#[test]
fn memory_grow_past_the_limit_returns_minus_one() {
    let w = Wat {
        imports: DRAW_PIXEL.into(),
        init: r"(call $draw_pixel (i32.const 0) (i32.const 0) (memory.grow (i32.const 3)))
                 (call $draw_pixel (i32.const 1) (i32.const 0) (memory.grow (i32.const 1)))"
            .into(),
        ..Wat::default()
    };
    let mut i = Instance::new(
        &w.bytes(),
        Setup {
            width: 2,
            ..Setup::minimal()
        },
    )
    .unwrap();
    i.init(0, 0).unwrap();
    assert_eq!(
        i.layer().get(0, 0),
        Some(1),
        "growing from 1 page to 4 is allowed and returns the old size"
    );
    assert_eq!(
        i.layer().get(1, 0),
        Some(u32::MAX),
        "growing past 4 returns -1"
    );
    i.update(0, 0, 0).expect("the run goes on");
}

#[test]
fn memory_grow_stops_at_a_declared_maximum_below_four_pages() {
    let w = Wat {
        imports: DRAW_PIXEL.into(),
        memory: "(memory (export \"memory\") 1 2)".into(),
        init: r"(call $draw_pixel (i32.const 0) (i32.const 0) (memory.grow (i32.const 1)))
                 (call $draw_pixel (i32.const 1) (i32.const 0) (memory.grow (i32.const 1)))"
            .into(),
        ..Wat::default()
    };
    let mut i = Instance::new(
        &w.bytes(),
        Setup {
            width: 2,
            ..Setup::minimal()
        },
    )
    .unwrap();
    i.init(0, 0).unwrap();
    assert_eq!(i.layer().get(0, 0), Some(1));
    assert_eq!(i.layer().get(1, 0), Some(u32::MAX));
    i.update(0, 0, 0).expect("the run goes on");
}

#[test]
fn a_start_function_is_refused() {
    let e = err(&Wat {
        extra: "(func $s) (start $s)".into(),
        ..Wat::default()
    });
    assert!(e.contains("start function"), "{e}");
}

#[test]
fn forbidden_features_are_refused_by_name() {
    let e = err(&Wat {
        extra: "(func $t (result i32) (return_call $t))".into(),
        ..Wat::default()
    });
    assert!(e.contains("tail-call"), "{e}");
    let e = err(&Wat {
        extra: "(memory 1)".into(),
        ..Wat::default()
    });
    assert!(e.contains("multi-memory"), "{e}");
    let e = err(&Wat {
        memory: r#"(memory (export "memory") i64 1)"#.into(),
        ..Wat::default()
    });
    assert!(e.contains("memory64"), "{e}");
    let e = err(&Wat {
        extra: "(func (result v128) (v128.const i32x4 0 0 0 0))".into(),
        ..Wat::default()
    });
    assert!(e.contains("simd"), "{e}");
    let component = [0, 0x61, 0x73, 0x6d, 0x0d, 0, 1, 0];
    let e = Instance::new(&component, Setup::minimal())
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("component"), "{e}");
}

#[test]
fn declarations_out_of_range_fail_the_load() {
    for (w, name) in [
        (
            Wat {
                hz: 61,
                ..Wat::default()
            },
            "pn_update_hz",
        ),
        (
            Wat {
                hz: -1,
                ..Wat::default()
            },
            "pn_update_hz",
        ),
        (
            Wat {
                width: 0,
                ..Wat::default()
            },
            "pn_width",
        ),
        (
            Wat {
                width: 4097,
                ..Wat::default()
            },
            "pn_width",
        ),
        (
            Wat {
                height: 0,
                ..Wat::default()
            },
            "pn_height",
        ),
        (
            Wat {
                height: 4097,
                ..Wat::default()
            },
            "pn_height",
        ),
    ] {
        assert!(err(&w).contains(name));
    }
    for ok in [0, 60] {
        assert!(
            Wat {
                hz: ok,
                ..Wat::default()
            }
            .load()
            .is_ok()
        );
    }
    assert!(
        Wat {
            width: 4096,
            height: 1,
            ..Wat::default()
        }
        .load()
        .is_ok()
    );
}

/// A module that draws a pixel at (tick, 0) on every update.
fn counting(hz: i32) -> Wat {
    Wat {
        hz,
        imports: DRAW_PIXEL.into(),
        update: "(call $draw_pixel (i32.wrap_i64 (local.get 0)) (i32.const 0) (i32.const 1))"
            .into(),
        ..Wat::default()
    }
}

#[test]
fn the_due_rule_calls_a_module_the_right_number_of_times_at_the_right_ticks() {
    for (hz, calls) in [(1, 2), (7, 14), (30, 60), (60, 120), (0, 1)] {
        let bytes = counting(hz).bytes();
        let mut i = Instance::new(
            &bytes,
            Setup {
                width: 120,
                height: 1,
                ..Setup::minimal()
            },
        )
        .unwrap();
        let mut ticks = vec![];
        for t in 0..120u64 {
            if update_due(u32::try_from(hz).unwrap(), t) {
                i.update(t, 0, 0).unwrap();
                ticks.push(t);
            }
        }
        assert_eq!(ticks.len(), calls, "hz {hz}");
        let drawn: Vec<u64> = (0..120u64)
            .filter(|t| i.layer().get(i64::try_from(*t).unwrap(), 0) == Some(1))
            .collect();
        assert_eq!(drawn, ticks, "hz {hz}");
        if hz == 1 {
            assert_eq!(ticks, [0, 60]);
        }
        if hz == 30 {
            assert!(ticks.iter().skip(1).all(|t| t % 2 == 0 || *t == 1) || ticks[1] == 2);
        }
        if hz == 7 {
            assert_eq!(&ticks[..4], [0, 9, 18, 26]);
        }
    }
}

#[test]
fn a_trap_and_a_fuel_overrun_are_errors() {
    let mut i = Wat {
        update: "unreachable".into(),
        ..Wat::default()
    }
    .load()
    .unwrap();
    assert!(i.update(0, 0, 0).is_err());
    let mut i = Wat {
        update: "(loop $l (br $l))".into(),
        ..Wat::default()
    }
    .load()
    .unwrap();
    let e = i.update(0, 0, 0).unwrap_err();
    assert!(e.to_lowercase().contains("fuel"), "{e}");
}

#[test]
fn inside_use_of_externref_loads_and_runs() {
    let w = Wat {
        init: "(local $r externref) (local.set $r (ref.null extern)) \
               (global.set $g (ref.null extern)) \
               (drop (ref.is_null (local.get $r))) \
               (drop (ref.is_null (global.get $g)))"
            .into(),
        extra: "(global $g (mut externref) (ref.null extern)) (table $t 1 externref)".into(),
        ..Wat::default()
    };
    let mut i = w.load().expect("inside use of externref loads");
    i.init(0, 0).expect("init runs");
    i.update(0, 0, 0).expect("update runs");
}

#[test]
fn an_externref_in_an_import_or_export_signature_is_refused_naming_it() {
    for sig in ["(param externref)", "(result externref)"] {
        let e = err(&Wat {
            imports: format!(r#"(import "panelator" "draw_fill" (func {sig}))"#),
            ..Wat::default()
        });
        assert!(e.contains("panelator.draw_fill"), "{e}");
    }
    let text = Wat::default().text().replace(
        r#"(func (export "pn_init") )"#,
        r#"(func (export "pn_init") (param externref))"#,
    );
    assert!(text.contains("(param externref)"));
    let e = Instance::new(&wat::parse_str(text).unwrap(), Setup::minimal())
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("pn_init"), "{e}");
    let text = Wat::default().text().replace(
        r#"(export "pn_update") (param i64)"#,
        r#"(export "pn_update") (param externref)"#,
    );
    let e = Instance::new(&wat::parse_str(text).unwrap(), Setup::minimal())
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("pn_update"), "{e}");
}

/// The witness of spec 286: declaration number k folds k into the number at
/// address 0 (`n * 5 + k`), and `pn_init` shows the number as the pixel's
/// red, green and blue. The calls in the table's order leave 194.
fn witness() -> Wat {
    let fold = |k: u32| {
        format!(
            "(i32.store (i32.const 0) (i32.add (i32.mul (i32.load (i32.const 0)) (i32.const 5)) (i32.const {k})))"
        )
    };
    Wat {
        imports: DRAW_PIXEL.into(),
        declare: [fold(1), fold(2), fold(3), fold(4)],
        init: "(call $draw_pixel (i32.const 0) (i32.const 0)
                 (i32.or (i32.shl (i32.load (i32.const 0)) (i32.const 8)) (i32.const 255)))"
            .into(),
        ..Wat::default()
    }
}

#[test]
fn the_declarations_are_called_in_the_tables_order() {
    let mut i = witness().load().unwrap();
    i.init(0, 0).unwrap();
    // The base 5 digits of the number are the calls made, in order: 194 is 1, 2, 3, 4.
    let want = (194 << 8) | 255;
    let got = i.layer().get(0, 0);
    assert_eq!(
        got,
        Some(want),
        "the pixel is {got:x?}: its number's base 5 digits are the declarations called, in order"
    );
}

#[test]
fn the_document_states_the_order_of_the_four_declarations() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../docs/widget-abi.md");
    let doc = std::fs::read_to_string(path).unwrap();
    let section = doc
        .split_once("\n## Exports\n")
        .and_then(|(_, rest)| rest.split("\n## ").next())
        .expect("the section \"Exports\"");
    let words = section.split_whitespace().collect::<Vec<_>>().join(" ");
    let exact =
        "in the order of the table: `pn_abi_version`, `pn_update_hz`, `pn_width`, `pn_height`";
    assert!(words.contains(exact), "{words}");
    let names: Vec<&str> = exact.split('`').skip(1).step_by(2).collect();
    let rows: Vec<&str> = section
        .lines()
        .filter(|l| l.starts_with("| `pn_"))
        .take(4)
        .map(|l| l.split('`').nth(1).unwrap())
        .collect();
    let host: Vec<&str> = panelator_test_host::abi::EXPORTS
        .iter()
        .take(4)
        .map(|f| f.name)
        .collect();
    assert_eq!(names, rows);
    assert_eq!(names, host);
}
