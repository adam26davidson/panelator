/* The setup screens of spec 235 (AC-10, AC-11): which picture is drawn, and the drawing of each setup screen into a
 * framebuffer of the board's panel. Portable: no ESP-IDF header. */
#ifndef PANELATOR_PC_SETUP_H
#define PANELATOR_PC_SETUP_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_fb.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
  PC_SETUP_NONE = 0, /* no setup screen: the running screen, the live scene or the pattern */
  PC_SETUP_PORTAL,
  PC_SETUP_CODE,
  PC_SETUP_CLAIMED,
  PC_SETUP_RESET,
  PC_SETUP_COUNT
} pc_setup_screen_t;

/* none, portal, code, claimed or reset; "unknown" for a value out of range. */
const char* pc_setup_name(pc_setup_screen_t screen);

/* What the mailbox of AC-10 holds, as the render task reads it before a frame. */
typedef struct {
  bool pattern;        /* PANELATOR_CONTENT=pattern: the pattern is always drawn */
  bool button_held;    /* the button's reset hold is on (AC-13): from the 2 s line to the release */
  bool code_valid;     /* a claim code received on the open connection and not yet claimed */
  bool screen_running; /* a screen, stored or pushed, is running (spec 224) */
  bool portal_running;
  bool claimed; /* `claimed` has arrived in this boot */
} pc_setup_inputs_t;

/* AC-10: the first that applies of reset, code, the running screen (none), portal, claimed, none. With the pattern the
 * choice is always none. */
pc_setup_screen_t pc_setup_choose(const pc_setup_inputs_t* inputs);

/* The texts of the setup screens; a field the screen does not use may be NULL. */
typedef struct {
  pc_setup_screen_t screen;
  const char* name;     /* portal: the network's name; claimed: the board's name */
  const char* password; /* portal */
  const char* code;     /* code: XXXX-XXXX as received */
  uint32_t reset_seconds_left;
  bool reset_release; /* reset: draw "Release" in place of the countdown */
} pc_setup_content_t;

/* The text the portal's QR code holds: WIFI:T:WPA;S:<name>;P:<password>;; Returns its length, or -1 when it does not
 * fit size (buf then holds an empty string). */
int pc_setup_portal_text(char* buf, size_t size, const char* name, const char* password);

/* Draws the screen into fb on black (AC-11). False when nothing could be drawn (no memory, an unusable argument or a
 * screen of PC_SETUP_NONE); fb is then unchanged. */
bool pc_setup_draw(pc_fb_t* fb, const pc_setup_content_t* content);

#ifdef __cplusplus
}
#endif

#endif
