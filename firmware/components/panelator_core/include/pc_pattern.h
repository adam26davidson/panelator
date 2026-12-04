/* The test pattern (spec 123 AC-10). Portable: no ESP-IDF header. */
#ifndef PANELATOR_PC_PATTERN_H
#define PANELATOR_PC_PATTERN_H

#include <stdint.h>

#include "pc_fb.h"

#ifdef __cplusplus
extern "C" {
#endif

/* Draws the whole pattern of one frame; it depends on the framebuffer's size and the frame number only. */
void pc_pattern_draw(pc_fb_t* fb, uint64_t frame);

#ifdef __cplusplus
}
#endif

#endif
