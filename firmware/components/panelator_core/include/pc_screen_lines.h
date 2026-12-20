/* The console lines of the screen, the store and the built-in widgets (spec 224 AC-14). Each writes one line without
 * a newline into buf and returns its length, or -1 when it does not fit (buf then holds an empty string). None holds
 * a frame's content, a config's text or a widget's config. Portable. */
#ifndef PANELATOR_PC_SCREEN_LINES_H
#define PANELATOR_PC_SCREEN_LINES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
  PC_STORAGE_MOUNTED,
  PC_STORAGE_FORMATTED,
  PC_STORAGE_FAILED,
} pc_storage_state_t;

typedef enum {
  PC_SCREEN_APPLIED,
  PC_SCREEN_UNCHANGED,
  PC_SCREEN_NONE,
  PC_SCREEN_REFUSED,
  PC_SCREEN_FAILED,
} pc_screen_state_t;

typedef struct {
  bool boot; /* source=boot, else push */
  pc_screen_state_t state;
  uint32_t placements;
  uint32_t bytes;
  const char* sha256; /* 64 hex digits; applied and unchanged */
  int stored;         /* applied: 0 or 1; unchanged: 0, 1 or -1 for no stored field */
  const char* reason; /* refused and failed */
} pc_screen_line_t;

int pc_format_storage(char* buf, size_t size, pc_storage_state_t state, uint64_t total, uint64_t used);
int pc_format_widget(char* buf, size_t size, const char* ns, const char* name, const char* version, const char* module);
int pc_format_hello(char* buf, size_t size, uint32_t bytes, const char* version, uint32_t width, uint32_t height);
int pc_format_screen(char* buf, size_t size, const pc_screen_line_t* line);
/* "panelator config scene=<scene> i=<index> error=config-depth max=64": a placement's config is past the depth bound. A
 * pushed or stored screen's scene is "screen". */
int pc_format_config_depth(char* buf, size_t size, const char* scene, uint32_t index);

#ifdef __cplusplus
}
#endif

#endif
