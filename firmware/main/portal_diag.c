#include "portal_diag.h"

#if CONFIG_PANELATOR_PORTAL_DIAG

#include "console.h"
#include "esp_heap_caps.h"
#include "pc_lines.h"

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
