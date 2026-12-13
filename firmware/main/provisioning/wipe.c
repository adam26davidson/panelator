#include "wipe.h"

#include <dirent.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "console.h"
#include "esp_log.h"
#include "nvs.h"
#include "panelator_core.h"
#include "storage.h"

#define PATH_MAX_BYTES 200U
#define DEPTH_MAX 4U

static const char* const TAG = "panelator";
static pc_storage_state_t s_storage = PC_STORAGE_FAILED;
static atomic_bool s_running;
/* The reset line, off the caller's stack: the button task's stack (4096) cannot hold it beside the storage walk and
 * NVS, and a larger stack costs the portal internal RAM. s_running admits one wipe, so one buffer serves. */
static char s_line[PC_LINE_MAX];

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

/* Removes what is under dir (not dir itself). False when anything could not be removed. */
static bool remove_under(const char* dir, unsigned depth) {
  DIR* handle = opendir(dir);
  if (handle == NULL) {
    return false;
  }
  bool all = depth < DEPTH_MAX;
  const struct dirent* entry = NULL;
  while ((entry = readdir(handle)) != NULL) {
    char path[PATH_MAX_BYTES];
    if (snprintf(path, sizeof path, "%s/%s", dir, entry->d_name) >= (int)sizeof path) {
      all = false;
      continue;
    }
    if (entry->d_type == DT_DIR) {
      all = depth < DEPTH_MAX && remove_under(path, depth + 1U) && rmdir(path) == 0 && all;
    } else {
      all = unlink(path) == 0 && all;
    }
  }
  return closedir(handle) == 0 && all;
}

bool wipe_all(pc_reset_source_t source) {
  if (atomic_exchange(&s_running, true)) {
    return false;
  }
  const bool identity_ok = erase_namespace("identity");
  const bool net_ok = erase_namespace("net");
  const bool time_ok = erase_namespace("time"); /* the stored timezone rule (spec 247 AC-8) */
  pc_reset_storage_t storage = PC_RESET_STORAGE_NONE;
  if (s_storage != PC_STORAGE_FAILED) {
    storage = remove_under(STORAGE_BASE, 0U) ? PC_RESET_STORAGE_OK : PC_RESET_STORAGE_FAILED;
  }
  if (pc_format_reset(s_line, sizeof s_line, source, identity_ok && net_ok && time_ok, storage) > 0) {
    console_line(s_line);
  }
  return true;
}
