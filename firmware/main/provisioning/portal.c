#include "portal.h"

#include <lwip/sockets.h>
#include <stdatomic.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "net.h"
#include "nvs.h"
#include "panelator_core.h"
#include "pc_ap_addr.h"
#include "pc_dns.h"
#include "pc_form.h"
#include "pc_net_lines.h"
#include "pc_page.h"
#include "pc_portal_channel.h"
#include "sdkconfig.h"
#include "setup_state.h"
#include "tasks.h"

#define JOIN_TIMEOUT_MS 20000U
#define DNS_PORT 53
#define HTTP_PORT 80
#define DNS_BUFFER 600U
#define AP_ADDRESS 0xC0A80401U /* 192.168.4.1 */
#define LOCATION "http://192.168.4.1/"
#define MESSAGE_MAX 96U
#define CONNECTED_MESSAGE "The board is connected. Look at the panel."

static const char* const TAG = "panelator";

typedef struct {
  httpd_req_t* req; /* the asynchronous copy of the request that holds the submission */
  pc_form_t form;
  pc_form_relay_t relay;
} job_t;

static char s_names[PC_PAGE_MAX_NETWORKS][PC_NET_SSID_MAX + 1U];
static const char* s_name_ptrs[PC_PAGE_MAX_NETWORKS];
static size_t s_name_count;
static job_t s_job;
static atomic_bool s_busy;
/* True from the moment the configuration is committed until the portal returns (spec 499 AC-2): every request for the
 * page is then answered with the connected page. */
static atomic_bool s_committed;
static TaskHandle_t s_worker;
static httpd_handle_t s_http;
static atomic_bool s_dns_stop;
static StaticSemaphore_t s_dns_exited_memory;
static SemaphoreHandle_t s_dns_exited;
static StaticSemaphore_t s_dns_ready_memory;
static SemaphoreHandle_t s_dns_ready; /* given once the socket is bound, or has failed */
static atomic_bool s_dns_bound;
static TaskHandle_t s_dns_handle; /* kept so that the task that ran the portal deletes the DNS task (spec 444 AC-5) */
static char s_line[PC_LINE_MAX];

static void print(int length) {
  if (length > 0) {
    console_line(s_line);
  }
}

/* The DNS server: one socket on the access point's address, one reply a query. */
static void dns_task(void* arg) {
  (void)arg;
  const int sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  const struct sockaddr_in local = {.sin_family = AF_INET, .sin_port = htons(DNS_PORT), .sin_addr.s_addr = htonl(AP_ADDRESS)};
  const struct timeval timeout = {.tv_sec = 0, .tv_usec = 500000};
  if (sock >= 0 && bind(sock, (const struct sockaddr*)&local, sizeof local) == 0 &&
      setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout) == 0) {
    atomic_store(&s_dns_bound, true);
    (void)xSemaphoreGive(s_dns_ready);
    uint8_t query[DNS_BUFFER];
    uint8_t reply[PC_DNS_MAX_REPLY];
    while (!atomic_load(&s_dns_stop)) {
      struct sockaddr_in from;
      socklen_t from_length = sizeof from;
      const int n = recvfrom(sock, query, sizeof query, 0, (struct sockaddr*)&from, &from_length);
      if (n <= 0) {
        continue;
      }
      const size_t length = pc_dns_reply(query, (size_t)n, reply, sizeof reply);
      if (length > 0U) {
        (void)sendto(sock, reply, length, 0, (const struct sockaddr*)&from, from_length);
      }
    }
  } else {
    ESP_LOGW(TAG, "dns socket: errno %d", errno);
    (void)xSemaphoreGive(s_dns_ready);
  }
  if (sock >= 0) {
    (void)close(sock);
  }
  (void)xSemaphoreGive(s_dns_exited);
  /* Never returns and never deletes itself: the task that took s_dns_exited deletes this one by its handle. */
  for (;;) {
    vTaskSuspend(NULL);
  }
}

/* Called once s_dns_exited has been taken: frees the DNS task's stack and control block. */
static void dns_delete(void) {
  task_delete(&k_tasks[TASK_DNS], s_dns_handle);
  s_dns_handle = NULL;
}

/* True once the DNS task's socket is bound (spec 235 AC-6): a task that could not bind has exited by then. */
static bool dns_start(void) {
  s_dns_exited = xSemaphoreCreateBinaryStatic(&s_dns_exited_memory);
  s_dns_ready = xSemaphoreCreateBinaryStatic(&s_dns_ready_memory);
  atomic_store(&s_dns_stop, false);
  atomic_store(&s_dns_bound, false);
  if (!task_create(&k_tasks[TASK_DNS], dns_task, NULL, &s_dns_handle)) {
    return false;
  }
  (void)xSemaphoreTake(s_dns_ready, portMAX_DELAY);
  if (!atomic_load(&s_dns_bound)) {
    (void)xSemaphoreTake(s_dns_exited, portMAX_DELAY);
    dns_delete();
    return false;
  }
  return true;
}

static void dns_stop(void) {
  atomic_store(&s_dns_stop, true);
  (void)xSemaphoreTake(s_dns_exited, portMAX_DELAY);
  dns_delete();
}

static pc_page_t page_for(const pc_form_t* form, const char* message, bool done) {
  return (pc_page_t){.networks = s_name_ptrs,
                     .network_count = s_name_count,
                     .default_backend = CONFIG_PANELATOR_DEFAULT_BACKEND_URL,
                     .ssid = form != NULL ? form->ssid : NULL,
                     .backend = form != NULL && form->backend[0] != '\0' ? form->backend : NULL,
                     .message = message,
                     .done = done};
}

/* Sends the page. The connection of a request on the asynchronous copy is the caller's to complete. */
static esp_err_t send_page(httpd_req_t* req, const pc_page_t* page) {
  char* html = malloc(PC_PAGE_MAX + 1U);
  if (html == NULL) {
    return httpd_resp_send_500(req);
  }
  const size_t length = pc_page_build(page, html, PC_PAGE_MAX + 1U);
  esp_err_t err = length > 0U ? httpd_resp_set_type(req, "text/html; charset=utf-8") : ESP_FAIL;
  if (err == ESP_OK) {
    err = httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  }
  if (err == ESP_OK) {
    err = httpd_resp_send(req, html, (ssize_t)length);
  } else {
    err = httpd_resp_send_500(req);
  }
  free(html);
  return err;
}

/* The page that says the board is connected: the submission's answer and every answer after the commit. */
static esp_err_t send_connected(httpd_req_t* req) {
  const pc_page_t page = page_for(NULL, CONNECTED_MESSAGE, true);
  return send_page(req, &page);
}

static esp_err_t send_status(httpd_req_t* req, const char* status) {
  if (httpd_resp_set_status(req, status) != ESP_OK) {
    return ESP_FAIL;
  }
  return httpd_resp_send(req, NULL, 0);
}

static esp_err_t on_redirect(httpd_req_t* req) {
  if (httpd_resp_set_status(req, "302 Found") != ESP_OK || httpd_resp_set_hdr(req, "Location", LOCATION) != ESP_OK) {
    return ESP_FAIL;
  }
  return httpd_resp_send(req, NULL, 0);
}

static esp_err_t on_page(httpd_req_t* req) {
  if (atomic_load(&s_committed)) {
    return send_connected(req);
  }
  const pc_page_t page = page_for(NULL, NULL, false);
  return send_page(req, &page);
}

static bool is_form(httpd_req_t* req) {
  static const char type[] = "application/x-www-form-urlencoded";
  char value[64];
  return httpd_req_get_hdr_value_str(req, "Content-Type", value, sizeof value) == ESP_OK && strncmp(value, type, sizeof type - 1U) == 0;
}

/* The submission's body: false after the error has been answered. */
static bool read_body(httpd_req_t* req, char* body) {
  size_t have = 0;
  while (have < req->content_len) {
    const int n = httpd_req_recv(req, body + have, req->content_len - have);
    if (n <= 0) {
      if (n == HTTPD_SOCK_ERR_TIMEOUT) {
        (void)httpd_resp_send_err(req, HTTPD_408_REQ_TIMEOUT, NULL);
      }
      return false;
    }
    have += (size_t)n;
  }
  body[have] = '\0';
  return true;
}

static void release_job(void) {
  memset(&s_job, 0, sizeof s_job);
  atomic_store(&s_busy, false);
}

/* A form POST once the configuration is committed (spec 499 AC-2): the body is read and dropped, nothing is joined,
 * written or printed, and the answer is the connected page. */
static esp_err_t answer_after_commit(httpd_req_t* req) {
  char body[PC_FORM_BODY_MAX + 1U];
  const bool read = read_body(req, body);
  memset(body, 0, sizeof body); /* it may hold the password of a repeated submission */
  return read ? send_connected(req) : ESP_FAIL;
}

static esp_err_t on_submit(httpd_req_t* req) {
  if (!is_form(req)) {
    return on_redirect(req);
  }
  if (req->content_len > PC_FORM_BODY_MAX) {
    return send_status(req, "413 Content Too Large");
  }
  if (atomic_load(&s_committed)) {
    return answer_after_commit(req);
  }
  if (atomic_exchange(&s_busy, true)) {
    /* The submission being joined may have been committed since the check above: that is no 503. */
    return atomic_load(&s_committed) ? answer_after_commit(req) : send_status(req, "503 Service Unavailable");
  }
  if (atomic_load(&s_committed)) {
    /* Committed and released between the check and the claim: the claim is given back unused. */
    atomic_store(&s_busy, false);
    return answer_after_commit(req);
  }
  char body[PC_FORM_BODY_MAX + 1U];
  if (!read_body(req, body)) {
    release_job();
    return ESP_FAIL;
  }
  const pc_form_read_t read = pc_form_read(body, req->content_len, &s_job.form);
  /* The password is in the form and in this copy only: wipe the copy at once. */
  memset(body, 0, sizeof body);
  char message[MESSAGE_MAX] = "";
  if (read != PC_FORM_READ_OK) {
    (void)snprintf(message, sizeof message, "The form could not be read.");
  } else {
    const pc_form_check_t check = pc_form_check(&s_job.form, CONFIG_PANELATOR_DEFAULT_BACKEND_URL, &s_job.relay);
    if (check != PC_FORM_OK) {
      (void)snprintf(message, sizeof message, "Please check the %s field.", pc_form_check_field(check));
    }
  }
  if (message[0] != '\0') {
    const pc_page_t page = page_for(read == PC_FORM_READ_OK ? &s_job.form : NULL, message, false);
    const esp_err_t sent = send_page(req, &page);
    release_job();
    return sent;
  }
  /* Valid: the relay task joins, which takes seconds; this task goes on serving other requests meanwhile. */
  if (httpd_req_async_handler_begin(req, &s_job.req) != ESP_OK) {
    release_job();
    return send_status(req, "503 Service Unavailable");
  }
  xTaskNotifyGive(s_worker);
  return ESP_OK;
}

/* Only a connection to the access point's address is served: the station's own address is not the portal's. With IPv6
 * in lwIP the HTTP server listens on a dual-stack socket, which gives an IPv4 connection's local address in the
 * IPv4-mapped form, so the socket's family and address bytes go to pc_ap_serves (spec 294 AC-11). */
static esp_err_t on_open(httpd_handle_t server, int socket_fd) {
  (void)server;
  union {
    struct sockaddr_storage storage;
    struct sockaddr_in in4;
#if CONFIG_LWIP_IPV6
    struct sockaddr_in6 in6;
#endif
  } local;
  memset(&local, 0, sizeof local);
  socklen_t length = sizeof local;
  if (getsockname(socket_fd, (struct sockaddr*)&local, &length) != 0) {
    return ESP_FAIL;
  }
  pc_ap_family_t family = PC_AP_FAMILY_OTHER;
  const uint8_t* bytes = NULL;
  size_t offset = 0;
  size_t size = 0;
  if (local.storage.ss_family == AF_INET) {
    family = PC_AP_FAMILY_IPV4;
    bytes = (const uint8_t*)&local.in4.sin_addr;
    offset = offsetof(struct sockaddr_in, sin_addr);
    size = sizeof local.in4.sin_addr;
  }
#if CONFIG_LWIP_IPV6
  if (local.storage.ss_family == AF_INET6) {
    family = PC_AP_FAMILY_IPV6;
    bytes = (const uint8_t*)&local.in6.sin6_addr;
    offset = offsetof(struct sockaddr_in6, sin6_addr);
    size = sizeof local.in6.sin6_addr;
  }
#endif
  /* The address bytes the reported length really covers. */
  size_t count = length > offset ? length - offset : 0;
  count = count < size ? count : size;
  return pc_ap_serves(family, bytes, count, AP_ADDRESS) ? ESP_OK : ESP_FAIL;
}

static bool http_start(void) {
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  config.server_port = HTTP_PORT;
  config.core_id = NET_CORE;
  config.stack_size = 8192;
  config.max_open_sockets = 4;
  config.max_uri_handlers = 12;
  config.lru_purge_enable = true;
  config.open_fn = on_open;
  config.uri_match_fn = httpd_uri_match_wildcard;
  /* The stack goes to PSRAM: with the panel's DMA buffers and WiFi in access point and station mode, internal RAM
   * has too little left for it (the image allows external stacks). The task never writes flash itself: the save runs
   * on the portal's worker. */
  config.task_caps = MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT;
  const esp_err_t err = httpd_start(&s_http, &config);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "httpd_start: %s", esp_err_to_name(err));
    s_http = NULL;
    return false;
  }
  const httpd_uri_t handlers[] = {
      {.uri = "/", .method = HTTP_GET, .handler = on_page},         {.uri = "/", .method = HTTP_POST, .handler = on_submit},
      {.uri = "/*", .method = HTTP_GET, .handler = on_redirect},    {.uri = "/*", .method = HTTP_POST, .handler = on_redirect},
      {.uri = "/*", .method = HTTP_HEAD, .handler = on_redirect},   {.uri = "/*", .method = HTTP_PUT, .handler = on_redirect},
      {.uri = "/*", .method = HTTP_DELETE, .handler = on_redirect}, {.uri = "/*", .method = HTTP_OPTIONS, .handler = on_redirect},
      {.uri = "/*", .method = HTTP_PATCH, .handler = on_redirect},
  };
  for (size_t i = 0; i < sizeof handlers / sizeof handlers[0]; i++) {
    const esp_err_t registered = httpd_register_uri_handler(s_http, &handlers[i]);
    if (registered != ESP_OK) {
      ESP_LOGE(TAG, "httpd_register_uri_handler: %s", esp_err_to_name(registered));
      return false;
    }
  }
  return true;
}

/* ssid, pass and the relay URL into namespace net; ca is erased. */
static bool save(const job_t* job) {
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open("net", NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    return false;
  }
  err = nvs_set_str(handle, "ssid", job->form.ssid);
  if (err == ESP_OK) {
    err = nvs_set_str(handle, "pass", job->form.pass);
  }
  if (err == ESP_OK) {
    err = nvs_set_str(handle, "url", job->relay.url);
  }
  if (err == ESP_OK) {
    err = nvs_erase_key(handle, "ca");
    if (err == ESP_ERR_NVS_NOT_FOUND) {
      err = ESP_OK;
    }
  }
  if (err == ESP_OK) {
    err = nvs_commit(handle);
  }
  nvs_close(handle);
  return err == ESP_OK;
}

static const char* join_message(pc_join_failure_t reason) {
  switch (reason) {
    case PC_JOIN_WRONG_PASSWORD:
      return "The board could not join that network: the password was wrong.";
    case PC_JOIN_NOT_FOUND:
      return "The board could not join that network: it was not found.";
    case PC_JOIN_TIMEOUT:
      return "The board could not join that network: it did not answer in time.";
    default:
      return "The board could not join that network.";
  }
}

/* One submission: join, save, answer. True when the configuration is saved and the portal is done, with *wait_ms the
 * time the servers and the access point stay up after the answer was sent, from *sent_at (spec 499 AC-3). */
static bool serve_job(job_t* job, uint32_t* wait_ms, TickType_t* sent_at) {
  pc_join_failure_t reason = PC_JOIN_OTHER;
  const char* message = NULL;
  bool done = false;
  const uint8_t before = net_portal_ap_channel();
  if (!net_portal_join(job->form.ssid, job->form.pass, JOIN_TIMEOUT_MS, &reason)) {
    print(pc_format_portal_join_failed(s_line, sizeof s_line, reason));
    message = join_message(reason);
  } else if (!save(job)) {
    net_portal_leave();
    print(pc_format_portal_state(s_line, sizeof s_line, PC_PORTAL_SAVE_FAILED));
    message = "The board could not save the network. Try again.";
  } else {
    done = true;
    /* From here every request for the page is answered with the connected page, before this answer is tried. */
    atomic_store(&s_committed, true);
    *wait_ms = pc_portal_wait_ms(before, net_portal_ap_channel());
  }
  *sent_at = xTaskGetTickCount();
  if (done) {
    (void)send_connected(job->req);
  } else {
    const pc_page_t page = page_for(&job->form, message, false);
    (void)send_page(job->req, &page);
  }
  (void)httpd_req_async_handler_complete(job->req);
  release_job();
  return done;
}

bool portal_run(const char* ssid, const char* password) {
  s_worker = xTaskGetCurrentTaskHandle();
  atomic_store(&s_committed, false);
  s_name_count = net_portal_scan(s_names, PC_PAGE_MAX_NETWORKS);
  for (size_t i = 0; i < s_name_count; i++) {
    s_name_ptrs[i] = s_names[i];
  }
  if (!dns_start()) {
    print(pc_format_portal_failed(s_line, sizeof s_line, PC_PORTAL_STEP_DNS));
    return false;
  }
  if (!http_start()) {
    if (s_http != NULL) {
      (void)httpd_stop(s_http);
    }
    dns_stop();
    print(pc_format_portal_failed(s_line, sizeof s_line, PC_PORTAL_STEP_HTTP));
    return false;
  }
  setup_set_portal(true, ssid, password);
  print(pc_format_portal_up(s_line, sizeof s_line, ssid));
  uint32_t wait_ms = PC_PORTAL_WAIT_MOVED_MS;
  for (;;) {
    (void)ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    TickType_t sent_at = 0;
    if (serve_job(&s_job, &wait_ms, &sent_at)) {
      /* The wait counts from the answer's sending, whether or not it was sent; the servers keep answering meanwhile. */
      const TickType_t elapsed = xTaskGetTickCount() - sent_at;
      const TickType_t wait = pdMS_TO_TICKS(wait_ms);
      if (elapsed < wait) {
        vTaskDelay(wait - elapsed);
      }
      break;
    }
  }
  (void)httpd_stop(s_http);
  dns_stop();
  setup_set_portal(false, NULL, NULL);
  (void)net_portal_finish();
  print(pc_format_portal_state(s_line, sizeof s_line, PC_PORTAL_DONE));
  return true;
}
