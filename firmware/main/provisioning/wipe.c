#include "wipe.h"

#include <dirent.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "console.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs.h"
#include "panelator_core.h"
#include "storage.h"

#define PATH_MAX_BYTES 200U
#define DEPTH_MAX 4U

static const char* const TAG = "panelator";
static pc_storage_state_t s_storage = PC_STORAGE_FAILED;
static atomic_bool s_running;

void wipe_set_storage(pc_storage_state_t state) {
  s_storage = state;
}

static bool erase_namespace(const char* name) {
  nvs_handle_t handle = 0;
  esp_err_t err = nvs_open(name, NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open %s: %s", name, esp_err_to_name(err));
    return false;
  }
  err = nvs_erase_all(handle);
  if (err == ESP_OK) {
    err = nvs_commit(handle);
  }
  nvs_close(handle);
  return err == ESP_OK;
}

/* Removes what is under the directory that path holds, path being PATH_MAX_BYTES long and the directory's name len
   bytes of it (not the directory itself). A level appends an entry's name to the one buffer and cuts it back, so
   the walk holds one path whatever the depth (spec 438 AC-2). False when anything could not be removed. */
static bool remove_under(char* path, size_t len, unsigned depth) {
  DIR* handle = opendir(path);
  if (handle == NULL) {
    return false;
  }
  bool all = depth < DEPTH_MAX;
  const struct dirent* entry = NULL;
  while ((entry = readdir(handle)) != NULL) {
    const size_t name = strlen(entry->d_name);
    if (len + 1U + name >= PATH_MAX_BYTES) {
      all = false;
      continue;
    }
    path[len] = '/';
    memcpy(&path[len + 1U], entry->d_name, name + 1U);
    const size_t child = len + 1U + name;
    if (entry->d_type == DT_DIR) {
      all = depth < DEPTH_MAX && remove_under(path, child, depth + 1U) && rmdir(path) == 0 && all;
    } else {
      all = unlink(path) == 0 && all;
    }
    path[len] = '\0';
  }
  return closedir(handle) == 0 && all;
}

static bool remove_storage(void) {
  char path[PATH_MAX_BYTES];
  const size_t base = strlen(STORAGE_BASE);
  if (base >= sizeof path) {
    return false;
  }
  memcpy(path, STORAGE_BASE, base + 1U);
  return remove_under(path, base, 0U);
}

bool wipe_all(pc_reset_source_t source) {
  if (atomic_exchange(&s_running, true)) {
    return false;
  }
  const bool identity_ok = erase_namespace("identity");
  const bool net_ok = erase_namespace("net");
  const bool time_ok = erase_namespace("time");
  pc_reset_storage_t storage = PC_RESET_STORAGE_NONE;
  if (s_storage != PC_STORAGE_FAILED) {
    storage = remove_storage() ? PC_RESET_STORAGE_OK : PC_RESET_STORAGE_FAILED;
  }
  /* What is left of this task's stack, for the reset line (spec 438 AC-3). */
  const uint32_t stack_min = (uint32_t)uxTaskGetStackHighWaterMark(NULL);
  char line[PC_RESET_LINE_MAX];
  if (pc_format_reset(line, sizeof line, source, identity_ok && net_ok && time_ok, storage, stack_min) > 0) {
    console_line(line);
  }
  return true;
}
