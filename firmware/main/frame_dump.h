/* The frame dump of a test image (spec 246 AC-3): a task on the networking core reads console lines and prints the panel's
 * frame on request. Without CONFIG_PANELATOR_FRAME_DUMP the image reads no console input and prints no such line. */
#ifndef PANELATOR_FRAME_DUMP_H
#define PANELATOR_FRAME_DUMP_H

#include <stdbool.h>
#include <stdint.h>

#include "sdkconfig.h"

#if CONFIG_PANELATOR_FRAME_DUMP
/* Starts the task for a panel of width x height LEDs; false when it cannot be created. */
bool frame_dump_start(uint32_t width, uint32_t height);
#endif

#endif
