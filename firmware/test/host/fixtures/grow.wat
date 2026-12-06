(module
  (import "panelator" "draw_fill" (func $fill (param i32)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 0)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") (if (i32.ne (memory.grow (i32.const 3)) (i32.const 1)) (then unreachable)) (if (i32.ne (memory.grow (i32.const 1)) (i32.const -1)) (then unreachable)) (call $fill (i32.const 0x00ff00ff)))
  (func (export "pn_update") (param i64) ))
