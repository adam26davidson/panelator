/* The `storage` partition as a LittleFS volume at STORAGE_BASE (spec 224 AC-1). */
#ifndef PANELATOR_STORAGE_H
#define PANELATOR_STORAGE_H

#include <stdint.h>

#include "pc_screen_lines.h"

#define STORAGE_BASE "/storage"

typedef struct {
  pc_storage_state_t state;
  uint64_t total;
  uint64_t used;
} storage_info_t;

/* Mounts the partition; when it does not mount, formats it and mounts it once more. Never restarts the board. */
storage_info_t storage_mount(void);

#endif
