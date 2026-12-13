#include "setup_state.h"

#include <string.h>

#include "freertos/FreeRTOS.h"

static setup_state_t s_state;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;

/* Copies at most size - 1 bytes of text (NULL is empty); the rest of dst is zero. */
static void put(char* dst, size_t size, const char* text) {
  memset(dst, 0, size);
  if (text != NULL) {
    strncpy(dst, text, size - 1U);
  }
}

void setup_set_portal(bool running, const char* ssid, const char* password) {
  portENTER_CRITICAL(&s_lock);
  s_state.portal_running = running;
  put(s_state.ssid, sizeof s_state.ssid, ssid);
  put(s_state.password, sizeof s_state.password, password);
  portEXIT_CRITICAL(&s_lock);
}

void setup_set_code(const char* code) {
  portENTER_CRITICAL(&s_lock);
  s_state.code_valid = code != NULL;
  put(s_state.code, sizeof s_state.code, code);
  portEXIT_CRITICAL(&s_lock);
}

void setup_set_claimed(const char* name) {
  portENTER_CRITICAL(&s_lock);
  s_state.claimed = true;
  put(s_state.name, sizeof s_state.name, name);
  portEXIT_CRITICAL(&s_lock);
}

void setup_set_button(bool held, uint32_t seconds_left, bool release) {
  portENTER_CRITICAL(&s_lock);
  s_state.button_held = held;
  s_state.reset_seconds_left = seconds_left;
  s_state.reset_release = release;
  portEXIT_CRITICAL(&s_lock);
}

void setup_read(setup_state_t* out) {
  portENTER_CRITICAL(&s_lock);
  *out = s_state;
  portEXIT_CRITICAL(&s_lock);
}
