(module
  (import "panelator" "time_unix_ms" (func $time (result i64)))
  (memory (export "memory") 1 4)
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 60)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") )
  (func (export "pn_update") (param i64) (drop (call $time))))
