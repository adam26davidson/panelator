#include "button.h"

#include "board.h"
#include "console.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "panelator_core.h"
#include "pc_button.h"
#include "pc_net_lines.h"
#include "provisioning/setup_state.h"
#include "provisioning/wipe.h"
#include "tasks.h"

#define PERIOD_MS 50U

static const char* const TAG = "panelator";

static void print(int length, const char* line) {
  if (length > 0) {
    console_line(line);
  }
}

static void button_task(void* arg) {
  (void)arg;
  pc_button_t button;
  pc_button_init(&button);
  char line[PC_RESET_LINE_MAX];
  TickType_t last = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&last, pdMS_TO_TICKS(PERIOD_MS));
    const uint32_t now_ms = (uint32_t)((uint64_t)esp_timer_get_time() / 1000U);
    uint32_t held_ms = 0;
    const bool pressed = gpio_get_level((gpio_num_t)BOARD_RESET_BUTTON_GPIO) == BOARD_RESET_BUTTON_PRESSED_LEVEL;
    const pc_button_event_t event = pc_button_step(&button, pressed, now_ms, &held_ms);
    /* The panel's reset screen first, so that it is up before a wipe's flash work begins. */
    setup_set_button(pc_button_reset_active(&button), pc_button_seconds_left(&button, now_ms), button.wiped);
    switch (event) {
      case PC_BUTTON_HELD:
        print(pc_format_button_held(line, sizeof line), line);
        break;
      case PC_BUTTON_RELEASED:
        print(pc_format_button_released(line, sizeof line, held_ms), line);
        break;
      case PC_BUTTON_WIPE:
        (void)wipe_all(PC_RESET_BUTTON);
        break;
      case PC_BUTTON_RESTART:
        esp_restart();
        break;
      default:
        break;
    }
  }
}

bool button_start(void) {
  const gpio_config_t config = {
      .pin_bit_mask = 1ULL << BOARD_RESET_BUTTON_GPIO,
      .mode = GPIO_MODE_INPUT,
      .pull_up_en = BOARD_RESET_BUTTON_PRESSED_LEVEL == 0 ? GPIO_PULLUP_ENABLE : GPIO_PULLUP_DISABLE,
      .pull_down_en = BOARD_RESET_BUTTON_PRESSED_LEVEL == 0 ? GPIO_PULLDOWN_DISABLE : GPIO_PULLDOWN_ENABLE,
      .intr_type = GPIO_INTR_DISABLE,
  };
  const esp_err_t err = gpio_config(&config);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "button gpio: %s", esp_err_to_name(err));
    return false;
  }
  return task_create(&k_tasks[TASK_BUTTON], button_task, NULL, NULL);
}
