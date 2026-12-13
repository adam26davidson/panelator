#include "board_time.h"

#include <string.h>

#include "console.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "nvs.h"
#include "panelator_core.h"
#include "pc_clock.h"
#include "pc_time_lines.h"
#include "pc_tz.h"

#define NAMESPACE "time"
#define KEY_RULE "rule"
#define KEY_ZONE "zone"
#define TEXT_BYTES (PC_MSG_TIME_TEXT_MAX + 1U)

static const char* const TAG = "panelator";

/* What the render and status tasks read; held by the relay task only for the copy. */
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static pc_clock_t s_clock;
static pc_tz_t s_tz;
static bool s_have_tz;

/* The stored rule's text, touched by the boot read and then by the relay task alone. */
static char s_zone[TEXT_BYTES];
static char s_rule[TEXT_BYTES];

typedef struct {
  pc_clock_t clock;
  pc_tz_t tz;
  bool have_tz;
} snapshot_t;

static snapshot_t take_snapshot(void) {
  snapshot_t out;
  portENTER_CRITICAL(&s_lock);
  out.clock = s_clock;
  out.tz = s_tz;
  out.have_tz = s_have_tz;
  portEXIT_CRITICAL(&s_lock);
  return out;
}

static uint64_t now_ms_of(const snapshot_t* s) {
  return pc_clock_now_ms(&s->clock, esp_timer_get_time());
}

static int32_t offset_of(const snapshot_t* s, uint64_t ms) {
  return s->have_tz ? pc_tz_offset_s(&s->tz, (int64_t)(ms / 1000U)) : 0;
}

uint64_t board_time_now_ms(void) {
  const snapshot_t s = take_snapshot();
  return now_ms_of(&s);
}

bool board_time_is_set(void) {
  const snapshot_t s = take_snapshot();
  return pc_clock_is_set(&s.clock);
}

int32_t board_time_utc_offset_s(void) {
  const snapshot_t s = take_snapshot();
  return offset_of(&s, now_ms_of(&s));
}

void board_time_status(bool* set, int64_t* unix_s, int32_t* utc_offset_s) {
  const snapshot_t s = take_snapshot();
  const uint64_t ms = now_ms_of(&s);
  *set = pc_clock_is_set(&s.clock);
  *unix_s = (int64_t)(ms / 1000U);
  *utc_offset_s = offset_of(&s, ms);
}

bool board_time_unix_s(int64_t* unix_s) {
  const snapshot_t s = take_snapshot();
  if (!pc_clock_is_set(&s.clock)) {
    return false;
  }
  *unix_s = (int64_t)(now_ms_of(&s) / 1000U);
  return true;
}

static void print_line(int length, const char* line) {
  if (length > 0) {
    console_line(line);
  }
}

static void print_boot(pc_tz_boot_state_t state) {
  char line[PC_LINE_MAX];
  print_line(pc_format_tz_boot(line, sizeof line, state, s_zone, board_time_utc_offset_s()), line);
}

void board_time_load(void) {
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(NAMESPACE, NVS_READONLY, &handle);
  if (err == ESP_ERR_NVS_NOT_FOUND) {
    print_boot(PC_TZ_BOOT_NONE);
    return;
  }
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open " NAMESPACE ": %s", esp_err_to_name(err));
    print_boot(PC_TZ_BOOT_FAILED);
    return;
  }
  char zone[TEXT_BYTES] = {0};
  char rule[TEXT_BYTES] = {0};
  size_t zone_size = sizeof zone;
  size_t rule_size = sizeof rule;
  err = nvs_get_str(handle, KEY_RULE, rule, &rule_size);
  esp_err_t err_zone = ESP_OK;
  if (err == ESP_OK) {
    err_zone = nvs_get_str(handle, KEY_ZONE, zone, &zone_size);
  }
  nvs_close(handle);
  if (err == ESP_ERR_NVS_NOT_FOUND || err_zone == ESP_ERR_NVS_NOT_FOUND) {
    print_boot(PC_TZ_BOOT_NONE);
    return;
  }
  if (err != ESP_OK || err_zone != ESP_OK) {
    print_boot(PC_TZ_BOOT_FAILED);
    return;
  }
  pc_tz_t tz;
  if (!pc_tz_parse(rule, strlen(rule), &tz)) {
    print_boot(PC_TZ_BOOT_REFUSED);
    return;
  }
  memcpy(s_zone, zone, sizeof s_zone);
  memcpy(s_rule, rule, sizeof s_rule);
  portENTER_CRITICAL(&s_lock);
  s_tz = tz;
  s_have_tz = true;
  portEXIT_CRITICAL(&s_lock);
  print_boot(PC_TZ_BOOT_LOADED);
}

/* Both keys, committed once. */
static bool store(const char* zone, const char* rule) {
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(NAMESPACE, NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open " NAMESPACE ": %s", esp_err_to_name(err));
    return false;
  }
  err = nvs_set_str(handle, KEY_RULE, rule);
  if (err == ESP_OK) {
    err = nvs_set_str(handle, KEY_ZONE, zone);
  }
  if (err == ESP_OK) {
    err = nvs_commit(handle);
  }
  nvs_close(handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs write " NAMESPACE ": %s", esp_err_to_name(err));
  }
  return err == ESP_OK;
}

void board_time_take(const pc_backend_msg_t* message) {
  char line[PC_LINE_MAX];
  /* 1. The clock, then the line. */
  const int64_t monotonic_us = esp_timer_get_time();
  bool first = false;
  portENTER_CRITICAL(&s_lock);
  first = !pc_clock_is_set(&s_clock);
  pc_clock_set(&s_clock, message->unix_ms, monotonic_us);
  portEXIT_CRITICAL(&s_lock);
  print_line(pc_format_time(line, sizeof line, message->unix_ms, message->timezone, first), line);

  /* 2. The rule. */
  pc_tz_t tz;
  pc_tz_relay_state_t state = PC_TZ_RELAY_REFUSED;
  if (pc_tz_parse(message->rule, strlen(message->rule), &tz)) {
    if (s_have_tz && strcmp(message->rule, s_rule) == 0 && strcmp(message->timezone, s_zone) == 0) {
      state = PC_TZ_RELAY_UNCHANGED;
    } else {
      state = store(message->timezone, message->rule) ? PC_TZ_RELAY_STORED : PC_TZ_RELAY_STORE_FAILED;
      memcpy(s_zone, message->timezone, sizeof s_zone);
      memcpy(s_rule, message->rule, sizeof s_rule);
      portENTER_CRITICAL(&s_lock);
      s_tz = tz;
      s_have_tz = true;
      portEXIT_CRITICAL(&s_lock);
    }
  }
  /* A refused rule names the zone received; the others the stored one, which is the zone received. */
  print_line(pc_format_tz_relay(line, sizeof line, state, message->timezone, board_time_utc_offset_s()), line);
}
