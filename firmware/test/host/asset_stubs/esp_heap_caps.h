#ifndef PANELATOR_ASSET_STUB_HEAP_H
#define PANELATOR_ASSET_STUB_HEAP_H

#include <stddef.h>

#define MALLOC_CAP_SPIRAM 1U
#define MALLOC_CAP_8BIT 2U
void* heap_caps_malloc(size_t bytes, unsigned caps);
void* heap_caps_calloc(size_t count, size_t bytes, unsigned caps);
void heap_caps_free(void* memory);

#endif
