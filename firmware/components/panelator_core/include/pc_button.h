/* The reset button's state machine (spec 235 AC-13), fed with a read every 50 ms and a clock. Portable. */
#ifndef PANELATOR_PC_BUTTON_H
#define PANELATOR_PC_BUTTON_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_BUTTON_HELD_MS 2000U
#define PC_BUTTON_WIPE_MS 10000U

typedef enum {
  PC_BUTTON_NONE = 0,
  PC_BUTTON_HELD,     /* held 2 s: the line `state=held` and the screen reset */
  PC_BUTTON_RELEASED, /* released after the hold line and before 10 s: *held_ms is set; nothing wiped */
  PC_BUTTON_WIPE,     /* held 10 s: the wipe at once, `Release` on the panel */
  PC_BUTTON_RESTART   /* released after the wipe: restart */
} pc_button_event_t;

typedef struct {
  bool pressed;  /* counted: two equal reads */
  bool last_raw; /* the previous read */
  uint32_t press_ms;
  bool held_reported;
  bool wiped;
} pc_button_t;

void pc_button_init(pc_button_t* button);

/* One read (pressed is the level read, already mapped to true for pressed) at now_ms of a clock that may wrap. A press
 * or a release counts after two equal reads, at the time of the second. held_ms is set only with PC_BUTTON_RELEASED. */
pc_button_event_t pc_button_step(pc_button_t* button, bool pressed, uint32_t now_ms, uint32_t* held_ms);

/* True from the hold line until the release counts: the reset screen is chosen while it is. */
bool pc_button_reset_active(const pc_button_t* button);

/* The whole seconds left before the wipe, rounded up (8 at the hold line); 0 once the wipe has happened. */
uint32_t pc_button_seconds_left(const pc_button_t* button, uint32_t now_ms);

#ifdef __cplusplus
}
#endif

#endif
