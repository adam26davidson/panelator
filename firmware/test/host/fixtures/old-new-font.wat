(module
  (import "panelator" "draw_text" (func $draw (param i32 i32 i32 i32 i32 i32) (result i32)))
  (import "panelator" "text_width" (func $width (param i32 i32 i32) (result i32)))
  (import "panelator" "font_height" (func $height (param i32) (result i32)))
  (memory (export "memory") 1 4)
  (data (i32.const 0) "A")
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 0)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") (local $font i32)
    i32.const 3 local.set $font
    (loop $next
      local.get $font i32.const 0 i32.const 0 i32.const 0 i32.const 1 i32.const -1 call $draw
      i32.const -1 i32.ne if unreachable end
      local.get $font i32.const 0 i32.const 1 call $width i32.const -1 i32.ne if unreachable end
      local.get $font call $height i32.const -1 i32.ne if unreachable end
      local.get $font i32.const 1 i32.add local.tee $font i32.const 5 i32.lt_s br_if $next))
  (func (export "pn_update") (param i64)))
