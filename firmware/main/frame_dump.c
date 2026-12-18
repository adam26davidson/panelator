#include "frame_dump.h"

#include <stdio.h>
#include <string.h>

#include "console.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "panelator_core.h"
#include "pc_fb.h"
#include "pc_lines.h"
#include "pc_setup.h"
#include "pc_sha256.h"
#include "render.h"
#include "tasks.h"

#define REQUEST "panelator dump-frame"
#define LINE_CHARS 48U
#define COPY_WAIT_MS 5000U
#define POLL_MS 20U
/* The console's output drains between parts. */
#define PART_GAP_MS 5U

typedef struct {
  char text[LINE_CHARS];
  size_t used;
  bool overlong; /* the line is dropped to its end */
} input_t;

typedef struct {
  uint32_t width;
  uint32_t height;
} panel_t;

static panel_t s_panel;
static uint32_t s_id;

/* Reads what the console has; true when a whole line that is the request is read. Never waits. */
static bool poll_request(input_t* in) {
  for (;;) {
    const int c = getchar();
    if (c == EOF) {
      clearerr(stdin);
      return false;
    }
    if (c == '\r' || c == '\n') {
      in->text[in->used] = '\0';
      const bool request = !in->overlong && strcmp(in->text, REQUEST) == 0;
      in->used = 0;
      in->overlong = false;
      if (request) {
        return true;
      }
    } else if (in->used < sizeof in->text - 1U) {
      in->text[in->used++] = (char)c;
    } else {
      in->overlong = true;
    }
  }
}

static void print_state(const char* state) {
  char line[PC_LINE_MAX];
  if (pc_format_frame_dump_state(line, sizeof line, state) > 0) {
    console_line(line);
  }
}

static void dump_once(input_t* in) {
  const size_t bytes = (size_t)s_panel.width * s_panel.height * PC_FB_BYTES_PER_LED;
  char line[PC_LINE_MAX];
  uint8_t* buffer = heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (buffer == NULL) {
    print_state("no-memory");
    return;
  }
  render_dump_arm(buffer, bytes);
  render_dump_t info;
  uint32_t waited = 0;
  while (!render_dump_done(&info) && waited < COPY_WAIT_MS) {
    vTaskDelay(pdMS_TO_TICKS(POLL_MS));
    waited += POLL_MS;
  }
  if (waited >= COPY_WAIT_MS) {
    if (render_dump_cancel()) {
      heap_caps_free(buffer);
      return;
    }
    /* The render task took the buffer: it is being copied into, so wait for the copy to end. */
    while (!render_dump_done(&info)) {
      vTaskDelay(pdMS_TO_TICKS(POLL_MS));
    }
  }
  char hex[PC_SHA256_HEX];
  pc_sha256_hex(buffer, bytes, hex);
  s_id++;
  const pc_frame_dump_line_t header = {.id = s_id,
                                       .width = info.width,
                                       .height = info.height,
                                       .unix_ms = info.unix_ms,
                                       .offset_s = info.offset_s,
                                       .setup = pc_setup_name(info.setup),
                                       .sha256 = hex,
                                       .parts = pc_frame_dump_parts(bytes)};
  if (pc_format_frame_dump(line, sizeof line, &header) > 0) {
    console_line(line);
  }
  for (uint32_t part = 1; part <= header.parts; part++) {
    const size_t offset = (size_t)(part - 1U) * PC_FRAME_DUMP_PART_BYTES;
    const size_t left = bytes - offset;
    const size_t n = left < PC_FRAME_DUMP_PART_BYTES ? left : PC_FRAME_DUMP_PART_BYTES;
    if (pc_format_frame_dump_part(line, sizeof line, s_id, part, buffer + offset, n) > 0) {
      console_line(line);
    }
    vTaskDelay(pdMS_TO_TICKS(PART_GAP_MS));
    /* A request while a dump is printing is answered, not queued. */
    if (poll_request(in)) {
      print_state("busy");
    }
  }
  heap_caps_free(buffer);
}

static void frame_dump_task(void* arg) {
  (void)arg;
  input_t in = {0};
  for (;;) {
    if (poll_request(&in)) {
      dump_once(&in);
    } else {
      vTaskDelay(pdMS_TO_TICKS(POLL_MS));
    }
  }
}

bool frame_dump_start(uint32_t width, uint32_t height) {
  s_panel = (panel_t){.width = width, .height = height};
  return task_create(&k_tasks[TASK_DUMP], frame_dump_task, NULL, NULL);
}
