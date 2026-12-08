#include "net.h"

#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#include "console.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "nvs.h"
#include "panelator_core.h"
#include "pc_net_lines.h"

#define NAMESPACE "net"

static const char* const TAG = "panelator";

static atomic_bool s_up;
static atomic_uint_least32_t s_losses;
/* The rest is touched by the event task only. */
static esp_timer_handle_t s_rejoin;
static pc_backoff_t s_backoff;
static int64_t s_up_since_us;
static bool s_reported_down;
static char s_line[PC_LINE_MAX];

/* The string of a key, allocated; NULL when it is absent or cannot be read. */
static char* read_string(nvs_handle_t handle, const char* key) {
  size_t length = 0;
  if (nvs_get_str(handle, key, NULL, &length) != ESP_OK) {
    return NULL;
  }
  char* value = malloc(length);
  if (value != NULL && nvs_get_str(handle, key, value, &length) != ESP_OK) {
    free(value);
    value = NULL;
  }
  return value;
}

pc_net_config_result_t net_config_load(net_config_t* config) {
  *config = (net_config_t){0};
  nvs_handle_t handle = 0;
  const esp_err_t err = nvs_open(NAMESPACE, NVS_READONLY, &handle);
  if (err == ESP_OK) {
    config->ssid = read_string(handle, "ssid");
    config->pass = read_string(handle, "pass");
    config->url_text = read_string(handle, "url");
    config->ca = read_string(handle, "ca");
    nvs_close(handle);
  } else if (err != ESP_ERR_NVS_NOT_FOUND) {
    ESP_LOGW(TAG, "nvs open net: %s", esp_err_to_name(err));
  }
  const pc_net_values_t values = {config->ssid, config->pass, config->url_text, config->ca};
  return pc_net_config_check(&values, &config->url);
}

static void join(void* arg);

/* Arms the next join after the backoff's wait. */
static void join_later(void) {
  const uint32_t wait_ms = pc_backoff_wait_ms(pc_backoff_next(&s_backoff), esp_random());
  (void)esp_timer_stop(s_rejoin); /* an error only says it was not armed */
  const esp_err_t err = esp_timer_start_once(s_rejoin, (uint64_t)wait_ms * 1000U);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "wifi rejoin timer: %s", esp_err_to_name(err));
  }
}

static void join(void* arg) {
  (void)arg;
  const esp_err_t err = esp_wifi_connect();
  if (err != ESP_OK) {
    /* No disconnect event follows a refused call: try again from here, on the timer task. */
    ESP_LOGW(TAG, "wifi connect: %s", esp_err_to_name(err));
    (void)esp_timer_start_once(s_rejoin, (uint64_t)PC_BACKOFF_MAX_MS * 1000U);
  }
}

static void on_disconnected(const wifi_event_sta_disconnected_t* event) {
  const bool was_up = atomic_exchange(&s_up, false);
  if (was_up) {
    atomic_fetch_add(&s_losses, 1U);
    pc_backoff_lasted(&s_backoff, (uint64_t)(esp_timer_get_time() - s_up_since_us) / 1000U);
  }
  /* Once per loss, not once per failed try to rejoin. */
  if (!s_reported_down) {
    s_reported_down = true;
    if (pc_format_wifi_down(s_line, sizeof s_line, event->reason) > 0) {
      console_line(s_line);
    }
  }
  join_later();
}

static void on_got_ip(const ip_event_got_ip_t* event) {
  wifi_ap_record_t ap = {0};
  if (esp_wifi_sta_get_ap_info(&ap) != ESP_OK) {
    ap.rssi = 0;
  }
  const uint8_t ip[4] = {esp_ip4_addr1(&event->ip_info.ip), esp_ip4_addr2(&event->ip_info.ip), esp_ip4_addr3(&event->ip_info.ip),
                         esp_ip4_addr4(&event->ip_info.ip)};
  if (pc_format_wifi_up(s_line, sizeof s_line, ip, ap.rssi) > 0) {
    console_line(s_line);
  }
  s_reported_down = false;
  s_up_since_us = esp_timer_get_time();
  atomic_store(&s_up, true);
}

static void on_event(void* arg, esp_event_base_t base, int32_t id, void* data) {
  (void)arg;
  if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
    join(NULL);
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
    on_disconnected((const wifi_event_sta_disconnected_t*)data);
  } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    on_got_ip((const ip_event_got_ip_t*)data);
  }
}

#define TRY(call)                                                \
  do {                                                           \
    const esp_err_t try_err = (call);                            \
    if (try_err != ESP_OK) {                                     \
      ESP_LOGE(TAG, "wifi start: %s", esp_err_to_name(try_err)); \
      return false;                                              \
    }                                                            \
  } while (0)

bool net_wifi_start(const net_config_t* config) {
  /* The driver names the network in its own log lines (spec 182 AC-3). */
  esp_log_level_set("wifi", ESP_LOG_NONE);
  const esp_timer_create_args_t timer = {.callback = join, .name = "rejoin"};
  TRY(esp_timer_create(&timer, &s_rejoin));
  TRY(esp_netif_init());
  TRY(esp_event_loop_create_default());
  if (esp_netif_create_default_wifi_sta() == NULL) {
    return false;
  }
  const wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
  TRY(esp_wifi_init(&init));
  /* Nothing of joining, losing or rejoining is written to flash while the picture runs. */
  TRY(esp_wifi_set_storage(WIFI_STORAGE_RAM));
  TRY(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, NULL));
  TRY(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL));

  wifi_config_t station = {0};
  /* Both lengths were checked; a name of 32 bytes fills its field with no terminator, as the driver allows. */
  memcpy(station.sta.ssid, config->ssid, strnlen(config->ssid, sizeof station.sta.ssid));
  memcpy(station.sta.password, config->pass, strnlen(config->pass, sizeof station.sta.password));
  station.sta.threshold.authmode = config->pass[0] == '\0' ? WIFI_AUTH_OPEN : WIFI_AUTH_WPA2_PSK;
  station.sta.pmf_cfg.capable = true;
  station.sta.sae_pwe_h2e = WPA3_SAE_PWE_BOTH;
  TRY(esp_wifi_set_mode(WIFI_MODE_STA));
  TRY(esp_wifi_set_config(WIFI_IF_STA, &station));
  TRY(esp_wifi_start());
  /* No modem sleep: the board is mains powered, and sleeping and waking the radio around every beacon is work on core 0
   * that core 1 pays for through the caches they share (spec 182 AC-14, ADR 0019). */
  TRY(esp_wifi_set_ps(WIFI_PS_NONE));
  return true;
}

bool net_wifi_up(void) {
  return atomic_load(&s_up);
}

uint32_t net_wifi_losses(void) {
  return atomic_load(&s_losses);
}
