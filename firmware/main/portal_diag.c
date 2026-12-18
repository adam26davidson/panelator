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
}

void portal_diag_client(bool joined, uint32_t aid, uint32_t stations) {
  if (pc_format_portal_diag_client(s_client_line, sizeof s_client_line, joined, aid, stations) > 0) {
    console_line(s_client_line);
  }
}

#endif
