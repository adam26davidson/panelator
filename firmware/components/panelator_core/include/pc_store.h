/* The screen store (spec 224 AC-2): one screen as one file, `screen.cbor`, under a base directory, through the C
 * library's file functions (the device maps them to LittleFS, the host tests to a temporary directory). Portable. */
#ifndef PANELATOR_PC_STORE_H
#define PANELATOR_PC_STORE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_STORE_MAX_BYTES 65536U

/* The file functions the store uses; a test replaces them to fail one. NULL members are the C library's. */
typedef struct {
  FILE* (*open)(const char* path, const char* mode);
  size_t (*write)(const void* data, size_t size, FILE* file);
  int (*flush)(FILE* file);
  int (*close)(FILE* file);
  int (*rename)(const char* from, const char* to);
  int (*remove)(const char* path);
} pc_store_io_t;

typedef struct {
  const char* directory;
  const pc_store_io_t* io; /* NULL: the C library's */
} pc_store_t;

typedef enum {
  PC_STORE_OK = 0,
  PC_STORE_NONE,    /* load: there is no stored screen */
  PC_STORE_INVALID, /* load: the file is longer than PC_STORE_MAX_BYTES or unreadable; it is left */
  PC_STORE_FAILED,  /* save: a step failed; screen.cbor holds what it held */
} pc_store_result_t;

/* The bytes of screen.cbor into buf (capacity at least PC_STORE_MAX_BYTES), their count in *length. A leftover
 * screen.tmp is removed first. */
pc_store_result_t pc_store_load(const pc_store_t* store, uint8_t* buf, size_t capacity, size_t* length);

/* Writes screen.tmp, flushes and closes it, and renames it over screen.cbor. */
pc_store_result_t pc_store_save(const pc_store_t* store, const uint8_t* data, size_t length);

#ifdef __cplusplus
}
#endif

#endif
