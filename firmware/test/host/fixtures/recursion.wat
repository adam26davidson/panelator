;; pn_update recurses without end. The store after the call keeps a compiler from turning the recursion into a loop.
(module
  (import "panelator" "draw_fill" (func $fill (param i32)))
  (memory (export "memory") 1 4)
  (func $down (param $depth i32)
    (call $down (i32.add (local.get $depth) (i32.const 1)))
    (i32.store (i32.const 0) (local.get $depth)))
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 60)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") (call $fill (i32.const 0xff0000ff)))
  (func (export "pn_update") (param i64) (call $down (i32.const 0))))
