/* Deterministic host scheduling and PSRAM pressure for the production asset mailbox. */
#ifndef PANELATOR_ASSET_STUBS_H
#define PANELATOR_ASSET_STUBS_H

#include <stddef.h>

#include "freertos/FreeRTOS.h"

extern char asset_stub_directory[128];
extern char asset_stub_console[256];
extern void* asset_stub_frames;
extern unsigned asset_stub_attempts;
extern unsigned asset_stub_releases;
extern TickType_t asset_stub_ticks;
extern unsigned asset_stub_delays;
extern void (*asset_stub_on_delay)(void);

#endif
