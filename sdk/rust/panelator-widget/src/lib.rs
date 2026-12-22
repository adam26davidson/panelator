//! The Rust SDK for panelator widgets, on widget ABI 0.3 (`docs/widget-abi.md`).
//!
//! A widget states the ABI version it is built for with [`Widget::ABI`], by default 0.1; what 0.2
//! adds (fonts 3 and 4, the layer's content, scroll and fade) needs [`Abi::V0_2`], and what 0.3
//! adds (the key-value store [`store`] and the log [`log`]) needs [`Abi::V0_3`].
//!
//! A widget implements [`Widget`] and names its type to [`widget!`], which emits the exports the
//! ABI requires and the panic handler. This crate is the only one in the repository that contains
//! `unsafe`: the calls to the host imports, and the one static a widget keeps its state in.
//!
//! On wasm32 everything here is `no_std` and allocation-free. On the build machine's own target
//! the store and log use thread-local, in-memory stand-ins backed by `std`; the other imports
//! panic. This lets a widget's storage and logging logic, and pure parts such as config readers
//! and date arithmetic, be unit tested without a WebAssembly host.

#![cfg_attr(not(test), no_std)]

#[cfg(not(target_arch = "wasm32"))]
extern crate std;

pub mod config;
pub mod log;
pub mod store;
pub mod time;

#[cfg(target_arch = "wasm32")]
mod sys;
#[cfg(not(target_arch = "wasm32"))]
mod sys_host;
#[cfg(not(target_arch = "wasm32"))]
use sys_host as sys;

use core::cell::UnsafeCell;
use core::sync::atomic::{AtomicBool, Ordering};

/// The ABI version a widget states unless it chooses another, as `pn_abi_version` returns it:
/// `(major << 16) | minor`. This is 0.1; see [`Abi`].
pub const ABI_VERSION: i32 = 1;

/// The ABI version a widget states through [`Widget::ABI`].
///
/// A host serves a module the version it states: a module that states an earlier minor and uses a function of
/// a later one (or font 3 or 4) fails to load or finds the font unknown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Abi {
    /// ABI 0.1, `0x00000001`.
    V0_1,
    /// ABI 0.2, `0x00000002`: adds fonts 3 and 4, [`layer::set_content_size`], [`layer::scroll`]
    /// and [`layer::fade`].
    V0_2,
    /// ABI 0.3, `0x00000003`: adds the per-placement key-value store ([`store`]) and the log
    /// ([`log`]).
    V0_3,
}

impl Abi {
    /// The value `pn_abi_version` returns: `(major << 16) | minor`.
    #[must_use]
    pub const fn version(self) -> i32 {
        match self {
            Abi::V0_1 => 1,
            Abi::V0_2 => 2,
            Abi::V0_3 => 3,
        }
    }
}

/// A pointer as the `i32` the imports take (WebAssembly pointers are 32 bits).
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_possible_wrap,
    reason = "a wasm32 pointer is 32 bits"
)]
pub(crate) fn ptr_arg(p: *const u8) -> i32 {
    p as usize as i32
}

fn len_arg(len: usize) -> i32 {
    i32::try_from(len).unwrap_or(i32::MAX)
}

/// A colour, `0xRRGGBBAA`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Color(pub u32);

impl Color {
    /// Fully transparent (every channel 0).
    pub const TRANSPARENT: Color = Color(0);
    /// Opaque black.
    pub const BLACK: Color = Color(0x0000_00FF);
    /// Opaque white.
    pub const WHITE: Color = Color(0xFFFF_FFFF);

    /// A colour from its four channels.
    #[must_use]
    pub const fn rgba(r: u8, g: u8, b: u8, a: u8) -> Color {
        Color(u32::from_be_bytes([r, g, b, a]))
    }

    /// An opaque colour from its three channels.
    #[must_use]
    pub const fn rgb(r: u8, g: u8, b: u8) -> Color {
        Color::rgba(r, g, b, 255)
    }

    #[allow(
        clippy::cast_possible_wrap,
        reason = "the ABI passes the 32 bits of a colour in an i32"
    )]
    const fn arg(self) -> i32 {
        self.0 as i32
    }
}

/// One of the host's fonts (ABI 0.1 has two, both Spleen; 0.2 adds Unifont and Unscii-8).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Font {
    /// Spleen 5x8, font id 1.
    Spleen5x8 = 1,
    /// Spleen 8x16, font id 2.
    Spleen8x16 = 2,
    /// GNU Unifont, font id 3. Needs [`Abi::V0_2`]: to a module that states 0.1 it is unknown.
    Unifont = 3,
    /// Unscii-8, font id 4, a bold 8 by 8 font without kana or Han. Needs [`Abi::V0_2`]: to a
    /// module that states 0.1 it is unknown.
    Unscii8 = 4,
}

impl Font {
    /// The font with the ABI id `id`, or `None` for an id that is no font. Fonts 3 and 4 are
    /// returned whatever version the widget states; the host is what refuses them in 0.1.
    #[must_use]
    pub const fn from_id(id: i32) -> Option<Font> {
        match id {
            1 => Some(Font::Spleen5x8),
            2 => Some(Font::Spleen8x16),
            3 => Some(Font::Unifont),
            4 => Some(Font::Unscii8),
            _ => None,
        }
    }

    /// The font's cell height in pixels.
    #[must_use]
    pub fn height(self) -> i32 {
        // SAFETY: `font_height` takes a number and returns a number.
        unsafe { sys::font_height(self as i32) }
    }
}

/// The widget's layer.
pub mod layer {
    /// The layer's width and height in pixels.
    #[must_use]
    pub fn size() -> (i32, i32) {
        // SAFETY: both imports take no arguments and only return a number.
        unsafe { (crate::sys::layer_width(), crate::sys::layer_height()) }
    }

    /// Why a content size was refused.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct ContentRefused;

    /// Gives the layer a content of `w` by `h` pixels, every pixel transparent, at position (0, 0)
    /// with speed (0, 0). Draw calls then write the content and clip to it, and the layer shows a
    /// window onto it. Each side is at least the layer's and at most 4096, and the product at most
    /// the larger of 32768 and the layer's own pixel count.
    ///
    /// Needs [`Abi::V0_2`](crate::Abi::V0_2).
    ///
    /// # Errors
    /// [`ContentRefused`]: the size is out of bounds and nothing changed.
    pub fn set_content_size(w: i32, h: i32) -> Result<(), ContentRefused> {
        // SAFETY: the import takes numbers only.
        match unsafe { crate::sys::layer_content(w, h) } {
            0 => Ok(()),
            _ => Err(ContentRefused),
        }
    }

    /// Scrolls the content by `vx`, `vy` pixels a second (positive is right and down, each
    /// clamped to -4096 to 4096); the host moves it in every frame and the widget is not called. A
    /// content wraps at its edges, so a line drawn once on a content wider than the layer runs on
    /// by itself. `(0, 0)` stops it where it is.
    ///
    /// Needs [`Abi::V0_2`](crate::Abi::V0_2).
    pub fn scroll(vx: i32, vy: i32) {
        // SAFETY: the import takes numbers only.
        unsafe { crate::sys::layer_scroll(vx, vy) }
    }

    /// Fades the layer from its current level to `level` (0 transparent, 255 as drawn) over
    /// `ticks` ticks of 1/60 s, in a straight line; 0 ticks is at once. The host does it in every
    /// frame.
    ///
    /// Needs [`Abi::V0_2`](crate::Abi::V0_2).
    pub fn fade(level: u8, ticks: u32) {
        // SAFETY: the import takes numbers only.
        unsafe { crate::sys::layer_fade(i32::from(level), fade_ticks(ticks)) }
    }

    /// A duration as the ABI's signed argument: a duration too long to be one is the longest.
    pub(crate) fn fade_ticks(ticks: u32) -> i32 {
        i32::try_from(ticks).unwrap_or(i32::MAX)
    }

    #[cfg(test)]
    mod tests {
        use super::fade_ticks;

        #[test]
        fn a_duration_does_not_wrap_to_negative() {
            assert_eq!(fade_ticks(0), 0);
            assert_eq!(fade_ticks(45), 45);
            assert_eq!(fade_ticks(u32::MAX), i32::MAX);
        }
    }
}

/// Drawing on the layer's content, which is as large as the layer unless
/// [`layer::set_content_size`] changed it. A call sets the pixels it covers (nothing is blended),
/// takes content coordinates and clips to the content; any coordinate or size is legal.
pub mod draw {
    use crate::{Color, Font, len_arg, ptr_arg, sys};

    /// Sets every pixel.
    pub fn fill(color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_fill(color.arg()) }
    }

    /// Sets one pixel.
    pub fn pixel(x: i32, y: i32, color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_pixel(x, y, color.arg()) }
    }

    /// Draws a line from `(x0, y0)` to `(x1, y1)`, both ends included.
    pub fn line(x0: i32, y0: i32, x1: i32, y1: i32, color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_line(x0, y0, x1, y1, color.arg()) }
    }

    /// Draws the one-pixel border of the `w` by `h` rectangle at `(x, y)`.
    pub fn rect(x: i32, y: i32, w: i32, h: i32, color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_rect(x, y, w, h, color.arg(), 0) }
    }

    /// Fills the `w` by `h` rectangle at `(x, y)`.
    pub fn fill_rect(x: i32, y: i32, w: i32, h: i32, color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_rect(x, y, w, h, color.arg(), 1) }
    }

    /// Draws the outline of the circle of radius `r` around `(cx, cy)`.
    pub fn circle(cx: i32, cy: i32, r: i32, color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_circle(cx, cy, r, color.arg(), 0) }
    }

    /// Fills the circle of radius `r` around `(cx, cy)`.
    pub fn fill_circle(cx: i32, cy: i32, r: i32, color: Color) {
        // SAFETY: the import takes numbers only.
        unsafe { sys::draw_circle(cx, cy, r, color.arg(), 1) }
    }

    /// Draws `s` in `font` with its first cell's top-left at `(x, y)`, setting only the glyphs'
    /// pixels. Returns the advance in pixels.
    #[allow(clippy::must_use_candidate, reason = "the advance is often not needed")]
    pub fn text(font: Font, x: i32, y: i32, s: &str, color: Color) -> i32 {
        // SAFETY: the host reads `s.len()` bytes at `s`, which this module owns.
        unsafe {
            sys::draw_text(
                font as i32,
                x,
                y,
                ptr_arg(s.as_ptr()),
                len_arg(s.len()),
                color.arg(),
            )
        }
    }
}

/// Measuring text.
pub mod text {
    use crate::{Font, len_arg, ptr_arg, sys};

    /// The advance of `s` in `font` in pixels, as `draw::text` would return it.
    #[must_use]
    pub fn width(font: Font, s: &str) -> i32 {
        // SAFETY: the host reads `s.len()` bytes at `s`, which this module owns.
        unsafe { sys::text_width(font as i32, ptr_arg(s.as_ptr()), len_arg(s.len())) }
    }
}

/// Blitting an asset the host holds.
pub mod image {
    use crate::{len_arg, ptr_arg, sys};

    /// Why a blit drew nothing.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub enum Error {
        /// The host has no asset of that name.
        NoSuchAsset,
        /// The asset has no such frame.
        NoSuchFrame,
    }

    /// Sets the content's pixels from frame `frame` of the asset `name`, top-left at `(x, y)`, opaque.
    ///
    /// # Errors
    /// [`Error::NoSuchAsset`] or [`Error::NoSuchFrame`]; nothing is drawn.
    pub fn blit(name: &str, frame: i32, x: i32, y: i32) -> Result<(), Error> {
        // SAFETY: the host reads `name.len()` bytes at `name`, which this module owns.
        let r =
            unsafe { sys::draw_image(ptr_arg(name.as_ptr()), len_arg(name.len()), frame, x, y) };
        match r {
            0 => Ok(()),
            -2 => Err(Error::NoSuchFrame),
            _ => Err(Error::NoSuchAsset),
        }
    }
}

/// Random numbers.
pub mod random {
    /// 32 random bits from the host.
    #[must_use]
    pub fn u32() -> u32 {
        // SAFETY: the import takes no arguments and only returns a number.
        let v = unsafe { crate::sys::random_u32() };
        v.cast_unsigned()
    }
}

/// A widget: its declarations and its two entry points.
pub trait Widget: Sized {
    /// The ABI version the widget states. 0.1 unless it uses what 0.2 adds.
    const ABI: Abi = Abi::V0_1;
    /// The declared update rate: 0 for on data change only, 1 to 60 updates a second.
    const UPDATE_HZ: u8;
    /// The declared size in LEDs, width and height, each 1 to 4096.
    const SIZE: (u16, u16);
    /// Called once, before any update; it may draw.
    fn init() -> Self;
    /// Called when an update is due, with the current tick (60 a second); it may draw.
    fn update(&mut self, tick: u64);
}

/// The one place a widget keeps its state between calls. Used by [`widget!`].
///
/// Re-entry is a panic: `set` and `with` refuse to run while another `set` or `with` on the same
/// slot is active, so no two references to the state are ever alive.
pub struct Slot<T> {
    value: UnsafeCell<Option<T>>,
    busy: AtomicBool,
}

// SAFETY: every access to `value` happens while the atomic `busy` flag is held (it is taken with
// `swap`, so at most one holder at a time on any target, any other caller panics), so shared
// access from several threads never makes two references; `T: Send` because the value can be
// created on one thread and used or dropped on another.
unsafe impl<T: Send> Sync for Slot<T> {}

/// Marks a slot busy for the life of the guard, also when the closure panics.
struct Busy<'a>(&'a AtomicBool);

impl<'a> Busy<'a> {
    fn enter(flag: &'a AtomicBool) -> Self {
        assert!(
            !flag.swap(true, Ordering::Acquire),
            "Slot used re-entrantly"
        );
        Busy(flag)
    }
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

impl<T> Slot<T> {
    /// An empty slot.
    #[must_use]
    pub const fn new() -> Self {
        Slot {
            value: UnsafeCell::new(None),
            busy: AtomicBool::new(false),
        }
    }

    /// Stores the value, dropping any earlier one.
    ///
    /// # Panics
    /// If `set` or `with` on this slot is running (including from a destructor of the
    /// value it replaces).
    pub fn set(&self, value: T) {
        let _busy = Busy::enter(&self.busy);
        // SAFETY: the busy flag is held, so no other `set` or `with` on this slot is active and no
        // reference into the value is alive. The old value is dropped while the flag is still held,
        // so a destructor that reaches the slot panics instead of aliasing.
        unsafe { *self.value.get() = Some(value) }
    }

    /// Runs `f` on the value; does nothing before `set`.
    ///
    /// # Panics
    /// If called while `set` or `with` on this slot is running, for example by `f` itself.
    pub fn with(&self, f: impl FnOnce(&mut T)) {
        let _busy = Busy::enter(&self.busy);
        // SAFETY: the busy flag is held until `f` returns or unwinds, so any re-entry panics
        // before it can make a second reference, and this is the only reference into the value.
        if let Some(v) = unsafe { (*self.value.get()).as_mut() } {
            f(v);
        }
    }
}

impl<T> Default for Slot<T> {
    fn default() -> Self {
        Self::new()
    }
}

/// Emits every export of widget ABI 0.2 for a type implementing [`Widget`], and the panic handler
/// (a panic is a trap). Use it once in a widget crate:
///
/// ```ignore
/// panelator_widget::widget!(MyWidget);
/// ```
#[macro_export]
macro_rules! widget {
    ($ty:ty) => {
        #[doc(hidden)]
        static __PANELATOR_SLOT: $crate::Slot<$ty> = $crate::Slot::new();

        #[doc(hidden)]
        #[unsafe(no_mangle)]
        pub extern "C" fn pn_abi_version() -> i32 {
            <$ty as $crate::Widget>::ABI.version()
        }
        #[doc(hidden)]
        #[unsafe(no_mangle)]
        pub extern "C" fn pn_update_hz() -> i32 {
            i32::from(<$ty as $crate::Widget>::UPDATE_HZ)
        }
        #[doc(hidden)]
        #[unsafe(no_mangle)]
        pub extern "C" fn pn_width() -> i32 {
            i32::from(<$ty as $crate::Widget>::SIZE.0)
        }
        #[doc(hidden)]
        #[unsafe(no_mangle)]
        pub extern "C" fn pn_height() -> i32 {
            i32::from(<$ty as $crate::Widget>::SIZE.1)
        }
        #[doc(hidden)]
        #[unsafe(no_mangle)]
        pub extern "C" fn pn_init() {
            __PANELATOR_SLOT.set(<$ty as $crate::Widget>::init());
        }
        #[doc(hidden)]
        #[unsafe(no_mangle)]
        pub extern "C" fn pn_update(tick: i64) {
            __PANELATOR_SLOT.with(|w| <$ty as $crate::Widget>::update(w, tick.cast_unsigned()));
        }

        #[cfg(all(target_arch = "wasm32", not(test)))]
        #[panic_handler]
        fn __panelator_panic(_: &core::panic::PanicInfo) -> ! {
            core::arch::wasm32::unreachable()
        }
    };
}

#[cfg(test)]
mod slot_tests {
    use super::Slot;

    #[test]
    #[should_panic(expected = "re-entrantly")]
    fn with_inside_with_panics() {
        let s = Slot::new();
        s.set(1u8);
        s.with(|_| s.with(|_| {}));
    }

    #[test]
    #[should_panic(expected = "re-entrantly")]
    fn set_inside_with_panics() {
        let s = Slot::new();
        s.set(1u8);
        s.with(|_| s.set(2));
    }

    #[test]
    fn the_slot_is_usable_again_after_a_panic() {
        let s = Slot::new();
        s.set(1u8);
        let _ = std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| s.with(|_| panic!("x"))));
        let mut seen = 0;
        s.with(|v| seen = *v);
        assert_eq!(seen, 1);
    }
}

#[cfg(test)]
mod abi_tests {
    use super::{Abi, Font, Widget};

    #[test]
    fn the_versions_are_those_of_the_document() {
        assert_eq!(Abi::V0_1.version(), 1);
        assert_eq!(Abi::V0_2.version(), 2);
        assert_eq!(Abi::V0_3.version(), 3);
        assert_eq!(super::ABI_VERSION, Abi::V0_1.version());
    }

    struct Old;
    impl Widget for Old {
        const UPDATE_HZ: u8 = 1;
        const SIZE: (u16, u16) = (1, 1);
        fn init() -> Self {
            Old
        }
        fn update(&mut self, _: u64) {}
    }

    #[test]
    fn a_widget_states_0_1_unless_it_says_otherwise() {
        assert_eq!(<Old as Widget>::ABI, Abi::V0_1);
    }

    #[test]
    fn fonts_by_id() {
        for (id, f) in [
            (1, Font::Spleen5x8),
            (2, Font::Spleen8x16),
            (3, Font::Unifont),
            (4, Font::Unscii8),
        ] {
            assert_eq!(Font::from_id(id), Some(f));
            assert_eq!(f as i32, id);
        }
        for id in [0, 5, -1, i32::MAX] {
            assert_eq!(Font::from_id(id), None);
        }
    }
}
