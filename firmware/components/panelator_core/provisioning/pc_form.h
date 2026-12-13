/* The portal's submission (spec 235 AC-8): the form's reader, its checks and the relay URL. Portable. */
#ifndef PANELATOR_PC_FORM_H
#define PANELATOR_PC_FORM_H

#include <stdbool.h>
#include <stddef.h>

#include "pc_net.h"

#ifdef __cplusplus
extern "C" {
#endif

#define PC_FORM_BODY_MAX 1024U
#define PC_FORM_BACKEND_MAX 255U /* a longer address cannot make a relay URL of 256 bytes at most */

typedef struct {
  char ssid[PC_NET_SSID_MAX + 1U];
  char pass[PC_NET_PASS_MAX + 1U];
  char backend[PC_FORM_BACKEND_MAX + 1U];
  /* A value longer than its field holds is kept cut at a whole UTF-8 character, for the page to repeat, and marked
   * here: the check then names its field. */
  bool ssid_over;
  bool pass_over;
  bool backend_over;
} pc_form_t;

typedef enum {
  PC_FORM_READ_OK = 0,
  PC_FORM_READ_BAD_ENCODING, /* a '%' not followed by two hex digits, or a decoded NUL */
  PC_FORM_READ_UNKNOWN_FIELD,
  PC_FORM_READ_REPEATED_FIELD,
  PC_FORM_READ_TOO_LONG, /* a body longer than PC_FORM_BODY_MAX */
} pc_form_read_t;

/* Reads an application/x-www-form-urlencoded body of at most PC_FORM_BODY_MAX bytes: percent-decoding, '+' as a
 * space, each of ssid, pass and backend at most once (an absent one is empty), any other field refused. A name
 * without '=' has an empty value. */
pc_form_read_t pc_form_read(const char* body, size_t length, pc_form_t* form);

typedef enum {
  PC_FORM_OK = 0,
  PC_FORM_BAD_SSID,
  PC_FORM_BAD_PASS,
  PC_FORM_BAD_BACKEND,
} pc_form_check_t;

/* The field a failed check names, as the page says it. */
const char* pc_form_check_field(pc_form_check_t check);

typedef struct {
  char url[PC_NET_URL_MAX + 1U]; /* wss://<host>[:<port>]<path>/relay */
} pc_form_relay_t;

/* ssid 1 to 32 bytes, pass empty or 8 to 63 bytes, backend by pc_form_relay_url (a value marked over its field fails
 * that field's check); an empty backend is default_backend
 * (NULL or empty: none, and then the backend is required). */
pc_form_check_t pc_form_check(const pc_form_t* form, const char* default_backend, pc_form_relay_t* relay);

/* [https://]<host>[:<port>][<path>] into the relay URL; false for anything else, a URL over 256 bytes included. */
bool pc_form_relay_url(const char* backend, pc_form_relay_t* relay);

#ifdef __cplusplus
}
#endif

#endif
