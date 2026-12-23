#include "asset_stubs.h"

#include <stdio.h>
#include <stdlib.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "freertos/task.h"
#include "unity.h"

char asset_stub_directory[128];
char asset_stub_console[256];
void* asset_stub_frames;
unsigned asset_stub_attempts;
unsigned asset_stub_releases;
TickType_t asset_stub_ticks;
unsigned asset_stub_delays;
void (*asset_stub_on_delay)(void);

static unsigned critical_depth;

void asset_stub_enter(portMUX_TYPE* lock) {
  TEST_ASSERT_EQUAL_UINT(0, *lock);
  *lock = 1U;
  critical_depth++;
}

void asset_stub_exit(portMUX_TYPE* lock) {
  TEST_ASSERT_EQUAL_UINT(1, *lock);
  TEST_ASSERT_EQUAL_UINT(1, critical_depth);
  *lock = 0U;
  critical_depth--;
}

/* ESP-IDF's allocator signature fixes the parameter order. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
void* heap_caps_malloc(size_t bytes, unsigned caps) {
  TEST_ASSERT_EQUAL_UINT(MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT, caps);
  asset_stub_attempts++;
  /* pn_assets uses malloc only for frame allocations (including their refcounted header), and calloc for the
   * state and snapshots. Limit frames, not the mailbox, so a reclaim publication can always be allocated. */
  if (asset_stub_frames != NULL) {
    return NULL;
  }
  asset_stub_frames = malloc(bytes);
  TEST_ASSERT_NOT_NULL(asset_stub_frames);
  return asset_stub_frames;
}

/* ESP-IDF's allocator signature fixes the parameter order. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
void* heap_caps_calloc(size_t count, size_t bytes, unsigned caps) {
  TEST_ASSERT_EQUAL_UINT(MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT, caps);
  void* memory = calloc(count, bytes);
  TEST_ASSERT_NOT_NULL(memory);
  return memory;
}

void heap_caps_free(void* memory) {
  if (memory != NULL && memory == asset_stub_frames) {
    asset_stub_frames = NULL;
    asset_stub_releases++;
  }
  free(memory);
}

TickType_t xTaskGetTickCount(void) {
  return asset_stub_ticks;
}

void vTaskDelay(TickType_t ticks) {
  TEST_ASSERT_EQUAL_UINT(0, critical_depth);
  TEST_ASSERT_EQUAL_UINT32(1, ticks);
  /* A broken deadline or acknowledgement must fail, not hang the host suite. */
  TEST_ASSERT_LESS_THAN_UINT(300, asset_stub_delays);
  asset_stub_ticks += ticks;
  asset_stub_delays++;
  if (asset_stub_on_delay != NULL) {
    asset_stub_on_delay();
  }
}

void console_line(const char* line) {
  const int length = snprintf(asset_stub_console, sizeof asset_stub_console, "%s", line);
  TEST_ASSERT_GREATER_THAN_INT(0, length);
  TEST_ASSERT_LESS_THAN_UINT(sizeof asset_stub_console, (unsigned)length);
}
