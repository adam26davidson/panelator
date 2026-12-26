#include "net.h"

#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "console.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "freertos/semphr.h"
#include "nvs.h"
#include "panelator_core.h"
#include "pc_net_lines.h"
#include "pc_page.h"
#include "pc_portal_channel.h"
#include "portal_diag.h"

#define NAMESPACE "net"

static const char* const TAG = "panelator";

#define JOINED_BIT BIT0
#define JOIN_FAILED_BIT BIT1
#define PORTAL_PASSWORD_CHARS 8U
#define PORTAL_MAX_STATIONS 4
#define CROCKFORD "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

static atomic_bool s_up;
/* Whether the station joins and rejoins by itself: not while the portal tries the network it was given. */
static atomic_bool s_auto;
static atomic_uint_least32_t s_fail_reason;
static StaticEventGroup_t s_join_memory;
static EventGroupHandle_t s_join_events;
static atomic_uint_least32_t s_losses;
/* A loss of the portal's joined network after its address came (spec 499 AC-4), kept for net_portal_finish to hand to
 * the event task. s_auto's changes and this record are made under s_state_lock, so that a disconnection racing the end
 * of the portal is either recorded here or handled as any loss, never missed and never both. */
static StaticSemaphore_t s_state_memory;
static SemaphoreHandle_t s_state_lock;
static bool s_lost_pending;
static uint32_t s_lost_reason;
/* The one scan of the portal's start: the names for the page, kept until net_portal_scan hands them over. */
static char s_scan_names[PC_PAGE_MAX_NETWORKS][PC_NET_SSID_MAX + 1U];
static size_t s_scan_count;
static uint8_t s_scan_channel = PC_PORTAL_DEFAULT_CHANNEL;
ESP_EVENT_DEFINE_BASE(PANELATOR_NET_EVENT);
#define NET_EVENT_PORTAL_LOST 1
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

void net_config_free(net_config_t* config) {
  free(config->ssid);
  free(config->pass);
  free(config->url_text);
  free(config->ca);
  *config = (net_config_t){0};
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

/* A loss of the joined network, on the event task: the report, the accounting and the rejoin. was_up is whether the
 * station had been reported up. */
static void handle_loss(uint32_t reason, bool was_up) {
  if (was_up) {
    atomic_fetch_add(&s_losses, 1U);
    pc_backoff_lasted(&s_backoff, (uint64_t)(esp_timer_get_time() - s_up_since_us) / 1000U);
  }
  /* Once per loss, not once per failed try to rejoin. */
  if (!s_reported_down) {
    s_reported_down = true;
    if (pc_format_wifi_down(s_line, sizeof s_line, reason) > 0) {
      console_line(s_line);
    }
  }
  join_later();
}

static void on_disconnected(const wifi_event_sta_disconnected_t* event) {
  (void)xSemaphoreTake(s_state_lock, portMAX_DELAY);
  const bool portal = !atomic_load(&s_auto);
  bool lost = false;
  if (portal) {
    /* A disconnection after the address came is a loss, not a failed try: WiFi is down from now, and the loss is
     * handled once the portal has finished (spec 499 AC-4). */
    lost = atomic_exchange(&s_up, false);
    if (lost) {
      s_lost_pending = true;
      s_lost_reason = event->reason;
    }
  }
  (void)xSemaphoreGive(s_state_lock);
  if (portal) {
    if (!lost) {
      /* The portal's own try: it reads the reason and decides. */
      atomic_store(&s_fail_reason, event->reason);
      (void)xEventGroupSetBits(s_join_events, JOIN_FAILED_BIT);
    }
    return;
  }
  handle_loss(event->reason, atomic_exchange(&s_up, false));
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
  (void)xEventGroupSetBits(s_join_events, JOINED_BIT);
}

#if CONFIG_PANELATOR_PORTAL_DIAG
/* The diagnostic window (spec 280 AC-3): from the portal's scan until the board leaves access point mode. The driver's
 * level is warning from its opening until the first network is given to the station, and none after that for the boot. */
static atomic_bool s_diag_open;
static atomic_bool s_diag_spent;
static atomic_uint s_diag_stations;

static void diag_client(bool joined, const void* data) {
  if (!atomic_load(&s_diag_open)) {
    return;
  }
  const uint32_t aid = joined ? ((const wifi_event_ap_staconnected_t*)data)->aid : ((const wifi_event_ap_stadisconnected_t*)data)->aid;
  uint32_t stations = atomic_load(&s_diag_stations);
  if (joined) {
    stations++;
  } else if (stations > 0U) {
    stations--;
  }
  atomic_store(&s_diag_stations, stations);
  portal_diag_client(joined, aid, stations);
}

bool net_portal_diag_open(void) {
  return atomic_load(&s_diag_open);
}
#endif

static void on_event(void* arg, esp_event_base_t base, int32_t id, void* data) {
  (void)arg;
  if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
    if (atomic_load(&s_auto)) {
      join(NULL);
    }
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
    on_disconnected((const wifi_event_sta_disconnected_t*)data);
#if CONFIG_PANELATOR_PORTAL_DIAG
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_AP_STACONNECTED) {
    diag_client(true, data);
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_AP_STADISCONNECTED) {
    diag_client(false, data);
#endif
  } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    on_got_ip((const ip_event_got_ip_t*)data);
  } else if (base == PANELATOR_NET_EVENT && id == NET_EVENT_PORTAL_LOST) {
    handle_loss(*(const uint32_t*)data, true);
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

bool net_init(void) {
  /* The driver names the network in its own log lines (spec 182 AC-3). */
  esp_log_level_set("wifi", ESP_LOG_NONE);
  s_join_events = xEventGroupCreateStatic(&s_join_memory);
  s_state_lock = xSemaphoreCreateMutexStatic(&s_state_memory);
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
  TRY(esp_event_handler_register(PANELATOR_NET_EVENT, NET_EVENT_PORTAL_LOST, on_event, NULL));
  return true;
}

static void fill_station(wifi_config_t* station, const char* ssid, const char* pass) {
  *station = (wifi_config_t){0};
  /* Both lengths were checked; a name of 32 bytes fills its field with no terminator, as the driver allows. */
  memcpy(station->sta.ssid, ssid, strnlen(ssid, sizeof station->sta.ssid));
  memcpy(station->sta.password, pass, strnlen(pass, sizeof station->sta.password));
  station->sta.threshold.authmode = pass[0] == '\0' ? WIFI_AUTH_OPEN : WIFI_AUTH_WPA2_PSK;
  station->sta.pmf_cfg.capable = true;
  station->sta.sae_pwe_h2e = WPA3_SAE_PWE_BOTH;
}

bool net_wifi_start(const net_config_t* config) {
  wifi_config_t station;
  fill_station(&station, config->ssid, config->pass);
  atomic_store(&s_auto, true);
  TRY(esp_wifi_set_mode(WIFI_MODE_STA));
  TRY(esp_wifi_set_config(WIFI_IF_STA, &station));
  TRY(esp_wifi_start());
  return true;
}

static void scan_once(void);

bool net_portal_start(char* ssid, char* password, pc_portal_step_t* step) {
  *step = PC_PORTAL_STEP_WIFI;
  (void)xSemaphoreTake(s_state_lock, portMAX_DELAY);
  atomic_store(&s_auto, false);
  s_lost_pending = false;
  (void)xSemaphoreGive(s_state_lock);
  TRY(esp_wifi_set_mode(WIFI_MODE_STA));
  TRY(esp_wifi_start());
  /* The radio is on: the generator now draws on its entropy. 256 is a multiple of 32, so a byte's low 5 bits are uniform. */
  uint8_t mac[6];
  uint8_t random[PORTAL_PASSWORD_CHARS];
  esp_fill_random(random, sizeof random);
  scan_once();
  *step = PC_PORTAL_STEP_AP;
  TRY(esp_read_mac(mac, ESP_MAC_WIFI_SOFTAP));
  if (esp_netif_create_default_wifi_ap() == NULL) {
    return false;
  }
  wifi_config_t ap = {0};
  const int name_len = snprintf((char*)ap.ap.ssid, sizeof ap.ap.ssid, "panelator-%02x%02x", mac[4], mac[5]);
  if (name_len <= 0 || (size_t)name_len >= sizeof ap.ap.ssid) {
    return false;
  }
  for (size_t i = 0; i < PORTAL_PASSWORD_CHARS; i++) {
    password[i] = CROCKFORD[random[i] & 31U];
  }
  password[PORTAL_PASSWORD_CHARS] = '\0';
  memcpy(ap.ap.password, password, PORTAL_PASSWORD_CHARS + 1U);
  ap.ap.ssid_len = (uint8_t)name_len;
  ap.ap.authmode = WIFI_AUTH_WPA2_PSK;
  ap.ap.max_connection = PORTAL_MAX_STATIONS;
  ap.ap.channel = s_scan_channel;
  TRY(esp_wifi_set_mode(WIFI_MODE_APSTA));
  esp_err_t configured = esp_wifi_set_config(WIFI_IF_AP, &ap);
  if (configured != ESP_OK && ap.ap.channel != PC_PORTAL_DEFAULT_CHANNEL) {
    /* The driver refused the chosen channel (spec 499 AC-1): the default is allowed under every regulatory domain. */
    ap.ap.channel = PC_PORTAL_DEFAULT_CHANNEL;
    configured = esp_wifi_set_config(WIFI_IF_AP, &ap);
  }
  TRY(configured);
  memcpy(ssid, ap.ap.ssid, (size_t)name_len + 1U);
  return true;
}

/* The portal's one scan, before the access point exists: the names for the page (spec 235 AC-6) and the channel of the
 * strongest network on channels 1 to 11 (spec 499 AC-1). Every record the scan returned counts for the channel,
 * whatever its name. A failed scan leaves no names and channel 1. */
static void scan_once(void) {
  const wifi_scan_config_t scan = {.show_hidden = false};
  uint16_t found = PC_PAGE_MAX_NETWORKS;
  wifi_ap_record_t* records = calloc(PC_PAGE_MAX_NETWORKS, sizeof *records);
  pc_scan_record_t channels[PC_PAGE_MAX_NETWORKS];
  size_t heard = 0;
  s_scan_count = 0;
  if (records != NULL && esp_wifi_scan_start(&scan, true) == ESP_OK) {
    if (esp_wifi_scan_get_ap_records(&found, records) == ESP_OK) {
      for (uint16_t i = 0; i < found && i < PC_PAGE_MAX_NETWORKS; i++) {
        channels[heard++] = (pc_scan_record_t){.rssi = records[i].rssi, .channel = records[i].primary};
        const char* name = (const char*)records[i].ssid;
        const size_t length = strnlen(name, sizeof records[i].ssid);
        bool seen = length == 0U || length > PC_NET_SSID_MAX;
        for (size_t k = 0; k < s_scan_count && !seen; k++) {
          seen = strncmp(s_scan_names[k], name, PC_NET_SSID_MAX + 1U) == 0;
        }
        if (!seen) {
          memcpy(s_scan_names[s_scan_count], name, length);
          s_scan_names[s_scan_count][length] = '\0';
          s_scan_count++;
        }
      }
    } else {
      (void)esp_wifi_clear_ap_list(); /* the driver keeps the list until it is read or cleared */
    }
  }
  free(records);
  s_scan_channel = pc_portal_channel(channels, heard);
}

size_t net_portal_scan(char (*names)[PC_NET_SSID_MAX + 1U], size_t max) {
  const size_t count = s_scan_count < max ? s_scan_count : max;
  for (size_t i = 0; i < count; i++) {
    memcpy(names[i], s_scan_names[i], PC_NET_SSID_MAX + 1U);
  }
#if CONFIG_PANELATOR_PORTAL_DIAG
  if (!atomic_load(&s_diag_spent)) {
    atomic_store(&s_diag_stations, 0U);
    atomic_store(&s_diag_open, true);
    esp_log_level_set("wifi", ESP_LOG_WARN);
    portal_diag_window_opened();
  }
#endif
  return count;
}

uint8_t net_portal_ap_channel(void) {
  uint8_t primary = 0;
  wifi_second_chan_t second = WIFI_SECOND_CHAN_NONE;
  return esp_wifi_get_channel(&primary, &second) == ESP_OK ? primary : 0U;
}

static pc_join_failure_t join_failure(uint32_t reason) {
  switch (reason) {
    case WIFI_REASON_AUTH_FAIL:
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_MIC_FAILURE:
      return PC_JOIN_WRONG_PASSWORD;
    case WIFI_REASON_NO_AP_FOUND:
    case WIFI_REASON_NO_AP_FOUND_IN_RSSI_THRESHOLD:
    case WIFI_REASON_NO_AP_FOUND_W_COMPATIBLE_SECURITY:
    case WIFI_REASON_NO_AP_FOUND_IN_AUTHMODE_THRESHOLD:
      return PC_JOIN_NOT_FOUND;
    default:
      return PC_JOIN_OTHER;
  }
}

void net_portal_leave(void) {
  (void)xSemaphoreTake(s_state_lock, portMAX_DELAY);
  atomic_store(&s_up, false);
  s_lost_pending = false;
  (void)xSemaphoreGive(s_state_lock);
  const esp_err_t err = esp_wifi_disconnect();
  if (err != ESP_OK && err != ESP_ERR_WIFI_NOT_CONNECT) {
    ESP_LOGW(TAG, "wifi disconnect: %s", esp_err_to_name(err));
  }
}

bool net_portal_join(const char* ssid, const char* pass, uint32_t timeout_ms, pc_join_failure_t* reason) {
#if CONFIG_PANELATOR_PORTAL_DIAG
  /* The station is given a network for the first time: the driver's lines may name it from here on (spec 182 AC-3). */
  atomic_store(&s_diag_spent, true);
  esp_log_level_set("wifi", ESP_LOG_NONE);
#endif
  wifi_config_t station;
  fill_station(&station, ssid, pass);
  *reason = PC_JOIN_OTHER;
  (void)xSemaphoreTake(s_state_lock, portMAX_DELAY);
  s_lost_pending = false;
  (void)xSemaphoreGive(s_state_lock);
  (void)xEventGroupClearBits(s_join_events, JOINED_BIT | JOIN_FAILED_BIT);
  atomic_store(&s_fail_reason, 0);
  if (esp_wifi_set_config(WIFI_IF_STA, &station) != ESP_OK || esp_wifi_connect() != ESP_OK) {
    return false;
  }
  const EventBits_t bits = xEventGroupWaitBits(s_join_events, JOINED_BIT | JOIN_FAILED_BIT, pdFALSE, pdFALSE, pdMS_TO_TICKS(timeout_ms));
  if ((bits & JOINED_BIT) != 0U) {
    return true;
  }
  *reason = (bits & JOIN_FAILED_BIT) != 0U ? join_failure(atomic_load(&s_fail_reason)) : PC_JOIN_TIMEOUT;
  net_portal_leave();
  return false;
}

bool net_portal_finish(void) {
#if CONFIG_PANELATOR_PORTAL_DIAG
  atomic_store(&s_diag_open, false);
  atomic_store(&s_diag_spent, true);
  esp_log_level_set("wifi", ESP_LOG_NONE);
#endif
  (void)xSemaphoreTake(s_state_lock, portMAX_DELAY);
  atomic_store(&s_auto, true);
  const bool lost = s_lost_pending;
  const uint32_t reason = s_lost_reason;
  s_lost_pending = false;
  (void)xSemaphoreGive(s_state_lock);
  TRY(esp_wifi_set_mode(WIFI_MODE_STA));
  if (lost) {
    /* The station was lost during the portal's last seconds (spec 499 AC-4): the event task, which owns the backoff,
     * reports it and rejoins as for any loss. */
    const esp_err_t err = esp_event_post(PANELATOR_NET_EVENT, NET_EVENT_PORTAL_LOST, &reason, sizeof reason, pdMS_TO_TICKS(1000));
    if (err != ESP_OK) {
      ESP_LOGE(TAG, "wifi loss event: %s", esp_err_to_name(err));
      (void)esp_timer_start_once(s_rejoin, (uint64_t)PC_BACKOFF_MAX_MS * 1000U); /* the timer task rejoins */
    }
  }
  return true;
}

bool net_wifi_up(void) {
  return atomic_load(&s_up);
}

uint32_t net_wifi_losses(void) {
  return atomic_load(&s_losses);
}
