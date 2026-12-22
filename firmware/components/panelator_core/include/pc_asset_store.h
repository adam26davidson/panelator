/* Portable image asset limits and metadata (spec 376). No ESP-IDF dependency. */
#ifndef PANELATOR_PC_ASSET_STORE_H
#define PANELATOR_PC_ASSET_STORE_H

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

/* A borrowed name need not be terminated. No slash, dot, uppercase or embedded NUL is accepted. */
bool pc_asset_name_valid(const char* name, size_t length);

/* Checked RGB888 product; writes *bytes only on success. */
bool pc_asset_size(uint32_t width, uint32_t height, uint32_t frames, uint32_t* bytes);

#ifdef __cplusplus
}
#endif

#endif
