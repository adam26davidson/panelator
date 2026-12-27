#include "pn_screen.h"

#include <stdlib.h>
#include <string.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "panel.h"
#include "panelator_core.h"
#include "pc_cbor_msg.h"
#include "pc_screen_lines.h"
#include "pc_sha256.h"
#include "pc_store.h"
#include "pn_assets.h"
#include "pn_runtime.h"
#include "pn_tables.h"
#include "sdkconfig.h"
#include "storage.h"

/* The render task's. The scene definitions alternate: the running scene's stay as they are while the next is built. */
static pc_screen_t s_decoded;
static wh_screen_scene_t s_built[2];
static wh_scene_table_t s_tables[2];
static unsigned s_which;
static uint8_t* s_message; /* the bytes the running scene's configs point into, in PSRAM */
static size_t s_message_len;

static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
/* Shared, under s_lock. */
static struct {
  uint8_t* message;
  size_t length;
} s_mail;
static wh_screen_record_t s_record;
static pn_screen_applied_t s_applied;
static bool s_applied_valid;

static void print_screen(const pc_screen_line_t* line) {
  char text[PC_LINE_MAX];
  if (pc_format_screen(text, sizeof text, line) > 0) {
    console_line(text);
  }
}

static void print_config_depth(uint32_t index) {
  char text[PC_LINE_MAX];
  if (pc_format_config_depth(text, sizeof text, "screen", index) > 0) {
    console_line(text);
  }
}

static void sha_of(const uint8_t* data, size_t length, uint8_t out[WH_SCREEN_SHA_BYTES], char hex[PC_SHA256_HEX]) {
  pc_sha256_hex(data, length, hex);
  for (size_t i = 0; i < WH_SCREEN_SHA_BYTES; i++) {
    unsigned byte = 0;
    for (size_t k = 0; k < 2U; k++) {
      const char c = hex[2U * i + k];
      byte = (byte << 4U) | (unsigned)(c <= '9' ? c - '0' : c - 'a' + 10);
    }
    out[i] = (uint8_t)byte;
  }
}

static bool panel_is(const pc_screen_t* screen, wh_screen_decision_t* decision) {
  const pc_panel_config_t config = panel_config_from_build();
  *decision = wh_screen_decide(screen, pc_panel_fb_width(&config), config.height, NULL, NULL);
  return *decision == WH_SCREEN_APPLY;
}

/* Decodes the message and makes its scene the running one; false when it does not decode or the scene is not made. */
static bool try_scene(const uint8_t* message, size_t length) {
  if (pc_msg_decode_config_push(message, length, &s_decoded, NULL) != PC_MSG_OK) {
    return false;
  }
  const unsigned which = s_which ^ 1U;
  wh_screen_build(&s_decoded, pn_builtins, pn_builtin_count, &s_built[which]);
  /* The scene draws from the board's table (spec 376 AC-12). */
  s_built[which].def.assets = pn_assets_current(&s_built[which].def.asset_count);
  const pc_panel_config_t config = panel_config_from_build();
  s_tables[which] = (wh_scene_table_t){
      .name = "screen", .panel_width = pc_panel_fb_width(&config), .panel_height = config.height, .def = s_built[which].def};
  if (!pn_runtime_set_scene(&s_tables[which])) {
    return false;
  }
  s_which = which;
  return true;
}

static bool create_scene(void* context, const uint8_t* message, size_t length) {
  (void)context;
  return try_scene(message, length);
}

static void set_running(const uint8_t sha[WH_SCREEN_SHA_BYTES], bool running, bool stored) {
  portENTER_CRITICAL(&s_lock);
  s_record.screen.running = running;
  if (sha != NULL) {
    memcpy(s_record.screen.sha256, sha, WH_SCREEN_SHA_BYTES);
  }
  wh_screen_set_stored(&s_record, sha256, stored);
  portEXIT_CRITICAL(&s_lock);
}

static const char* reason_of(pc_msg_kind_t kind) {
  return kind == PC_MSG_UNKNOWN_TYPE ? "invalid" : pc_msg_kind_name(kind);
}

bool pn_screen_boot(bool live_running) {
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  pc_screen_line_t line = {.boot = true};
  uint8_t* buffer = heap_caps_malloc(PC_STORE_MAX_BYTES, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  size_t length = 0;
  const pc_store_t store = {STORAGE_BASE, NULL};
  const pc_store_result_t loaded = buffer == NULL ? PC_STORE_NONE : pc_store_load(&store, buffer, PC_STORE_MAX_BYTES, &length);
  if (loaded == PC_STORE_NONE || buffer == NULL) {
    line.state = PC_SCREEN_NONE;
    print_screen(&line);
    free(buffer);
    return false;
  }
  line.state = PC_SCREEN_REFUSED;
  if (loaded != PC_STORE_OK) {
    line.reason = "invalid";
    print_screen(&line);
    free(buffer);
    return false;
  }
  const pc_msg_kind_t kind = pc_msg_decode_config_push(buffer, length, &s_decoded, NULL);
  wh_screen_decision_t decision = WH_SCREEN_APPLY;
  if (kind != PC_MSG_OK || !panel_is(&s_decoded, &decision)) {
    line.reason = kind != PC_MSG_OK ? reason_of(kind) : wh_screen_reason(decision);
    print_screen(&line);
    size_t deep = 0;
    if (decision == WH_SCREEN_REFUSE_CONFIG_DEPTH && wh_screen_config_too_deep(&s_decoded, &deep)) {
      print_config_depth((uint32_t)deep);
    }
    free(buffer);
    return false;
  }
  uint8_t sha[WH_SCREEN_SHA_BYTES];
  char hex[PC_SHA256_HEX];
  sha_of(buffer, length, sha, hex);
  if (!try_scene(buffer, length)) {
    line.state = PC_SCREEN_FAILED;
    line.reason = "memory";
    print_screen(&line);
    free(buffer);
    if (live_running) {
      (void)pn_runtime_set_live();
    }
    return live_running;
  }
  s_message = buffer;
  s_message_len = length;
  set_running(sha, true, true);
  line.state = PC_SCREEN_APPLIED;
  line.placements = (uint32_t)s_decoded.count;
  line.bytes = (uint32_t)length;
  line.sha256 = hex;
  line.stored = 1;
  print_screen(&line);
  return true;
#else
  (void)live_running;
  return false;
#endif
}

static void report(const uint8_t sha[WH_SCREEN_SHA_BYTES], bool memory) {
  portENTER_CRITICAL(&s_lock);
  memcpy(s_applied.sha256, sha, WH_SCREEN_SHA_BYTES);
  s_applied.placements = (uint32_t)s_decoded.count;
  s_applied.memory = memory;
  s_applied_valid = true;
  portEXIT_CRITICAL(&s_lock);
}

void pn_screen_poll(void) {
  /* A new asset table goes to the running screen between frames, with no new scene (spec 376 AC-12). */
  if (pn_assets_poll()) {
    size_t count = 0;
    const pc_asset_t* table = pn_assets_current(&count);
    if (s_message != NULL) {
      pn_runtime_set_assets(table, count);
    }
    pn_assets_retire();
  }
  portENTER_CRITICAL(&s_lock);
  uint8_t* message = s_mail.message;
  const size_t length = s_mail.length;
  s_mail.message = NULL;
  portEXIT_CRITICAL(&s_lock);
  if (message == NULL) {
    return;
  }
  uint8_t sha[WH_SCREEN_SHA_BYTES];
  char hex[PC_SHA256_HEX];
  sha_of(message, length, sha, hex);
  portENTER_CRITICAL(&s_lock);
  wh_screen_record_t record = s_record;
  portEXIT_CRITICAL(&s_lock);
  wh_screen_message_t pushed = {.bytes = message, .length = length};
  memcpy(pushed.sha256, sha, WH_SCREEN_SHA_BYTES);
  const wh_screen_message_t kept = {.bytes = s_message, .length = s_message_len};
  const wh_screen_outcome_t outcome = wh_screen_fall_back(&pushed, s_message != NULL ? &kept : NULL, &record, create_scene, NULL);
  portENTER_CRITICAL(&s_lock);
  wh_screen_commit(&s_record, &record, outcome);
  portEXIT_CRITICAL(&s_lock);
  if (outcome == WH_SCREEN_RAN_PUSHED) {
    free(s_message);
    s_message = message;
    s_message_len = length;
    report(sha, false);
    return;
  }
  /* No scene was made from the push: its bytes go. The screen that ran before runs again from its kept bytes, else the
   * live scene. */
  free(message);
  report(sha, true);
  if (outcome == WH_SCREEN_RAN_LIVE) {
    free(s_message);
    s_message = NULL;
    s_message_len = 0;
    (void)pn_runtime_set_live();
  }
}

const char* pn_screen_kind(void) {
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  portENTER_CRITICAL(&s_lock);
  const bool running = s_record.screen.running;
  portEXIT_CRITICAL(&s_lock);
  return running ? "config" : "live";
#else
  return "pattern";
#endif
}

wh_screen_running_t pn_screen_running(bool* stored) {
  portENTER_CRITICAL(&s_lock);
  const wh_screen_running_t running = s_record.screen;
  *stored = s_record.stored;
  portEXIT_CRITICAL(&s_lock);
  return running;
}

bool pn_screen_post(const uint8_t* message, size_t length) {
  uint8_t* copy = heap_caps_malloc(length == 0U ? 1U : length, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (copy == NULL) {
    return false;
  }
  memcpy(copy, message, length);
  portENTER_CRITICAL(&s_lock);
  uint8_t* old = s_mail.message;
  s_mail.message = copy;
  s_mail.length = length;
  portEXIT_CRITICAL(&s_lock);
  free(old);
  return true;
}

void pn_screen_set_stored(const uint8_t sha256[WH_SCREEN_SHA_BYTES], bool stored) {
  portENTER_CRITICAL(&s_lock);
  wh_screen_set_stored(&s_record, sha256, stored);
  portEXIT_CRITICAL(&s_lock);
}

bool pn_screen_take_applied(pn_screen_applied_t* out) {
  portENTER_CRITICAL(&s_lock);
  const bool valid = s_applied_valid;
  *out = s_applied;
  s_applied_valid = false;
  portEXIT_CRITICAL(&s_lock);
  return valid;
}
