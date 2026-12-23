;; Transaction fixture: init scrolls and fades; config O overruns after resizing, R resizes in time,
;; A tests a refused allocation, C draws, resizes and draws again with no motion or fade call, I repeats init's request on replacement, S is rate zero.
(module
  (import "panelator" "layer_content" (func $content (param i32 i32) (result i32)))
  (import "panelator" "layer_scroll" (func $scroll (param i32 i32)))
  (import "panelator" "layer_fade" (func $fade (param i32 i32)))
  (import "panelator" "layer_width" (func $width (result i32)))
  (import "panelator" "layer_height" (func $height (result i32)))
  (import "panelator" "draw_fill" (func $fill (param i32)))
  (import "panelator" "draw_pixel" (func $pixel (param i32 i32 i32)))
  (import "panelator" "config_read" (func $config (param i32 i32) (result i32)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) i32.const 2)
  (func (export "pn_update_hz") (result i32) i32.const 0)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init")
    i32.const 0 i32.const 1 call $config drop
    i32.const 30 i32.const 7 call $scroll
    i32.const 0 i32.const 45 call $fade
    ;; I changes nothing in init after replacement (and preserves both anchors).
    i32.const 0 i32.load8_u i32.const 73 i32.ne
    if
      i32.const 0xff0000ff call $fill
      i32.const 0 i32.const 0 i32.const 0x0000ffff call $pixel
    end)
  (func (export "pn_update") (param i64) (local $result i32)
    i32.const 0 i32.load8_u i32.const 83 i32.eq if return end
    i32.const 0 i32.load8_u i32.const 67 i32.eq
    if
      i32.const 0 i32.const 0 i32.const 0xff0000ff call $pixel
      i32.const 8 i32.const 4 call $content i32.const 0 i32.ne if unreachable end
      i32.const 3 i32.const 0 i32.const 0x0000ffff call $pixel
      return
    end
    i32.const 8 i32.const 4 call $content local.set $result
    i32.const 0 i32.load8_u i32.const 65 i32.eq
    if
      local.get $result i32.const -1 i32.ne if unreachable end
      return
    end
    local.get $result i32.const 0 i32.ne if unreachable end
    call $width i32.const 4 i32.ne if unreachable end
    call $height i32.const 4 i32.ne if unreachable end
    ;; A second resize releases the first pair and clears all pixels again.
    i32.const 16 i32.const 4 call $content i32.const 0 i32.ne if unreachable end
    i32.const 0x00ff00ff call $fill
    i32.const -30 i32.const 0 call $scroll
    i32.const 100 i32.const 0 call $fade
    i32.const 0 i32.load8_u i32.const 82 i32.eq if return end
    (loop $forever br $forever)))
