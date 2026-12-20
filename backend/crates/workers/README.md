# panelator-workers

Decodes uploaded PNG, JPEG and GIF files with the `image` crate and transcodes them to raw RGB
frames (spec 349 AC-9, AC-11). It knows no database, HTTP or relay.

- `inspect` checks an upload and returns its size, frame count and delays.
- `transcode` makes `width * height * 3` bytes a frame at each target size, decoding once.
- `Workers::run` is the one entry for that work (AC-13): it runs a job on a blocking thread, at most
  two at once and one per account, and answers `Busy` after 30 seconds of waiting. The stop of
  transcoding when money runs low (`backend-shared-budget`) acts here.

Limits: 8192 pixels a side, 25000000 pixels a picture, 512 gif frames, 500000000 pixels in all of a
gif's frames. A delay of 10 ms or less is kept as 100 ms and one over 60000 ms as 60000.
