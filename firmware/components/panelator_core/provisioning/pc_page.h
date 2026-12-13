/* The portal's page (spec 235 AC-7): one HTML form, no script, nothing loaded. Portable. */
#ifndef PANELATOR_PC_PAGE_H
#define PANELATOR_PC_PAGE_H

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_PAGE_MAX 8192U
#define PC_PAGE_MAX_NETWORKS 20U

typedef struct {
  const char* const* networks; /* the scan's names, at most PC_PAGE_MAX_NETWORKS, each 1 to 32 bytes; may be NULL */
  size_t network_count;
  const char* default_backend; /* the image's default; NULL or empty: none */
  const char* ssid;            /* the entered network name to repeat; NULL: empty */
  const char* backend;         /* the entered backend to repeat; NULL: the default, or empty */
  const char* message;         /* a line above the form (an error, the join's failure); NULL: none */
  bool done;                   /* the board is connected: the message only, no form */
} pc_page_t;

/* Builds the page, NUL-terminated, into out. Every text it repeats is HTML-escaped and the password is not a member
 * of the input. Returns the length, or 0 when it does not fit in capacity or in PC_PAGE_MAX bytes. */
size_t pc_page_build(const pc_page_t* page, char* out, size_t capacity);

/* The escape alone: & < > " ' become entities, a control character is dropped; returns the length written, or
 * (size_t)-1 and out holding an empty string when it does not fit with its NUL. */
size_t pc_page_escape(const char* text, char* out, size_t capacity);

#ifdef __cplusplus
}
#endif

#endif
