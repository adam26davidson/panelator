/* The one table of the firmware's tasks (spec 123 AC-8). Rendering is pinned to core 1 and nothing else is put
 * there; networking is core 0, where ESP-IDF runs its own main task (sdkconfig.defaults). */
#ifndef PANELATOR_TASKS_H
#define PANELATOR_TASKS_H

#include <stdbool.h>
#include <stdint.h>

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define NET_CORE 0
#define RENDER_CORE 1

typedef struct {
  const char* name;
  BaseType_t core;
  UBaseType_t priority;
  uint32_t stack_bytes;
  bool posix; /* created as a pthread: WAMR's ESP-IDF port asks for pthread_self on the task that calls it */
} task_spec_t;

typedef enum { TASK_STATUS = 0, TASK_RENDER, TASK_RELAY, TASK_COUNT } task_id_t;

static const task_spec_t k_tasks[TASK_COUNT] = {
    [TASK_STATUS] = {.name = "status", .core = NET_CORE, .priority = 1, .stack_bytes = 5120},
    [TASK_RENDER] = {.name = "render", .core = RENDER_CORE, .priority = 5, .stack_bytes = 32768, .posix = true},
    /* TLS handshakes run on this stack. */
    [TASK_RELAY] = {.name = "relay", .core = NET_CORE, .priority = 3, .stack_bytes = 12288},
};

/* Creates a task of the table, pinned to its core. The only way the firmware creates a task. A posix task takes no
 * handle: asking for one fails. */
bool task_create(const task_spec_t* spec, TaskFunction_t function, void* arg, TaskHandle_t* handle);

#endif
