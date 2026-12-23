#include "pc_asset_lines.h"

#include <inttypes.h>
#include <stdio.h>
#include <string.h>

static int checked(char* out, size_t capacity, int length) {
  if (length < 0 || (size_t)length >= capacity) {
    if (out != NULL && capacity > 0U) {
      out[0] = '\0';
    }
    return -1;
  }
  return length;
}

int pc_format_assets_boot(char* out, size_t capacity, bool mounted, size_t count, uint32_t bytes, size_t removed) {
  if (out == NULL || capacity == 0U) {
    return -1;
  }
  if (count > PC_ASSET_MAX_HELD || bytes > PC_ASSET_BUDGET_BYTES) {
    return checked(out, capacity, -1);
  }
  const int n = mounted
                    ? snprintf(out, capacity, "panelator assets source=boot count=%zu bytes=%" PRIu32 " removed=%zu", count, bytes, removed)
                    : snprintf(out, capacity, "panelator assets source=boot state=off");
  return checked(out, capacity, n);
}

int pc_format_asset_result(char* out, size_t capacity, const pc_asset_event_t* event) {
  if (out == NULL || capacity == 0U) {
    return -1;
  }
  size_t n = 0;
  if (event != NULL) {
    while (n < sizeof event->name && event->name[n] != '\0') {
      n++;
    }
  }
  if (event == NULL || !event->has_result || !pc_asset_name_valid(event->name, n) || event->bytes == 0U ||
      event->bytes > PC_ASSET_MAX_BYTES || (int)event->result < 0 || event->result > PC_ASSET_FAILED) {
    return checked(out, capacity, -1);
  }
  return checked(out, capacity,
                 snprintf(out, capacity, "panelator asset name=%s result=%s bytes=%" PRIu32, event->name,
                          pc_asset_result_name(event->result), event->bytes));
}

int pc_format_asset_drop(char* out, size_t capacity, size_t names, size_t removed) {
  if (out == NULL || capacity == 0U) {
    return -1;
  }
  if (names == 0U || names > PC_ASSET_MAX_HELD || removed > names) {
    return checked(out, capacity, -1);
  }
  return checked(out, capacity, snprintf(out, capacity, "panelator asset-drop names=%zu removed=%zu", names, removed));
}

int pc_format_asset_refused(char* out, size_t capacity, pc_backend_type_t type, pc_msg_kind_t kind) {
  if (out == NULL || capacity == 0U) {
    return -1;
  }
  if (type < PC_BACKEND_ASSET_BEGIN || type > PC_BACKEND_ASSET_DROP || kind <= PC_MSG_OK || kind > PC_MSG_LIMIT) {
    return checked(out, capacity, -1);
  }
  return checked(
      out, capacity,
      snprintf(out, capacity, "panelator message type=%s state=refused reason=%s", pc_backend_type_name(type), pc_msg_kind_name(kind)));
}
