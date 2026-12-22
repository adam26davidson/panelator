#include "pn_assets.h"

#include <stdlib.h>
#include <string.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "panelator_core.h"
#include "sdkconfig.h"
#include "storage.h"

typedef struct {
  pc_asset_t entries[PC_ASSET_MAX_HELD];
  pc_stored_asset_t* references[PC_ASSET_MAX_HELD];
  size_t count;
} snapshot_t;

static pc_asset_store_t s_store;
static pc_asset_receiver_t s_receiver;
static bool s_mounted;

static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static snapshot_t* s_mail;    /* shared, under s_lock */
static snapshot_t* s_current; /* render task */
static snapshot_t* s_retired; /* render task */

static void* alloc_frames(size_t bytes) {
  return heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}

static void free_frames(void* memory) {
  heap_caps_free(memory);
}

static void snapshot_free(snapshot_t* snapshot) {
  if (snapshot == NULL) {
    return;
  }
  for (size_t i = 0; i < snapshot->count; i++) {
    pc_asset_release(snapshot->references[i]);
  }
  free(snapshot);
}

void pn_assets_boot(bool mounted) {
  char line[PC_LINE_MAX];
  s_mounted = mounted;
  s_store = (pc_asset_store_t){.files = {STORAGE_BASE, NULL}, .allocator = {alloc_frames, free_frames}};
  s_receiver = (pc_asset_receiver_t){.store = &s_store};
  pc_asset_boot_t boot = {0};
  if (mounted) {
    boot = pc_asset_store_boot(&s_store);
  }
  if (pc_format_assets_boot(line, sizeof line, mounted, s_store.count, s_store.bytes, boot.removed) > 0) {
    console_line(line);
  }
  pn_assets_publish();
}

bool pn_assets_available(void) {
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  return s_mounted;
#else
  return false;
#endif
}

pc_asset_receiver_t* pn_assets_receiver(void) {
  return &s_receiver;
}

size_t pn_assets_inventory(pc_asset_inventory_entry_t* out, size_t capacity) {
  size_t n = 0;
  for (; n < s_store.count && n < capacity; n++) {
    out[n].name = s_store.held[n]->metadata.name;
    out[n].bytes = s_store.held[n]->metadata.bytes;
  }
  return n;
}

void pn_assets_publish(void) {
  snapshot_t* snapshot = calloc(1, sizeof *snapshot);
  if (snapshot == NULL) {
    return; /* the render task keeps the table it has */
  }
  for (size_t i = 0; i < s_store.count && i < PC_ASSET_MAX_HELD; i++) {
    pc_stored_asset_t* held = s_store.held[i];
    pc_asset_retain(held);
    snapshot->references[i] = held;
    snapshot->entries[i] = (pc_asset_t){.name = held->metadata.name,
                                        .rgb = held->pixels,
                                        .width = held->metadata.width,
                                        .height = held->metadata.height,
                                        .frames = held->metadata.frames};
    snapshot->count = i + 1U;
  }
  portENTER_CRITICAL(&s_lock);
  snapshot_t* superseded = s_mail;
  s_mail = snapshot;
  portEXIT_CRITICAL(&s_lock);
  snapshot_free(superseded);
}

const pc_asset_t* pn_assets_current(size_t* count) {
  *count = s_current != NULL ? s_current->count : 0U;
  return s_current != NULL ? s_current->entries : NULL;
}

bool pn_assets_poll(void) {
  portENTER_CRITICAL(&s_lock);
  snapshot_t* taken = s_mail;
  s_mail = NULL;
  portEXIT_CRITICAL(&s_lock);
  if (taken == NULL) {
    return false;
  }
  snapshot_free(s_retired);
  s_retired = s_current;
  s_current = taken;
  return true;
}

void pn_assets_retire(void) {
  snapshot_free(s_retired);
  s_retired = NULL;
}
