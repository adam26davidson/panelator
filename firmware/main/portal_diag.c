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

/* The record of refused allocations (spec 294 AC-1): four static words, touched by whatever task asked. */
static _Atomic uint32_t s_refused;
static _Atomic uint32_t s_min = UINT32_MAX;
static _Atomic uint32_t s_max;
static _Atomic uint32_t s_caps;

/* Runs in the task that was refused: atomics only, no print, no allocation, no wait. */
static void failed_alloc(size_t size, uint32_t caps, const char* function_name) {
  (void)function_name;
  const uint32_t asked = size > UINT32_MAX ? UINT32_MAX : (uint32_t)size;
  uint32_t seen = atomic_load(&s_min);
  while (asked < seen && !atomic_compare_exchange_weak(&s_min, &seen, asked)) {
  }
  seen = atomic_load(&s_max);
  while (asked > seen && !atomic_compare_exchange_weak(&s_max, &seen, asked)) {
  }
  atomic_fetch_or(&s_caps, caps);
  atomic_fetch_add(&s_refused, 1U);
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
  const uint32_t refused = atomic_exchange(&s_refused, 0U);
  if (refused > 0U) {
    const uint32_t min = atomic_exchange(&s_min, UINT32_MAX);
    const uint32_t max = atomic_exchange(&s_max, 0U);
    const uint32_t caps = atomic_exchange(&s_caps, 0U);
    if (pc_format_portal_diag_alloc(line, sizeof line, refused, min == UINT32_MAX ? 0U : min, max, caps) > 0) {
      console_line(line);
    }
  }
}

void portal_diag_client(bool joined, uint32_t aid, uint32_t stations) {
  if (pc_format_portal_diag_client(s_client_line, sizeof s_client_line, joined, aid, stations) > 0) {
    console_line(s_client_line);
  }
}

#endif
