/* The factory wipe (spec 235 AC-12): NVS namespaces identity and net, and every file under /storage. */
#ifndef PANELATOR_WIPE_H
#define PANELATOR_WIPE_H

#include "pc_net_lines.h"
#include "pc_screen_lines.h"

/* What storage_mount reported: with a failed volume the wipe has no files to remove. Call once, at boot. */
void wipe_set_storage(pc_storage_state_t state);

/* Erases, prints the reset line. A failure in part is still the line's `failed`; the caller restarts. Once only: a
 * second call while one runs does nothing and returns false. */
bool wipe_all(pc_reset_source_t source);

#endif
