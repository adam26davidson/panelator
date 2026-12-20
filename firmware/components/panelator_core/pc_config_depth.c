#include "pc_config_depth.h"

bool pc_config_too_deep(const char* text, size_t length) {
  size_t depth = 0;
  bool quoted = false;
  for (size_t i = 0; i < length; i++) {
    const char c = text[i];
    if (quoted) {
      if (c == '\\') {
        i++; /* the escaped byte; past the end the loop ends */
      } else if (c == '"') {
        quoted = false;
      }
    } else if (c == '"') {
      quoted = true;
    } else if (c == '{' || c == '[') {
      if (++depth > PC_CONFIG_MAX_DEPTH) {
        return true;
      }
    } else if ((c == '}' || c == ']') && depth > 0U) {
      depth--;
    }
  }
  return false;
}
