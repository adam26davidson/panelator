/* The screen the board runs, stored and applied (spec 224 AC-9 to AC-11): the render task's side (the boot load, the
 * mailbox's receiving end) and the relay task's (the mailbox's sending end, what is running, what was applied). */
#ifndef PANELATOR_PN_SCREEN_H
#define PANELATOR_PN_SCREEN_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "wh_screen.h"

/* Render task, once, after the conformance run: the stored screen becomes the running scene. live_running is whether
 * the build's live scene runs now. True when a screen runs. */
bool pn_screen_boot(bool live_running);
/* Render task, between frames: applies the screen waiting in the mailbox, if any. */
void pn_screen_poll(void);

/* The relay task's side. */
/* "live", "config" or "pattern", for the status line. Any task. */
const char* pn_screen_kind(void);
/* The screen now running from a push or the store. */
wh_screen_running_t pn_screen_running(bool* stored);
/* Copies the message into the mailbox, replacing one still waiting; false when there is no memory. */
bool pn_screen_post(const uint8_t* message, size_t length);
/* Records the result of saving the message with this SHA-256; the flag is set only if that screen is the running one. */
void pn_screen_set_stored(const uint8_t sha256[WH_SCREEN_SHA_BYTES], bool stored);

typedef struct {
  uint8_t sha256[WH_SCREEN_SHA_BYTES];
  uint32_t placements;
  bool memory; /* the scene could not be created */
} pn_screen_applied_t;
/* What the render task did with a message since the last call; false when nothing new. */
bool pn_screen_take_applied(pn_screen_applied_t* out);

#endif
