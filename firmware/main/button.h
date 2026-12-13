/* The reset button (spec 235 AC-13): a task on core 0 reads it every 50 ms and runs the portable state machine. */
#ifndef PANELATOR_BUTTON_H
#define PANELATOR_BUTTON_H

#include <stdbool.h>

/* Call once, when the content loop has started (not at boot, where BOOT held enters the ROM's download mode). */
bool button_start(void);

#endif
