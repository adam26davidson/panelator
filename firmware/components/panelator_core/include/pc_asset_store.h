/* Portable image asset limits and metadata (spec 376). No ESP-IDF dependency. */
#ifndef PANELATOR_PC_ASSET_STORE_H
#define PANELATOR_PC_ASSET_STORE_H

#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_store.h"

#ifdef __cplusplus
extern "C" {
#endif

#define PC_ASSET_MAX_BYTES 3000000U
#define PC_ASSET_BUDGET_BYTES 3500000U
#define PC_ASSET_MAX_FRAMES 512U
#define PC_ASSET_MAX_HELD 64U
#define PC_ASSET_CHUNK_BYTES 16384U
#define PC_ASSET_NAME_MAX 64U

typedef struct {
  char name[PC_ASSET_NAME_MAX + 1U];
  uint32_t width;
  uint32_t height;
  uint32_t frames;
  uint32_t bytes; /* raw RGB888 frames, excluding the file header */
} pc_asset_metadata_t;

typedef struct {
  void* (*allocate)(size_t bytes);
  void (*release)(void* memory);
  /* Optional. Called when allocate has failed for a begin: waits, with a bound, until memory that a removed asset
   * still holds through a reader's reference has been given back. True when it has, so one more attempt is worth
   * making (spec 376 AC-6). */
  bool (*reclaim)(void);
} pc_asset_allocator_t;

/* Immutable after publication. A table or render snapshot owns one reference. */
typedef struct {
  pc_asset_metadata_t metadata;
  atomic_uint references;
  void (*release)(void* memory);
  uint8_t pixels[];
} pc_stored_asset_t;

typedef struct {
  pc_store_t files;
  pc_asset_allocator_t allocator;             /* NULL functions select malloc/free */
  pc_stored_asset_t* held[PC_ASSET_MAX_HELD]; /* bytewise name order; single writer */
  size_t count;
  uint32_t bytes;
} pc_asset_store_t;

#define PC_ASSET_PATH_BYTES 256U
#define PC_ASSET_HEADER_BYTES 16U

typedef struct {
  const pc_asset_store_t* store;
  FILE* file;
  char temporary[PC_ASSET_PATH_BYTES];
  char destination[PC_ASSET_PATH_BYTES];
  uint32_t expected;
  uint32_t written;
} pc_asset_writer_t;

typedef struct {
  size_t removed;
  bool failed; /* directory or cleanup failure; retained assets remain usable */
} pc_asset_boot_t;

pc_stored_asset_t* pc_asset_create(const pc_asset_store_t* store, const pc_asset_metadata_t* metadata);
void pc_asset_retain(pc_stored_asset_t* asset);
void pc_asset_release(pc_stored_asset_t* asset);
/* Loads before scenes are created, removing stale/invalid/excess files. Store must initially be empty. */
pc_asset_boot_t pc_asset_store_boot(pc_asset_store_t* store);
void pc_asset_store_clear(pc_asset_store_t* store); /* releases memory, leaves flash alone */
pc_stored_asset_t* pc_asset_store_find(const pc_asset_store_t* store, const char* name);
/* Unlinks flash and releases the table's reference. Returns true only when a held asset was removed. */
bool pc_asset_store_remove(pc_asset_store_t* store, const char* name);
/* Takes ownership on success. Caller has committed its file and removed any same-name entry. */
bool pc_asset_store_publish(pc_asset_store_t* store, pc_stored_asset_t* asset);

/* One temporary file outside assets/. All file operations use the screen store's injectable callbacks. */
bool pc_asset_write_begin(pc_asset_writer_t* writer, const pc_asset_store_t* store, const pc_asset_metadata_t* metadata);
bool pc_asset_write_chunk(pc_asset_writer_t* writer, const uint8_t* data, size_t length);
bool pc_asset_write_commit(pc_asset_writer_t* writer);
void pc_asset_write_abort(pc_asset_writer_t* writer);

/* A borrowed name need not be terminated. No slash, dot, uppercase or embedded NUL is accepted. */
bool pc_asset_name_valid(const char* name, size_t length);

/* Checked RGB888 product; writes *bytes only on success. */
bool pc_asset_size(uint32_t width, uint32_t height, uint32_t frames, uint32_t* bytes);

#ifdef __cplusplus
}
#endif

#endif
