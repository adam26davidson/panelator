# 2026-12-20: the relay task reads only what has arrived (spec 356, issue #875)

The reason for the change, with the runs and the model of the two loops, is in
[specs/356](../specs/356-relay-reads-only-what-has-arrived/evidence.md). These are the things checked while
building it, in the sources of ESP-IDF v5.5.6 (image `espressif/idf:v5.5.6`).

## A read-ahead transport as the WebSocket's parent

- `esp_transport_ws_init` copies its parent's `foundation`, which holds the error store. A transport made with
  `esp_transport_init` has none, so `esp_transport_get_error_handle` on it and on the WebSocket returns NULL.
  `failed_step` and `read_failed` therefore take the handle of the TLS transport.
- The WebSocket transport reaches its parent only through connect, read, write, the two polls and close. It asks for
  the parent's `_get_socket`, which the public API cannot set; nothing here calls `esp_transport_get_socket` on the
  WebSocket.
- No stale error from a "want read": `esp_mbedtls_read` records nothing for `MBEDTLS_ERR_SSL_WANT_READ`, and
  `ssl_read` then copies the TLS session's error store, clean after a successful handshake, over the transport's.

## The payload read in the same call as the header

`ws_read` reads a data frame's header and then its payload, both with the caller's 10 second limit. The header goes
into a local buffer and the payload into the caller's, so the glue knows a payload read by its destination (inside
`s_rx`) and the opcode (below close), and answers 0 when no byte of it is here. `ws_read_payload` returns that 0
with `bytes_remaining` unchanged, and `ws_read` returns it.

The exception found: the 4 mask bytes of a masked frame are also read into the caller's buffer, and
`esp_transport_read_exact_size` fails on a 0. The server must not mask, and spec 182 accepts it when it does, so
`pc_ws_head_t` notes the mask bit from the header bytes and lets the mask read wait like the rest of the header.

`ws_read_payload` unmasks from the mask's first byte at every call. A masked frame delivered in pieces comes out
wrong; this was already so across TLS records, and the read-ahead's 1536 byte buffer adds pieces. Only a server
that breaks RFC 6455 section 5.1 meets it.

## The socket's blocking mode

`tls_read_now` in `firmware/main/relay.c` reads the flags, sets `O_NONBLOCK`, makes one `esp_transport_read` with a
limit of 0 and sets the flags it read back before it returns. There is no other return between the two calls. When
setting fails nothing is read; when setting back fails the read gives an error, which ends the connection, so no
send meets a non-blocking socket. mbedTLS's `net_would_block` looks at `O_NONBLOCK`, which is why the read answers
"want read" and not a receive error.

## Not measured

No board run was made by the implement stage. The two new status fields give the measurement; section 6 of the
spec says what each result means.
