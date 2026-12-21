# panelator-workers

Decoding and transcoding of uploaded images and gifs (spec 349). It knows no database, HTTP or relay.

- `inspect(bytes)` decodes a whole upload once (AC-9) and returns its format, size after EXIF
  orientation, frame count and delays. "To its end" is checked: a PNG chunk by chunk through `IEND`
  with every CRC, a JPEG by the strict decoder (a file cut inside a scan is refused even when an end
  marker follows the cut), a GIF's blocks through the trailer, each frame's rectangle against the
  picture before any pixel is decoded.
- `transcode(bytes, width, height, fit, still, max_bytes)` gives the raw RGB frames of AC-11.
- `Pool` is the one entry for both (AC-13): two jobs at once, one per account, a wait of 30 seconds
  (all three configurable) and then `Error::Busy`. `backend-shared-budget` will act here.

Built with the `image` crate's PNG, JPEG and GIF formats only; `gif`, `zune-jpeg` and `crc32fast`
are the crates under it that the whole-file check uses.
