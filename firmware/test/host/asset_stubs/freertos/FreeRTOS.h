#ifndef PANELATOR_ASSET_STUB_FREERTOS_H
#define PANELATOR_ASSET_STUB_FREERTOS_H

#include <stdint.h>

typedef uint32_t TickType_t;
typedef unsigned portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED 0U
/* One tick is one millisecond. Scheduling happens only in vTaskDelay, never inside a critical section. */
#define pdMS_TO_TICKS(ms) ((TickType_t)(ms))
void asset_stub_enter(portMUX_TYPE* lock);
void asset_stub_exit(portMUX_TYPE* lock);
#define portENTER_CRITICAL(lock) asset_stub_enter(lock)
#define portEXIT_CRITICAL(lock) asset_stub_exit(lock)

#endif
