#include "board_time.h"

#include <string.h>

#include "console.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs.h"
#include "pc_clock.h"
#include "pc_time_lines.h"
#include "pc_tz.h"

#define NAMESPACE "time"
#define KEY_RULE "rule"
#define KEY_ZONE "zone"
#define TEXT_BYTES (PC_MSG_TEXT_MAX + 1U)

static const char* const TAG = "panelator";

static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
/* Guarded by s_lock: written by the relay task (and once at boot), read by the others. */
static pc_clock_t s_clock;
static pc_tz_t s_tz;
static bool s_has_rule;
/* The relay task's (and the boot read's) alone: the stored rule's text. */
static char s_rule[TEXT_BYTES];
static char s_zone[TEXT_BYTES];

static uint64_t monotonic_us(void) {
  return (uint64_t)esp_timer_get_time();
}

static void emit(int length, const char* line) {
  if (length > 0) {
    console_line(line);
  }
}

bool board_time_is_set(void) {
  portENTER_CRITICAL(&s_lock);
  const pc_clock_t clock = s_clock;
  portEXIT_CRITICAL(&s_lock);
  return pc_clock_is_set(&clock);
}

uint64_t board_time_now_ms(void) {
  const uint64_t now = monotonic_us();
  portENTER_CRITICAL(&s_lock);
  const pc_clock_t clock = s_clock;
  portEXIT_CRITICAL(&s_lock);
  return pc_clock_now_ms(&clock, now);
}

int32_t board_time_utc_offset_s(int64_t unix_s) {
  portENTER_CRITICAL(&s_lock);
  const bool has = s_has_rule;
  const pc_tz_t tz = s_tz;
  portEXIT_CRITICAL(&s_lock);
  return has ? pc_tz_offset_s(&tz, unix_s) : 0;
}

void board_time_status(pc_status_t* status) {
  const uint64_t ms = board_time_now_ms();
  status->clock_set = board_time_is_set();
  status->unix_s = ms / 1000U;
  status->utc_offset_s = board_time_utc_offset_s((int64_t)status->unix_s);
}

static void keep(const pc_tz_t* tz, const char* rule, const char* zone) {
  strlcpy(s_rule, rule, sizeof s_rule);
  strlcpy(s_zone, zone, sizeof s_zone);
  portENTER_CRITICAL(&s_lock);
  s_tz = *tz;
  s_has_rule = true;
  portEXIT_CRITICAL(&s_lock);
}

void board_time_boot(char* line, size_t size) {
  const char* state = "none";
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(NAMESPACE, NVS_READONLY, &handle);
  if (err == ESP_OK) {
    char rule[TEXT_BYTES];
    char zone[TEXT_BYTES];
    size_t rule_len = sizeof rule;
    size_t zone_len = sizeof zone;
    err = nvs_get_str(handle, KEY_RULE, rule, &rule_len);
    if (err == ESP_OK) {
      err = nvs_get_str(handle, KEY_ZONE, zone, &zone_len);
    }
    nvs_close(handle);
    pc_tz_t tz;
    if (err == ESP_OK) {
      if (pc_tz_parse(rule, strlen(rule), &tz)) {
        keep(&tz, rule, zone);
        state = "loaded";
      } else {
        state = "refused";
      }
    }
  }
  if (err != ESP_OK && err != ESP_ERR_NVS_NOT_FOUND) {
    state = "failed";
    ESP_LOGW(TAG, "nvs read %s: %s", NAMESPACE, esp_err_to_name(err));
  }
  emit(pc_format_tz_boot(line, size, state, s_has_rule ? s_zone : NULL, board_time_utc_offset_s((int64_t)(board_time_now_ms() / 1000U))),
       line);
}

static bool store(const char* rule, const char* zone) {
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(NAMESPACE, NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open %s: %s", NAMESPACE, esp_err_to_name(err));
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
    ESP_LOGW(TAG, "nvs write %s: %s", NAMESPACE, esp_err_to_name(err));
  }
  return err == ESP_OK;
}

void board_time_take(const pc_backend_msg_t* msg, char* line, size_t size) {
  const uint64_t now = monotonic_us();
  portENTER_CRITICAL(&s_lock);
  pc_clock_t clock = s_clock;
  portEXIT_CRITICAL(&s_lock);
  const bool first = !pc_clock_is_set(&clock);
  pc_clock_set(&clock, msg->unix_ms, now);
  portENTER_CRITICAL(&s_lock);
  s_clock = clock;
  portEXIT_CRITICAL(&s_lock);
  emit(pc_format_time_taken(line, size, msg->unix_ms, msg->timezone, first ? 1 : 0), line);

  const char* state = "refused";
  pc_tz_t tz;
  if (pc_tz_parse(msg->rule, strlen(msg->rule), &tz)) {
    if (s_has_rule && strcmp(s_rule, msg->rule) == 0 && strcmp(s_zone, msg->timezone) == 0) {
      state = "unchanged";
    } else {
      state = store(msg->rule, msg->timezone) ? "stored" : "store-failed";
      keep(&tz, msg->rule, msg->timezone);
    }
  }
  emit(pc_format_tz_relay(line, size, state, msg->timezone, board_time_utc_offset_s((int64_t)(board_time_now_ms() / 1000U))), line);
}
