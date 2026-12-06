(module
  (import "panelator" "draw_fill" (func $fill (param i32))) (import "panelator" "draw_text" (func $text (param i32 i32 i32 i32 i32 i32) (result i32)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 60)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") (call $fill (i32.const 0xff0000ff)))
  (func (export "pn_update") (param i64) (drop (call $text (i32.const 1) (i32.const 0) (i32.const 0) (i32.const 65537) (i32.const 0) (i32.const -1)))))
