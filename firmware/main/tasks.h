/* The one table of the firmware's tasks (spec 123 AC-8). Rendering is pinned to core 1 and nothing else is put
 * there: the render task, and the present task that waits for its buffer flip (spec 183 AC-2). Networking is core 0, where ESP-IDF runs its
 * own main task (sdkconfig.defaults). */
#ifndef PANELATOR_TASKS_H
#define PANELATOR_TASKS_H

#include <stdbool.h>
#include <stdint.h>

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#define NET_CORE 0
#define RENDER_CORE 1

typedef struct {
  const char* name;
  BaseType_t core;
  UBaseType_t priority;
  uint32_t stack_bytes;
  bool posix; /* created as a pthread: WAMR's ESP-IDF port asks for pthread_self on the task that calls it */
#if CONFIG_PANELATOR_FRAME_DUMP
  bool psram_stack; /* its stack is in PSRAM: for a task that never writes flash, where internal RAM has no room for it */
#endif
} task_spec_t;

typedef enum {
  TASK_STATUS = 0,
  TASK_RENDER,
  TASK_PRESENT,
  TASK_RELAY,
  TASK_DNS,
  TASK_BUTTON,
#if CONFIG_PANELATOR_FRAME_DUMP
  TASK_DUMP,
#endif
  TASK_COUNT
} task_id_t;

static const task_spec_t k_tasks[TASK_COUNT] = {
    [TASK_STATUS] = {.name = "status", .core = NET_CORE, .priority = 1, .stack_bytes = 5120},
    [TASK_RENDER] = {.name = "render", .core = RENDER_CORE, .priority = 5, .stack_bytes = 32768, .posix = true},
    /* Above render, so the back buffer is freed as soon as the DMA lets go of it; it only blocks and flips. */
    [TASK_PRESENT] = {.name = "present", .core = RENDER_CORE, .priority = 6, .stack_bytes = 3072},
    /* TLS handshakes run on this stack. */
    [TASK_RELAY] = {.name = "relay", .core = NET_CORE, .priority = 3, .stack_bytes = 12288},
    /* The portal's DNS server and the reset button's reader (spec 235 AC-16, AC-13): both on the networking core. */
    [TASK_DNS] = {.name = "dns", .core = NET_CORE, .priority = 2, .stack_bytes = 4096},
    /* The factory reset's wipe runs on this stack: it keeps its line buffers small (spec 438), and the stack stays 4096. */
    [TASK_BUTTON] = {.name = "button", .core = NET_CORE, .priority = 2, .stack_bytes = 4096},
#if CONFIG_PANELATOR_FRAME_DUMP
    /* The frame dump's console reader, in a test image only (spec 246 AC-3). Its stack is in PSRAM: with it in internal
     * RAM the portal's access point had no memory to start (wifi start: ESP_ERR_NO_MEM after a factory reset). */
    [TASK_DUMP] = {.name = "dump", .core = NET_CORE, .priority = 1, .stack_bytes = 6144, .psram_stack = true},
#endif
};

/* Creates a task of the table, pinned to its core. The only way the firmware creates a task. A posix task takes no
 * handle: asking for one fails. */
bool task_create(const task_spec_t* spec, TaskFunction_t function, void* arg, TaskHandle_t* handle);

#endif
