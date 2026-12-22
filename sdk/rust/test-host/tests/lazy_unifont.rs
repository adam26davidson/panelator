//! AC-14: Unifont is read only when a module first uses font 3. This file holds one test so that it
//! has a process of its own under either test runner.

mod common;

use common::Wat;
use panelator_test_host::font;
use panelator_test_host::host::{Instance, Setup};

fn probe(version: i32, font: i32) -> Instance {
    let w = Wat {
        version,
        imports:
            r#"(import "panelator" "font_height" (func $font_height (param i32) (result i32)))"#
                .into(),
        init: format!("(drop (call $font_height (i32.const {font})))"),
        ..Wat::default()
    };
    let mut i = Instance::new(&w.bytes(), Setup::minimal()).unwrap();
    i.init(0, 0).unwrap();
    i
}

#[test]
fn unifont_is_read_when_a_module_first_uses_font_3_and_not_before() {
    probe(1, 2);
    probe(2, 4);
    probe(1, 3);
    assert_eq!(
        font::unifont_parses(),
        0,
        "not for fonts 1, 2 and 4, nor for a module of 0.1"
    );
    probe(2, 3);
    probe(2, 3);
    assert_eq!(font::unifont_parses(), 1);
}
