#include "storage.h"

#include "esp_littlefs.h"

#define LABEL "storage"

static bool mount(void) {
  const esp_vfs_littlefs_conf_t conf = {
      .base_path = STORAGE_BASE, .partition_label = LABEL, .format_if_mount_failed = false, .dont_mount = false};
  return esp_vfs_littlefs_register(&conf) == ESP_OK;
}

storage_info_t storage_mount(void) {
  storage_info_t info = {.state = PC_STORAGE_MOUNTED};
  if (!mount()) {
    info.state = PC_STORAGE_FORMATTED;
    if (esp_littlefs_format(LABEL) != ESP_OK || !mount()) {
      return (storage_info_t){.state = PC_STORAGE_FAILED};
    }
  }
  size_t total = 0;
  size_t used = 0;
  if (esp_littlefs_info(LABEL, &total, &used) != ESP_OK) {
    total = 0;
    used = 0;
  }
  info.total = total;
  info.used = used;
  return info;
}
