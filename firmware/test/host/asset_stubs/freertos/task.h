#ifndef PANELATOR_ASSET_STUB_TASK_H
#define PANELATOR_ASSET_STUB_TASK_H

#include "freertos/FreeRTOS.h"

TickType_t xTaskGetTickCount(void);
void vTaskDelay(TickType_t ticks);

#endif
