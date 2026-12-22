//! The per-placement key-value store (widget ABI 0.3; every item here needs [`Abi::V0_3`]).
//!
//! A placement keeps a few small values that are still there after the board restarts and that
//! are removed with the placement. The caps are part of the ABI: a key is 1 to 32 bytes of
//! printable ASCII without the space, a value is 0 to 1024 bytes, a store holds at most 64
//! entries and at most 4096 bytes (the keys' and the values' lengths together). The functions
//! pass the key and the value to the host as they are and report the host's answer.
//!
//! On the build machine's own target the store is an in-memory one for each thread, with no
//! rate and no persistence, so a widget's logic can be unit tested.
//!
//! [`Abi::V0_3`]: crate::Abi::V0_3

/// The longest key, in bytes.
pub const MAX_KEY_BYTES: usize = 32;
/// The longest value, in bytes.
pub const MAX_VALUE_BYTES: usize = 1024;
/// The most entries a store holds.
pub const MAX_ENTRIES: usize = 64;
/// The most bytes a store holds: the sum over its entries of the key's length plus the value's.
pub const MAX_BYTES: usize = 4096;

/// Why a call of the store did not do what it was asked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoreError {
    /// -1: the key has no entry.
    Missing,
    /// -2: the key is not valid (1 to 32 bytes, each from `0x21` to `0x7E`).
    Key,
    /// -3: the value is over 1024 bytes.
    TooLong,
    /// -4: the set would leave the store with more than 64 entries or 4096 bytes.
    Full,
}

impl StoreError {
    /// The error a host's negative return stands for; a return below -4 is read as `Full`.
    #[must_use]
    pub const fn from_code(code: i32) -> StoreError {
        match code {
            -1 => StoreError::Missing,
            -2 => StoreError::Key,
            -3 => StoreError::TooLong,
            _ => StoreError::Full,
        }
    }
}

fn code(r: i32) -> Result<usize, StoreError> {
    usize::try_from(r).map_err(|_| StoreError::from_code(r))
}

/// Copies the first `min(buf.len(), length)` bytes of the value of `key` to `buf` and returns the
/// value's whole length, so a call with an empty `buf` learns a length and a result above
/// `buf.len()` says that the buffer was too small. Needs [`Abi::V0_3`](crate::Abi::V0_3).
///
/// # Errors
/// [`StoreError::Key`] for a key that is not valid, [`StoreError::Missing`] for a key with no
/// entry.
pub fn get(key: &str, buf: &mut [u8]) -> Result<usize, StoreError> {
    code(imp::get(key.as_bytes(), buf))
}

/// Sets the value of `key`. A set that fails changes nothing. Needs
/// [`Abi::V0_3`](crate::Abi::V0_3).
///
/// # Errors
/// [`StoreError::Key`], [`StoreError::TooLong`] or [`StoreError::Full`], in the host's order.
pub fn set(key: &str, value: &[u8]) -> Result<(), StoreError> {
    code(imp::set(key.as_bytes(), value)).map(|_| ())
}

/// Removes the entry of `key`. Needs [`Abi::V0_3`](crate::Abi::V0_3).
///
/// # Errors
/// [`StoreError::Key`] for a key that is not valid, [`StoreError::Missing`] for a key with no
/// entry.
pub fn delete(key: &str) -> Result<(), StoreError> {
    code(imp::delete(key.as_bytes())).map(|_| ())
}

#[cfg(target_arch = "wasm32")]
mod imp {
    use crate::{len_arg, ptr_arg, sys};

    pub fn get(key: &[u8], buf: &mut [u8]) -> i32 {
        // SAFETY: the host reads `key.len()` bytes at `key` and writes at most `buf.len()` bytes
        // at `buf`, both ranges of this module's memory.
        unsafe {
            sys::kv_get(
                ptr_arg(key.as_ptr()),
                len_arg(key.len()),
                ptr_arg(buf.as_mut_ptr()),
                len_arg(buf.len()),
            )
        }
    }

    pub fn set(key: &[u8], value: &[u8]) -> i32 {
        // SAFETY: the host reads `key.len()` and `value.len()` bytes at the two pointers.
        unsafe {
            sys::kv_set(
                ptr_arg(key.as_ptr()),
                len_arg(key.len()),
                ptr_arg(value.as_ptr()),
                len_arg(value.len()),
            )
        }
    }

    pub fn delete(key: &[u8]) -> i32 {
        // SAFETY: the host reads `key.len()` bytes at `key`.
        unsafe { sys::kv_delete(ptr_arg(key.as_ptr()), len_arg(key.len())) }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use super::{MAX_BYTES, MAX_ENTRIES, MAX_KEY_BYTES, MAX_VALUE_BYTES};
    use std::cell::RefCell;
    use std::collections::BTreeMap;
    use std::vec::Vec;

    std::thread_local! {
        pub static STORE: RefCell<BTreeMap<Vec<u8>, Vec<u8>>> = const { RefCell::new(BTreeMap::new()) };
    }

    fn valid(key: &[u8]) -> bool {
        (1..=MAX_KEY_BYTES).contains(&key.len()) && key.iter().all(|b| (0x21..=0x7E).contains(b))
    }

    fn code(n: usize) -> i32 {
        i32::try_from(n).unwrap_or(i32::MAX)
    }

    pub fn get(key: &[u8], buf: &mut [u8]) -> i32 {
        if !valid(key) {
            return -2;
        }
        STORE.with_borrow(|s| {
            s.get(key).map_or(-1, |v| {
                let n = v.len().min(buf.len());
                buf[..n].copy_from_slice(&v[..n]);
                code(v.len())
            })
        })
    }

    pub fn set(key: &[u8], value: &[u8]) -> i32 {
        if !valid(key) {
            return -2;
        }
        if value.len() > MAX_VALUE_BYTES {
            return -3;
        }
        STORE.with_borrow_mut(|s| {
            let others: usize = s
                .iter()
                .filter(|(k, _)| k.as_slice() != key)
                .map(|(k, v)| k.len() + v.len())
                .sum();
            let entries = s.len() + usize::from(!s.contains_key(key));
            if entries > MAX_ENTRIES || others + key.len() + value.len() > MAX_BYTES {
                return -4;
            }
            s.insert(key.to_vec(), value.to_vec());
            0
        })
    }

    pub fn delete(key: &[u8]) -> i32 {
        if !valid(key) {
            return -2;
        }
        STORE.with_borrow_mut(|s| if s.remove(key).is_some() { 0 } else { -1 })
    }
}

/// Empties this thread's store on the build machine's target. For unit tests of a widget's logic.
#[cfg(not(target_arch = "wasm32"))]
pub fn clear_host_store() {
    imp::STORE.with_borrow_mut(std::collections::BTreeMap::clear);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_return_code_has_its_error() {
        assert_eq!(code(0), Ok(0));
        assert_eq!(code(1024), Ok(1024));
        for (c, e) in [
            (-1, StoreError::Missing),
            (-2, StoreError::Key),
            (-3, StoreError::TooLong),
            (-4, StoreError::Full),
        ] {
            assert_eq!(code(c), Err(e));
        }
    }

    #[test]
    fn the_caps_are_those_of_the_document() {
        assert_eq!(
            (MAX_KEY_BYTES, MAX_VALUE_BYTES, MAX_ENTRIES, MAX_BYTES),
            (32, 1024, 64, 4096)
        );
    }

    #[test]
    fn a_value_round_trips_and_get_reports_the_whole_length() {
        clear_host_store();
        assert_eq!(get("k", &mut []), Err(StoreError::Missing));
        set("k", b"panelator").unwrap();
        let mut buf = [0u8; 4];
        assert_eq!(get("k", &mut buf), Ok(9));
        assert_eq!(&buf, b"pane");
        assert_eq!(get("k", &mut []), Ok(9));
        delete("k").unwrap();
        assert_eq!(delete("k"), Err(StoreError::Missing));
        assert_eq!(get("k", &mut buf), Err(StoreError::Missing));
    }

    #[test]
    fn the_host_store_checks_in_the_documents_order() {
        clear_host_store();
        let big = [0u8; 1025];
        assert_eq!(set("a b", &big), Err(StoreError::Key));
        assert_eq!(set("", b""), Err(StoreError::Key));
        assert_eq!(set("é", b""), Err(StoreError::Key));
        assert_eq!(set(&"k".repeat(33), b""), Err(StoreError::Key));
        assert_eq!(set(&"k".repeat(32), b""), Ok(()));
        assert_eq!(set("v", &big), Err(StoreError::TooLong));
        for n in 0..63 {
            set(&std::format!("e{n:02}"), b"").unwrap();
        }
        assert_eq!(
            set("one-more", b""),
            Err(StoreError::Full),
            "the 65th entry"
        );
        assert_eq!(set("e00", b"x"), Ok(()), "a replace is not a new entry");
        clear_host_store();
        for k in ["a", "b", "c"] {
            set(k, &[0u8; 1024]).unwrap();
        }
        assert_eq!(set("d", &[0u8; 1021]), Err(StoreError::Full));
        assert_eq!(set("d", &[0u8; 1020]), Ok(()));
        assert_eq!(set("d", &[0u8; 1021]), Err(StoreError::Full));
        assert_eq!(
            set("d", &[1u8; 1020]),
            Ok(()),
            "same length at exactly 4096"
        );
        assert_eq!(set("e", b""), Err(StoreError::Full));
        clear_host_store();
    }
}
