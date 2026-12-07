(module
  
  (memory (export "memory") 1 4)
  (func (result v128) v128.const i64x2 0 0)
  (func (export "pn_abi_version") (result i32) i32.const 1)
  (func (export "pn_update_hz") (result i32) i32.const 0)
  (func (export "pn_width") (result i32) i32.const 4)
  (func (export "pn_height") (result i32) i32.const 4)
  (func (export "pn_init") )
  (func (export "pn_update") (param i64) ))
