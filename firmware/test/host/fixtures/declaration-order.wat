(module
  (import "panelator" "draw_pixel" (func $draw_pixel (param i32 i32 i32)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) (i32.store (i32.const 0) (i32.add (i32.mul (i32.load (i32.const 0)) (i32.const 5)) (i32.const 1))) i32.const 1)
  (func (export "pn_update_hz") (result i32) (i32.store (i32.const 0) (i32.add (i32.mul (i32.load (i32.const 0)) (i32.const 5)) (i32.const 2))) i32.const 0)
  (func (export "pn_width") (result i32) (i32.store (i32.const 0) (i32.add (i32.mul (i32.load (i32.const 0)) (i32.const 5)) (i32.const 3))) i32.const 4)
  (func (export "pn_height") (result i32) (i32.store (i32.const 0) (i32.add (i32.mul (i32.load (i32.const 0)) (i32.const 5)) (i32.const 4))) i32.const 4)
  (func (export "pn_init") (call $draw_pixel (i32.const 0) (i32.const 0) (i32.or (i32.shl (i32.load (i32.const 0)) (i32.const 8)) (i32.const 255))))
  (func (export "pn_update") (param i64) ))
