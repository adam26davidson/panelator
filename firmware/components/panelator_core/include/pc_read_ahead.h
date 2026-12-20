/* The read-ahead between the WebSocket and the TLS transport (spec 356 AC-1, AC-2): the socket is read without waiting,
 * so a TLS record that is only partly there never holds the caller. Portable: no ESP-IDF header. */
#ifndef PANELATOR_PC_READ_AHEAD_H
#define PANELATOR_PC_READ_AHEAD_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The transport below, reached only through these. */
typedef struct {
  /* Waits until readable, at most wait_ms: above 0 readable, 0 not, below 0 the wait failed. */
  int (*wait)(void* ctx, int wait_ms);
  /* Reads what can be had without waiting: above 0 the bytes, 0 nothing yet, below 0 an error or the end. */
  int (*read_now)(void* ctx, uint8_t* buf, size_t len);
  /* Reads with a time limit; what it returns goes to the caller unchanged. */
  int (*read)(void* ctx, uint8_t* buf, size_t len, int limit_ms);
} pc_read_ahead_io_t;

typedef struct {
  pc_read_ahead_io_t io;
  void* ctx;
  uint8_t* buf; /* the caller's, size bytes */
  size_t size;
  size_t at;   /* the first byte held */
  size_t have; /* the bytes held */
  int pending; /* the error or end a look met, 0 when none */
} pc_read_ahead_t;

typedef enum { PC_LOOK_FAILED = -1, PC_LOOK_NOTHING = 0, PC_LOOK_READABLE = 1 } pc_look_t;

/* Starts afresh, with nothing held: for each connection. size must not be 0. */
void pc_read_ahead_init(pc_read_ahead_t* ra, pc_read_ahead_io_t io, void* ctx, uint8_t* buf, size_t size);

/* Is there something for a read? With bytes held or an error pending it answers at once. Otherwise it waits at most
 * wait_ms and, when the transport is readable, reads once without waiting. PC_LOOK_FAILED only when the wait failed. */
pc_look_t pc_read_ahead_look(pc_read_ahead_t* ra, int wait_ms);

/* The bytes held first (fewer than len when fewer are held); then the pending error, once; with neither, the
 * transport's read with the caller's time limit. */
int pc_read_ahead_read(pc_read_ahead_t* ra, uint8_t* buf, size_t len, int limit_ms);

/* What a reader of WebSocket frames has seen of a frame's header. A masked frame's four mask bytes follow the header
 * into the payload's buffer, and belong to the header: a read of them may wait (spec 356 AC-1's exception). */
typedef struct {
  size_t seen;      /* header bytes noted */
  size_t mask_left; /* mask bytes still to come */
} pc_ws_head_t;

/* Bytes of the header, as read. Zero *head before each frame. */
void pc_ws_head_note(pc_ws_head_t* head, const uint8_t* bytes, size_t n);

/* Whether the next read into the payload's buffer is of the mask; n bytes of it have then arrived. */
bool pc_ws_head_mask_due(const pc_ws_head_t* head);
void pc_ws_head_mask_took(pc_ws_head_t* head, size_t n);

#ifdef __cplusplus
}
#endif

#endif
