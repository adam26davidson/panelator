#include "wh_screen.h"

#include <string.h>

#include "pc_config_depth.h"

static bool equals(pc_text_t text, const char* s) {
  return text.length == strlen(s) && memcmp(text.text, s, text.length) == 0;
}

static const wh_builtin_t* find(const wh_builtin_t* table, size_t count, const pc_placement_t* p) {
  for (size_t i = 0; i < count; i++) {
    if (equals(p->widget_namespace, table[i].widget_namespace) && equals(p->widget_name, table[i].name) &&
        equals(p->widget_version, table[i].version)) {
      return &table[i];
    }
  }
  return NULL;
}

void wh_screen_build(const pc_screen_t* screen, const wh_builtin_t* table, size_t table_count, wh_screen_scene_t* out) {
  memset(out, 0, sizeof *out);
  for (size_t i = 0; i < screen->count && i < WH_MAX_PLACEMENTS; i++) {
    const pc_placement_t* p = &screen->placements[i];
    wh_placement_def_t* def = &out->placements[i];
    const wh_builtin_t* row = find(table, table_count, p);
    if (row != NULL) {
      def->module_name = row->module_name;
      def->module = row->module;
      def->module_len = row->module_len;
    } else {
      /* The widget's name, cut to the room the line has for it: the placement is in error and draws nothing. */
      const size_t n = p->widget_name.length < WH_SCREEN_NAME_BYTES - 1U ? p->widget_name.length : WH_SCREEN_NAME_BYTES - 1U;
      memcpy(out->names[i], p->widget_name.text, n);
      def->module_name = out->names[i];
      def->missing = true;
    }
    def->x = p->x;
    def->y = p->y;
    def->width = p->width;
    def->height = p->height;
    def->z = p->z;
    def->opacity = 255;
    def->config = p->config.text;
    def->config_len = p->config.length;
  }
  out->def.placements = out->placements;
  out->def.count = screen->count < WH_MAX_PLACEMENTS ? screen->count : WH_MAX_PLACEMENTS;
}

const char* wh_screen_reason(wh_screen_decision_t decision) {
  switch (decision) {
    case WH_SCREEN_REFUSE_PANEL:
      return "panel";
    case WH_SCREEN_REFUSE_PLACEMENTS:
      return "placements";
    case WH_SCREEN_REFUSE_CONFIG_DEPTH:
      return "config-depth";
    default:
      return NULL;
  }
}

bool wh_screen_config_too_deep(const pc_screen_t* screen, size_t* index) {
  for (size_t i = 0; i < screen->count && i < WH_MAX_PLACEMENTS; i++) {
    if (pc_config_too_deep(screen->placements[i].config.text, screen->placements[i].config.length)) {
      if (index != NULL) {
        *index = i;
      }
      return true;
    }
  }
  return false;
}

wh_screen_decision_t wh_screen_decide(const pc_screen_t* screen, uint32_t panel_width, uint32_t panel_height,
                                      const uint8_t sha256[WH_SCREEN_SHA_BYTES], const wh_screen_running_t* running) {
  if (screen->panel_width != panel_width || screen->panel_height != panel_height) {
    return WH_SCREEN_REFUSE_PANEL;
  }
  if (screen->count > WH_MAX_PLACEMENTS) {
    return WH_SCREEN_REFUSE_PLACEMENTS;
  }
  if (wh_screen_config_too_deep(screen, NULL)) {
    return WH_SCREEN_REFUSE_CONFIG_DEPTH;
  }
  if (running != NULL && running->running && memcmp(running->sha256, sha256, WH_SCREEN_SHA_BYTES) == 0) {
    return WH_SCREEN_UNCHANGED;
  }
  return WH_SCREEN_APPLY;
}

wh_screen_outcome_t wh_screen_fall_back(const wh_screen_message_t* pushed, const wh_screen_message_t* kept, wh_screen_record_t* record,
                                        wh_screen_create_fn create, void* context) {
  if (create(context, pushed->bytes, pushed->length)) {
    record->screen.running = true;
    memcpy(record->screen.sha256, pushed->sha256, WH_SCREEN_SHA_BYTES);
    record->stored = false;
    return WH_SCREEN_RAN_PUSHED;
  }
  if (kept != NULL && create(context, kept->bytes, kept->length)) {
    return WH_SCREEN_RAN_KEPT;
  }
  record->screen.running = false;
  record->stored = false;
  return WH_SCREEN_RAN_LIVE;
}

void wh_screen_set_stored(wh_screen_record_t* record, const uint8_t sha256[WH_SCREEN_SHA_BYTES], bool stored) {
  record->stored = stored && record->screen.running && memcmp(record->screen.sha256, sha256, WH_SCREEN_SHA_BYTES) == 0;
}

void wh_screen_commit(wh_screen_record_t* shared, const wh_screen_record_t* after, wh_screen_outcome_t outcome) {
  if (outcome == WH_SCREEN_RAN_KEPT) {
    return;
  }
  if (outcome == WH_SCREEN_RAN_PUSHED && shared->screen.running && after->screen.running &&
      memcmp(shared->screen.sha256, after->screen.sha256, WH_SCREEN_SHA_BYTES) == 0) {
    return;
  }
  *shared = *after;
}
