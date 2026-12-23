#include "pn_assets.h"

#include <stdatomic.h>
#include <string.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "panelator_core.h"
#include "sdkconfig.h"
#include "storage.h"

typedef struct {
  pc_asset_t entries[PC_ASSET_MAX_HELD];
  pc_stored_asset_t* references[PC_ASSET_MAX_HELD];
  size_t count;
  unsigned generation; /* which publication this is, from 1 */
} snapshot_t;

/* How long a begin waits for the render task to give back a removed asset's memory. A frame is about 17 ms. */
#define RECLAIM_WAIT_MS 250

/* The store and the receiver, in PSRAM: the internal memory is the radio's and the portal's. NULL when the board
 * takes no assets. */
typedef struct {
  pc_asset_store_t store;
  pc_asset_receiver_t receiver;
} state_t;

static state_t* s_state;

static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static snapshot_t* s_mail;    /* shared, under s_lock */
static snapshot_t* s_current; /* render task */
static snapshot_t* s_retired; /* render task */
static unsigned s_published;  /* the writer's task: the generation of the last table published */
static atomic_uint s_acked;   /* the generation the render task draws from, with every older table let go */

static bool publish(void);

static void* alloc_frames(size_t bytes) {
  return heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}

static void free_frames(void* memory) {
  heap_caps_free(memory);
}

/* The relay task, when the memory for an arriving asset could not be had. The render task's table may still hold the
 * assets a drop or a replaced name removed, until its next frame. Publishes the table as it is now and waits, with a
 * bound, until the render task draws from it and has released the older ones; the removed frames are then free. The
 * render task waits for nothing (spec 376 AC-6, AC-12). */
static bool reclaim_frames(void) {
  if (!publish()) {
    return false;
  }
  const unsigned wanted = s_published;
  const TickType_t start = xTaskGetTickCount();
  while (atomic_load(&s_acked) != wanted) {
    if (xTaskGetTickCount() - start >= pdMS_TO_TICKS(RECLAIM_WAIT_MS)) {
      return false;
    }
    vTaskDelay(1);
  }
  return true;
}

static void snapshot_free(snapshot_t* snapshot) {
  if (snapshot == NULL) {
    return;
  }
  for (size_t i = 0; i < snapshot->count; i++) {
    pc_asset_release(snapshot->references[i]);
  }
  heap_caps_free(snapshot);
}

void pn_assets_boot(bool mounted) {
  char line[PC_LINE_MAX];
  pc_asset_boot_t boot = {0};
  if (mounted) {
    s_state = heap_caps_calloc(1, sizeof *s_state, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  }
  if (s_state != NULL) {
    s_state->store.files = (pc_store_t){STORAGE_BASE, NULL};
    s_state->store.allocator = (pc_asset_allocator_t){alloc_frames, free_frames, reclaim_frames};
    s_state->receiver.store = &s_state->store;
    boot = pc_asset_store_boot(&s_state->store);
  }
  /* Without the memory for the store the board takes no assets, as with no storage. */
  const size_t count = s_state != NULL ? s_state->store.count : 0U;
  const uint32_t bytes = s_state != NULL ? s_state->store.bytes : 0U;
  if (pc_format_assets_boot(line, sizeof line, s_state != NULL, count, bytes, boot.removed) > 0) {
    console_line(line);
  }
  pn_assets_publish();
}

bool pn_assets_available(void) {
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  return s_state != NULL;
#else
  return false;
#endif
}

pc_asset_receiver_t* pn_assets_receiver(void) {
  return s_state != NULL ? &s_state->receiver : NULL;
}

void pn_assets_disconnect(void) {
  if (s_state != NULL) {
    pc_asset_receive_disconnect(&s_state->receiver);
  }
}

size_t pn_assets_inventory(pc_asset_inventory_entry_t* out, size_t capacity) {
  size_t n = 0;
  for (; s_state != NULL && n < s_state->store.count && n < capacity; n++) {
    out[n].name = s_state->store.held[n]->metadata.name;
    out[n].bytes = s_state->store.held[n]->metadata.bytes;
  }
  return n;
}

void pn_assets_publish(void) {
  (void)publish(); /* without the memory for it the render task keeps the table it has */
}

static bool publish(void) {
  snapshot_t* snapshot = heap_caps_calloc(1, sizeof *snapshot, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (snapshot == NULL) {
    return false;
  }
  snapshot->generation = ++s_published;
  for (size_t i = 0; s_state != NULL && i < s_state->store.count && i < PC_ASSET_MAX_HELD; i++) {
    pc_stored_asset_t* held = s_state->store.held[i];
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
  return true;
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
  if (s_current != NULL) {
    atomic_store(&s_acked, s_current->generation);
  }
}
