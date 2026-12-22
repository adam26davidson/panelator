(module
  (import "panelator" "layer_scroll" (func $scroll (param i32 i32)))
  (import "panelator" "layer_fade" (func $fade (param i32 i32)))
  (import "panelator" "draw_fill" (func $fill (param i32)))
  (import "panelator" "draw_pixel" (func $pixel (param i32 i32 i32)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) i32.const 2)
  (func (export "pn_update_hz") (result i32) i32.const 60)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init")
    i32.const 30 i32.const 7 call $scroll
    i32.const 0 i32.const 45 call $fade
    i32.const 0xff0000ff call $fill
    i32.const 0 i32.const 0 i32.const 0x0000ffff call $pixel)
  (func (export "pn_update") (param $tick i64)
    ;; Each overrun's changes are discarded; the fresh init repeats the committed requests.
    i32.const -30 i32.const 0 call $scroll
    i32.const 100 i32.const 0 call $fade
    (loop $forever br $forever)))
