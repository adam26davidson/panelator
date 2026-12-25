#include "tasks.h"

#include <pthread.h>

#include "esp_err.h"
#include "esp_heap_caps.h"
#include "esp_pthread.h"
#include "freertos/idf_additions.h"

typedef struct {
  TaskFunction_t function;
  void* arg;
} posix_start_t;

static void* run_posix(void* arg) {
  const posix_start_t* start = (const posix_start_t*)arg;
  start->function(start->arg);
  return NULL;
}

/* The same task as a pthread. The start record is one per entry of the table, each created once. */
static bool create_posix(const task_spec_t* spec, TaskFunction_t function, void* arg) {
  static posix_start_t s_starts[TASK_COUNT];
  static int s_used = 0;
  if (s_used >= TASK_COUNT) {
    return false;
  }
  posix_start_t* start = &s_starts[s_used++];
  *start = (posix_start_t){.function = function, .arg = arg};

  esp_pthread_cfg_t config = esp_pthread_get_default_config();
  config.stack_size = spec->stack_bytes;
  config.prio = spec->priority;
  config.pin_to_core = spec->core;
  config.thread_name = spec->name;
  if (esp_pthread_set_cfg(&config) != ESP_OK) {
    return false;
  }
  pthread_t thread;
  const bool created = pthread_create(&thread, NULL, run_posix, start) == 0 && pthread_detach(thread) == 0;
  /* Later threads of the calling task get the defaults again. */
  const esp_pthread_cfg_t defaults = esp_pthread_get_default_config();
  return esp_pthread_set_cfg(&defaults) == ESP_OK && created;
}

bool task_create(const task_spec_t* spec, TaskFunction_t function, void* arg, TaskHandle_t* handle) {
  if (spec->posix) {
    return handle == NULL && create_posix(spec, function, arg);
  }
  if (spec->psram_stack) {
    /* The task's control block stays in internal RAM (ESP-IDF allocates it there); only the stack is in PSRAM. */
    return xTaskCreatePinnedToCoreWithCaps(function, spec->name, spec->stack_bytes, arg, spec->priority, handle, spec->core,
                                           MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT) == pdPASS;
  }
  return xTaskCreatePinnedToCore(function, spec->name, spec->stack_bytes, arg, spec->priority, handle, spec->core) == pdPASS;
}

void task_delete(const task_spec_t* spec, TaskHandle_t handle) {
  if (spec->psram_stack) {
    vTaskDeleteWithCaps(handle); /* frees the stack and the control block ESP-IDF allocated */
  } else {
    vTaskDelete(handle);
  }
}
