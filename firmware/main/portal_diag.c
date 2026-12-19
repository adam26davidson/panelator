#include "portal_diag.h"

#if CONFIG_PANELATOR_PORTAL_DIAG

#include <stdatomic.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "net.h"
#include "pc_lines.h"

static _Atomic(TaskHandle_t) s_status;

/* The record of refused allocations (spec 294 AC-1): a few static words, touched by whatever asked, under one lock so
 * that the printing task takes and clears them together. */
static portMUX_TYPE s_alloc_lock = portMUX_INITIALIZER_UNLOCKED;
static uint32_t s_refused;
static uint32_t s_min;
static uint32_t s_max;
static uint32_t s_caps;

/* Runs in the context that was refused: the static words only, no print, no allocation, no wait. */
static void failed_alloc(size_t size, uint32_t caps, const char* function_name) {
  (void)function_name;
  const uint32_t asked = size > UINT32_MAX ? UINT32_MAX : (uint32_t)size;
  portENTER_CRITICAL_SAFE(&s_alloc_lock);
  if (s_refused == 0U || asked < s_min) {
    s_min = asked;
  }
  if (asked > s_max) {
    s_max = asked;
  }
  s_caps |= caps;
  s_refused++;
  portEXIT_CRITICAL_SAFE(&s_alloc_lock);
}

void portal_diag_alloc_start(void) {
  (void)heap_caps_register_failed_alloc_callback(failed_alloc);
}

void portal_diag_status_init(void) {
  atomic_store(&s_status, xTaskGetCurrentTaskHandle());
}

void portal_diag_window_opened(void) {
  /* The status task is created before networking. No new task, timer or allocation. */
  const TaskHandle_t status = atomic_load(&s_status);
  if (status != NULL) {
    xTaskNotifyGive(status);
  }
}

void portal_diag_status_wait(uint32_t milliseconds) {
  const TickType_t until = xTaskGetTickCount() + pdMS_TO_TICKS(milliseconds);
  for (;;) {
    const int32_t left = (int32_t)(until - xTaskGetTickCount());
    if (left <= 0) {
      return;
    }
    if (ulTaskNotifyTake(pdTRUE, (TickType_t)left) > 0U && net_portal_diag_open()) {
      portal_diag_heap();
    }
  }
}

/* The diagnostics allocate nothing from the heap (spec 280 AC-3 (d)): the heap line is short enough for its caller's stack, the
 * client line comes from the event loop's task only and has a static buffer. */
static char s_client_line[96];

void portal_diag_heap(void) {
  char line[96];
  const size_t rtc = heap_caps_get_free_size(MALLOC_CAP_RTCRAM);
  const size_t internal = heap_caps_get_free_size(MALLOC_CAP_INTERNAL);
  const size_t dma = heap_caps_get_free_size(MALLOC_CAP_DMA);
  const size_t largest = heap_caps_get_largest_free_block(MALLOC_CAP_DMA);
  if (pc_format_portal_diag_heap(line, sizeof line, (uint32_t)(internal > rtc ? internal - rtc : 0U), (uint32_t)dma, (uint32_t)largest) >
      0) {
    console_line(line);
  }
  portENTER_CRITICAL_SAFE(&s_alloc_lock);
  const uint32_t refused = s_refused;
  const uint32_t min = s_min;
  const uint32_t max = s_max;
  const uint32_t caps = s_caps;
  s_refused = 0U;
  s_max = 0U;
  s_caps = 0U;
  portEXIT_CRITICAL_SAFE(&s_alloc_lock);
  if (refused > 0U && pc_format_portal_diag_alloc(line, sizeof line, refused, min, max, caps) > 0) {
    console_line(line);
  }
}

void portal_diag_client(bool joined, uint32_t aid, uint32_t stations) {
  if (pc_format_portal_diag_client(s_client_line, sizeof s_client_line, joined, aid, stations) > 0) {
    console_line(s_client_line);
  }
}

#endif
