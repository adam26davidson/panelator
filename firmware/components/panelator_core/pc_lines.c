#include "pc_lines.h"

#include <inttypes.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

static int finish(char* buf, size_t size, int written) {
  if (written < 0 || (size_t)written >= size) {
    if (size > 0U) {
      buf[0] = '\0';
    }
    return -1;
  }
  return written;
}

int pc_format_runtime(char* buf, size_t size, const pc_runtime_line_t* line) {
  return finish(buf, size,
                snprintf(buf, size, "panelator runtime wamr=%s mode=%s mem=%s budget_us=%" PRIu32 " placements=%" PRIu32, line->wamr,
                         line->mode, line->mem, line->budget_us, line->placements));
}

int pc_format_runtime_error(char* buf, size_t size, const char* token) {
  return finish(buf, size, snprintf(buf, size, "panelator runtime error=%s", token));
}

int pc_format_import(char* buf, size_t size, const char* scene, uint32_t index, const char* function) {
  return finish(buf, size,
                snprintf(buf, size, "panelator import scene=%s i=%" PRIu32 " function=%s states=0.1 since=0.2", scene, index, function));
}

int pc_format_placement(char* buf, size_t size, const pc_placement_line_t* line) {
  const char* state = strcmp(line->detail, "ok") == 0 ? "running" : "error";
  const int n = snprintf(buf, size,
                         "panelator placement scene=%s i=%" PRIu32 " module=%s x=%" PRId32 " y=%" PRId32 " w=%" PRIu32 " h=%" PRIu32
                         " z=%" PRId32 " opacity=%" PRIu32 " hz=%" PRIu32 " state=%s detail=%s",
                         line->scene, line->i, line->module, line->x, line->y, line->w, line->h, line->z, line->opacity, line->hz, state,
                         line->detail);
  if (line->tick < 0 || finish(buf, size, n) < 0) {
    return finish(buf, size, n);
  }
  const int more = snprintf(buf + n, size - (size_t)n, " tick=%" PRId64, line->tick);
  return finish(buf, size, more < 0 ? -1 : n + more);
}

int pc_format_frame(char* buf, size_t size, const char* scene, uint64_t tick, const char* sha256) {
  return finish(buf, size, snprintf(buf, size, "panelator frame scene=%s tick=%" PRIu64 " sha256=%s", scene, tick, sha256));
}

int pc_format_conformance(char* buf, size_t size, const pc_conformance_line_t* line) {
  return finish(buf, size,
                snprintf(buf, size, "panelator conformance scenes=%" PRIu32 " frames=%" PRIu32 " errors=%" PRIu32 " ms=%" PRIu32,
                         line->scenes, line->frames, line->errors, line->ms));
}

int pc_format_budget(char* buf, size_t size, uint32_t budget_us, uint32_t ended_us, const char* result) {
  return finish(buf, size,
                snprintf(buf, size, "panelator budget budget_us=%" PRIu32 " ended_us=%" PRIu32 " result=%s", budget_us, ended_us, result));
}

int pc_format_calls(char* buf, size_t size, const pc_calls_line_t* line) {
  return finish(
      buf, size,
      snprintf(buf, size,
               "panelator calls i=%" PRIu32 " module=%s hz=%" PRIu32 " calls=%" PRIu32 " us_avg=%" PRIu32 " us_max=%" PRIu32
               " overruns=%" PRIu32 " copy_us=%" PRIu32 " draw_us=%" PRIu32 " text_us=%" PRIu32 " image_us=%" PRIu32 " compose_us=%" PRIu32,
               line->i, line->module, line->hz, line->calls, line->us_avg, line->us_max, line->overruns, line->copy_us, line->draw_us,
               line->text_us, line->image_us, line->compose_us));
}

int pc_format_profile(char* buf, size_t size, const pc_profile_line_t* line) {
  return finish(buf, size,
                snprintf(buf, size,
                         "panelator profile frames=%" PRIu32 " widgets_us_avg=%" PRIu32 " compose_us_avg=%" PRIu32 " wait_us_avg=%" PRIu32
                         " wait_us_max=%" PRIu32 " convert_us_avg=%" PRIu32 " convert_us_max=%" PRIu32 " rest_us_avg=%" PRIu32,
                         line->frames, line->widgets_us_avg, line->compose_us_avg, line->wait_us_avg, line->wait_us_max,
                         line->convert_us_avg, line->convert_us_max, line->rest_us_avg));
}

int pc_format_module(char* buf, size_t size, const char* name, const char* sha256) {
  return finish(buf, size, snprintf(buf, size, "panelator module name=%s sha256=%s", name, sha256));
}

int pc_format_frame_dump(char* buf, size_t size, const pc_frame_dump_line_t* line) {
  return finish(buf, size,
                snprintf(buf, size,
                         "panelator frame-dump id=%" PRIu32 " width=%" PRIu32 " height=%" PRIu32 " unix_ms=%" PRId64 " offset_s=%" PRId32
                         " setup=%s sha256=%s parts=%" PRIu32,
                         line->id, line->width, line->height, line->unix_ms, line->offset_s, line->setup, line->sha256, line->parts));
}

uint32_t pc_frame_dump_parts(size_t len) {
  return (uint32_t)((len + PC_FRAME_DUMP_PART_BYTES - 1U) / PC_FRAME_DUMP_PART_BYTES);
}

int pc_format_frame_dump_part(char* buf, size_t size, uint32_t id, uint32_t part, const uint8_t* data, size_t len) {
  static const char k_alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  if (len > PC_FRAME_DUMP_PART_BYTES || (len > 0U && data == NULL)) {
    return finish(buf, size, -1);
  }
  const int head = snprintf(buf, size, "panelator frame-dump id=%" PRIu32 " part=%" PRIu32 " data=", id, part);
  if (head < 0 || (size_t)head + (len + 2U) / 3U * 4U >= size) {
    return finish(buf, size, -1);
  }
  char* out = buf + head;
  for (size_t i = 0; i < len; i += 3U) {
    const uint32_t b0 = data[i];
    const uint32_t b1 = i + 1U < len ? data[i + 1U] : 0U;
    const uint32_t b2 = i + 2U < len ? data[i + 2U] : 0U;
    const uint32_t triple = (b0 << 16) | (b1 << 8) | b2;
    *out++ = k_alphabet[(triple >> 18) & 63U];
    *out++ = k_alphabet[(triple >> 12) & 63U];
    const char third = k_alphabet[(triple >> 6) & 63U];
    const char fourth = k_alphabet[triple & 63U];
    *out++ = third;
    *out++ = fourth;
    if (i + 2U >= len) {
      out[-1] = '=';
    }
    if (i + 1U >= len) {
      out[-2] = '=';
    }
  }
  *out = '\0';
  return (int)(out - buf);
}

int pc_format_portal_diag_heap(char* buf, size_t size, uint32_t internal, uint32_t dma, uint32_t largest) {
  return finish(
      buf, size,
      snprintf(buf, size, "panelator portal-diag heap internal=%" PRIu32 " dma=%" PRIu32 " largest=%" PRIu32, internal, dma, largest));
}

int pc_format_portal_diag_alloc(char* buf, size_t size, uint32_t refused, uint32_t min, uint32_t max, uint32_t caps) {
  return finish(buf, size,
                snprintf(buf, size, "panelator portal-diag alloc refused=%" PRIu32 " min=%" PRIu32 " max=%" PRIu32 " caps=%08" PRIx32,
                         refused, min, max, caps));
}

int pc_format_portal_diag_client(char* buf, size_t size, bool joined, uint32_t aid, uint32_t stations) {
  return finish(
      buf, size,
      snprintf(buf, size, "panelator portal-diag client=%s aid=%" PRIu32 " stations=%" PRIu32, joined ? "joined" : "left", aid, stations));
}

int pc_format_frame_dump_state(char* buf, size_t size, const char* state) {
  return finish(buf, size, snprintf(buf, size, "panelator frame-dump state=%s", state));
}
