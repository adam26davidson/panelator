#include "pc_screen_lines.h"

#include <inttypes.h>
#include <stdio.h>

#include "pc_config_depth.h"

static int finish(char* buf, size_t size, int written) {
  if (written < 0 || (size_t)written >= size) {
    if (size > 0U) {
      buf[0] = '\0';
    }
    return -1;
  }
  return written;
}

int pc_format_storage(char* buf, size_t size, pc_storage_state_t state, uint64_t total, uint64_t used) {
  if (state == PC_STORAGE_FAILED) {
    return finish(buf, size, snprintf(buf, size, "panelator storage state=failed"));
  }
  return finish(buf, size,
                snprintf(buf, size, "panelator storage state=%s total=%" PRIu64 " used=%" PRIu64,
                         state == PC_STORAGE_FORMATTED ? "formatted" : "mounted", total, used));
}

int pc_format_widget(char* buf, size_t size, const char* ns, const char* name, const char* version, const char* module) {
  return finish(buf, size, snprintf(buf, size, "panelator widget namespace=%s name=%s version=%s module=%s", ns, name, version, module));
}

int pc_format_hello(char* buf, size_t size, uint32_t bytes, const char* version, uint32_t width, uint32_t height) {
  return finish(
      buf, size,
      snprintf(buf, size, "panelator hello bytes=%" PRIu32 " version=%s w=%" PRIu32 " h=%" PRIu32, bytes, version, width, height));
}

int pc_format_config_depth(char* buf, size_t size, const char* scene, uint32_t index) {
  return finish(
      buf, size,
      snprintf(buf, size, "panelator config scene=%s i=%" PRIu32 " error=config-depth max=%u", scene, index, PC_CONFIG_MAX_DEPTH));
}

int pc_format_screen(char* buf, size_t size, const pc_screen_line_t* line) {
  const char* source = line->boot ? "boot" : "push";
  switch (line->state) {
    case PC_SCREEN_APPLIED:
      return finish(
          buf, size,
          snprintf(buf, size, "panelator screen source=%s state=applied placements=%" PRIu32 " bytes=%" PRIu32 " sha256=%s stored=%d",
                   source, line->placements, line->bytes, line->sha256, line->stored != 0 ? 1 : 0));
    case PC_SCREEN_UNCHANGED:
      if (line->stored < 0) {
        return finish(buf, size, snprintf(buf, size, "panelator screen source=%s state=unchanged sha256=%s", source, line->sha256));
      }
      return finish(buf, size,
                    snprintf(buf, size, "panelator screen source=%s state=unchanged sha256=%s stored=%d", source, line->sha256,
                             line->stored != 0 ? 1 : 0));
    case PC_SCREEN_NONE:
      return finish(buf, size, snprintf(buf, size, "panelator screen source=%s state=none", source));
    case PC_SCREEN_REFUSED:
      return finish(buf, size, snprintf(buf, size, "panelator screen source=%s state=refused reason=%s", source, line->reason));
    case PC_SCREEN_FAILED:
      return finish(buf, size, snprintf(buf, size, "panelator screen source=%s state=failed reason=%s", source, line->reason));
    default:
      return finish(buf, size, -1);
  }
}
