#include "board_time.h"

#include <string.h>

#include "console.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "nvs.h"
#include "pc_clock.h"
#include "pc_time_lines.h"
#include "pc_tz.h"

#define NAMESPACE "time"
#define KEY_RULE "rule"
#define KEY_ZONE "zone"
#define TEXT_BYTES (PC_TZ_MAX_LENGTH + 1U)

static const char* const TAG = "panelator";

/* Written by the relay task (and once at boot, before it runs), read by the render and status tasks; nothing touches
 * either from an interrupt. Every critical section holds no call. */
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static pc_clock_t s_clock;
static bool s_have_rule;
static pc_tz_t s_tz;
static char s_rule[TEXT_BYTES];
static char s_zone[TEXT_BYTES];
static char s_line[PC_LINE_MAX]; /* the relay task's (and boot's): one at a time */

static uint64_t monotonic_us(void) {
  return (uint64_t)esp_timer_get_time();
}

uint64_t board_time_now_ms(void) {
  const uint64_t us = monotonic_us();
  portENTER_CRITICAL(&s_lock);
  const uint64_t ms = pc_clock_now_ms(&s_clock, us);
  portEXIT_CRITICAL(&s_lock);
  return ms;
}

bool board_time_is_set(void) {
  portENTER_CRITICAL(&s_lock);
  const bool set = pc_clock_is_set(&s_clock);
  portEXIT_CRITICAL(&s_lock);
  return set;
}

/* The offset of the stored rule at the clock's time, the rule copied out of the critical section. */
static int32_t offset_now(void) {
  const uint64_t us = monotonic_us();
  portENTER_CRITICAL(&s_lock);
  const bool have = s_have_rule;
  const pc_tz_t tz = s_tz;
  const uint64_t ms = pc_clock_now_ms(&s_clock, us);
  portEXIT_CRITICAL(&s_lock);
  if (!have) {
    return 0;
  }
  const uint64_t s = ms / 1000U;
  return pc_tz_offset_s(&tz, s > (uint64_t)PC_TZ_MAX_UNIX_S ? PC_TZ_MAX_UNIX_S : (int64_t)s);
}

int32_t board_time_utc_offset_s(void) {
  return offset_now();
}

void board_time_status(pc_status_t* status) {
  const uint64_t us = monotonic_us();
  portENTER_CRITICAL(&s_lock);
  const bool set = pc_clock_is_set(&s_clock);
  const uint64_t ms = pc_clock_now_ms(&s_clock, us);
  portEXIT_CRITICAL(&s_lock);
  status->clock = set ? "set" : "unset";
  status->unix_s = ms / 1000U;
  status->utc_offset_s = offset_now();
}

static void print_line(int length) {
  if (length > 0) {
    console_line(s_line);
  }
}

void board_time_boot(void) {
  pc_tz_boot_state_t state = PC_TZ_BOOT_NONE;
  char rule[TEXT_BYTES] = "";
  char zone[TEXT_BYTES] = "";
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(NAMESPACE, NVS_READONLY, &handle);
  if (err == ESP_OK) {
    size_t rule_len = sizeof rule;
    size_t zone_len = sizeof zone;
    err = nvs_get_str(handle, KEY_RULE, rule, &rule_len);
    if (err == ESP_OK) {
      err = nvs_get_str(handle, KEY_ZONE, zone, &zone_len);
    }
    nvs_close(handle);
    if (err == ESP_OK) {
      pc_tz_t tz;
      if (pc_tz_parse(rule, strlen(rule), &tz)) {
        portENTER_CRITICAL(&s_lock);
        s_tz = tz;
        s_have_rule = true;
        memcpy(s_rule, rule, sizeof s_rule);
        memcpy(s_zone, zone, sizeof s_zone);
        portEXIT_CRITICAL(&s_lock);
        state = PC_TZ_BOOT_LOADED;
      } else {
        state = PC_TZ_BOOT_REFUSED;
      }
    } else if (err == ESP_ERR_NVS_NOT_FOUND) {
      state = PC_TZ_BOOT_NONE;
    } else {
      state = PC_TZ_BOOT_FAILED;
    }
  } else if (err == ESP_ERR_NVS_NOT_FOUND) {
    state = PC_TZ_BOOT_NONE;
  } else {
    state = PC_TZ_BOOT_FAILED;
  }
  if (state == PC_TZ_BOOT_FAILED) {
    ESP_LOGW(TAG, "nvs read time: %s", esp_err_to_name(err));
  }
  print_line(pc_format_tz_boot(s_line, sizeof s_line, state, state == PC_TZ_BOOT_LOADED ? s_zone : NULL, offset_now()));
}

/* Both keys, committed once. */
static bool store(const char* zone, const char* rule) {
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(NAMESPACE, NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open time: %s", esp_err_to_name(err));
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
    ESP_LOGW(TAG, "nvs write time: %s", esp_err_to_name(err));
  }
  return err == ESP_OK;
}

void board_time_taken(uint64_t unix_ms, const char* zone, const char* rule) {
  /* 1. The clock. */
  const uint64_t us = monotonic_us();
  portENTER_CRITICAL(&s_lock);
  const bool first = !pc_clock_is_set(&s_clock);
  pc_clock_set(&s_clock, unix_ms, us);
  portEXIT_CRITICAL(&s_lock);
  print_line(pc_format_time(s_line, sizeof s_line, unix_ms, zone, first));

  /* 2. The rule. */
  pc_tz_t tz;
  pc_tz_relay_state_t state = PC_TZ_RELAY_REFUSED;
  if (pc_tz_parse(rule, strlen(rule), &tz)) {
    /* Only this task writes the stored text, so it is read here without the lock. */
    if (s_have_rule && strcmp(s_rule, rule) == 0 && strcmp(s_zone, zone) == 0) {
      state = PC_TZ_RELAY_UNCHANGED;
    } else {
      state = store(zone, rule) ? PC_TZ_RELAY_STORED : PC_TZ_RELAY_STORE_FAILED;
      portENTER_CRITICAL(&s_lock);
      s_tz = tz;
      s_have_rule = true;
      strncpy(s_rule, rule, sizeof s_rule - 1U);
      s_rule[sizeof s_rule - 1U] = '\0';
      strncpy(s_zone, zone, sizeof s_zone - 1U);
      s_zone[sizeof s_zone - 1U] = '\0';
      portEXIT_CRITICAL(&s_lock);
    }
  }
  print_line(pc_format_tz_relay(s_line, sizeof s_line, state, zone, offset_now()));
}
