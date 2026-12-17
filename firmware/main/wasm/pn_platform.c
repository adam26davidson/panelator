#include "pn_platform.h"

#include <stddef.h>

#include "esp_err.h"
#include "esp_heap_caps.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/idf_additions.h"
#include "freertos/semphr.h"
#include "sdkconfig.h"

#if CONFIG_PANELATOR_WASM_MEM_INTERNAL
#define MEMORY_CAPS (MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)
#else
#define MEMORY_CAPS (MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)
#endif

/* Kept at the end of the calling task's stack, below what a module's frames may use: the imports, WAMR's functions
 * (setting a trap formats a message) and interrupt frames run there unchecked. */
#define STACK_RESERVE_BYTES (8U * 1024U)

static int64_t s_start_unix_ms;
static int32_t s_utc_offset_s;
static uint64_t s_loop_started_us; /* 0 before the loop */

#if CONFIG_PANELATOR_FRAME_DUMP
/* The last value each clock function returned since boot (spec 246 AC-3). Only the render task writes and reads it: the
 * two functions are the widgets' imports', and the reader is called at the frame's copy. */
static int64_t s_given_unix_ms;
static int32_t s_given_offset_s;
static bool s_gave_unix_ms;
static bool s_gave_offset_s;
#endif

static esp_timer_handle_t s_alarm;
static SemaphoreHandle_t s_alarm_lock;
static void (*s_fire)(void* arg);
static void* s_fire_arg;
static uint64_t s_deadline_us;

/* The one allocator of layers and of WAMR's memory. */
static void* memory_realloc(void* ctx, void* pointer, size_t size) {
  (void)ctx;
  return heap_caps_realloc(pointer, size, MEMORY_CAPS);
}

static void* memory_alloc(void* ctx, size_t size) {
  return memory_realloc(ctx, NULL, size);
}

static void memory_free(void* ctx, void* pointer) {
  (void)ctx;
  heap_caps_free(pointer);
}

static uint64_t monotonic_us(void* ctx) {
  (void)ctx;
  return (uint64_t)esp_timer_get_time();
}

static int64_t clock_unix_ms(void* ctx) {
  const uint64_t since = s_loop_started_us == 0U ? 0U : monotonic_us(ctx) - s_loop_started_us;
  return s_start_unix_ms + (int64_t)(since / 1000U);
}

static int64_t unix_ms(void* ctx) {
  const int64_t value = clock_unix_ms(ctx);
#if CONFIG_PANELATOR_FRAME_DUMP
  s_given_unix_ms = value;
  s_gave_unix_ms = true;
#endif
  return value;
}

static int32_t utc_offset_s(void* ctx) {
  (void)ctx;
#if CONFIG_PANELATOR_FRAME_DUMP
  s_given_offset_s = s_utc_offset_s;
  s_gave_offset_s = true;
#endif
  return s_utc_offset_s;
}

static uint32_t random_u32(void* ctx) {
  (void)ctx;
  return esp_random();
}

/* Of the task that calls, which is the render task. */
static uint8_t* stack_floor(void* ctx) {
  (void)ctx;
  return pxTaskGetStackStart(NULL) + STACK_RESERVE_BYTES;
}

/* In the esp_timer task, not the render task: fire only asks WAMR to terminate the running instance. The deadline
 * test discards a dispatch left over from an alarm that was cancelled. */
static void on_timer(void* arg) {
  (void)arg;
  (void)xSemaphoreTake(s_alarm_lock, portMAX_DELAY);
  if (s_fire != NULL && (uint64_t)esp_timer_get_time() >= s_deadline_us) {
    s_fire(s_fire_arg);
    s_fire = NULL;
  }
  (void)xSemaphoreGive(s_alarm_lock);
}

static bool alarm_arm(void* ctx, uint64_t us, void (*fire)(void* arg), void* arg) {
  (void)ctx;
  (void)xSemaphoreTake(s_alarm_lock, portMAX_DELAY);
  s_fire = fire;
  s_fire_arg = arg;
  s_deadline_us = (uint64_t)esp_timer_get_time() + us;
  const esp_err_t err = esp_timer_start_once(s_alarm, us);
  if (err != ESP_OK) {
    s_fire = NULL;
  }
  (void)xSemaphoreGive(s_alarm_lock);
  return err == ESP_OK;
}

static void alarm_cancel(void* ctx) {
  (void)ctx;
  /* Holding the lock, no callback is inside fire; with s_fire cleared none will call it. */
  (void)xSemaphoreTake(s_alarm_lock, portMAX_DELAY);
  s_fire = NULL;
  const esp_err_t err = esp_timer_stop(s_alarm);
  /* ESP_ERR_INVALID_STATE: it already ran. */
  if (err != ESP_ERR_INVALID_STATE) {
    ESP_ERROR_CHECK(err);
  }
  (void)xSemaphoreGive(s_alarm_lock);
}

const wh_platform_t* pn_platform(int64_t start_unix_ms, int32_t offset_s) {
  static const wh_platform_t k_platform = {.alloc = memory_alloc,
                                           .realloc = memory_realloc,
                                           .free = memory_free,
                                           .monotonic_us = monotonic_us,
                                           .unix_ms = unix_ms,
                                           .utc_offset_s = utc_offset_s,
                                           .random_u32 = random_u32,
                                           .alarm_arm = alarm_arm,
                                           .alarm_cancel = alarm_cancel,
                                           .stack_floor = stack_floor};
  s_start_unix_ms = start_unix_ms;
  s_utc_offset_s = offset_s;
  const esp_timer_create_args_t args = {.callback = on_timer, .name = "budget"};
  s_alarm_lock = xSemaphoreCreateMutex();
  if (s_alarm_lock == NULL || esp_timer_create(&args, &s_alarm) != ESP_OK) {
    return NULL;
  }
  return &k_platform;
}

void pn_platform_clock_starts(void) {
  s_loop_started_us = (uint64_t)esp_timer_get_time();
}

#if CONFIG_PANELATOR_FRAME_DUMP
void pn_platform_given_time(int64_t* given_unix_ms, int32_t* given_offset_s) {
  *given_unix_ms = s_gave_unix_ms ? s_given_unix_ms : clock_unix_ms(NULL);
  *given_offset_s = s_gave_offset_s ? s_given_offset_s : s_utc_offset_s;
}
#endif
