/* A decoded screen as the widget host's scene (spec 224 AC-7, AC-8, AC-11): the built-in widget table, the checks
 * beyond the decoder, the scene definition and the decision between applying a screen and leaving it be. Portable. */
#ifndef PANELATOR_WH_SCREEN_H
#define PANELATOR_WH_SCREEN_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_cbor_msg.h"
#include "wh_host.h"

#ifdef __cplusplus
extern "C" {
#endif

#define WH_SCREEN_NAME_BYTES 40U
#define WH_SCREEN_SHA_BYTES 32U

/* One built-in widget: what its manifest names, and its module. */
typedef struct {
  const char* widget_namespace;
  const char* name;
  const char* version;
  const char* module_name;
  const uint8_t* module;
  size_t module_len;
} wh_builtin_t;

/* The scene of a screen. Valid while the screen's bytes and the table live. */
typedef struct {
  wh_placement_def_t placements[WH_MAX_PLACEMENTS];
  char names[WH_MAX_PLACEMENTS][WH_SCREEN_NAME_BYTES];
  wh_scene_def_t def;
} wh_screen_scene_t;

/* Fills out from a screen of at most WH_MAX_PLACEMENTS placements, in the message's order: the module of the row whose
 * namespace, name and version all equal the placement's, its geometry and z, opacity 255 and the config's bytes as the
 * message holds them. A placement no row matches is marked missing. */
void wh_screen_build(const pc_screen_t* screen, const wh_builtin_t* table, size_t table_count, wh_screen_scene_t* out);

/* What the board decides about a decoded screen. */
typedef enum {
  WH_SCREEN_APPLY,
  WH_SCREEN_UNCHANGED,
  WH_SCREEN_REFUSE_PANEL,
  WH_SCREEN_REFUSE_PLACEMENTS,
  WH_SCREEN_REFUSE_CONFIG_DEPTH,
} wh_screen_decision_t;

/* The reason token of a refusal ("panel", "placements" or "config-depth"), NULL for the others. */
const char* wh_screen_reason(wh_screen_decision_t decision);

/* The screen now running, if one from a push or the store. */
typedef struct {
  bool running;
  uint8_t sha256[WH_SCREEN_SHA_BYTES];
} wh_screen_running_t;

/* Whether a placement's config is past the depth bound (pc_config_depth.h), with the first such placement's index in
 * *index, which may be NULL. */
bool wh_screen_config_too_deep(const pc_screen_t* screen, size_t* index);

/* Refuses a screen laid out for another panel, with more placements than the host runs or with a config past the depth
 * bound; otherwise it is unchanged
 * when its SHA-256 is that of the running screen, and applied when not. */
wh_screen_decision_t wh_screen_decide(const pc_screen_t* screen, uint32_t panel_width, uint32_t panel_height,
                                      const uint8_t sha256[WH_SCREEN_SHA_BYTES], const wh_screen_running_t* running);

/* The running screen with its saved flag (spec 224 AC-11). */
typedef struct {
  wh_screen_running_t screen;
  bool stored;
} wh_screen_record_t;

/* Which scene runs after a push (spec 237 AC-1). */
typedef enum {
  WH_SCREEN_RAN_PUSHED,
  WH_SCREEN_RAN_KEPT,
  WH_SCREEN_RAN_LIVE,
} wh_screen_outcome_t;

/* A message's bytes (not owned) and, for a pushed one, its SHA-256. */
typedef struct {
  const uint8_t* bytes;
  size_t length;
  uint8_t sha256[WH_SCREEN_SHA_BYTES];
} wh_screen_message_t;

/* Creates the scene of a message and reports whether it did. */
typedef bool (*wh_screen_create_fn)(void* context, const uint8_t* message, size_t length);

/* Tries the pushed message's scene; when it is not created, the kept message's (NULL: none); when that is not created
 * either, or none was kept, the live scene runs. Updates *record: the pushed screen's SHA-256 with stored false after
 * the first, untouched after the second, not running after the third. Allocates, frees and opens nothing (spec 237
 * AC-3). */
wh_screen_outcome_t wh_screen_fall_back(const wh_screen_message_t* pushed, const wh_screen_message_t* kept, wh_screen_record_t* record,
                                        wh_screen_create_fn create, void* context);

/* Sets the flag after a save of the message with this SHA-256: the save's result when the record names that screen
 * running, else false (spec 548 AC-1). */
void wh_screen_set_stored(wh_screen_record_t* record, const uint8_t sha256[WH_SCREEN_SHA_BYTES], bool stored);

/* Writes the record after a fallback: untouched after the kept screen ran again, and after the pushed one ran when
 * *shared already names it running; else *after. */
void wh_screen_commit(wh_screen_record_t* shared, const wh_screen_record_t* after, wh_screen_outcome_t outcome);

#ifdef __cplusplus
}
#endif

#endif
