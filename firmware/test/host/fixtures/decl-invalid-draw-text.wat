;; Spec 579: declaration imports must fail before any host work.
(module
  (import "panelator" "draw_text" (func $draw_text (param i32 i32 i32 i32 i32 i32) (result i32)))
  (import "panelator" "random_u32" (func $random_u32 (result i32)))
  (import "panelator" "draw_pixel" (func $draw_pixel (param i32 i32 i32)))
  (memory (export "memory") 1 4)
  (data (i32.const 0) "x")
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 60)
  (func (export "pn_width") (result i32) (drop (call $draw_text (i32.const 0) (i32.const 0) (i32.const 0) (i32.const -1) (i32.const 1) (i32.const 4278190335))) i32.const 1)
  (func (export "pn_height") (result i32) i32.const 1)
  (func (export "pn_init") (drop (call $random_u32)) (call $draw_pixel (i32.const 0) (i32.const 0) (i32.const 0x123456ff)))
  (func (export "pn_update") (param i64) (drop (call $random_u32)) (call $draw_pixel (i32.const 0) (i32.const 0) (i32.const 0xabcdefFF))))
