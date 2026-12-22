#include "pc_asset_store.h"

#include <dirent.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

bool pc_asset_name_valid(const char* name, size_t length) {
  if (name == NULL || length == 0U || length > PC_ASSET_NAME_MAX) {
    return false;
  }
  for (size_t i = 0; i < length; i++) {
    const unsigned char c = (unsigned char)name[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || (i > 0U && c == '-'))) {
      return false;
    }
  }
  return true;
}

bool pc_asset_size(uint32_t width, uint32_t height, uint32_t frames, uint32_t* bytes) {
  if (bytes == NULL || width == 0U || width > 4096U || height == 0U || height > 4096U || frames == 0U || frames > PC_ASSET_MAX_FRAMES) {
    return false;
  }
  const uint64_t product = (uint64_t)width * height * 3U * frames;
  if (product > PC_ASSET_MAX_BYTES) {
    return false;
  }
  *bytes = (uint32_t)product;
  return true;
}

static size_t libc_write(const void* data, size_t size, FILE* file) {
  return fwrite(data, 1, size, file);
}

/* Unlike a complete override, a partial fault injector may leave any operation NULL. */
static pc_store_io_t io_of(const pc_asset_store_t* store) {
  pc_store_io_t io = {.open = fopen, .write = libc_write, .flush = fflush, .close = fclose, .rename = rename, .remove = remove};
  const pc_store_io_t* custom = store->files.io;
  if (custom != NULL) {
    if (custom->open != NULL) {
      io.open = custom->open;
    }
    if (custom->write != NULL) {
      io.write = custom->write;
    }
    if (custom->flush != NULL) {
      io.flush = custom->flush;
    }
    if (custom->close != NULL) {
      io.close = custom->close;
    }
    if (custom->rename != NULL) {
      io.rename = custom->rename;
    }
    if (custom->remove != NULL) {
      io.remove = custom->remove;
    }
  }
  return io;
}

static bool path_of(const pc_asset_store_t* store, const char* relative, char out[PC_ASSET_PATH_BYTES]) {
  if (store->files.directory == NULL) {
    return false;
  }
  const int n = snprintf(out, PC_ASSET_PATH_BYTES, "%s/%s", store->files.directory, relative);
  return n > 0 && (size_t)n < PC_ASSET_PATH_BYTES;
}

static bool asset_path(const pc_asset_store_t* store, const char* name, char out[PC_ASSET_PATH_BYTES]) {
  char relative[sizeof "assets/" + PC_ASSET_NAME_MAX];
  const int n = snprintf(relative, sizeof relative, "assets/%s", name);
  return n > 0 && (size_t)n < sizeof relative && path_of(store, relative, out);
}

static bool metadata_valid(const pc_asset_metadata_t* m) {
  size_t n = 0;
  while (n < sizeof m->name && m->name[n] != '\0') {
    n++;
  }
  uint32_t bytes = 0;
  return pc_asset_name_valid(m->name, n) && pc_asset_size(m->width, m->height, m->frames, &bytes) && bytes == m->bytes;
}

pc_stored_asset_t* pc_asset_create(const pc_asset_store_t* store, const pc_asset_metadata_t* metadata) {
  if (!metadata_valid(metadata)) {
    return NULL;
  }
  void* (*allocate)(size_t) = store->allocator.allocate != NULL ? store->allocator.allocate : malloc;
  pc_stored_asset_t* a = allocate(sizeof *a + metadata->bytes);
  if (a != NULL) {
    a->metadata = *metadata;
    atomic_init(&a->references, 1U);
    a->release = store->allocator.release != NULL ? store->allocator.release : free;
  }
  return a;
}

void pc_asset_retain(pc_stored_asset_t* asset) {
  if (asset != NULL) {
    (void)atomic_fetch_add_explicit(&asset->references, 1U, memory_order_relaxed);
  }
}

void pc_asset_release(pc_stored_asset_t* asset) {
  if (asset != NULL && atomic_fetch_sub_explicit(&asset->references, 1U, memory_order_acq_rel) == 1U) {
    asset->release(asset);
  }
}

void pc_asset_store_clear(pc_asset_store_t* store) {
  for (size_t i = 0; i < store->count; i++) {
    pc_asset_release(store->held[i]);
    store->held[i] = NULL;
  }
  store->count = 0;
  store->bytes = 0;
}

pc_stored_asset_t* pc_asset_store_find(const pc_asset_store_t* store, const char* name) {
  for (size_t i = 0; i < store->count; i++) {
    if (strcmp(store->held[i]->metadata.name, name) == 0) {
      return store->held[i];
    }
  }
  return NULL;
}

bool pc_asset_store_remove(pc_asset_store_t* store, const char* name) {
  for (size_t i = 0; i < store->count; i++) {
    pc_stored_asset_t* a = store->held[i];
    if (strcmp(a->metadata.name, name) != 0) {
      continue;
    }
    char path[PC_ASSET_PATH_BYTES];
    const pc_store_io_t io = io_of(store);
    if (!asset_path(store, name, path) || (io.remove(path) != 0 && errno != ENOENT)) {
      return false;
    }
    store->bytes -= a->metadata.bytes;
    store->count--;
    for (size_t j = i; j < store->count; j++) {
      store->held[j] = store->held[j + 1U];
    }
    store->held[store->count] = NULL;
    pc_asset_release(a);
    return true;
  }
  return false;
}

bool pc_asset_store_publish(pc_asset_store_t* store, pc_stored_asset_t* asset) {
  if (asset == NULL || !metadata_valid(&asset->metadata) || store->count >= PC_ASSET_MAX_HELD ||
      asset->metadata.bytes > PC_ASSET_BUDGET_BYTES - store->bytes || pc_asset_store_find(store, asset->metadata.name) != NULL) {
    return false;
  }
  size_t at = 0;
  while (at < store->count && strcmp(store->held[at]->metadata.name, asset->metadata.name) < 0) {
    at++;
  }
  for (size_t j = store->count; j > at; j--) {
    store->held[j] = store->held[j - 1U];
  }
  store->held[at] = asset;
  store->count++;
  store->bytes += asset->metadata.bytes;
  return true;
}

/* Fixed format: magic PNA1, then three little-endian uint32 values. Never native struct padding. */
static void header_encode(const pc_asset_metadata_t* m, uint8_t out[PC_ASSET_HEADER_BYTES]) {
  out[0] = 'P';
  out[1] = 'N';
  out[2] = 'A';
  out[3] = '1';
  const uint32_t values[] = {m->width, m->height, m->frames};
  for (size_t i = 0; i < 3U; i++) {
    for (size_t b = 0; b < 4U; b++) {
      out[4U + i * 4U + b] = (uint8_t)(values[i] >> (b * 8U));
    }
  }
}

static bool header_decode(const uint8_t in[PC_ASSET_HEADER_BYTES], pc_asset_metadata_t* m) {
  if (memcmp(in, "PNA1", 4) != 0) {
    return false;
  }
  uint32_t* const values[] = {&m->width, &m->height, &m->frames};
  for (size_t i = 0; i < 3U; i++) {
    *values[i] = 0;
    for (size_t b = 0; b < 4U; b++) {
      *values[i] |= (uint32_t)in[4U + i * 4U + b] << (b * 8U);
    }
  }
  return pc_asset_size(m->width, m->height, m->frames, &m->bytes);
}

void pc_asset_write_abort(pc_asset_writer_t* writer) {
  if (writer->store != NULL) {
    const pc_store_io_t io = io_of(writer->store);
    if (writer->file != NULL) {
      (void)io.close(writer->file);
    }
    if (writer->temporary[0] != '\0') {
      (void)io.remove(writer->temporary);
    }
  }
  memset(writer, 0, sizeof *writer);
}

bool pc_asset_write_begin(pc_asset_writer_t* writer, const pc_asset_store_t* store, const pc_asset_metadata_t* metadata) {
  pc_asset_write_abort(writer);
  if (!metadata_valid(metadata)) {
    return false;
  }
  char directory[PC_ASSET_PATH_BYTES];
  if (!path_of(store, "assets", directory) || (mkdir(directory, 0700) != 0 && errno != EEXIST)) {
    return false;
  }
  writer->store = store;
  if (!path_of(store, "asset.tmp", writer->temporary) || !asset_path(store, metadata->name, writer->destination)) {
    pc_asset_write_abort(writer);
    return false;
  }
  const pc_store_io_t io = io_of(store);
  (void)io.remove(writer->temporary);
  writer->file = io.open(writer->temporary, "wb");
  if (writer->file == NULL) {
    pc_asset_write_abort(writer);
    return false;
  }
  uint8_t header[PC_ASSET_HEADER_BYTES];
  header_encode(metadata, header);
  if (io.write(header, sizeof header, writer->file) != sizeof header) {
    pc_asset_write_abort(writer);
    return false;
  }
  writer->expected = metadata->bytes;
  return true;
}

bool pc_asset_write_chunk(pc_asset_writer_t* writer, const uint8_t* data, size_t length) {
  if (writer->file == NULL) {
    return false;
  }
  const pc_store_io_t io = io_of(writer->store);
  if (data == NULL || length == 0U || length > PC_ASSET_CHUNK_BYTES || length > writer->expected - writer->written ||
      io.write(data, length, writer->file) != length) {
    pc_asset_write_abort(writer);
    return false;
  }
  writer->written += (uint32_t)length;
  return true;
}

bool pc_asset_write_commit(pc_asset_writer_t* writer) {
  if (writer->file == NULL) {
    return false;
  }
  const pc_store_io_t io = io_of(writer->store);
  const bool flushed = writer->written == writer->expected && io.flush(writer->file) == 0;
  const bool closed = io.close(writer->file) == 0;
  writer->file = NULL;
  if (!flushed || !closed || io.rename(writer->temporary, writer->destination) != 0) {
    pc_asset_write_abort(writer);
    return false;
  }
  memset(writer, 0, sizeof *writer);
  return true;
}

/* Validates header and exact length without allocating frame memory. */
static bool inspect(const pc_asset_store_t* store, const char* path, pc_asset_metadata_t* metadata) {
  const pc_store_io_t io = io_of(store);
  FILE* f = io.open(path, "rb");
  if (f == NULL) {
    return false;
  }
  uint8_t header[PC_ASSET_HEADER_BYTES];
  const bool valid = fread(header, 1, sizeof header, f) == sizeof header && header_decode(header, metadata) && fseek(f, 0, SEEK_END) == 0 &&
                     ftell(f) == (long)(PC_ASSET_HEADER_BYTES + metadata->bytes) && ferror(f) == 0;
  const bool closed = io.close(f) == 0;
  return valid && closed;
}

static void remove_entry(const pc_asset_store_t* store, const char* path, pc_asset_boot_t* boot) {
  const pc_store_io_t io = io_of(store);
  if (io.remove(path) == 0) {
    boot->removed++;
  } else if (errno != ENOENT) {
    boot->failed = true;
  }
}

pc_asset_boot_t pc_asset_store_boot(pc_asset_store_t* store) {
  pc_asset_boot_t boot = {0};
  char path[PC_ASSET_PATH_BYTES];
  if (!path_of(store, "asset.tmp", path)) {
    boot.failed = true;
    return boot;
  }
  remove_entry(store, path, &boot);
  char directory[PC_ASSET_PATH_BYTES];
  if (!path_of(store, "assets", directory)) {
    boot.failed = true;
    return boot;
  }
  /* Rescan for the next bytewise name: constant stack, no directory-size allocation. Boot only.
   * Files refused by budget do not consume a table slot; later smaller files may still fit. */
  char previous[PC_ASSET_NAME_MAX + 1U] = "";
  for (;;) {
    DIR* dir = opendir(directory);
    if (dir == NULL) {
      boot.failed = errno != ENOENT;
      return boot;
    }
    pc_asset_metadata_t m = {0};
    struct dirent* entry = NULL;
    errno = 0;
    while ((entry = readdir(dir)) != NULL) {
      if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) {
        continue;
      }
      const int n = snprintf(path, sizeof path, "%s/%s", directory, entry->d_name);
      if (n <= 0 || (size_t)n >= sizeof path) {
        boot.failed = true;
        continue;
      }
      if (!pc_asset_name_valid(entry->d_name, strlen(entry->d_name))) {
        remove_entry(store, path, &boot);
      } else if (strcmp(entry->d_name, previous) > 0 && (m.name[0] == '\0' || strcmp(entry->d_name, m.name) < 0)) {
        memcpy(m.name, entry->d_name, strlen(entry->d_name) + 1U);
      }
      errno = 0;
    }
    if (errno != 0) {
      boot.failed = true;
    }
    if (closedir(dir) != 0) {
      boot.failed = true;
    }
    if (m.name[0] == '\0') {
      break;
    }
    memcpy(previous, m.name, sizeof previous);
    if (!asset_path(store, m.name, path)) {
      boot.failed = true;
      continue;
    }
    if (!inspect(store, path, &m) || store->count >= PC_ASSET_MAX_HELD || m.bytes > PC_ASSET_BUDGET_BYTES - store->bytes) {
      remove_entry(store, path, &boot);
      continue;
    }
    pc_stored_asset_t* asset = pc_asset_create(store, &m);
    const pc_store_io_t io = io_of(store);
    FILE* f = asset == NULL ? NULL : io.open(path, "rb");
    bool loaded =
        f != NULL && fseek(f, PC_ASSET_HEADER_BYTES, SEEK_SET) == 0 && fread(asset->pixels, 1, m.bytes, f) == m.bytes && ferror(f) == 0;
    if (f != NULL && io.close(f) != 0) {
      loaded = false;
    }
    if (!loaded || !pc_asset_store_publish(store, asset)) {
      pc_asset_release(asset);
      remove_entry(store, path, &boot);
    }
  }
  return boot;
}
