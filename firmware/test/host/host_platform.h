/* The platform table of the host tests: the C library's memory, the monotonic clock and an alarm on a thread. */
#ifndef PANELATOR_HOST_PLATFORM_H
#define PANELATOR_HOST_PLATFORM_H

#include <stdint.h>

#include "wh_host.h"

extern uint32_t host_random_calls;
extern uint32_t host_time_calls;
/* What the table's stack_floor returns; NULL leaves WAMR's own. */
extern uint8_t* host_stack_floor;
extern size_t host_refuse_alloc_size;

const wh_platform_t* host_platform(void);

#endif
