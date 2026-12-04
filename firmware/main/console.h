/* One console line, whole and flushed; the line's text comes from panelator_core. */
#ifndef PANELATOR_CONSOLE_H
#define PANELATOR_CONSOLE_H

#include <stdio.h>

static inline void console_line(const char* line) {
  printf("%s\n", line);
  (void)fflush(stdout);
}

#endif
