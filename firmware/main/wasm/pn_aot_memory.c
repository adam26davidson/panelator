/* Where AOT code lives on the ESP32-S3: PSRAM, written through the data bus and executed through the instruction bus.
 * These functions replace four of WAMR 2.4.6's ESP-IDF port at link time (-Wl,--wrap, main/CMakeLists.txt), because
 * on this chip with ESP-IDF 5 the port's own do not work (the first `aot` run on the board panicked with "Cache
 * error"):
 *   - it takes the instruction-bus address to be IROM_LOW - IROM_HIGH from the data-bus one. The two buses share the
 *     MMU's entries, so the distance is IROM_LOW - DROM_LOW;
 *   - its cache flush disables the instruction cache, which both cores share, while the other core runs from flash.
 * Called by WAMR's loader on the render task only, so the list needs no lock. */
#include "sdkconfig.h"

#if CONFIG_PANELATOR_WASM_MODE_AOT

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "esp_cache.h"
#include "esp_err.h"
#include "esp_heap_caps.h"
#include "soc/soc.h"

/* WAMR's MMAP_PROT_EXEC and its ESP-IDF os_file_handle (int). Its headers are included by components/wasm only. */
#define PROT_EXEC_BIT 4
/* The data cache line (sdkconfig: CONFIG_ESP32S3_DATA_CACHE_LINE_64B), which a cache operation's address and size
 * must be multiples of. */
#define LINE 64U
#define IBUS_FROM_DBUS ((uintptr_t)(SOC_IROM_LOW - SOC_DROM_LOW))

/* Before each block of code, one line long. */
typedef struct code_block {
  struct code_block* next;
  size_t bytes; /* of the code, a multiple of LINE */
} code_block_t;
_Static_assert(sizeof(code_block_t) <= LINE, "the header fits its line");

static code_block_t* s_blocks;

void* __real_os_mmap(void* hint, size_t size, int prot, int flags, int file);
void __real_os_munmap(void* addr, size_t size);
void* __wrap_os_mmap(void* hint, size_t size, int prot, int flags, int file);
void __wrap_os_munmap(void* addr, size_t size);
void* __wrap_os_get_dbus_mirror(void* ibus);
void __wrap_os_dcache_flush(void);

static int on_ibus(const void* addr) {
  return (uintptr_t)addr >= SOC_IROM_LOW && (uintptr_t)addr < SOC_IROM_HIGH;
}

void* __wrap_os_mmap(void* hint, size_t size, int prot, int flags, int file) {
  if ((prot & PROT_EXEC_BIT) == 0) {
    return __real_os_mmap(hint, size, prot, flags, file);
  }
  if (size > SIZE_MAX - 2U * LINE) {
    return NULL;
  }
  const size_t bytes = (size + LINE - 1U) & ~(size_t)(LINE - 1U);
  uint8_t* base = heap_caps_aligned_alloc(LINE, LINE + bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (base == NULL) {
    return NULL;
  }
  memset(base, 0, LINE + bytes);
  code_block_t* block = (code_block_t*)base;
  block->bytes = bytes;
  block->next = s_blocks;
  s_blocks = block;
  return (void*)((uintptr_t)(base + LINE) + IBUS_FROM_DBUS);
}

void* __wrap_os_get_dbus_mirror(void* ibus) {
  return on_ibus(ibus) ? (void*)((uintptr_t)ibus - IBUS_FROM_DBUS) : ibus;
}

void __wrap_os_munmap(void* addr, size_t size) {
  if (!on_ibus(addr)) {
    __real_os_munmap(addr, size);
    return;
  }
  uint8_t* base = (uint8_t*)__wrap_os_get_dbus_mirror(addr) - LINE;
  for (code_block_t** link = &s_blocks; *link != NULL; link = &(*link)->next) {
    if (*link == (code_block_t*)base) {
      *link = (*link)->next;
      heap_caps_free(base);
      return;
    }
  }
}

/* Writes every block of code back to PSRAM and drops what the instruction cache holds of it. */
void __wrap_os_dcache_flush(void) {
  for (code_block_t* block = s_blocks; block != NULL; block = block->next) {
    uint8_t* data = (uint8_t*)block + LINE;
    ESP_ERROR_CHECK(esp_cache_msync(data, block->bytes, ESP_CACHE_MSYNC_FLAG_DIR_C2M));
    ESP_ERROR_CHECK(esp_cache_msync((void*)((uintptr_t)data + IBUS_FROM_DBUS), block->bytes,
                                    ESP_CACHE_MSYNC_FLAG_DIR_M2C | ESP_CACHE_MSYNC_FLAG_TYPE_INST));
  }
}

#endif
