#include "pc_button.h"

#include <string.h>

void pc_button_init(pc_button_t* button) {
  memset(button, 0, sizeof *button);
}

pc_button_event_t pc_button_step(pc_button_t* button, bool pressed, uint32_t now_ms, uint32_t* held_ms) {
  pc_button_event_t event = PC_BUTTON_NONE;
  if (pressed == button->last_raw && pressed != button->pressed) {
    button->pressed = pressed;
    if (pressed) {
      button->press_ms = now_ms;
      button->held_reported = false;
      button->wiped = false;
    } else if (button->wiped) {
      event = PC_BUTTON_RESTART;
    } else if (button->held_reported) {
      event = PC_BUTTON_RELEASED;
      if (held_ms != NULL) {
        *held_ms = now_ms - button->press_ms;
      }
      button->held_reported = false;
    } else {
      button->held_reported = false;
    }
    if (!button->pressed) {
      button->wiped = false;
    }
  } else if (button->pressed) {
    const uint32_t elapsed = now_ms - button->press_ms;
    if (!button->held_reported && elapsed >= PC_BUTTON_HELD_MS) {
      button->held_reported = true;
      event = PC_BUTTON_HELD;
    } else if (button->held_reported && !button->wiped && elapsed >= PC_BUTTON_WIPE_MS) {
      button->wiped = true;
      event = PC_BUTTON_WIPE;
    }
  }
  button->last_raw = pressed;
  return event;
}

bool pc_button_reset_active(const pc_button_t* button) {
  return button->pressed && button->held_reported;
}

uint32_t pc_button_seconds_left(const pc_button_t* button, uint32_t now_ms) {
  if (!button->pressed || button->wiped) {
    return 0;
  }
  const uint32_t elapsed = now_ms - button->press_ms;
  if (elapsed >= PC_BUTTON_WIPE_MS) {
    return 0;
  }
  return (PC_BUTTON_WIPE_MS - elapsed + 999U) / 1000U;
}
