;; Measurement-only fixture. Config is canonical {"font":N,"text":"..."}, without escaped characters.
(module
  (import "panelator" "config_read" (func $read (param i32 i32) (result i32)))
  (import "panelator" "draw_fill" (func $fill (param i32)))
  (import "panelator" "draw_text" (func $text (param i32 i32 i32 i32 i32 i32) (result i32)))
  (memory (export "memory") 1 4)
  (global $length (mut i32) (i32.const 0))
  (func (export "pn_abi_version") (result i32) i32.const 2)
  (func (export "pn_update_hz") (result i32) i32.const 1)
  (func (export "pn_width") (result i32) i32.const 128)
  (func (export "pn_height") (result i32) i32.const 16)
  (func (export "pn_init")
    i32.const 0 i32.const 65536 call $read i32.const 20 i32.sub global.set $length)
  (func (export "pn_update") (param i64)
    i32.const 0 call $fill
    i32.const 8 i32.load8_u i32.const 48 i32.sub
    i32.const 0 i32.const 0 i32.const 18 global.get $length i32.const -1 call $text drop))
