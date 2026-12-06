(module
  (import "panelator" "draw_fill" (func $fill (param i32))) (import "panelator" "random_u32" (func $random (result i32)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 60)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") (drop (call $random)) (call $fill (i32.const 0xff0000ff)))
  (func (export "pn_update") (param i64) (call $fill (i32.const 0x00ff00ff)) (loop $ever (br $ever))))
