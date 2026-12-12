#include "pc_store.h"

#include <errno.h>
#include <stdbool.h>
#include <string.h>

#define PATH_MAX_BYTES 256U

static size_t io_write(const void* data, size_t size, FILE* file) {
  return fwrite(data, 1, size, file);
}

static const pc_store_io_t k_libc = {
    .open = fopen, .write = io_write, .flush = fflush, .close = fclose, .rename = rename, .remove = remove};

static const pc_store_io_t* io_of(const pc_store_t* store) {
  return store->io != NULL ? store->io : &k_libc;
}

static bool path_of(const pc_store_t* store, const char* name, char* out) {
  const size_t d = strlen(store->directory);
  const size_t n = strlen(name);
  if (d + 1U + n + 1U > PATH_MAX_BYTES) {
    return false;
  }
  memcpy(out, store->directory, d);
  out[d] = '/';
  memcpy(out + d + 1U, name, n + 1U);
  return true;
}

static void remove_stale(const pc_store_t* store) {
  char tmp[PATH_MAX_BYTES];
  if (path_of(store, "screen.tmp", tmp)) {
    (void)io_of(store)->remove(tmp);
  }
}

pc_store_result_t pc_store_load(const pc_store_t* store, uint8_t* buf, size_t capacity, size_t* length) {
  char path[PATH_MAX_BYTES];
  if (!path_of(store, "screen.cbor", path) || capacity < PC_STORE_MAX_BYTES) {
    return PC_STORE_INVALID;
  }
  remove_stale(store);
  const pc_store_io_t* io = io_of(store);
  errno = 0;
  FILE* file = io->open(path, "rb");
  if (file == NULL) {
    return errno == ENOENT ? PC_STORE_NONE : PC_STORE_INVALID;
  }
  const size_t got = fread(buf, 1, PC_STORE_MAX_BYTES, file);
  const bool more = got == PC_STORE_MAX_BYTES && fgetc(file) != EOF;
  const bool failed = ferror(file) != 0;
  (void)io->close(file);
  if (more || failed) {
    return PC_STORE_INVALID;
  }
  *length = got;
  return PC_STORE_OK;
}

pc_store_result_t pc_store_save(const pc_store_t* store, const uint8_t* data, size_t length) {
  char tmp[PATH_MAX_BYTES];
  char path[PATH_MAX_BYTES];
  if (!path_of(store, "screen.tmp", tmp) || !path_of(store, "screen.cbor", path) || length > PC_STORE_MAX_BYTES) {
    return PC_STORE_FAILED;
  }
  const pc_store_io_t* io = io_of(store);
  (void)io->remove(tmp);
  FILE* file = io->open(tmp, "wb");
  if (file == NULL) {
    return PC_STORE_FAILED;
  }
  const bool written = io->write(data, length, file) == length;
  const bool flushed = written && io->flush(file) == 0;
  const bool closed = io->close(file) == 0;
  if (!(flushed && closed) || io->rename(tmp, path) != 0) {
    (void)io->remove(tmp);
    return PC_STORE_FAILED;
  }
  return PC_STORE_OK;
}
