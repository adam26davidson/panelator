#include "tasks.h"

bool task_create(const task_spec_t* spec, TaskFunction_t function, void* arg, TaskHandle_t* handle) {
  return xTaskCreatePinnedToCore(function, spec->name, spec->stack_bytes, arg, spec->priority, handle, spec->core) == pdPASS;
}
