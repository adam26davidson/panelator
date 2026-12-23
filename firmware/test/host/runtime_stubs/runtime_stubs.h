/* What the host startup test sets and reads of the stubbed dependencies of main/wasm/pn_runtime.c. */
#ifndef PANELATOR_RUNTIME_STUBS_H
#define PANELATOR_RUNTIME_STUBS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define STUB_EVENTS 64U
#define STUB_EVENT_BYTES 256U

/* The console lines and the dependency events (those begin with "event:"), in order. */
extern char stub_events[STUB_EVENTS][STUB_EVENT_BYTES];
extern size_t stub_event_count;

extern bool stub_no_platform;
extern uint64_t stub_last_tick;
extern uint64_t stub_composed_tick;
extern bool stub_start_fails;
/* This many of the next scene creations fail. */
extern unsigned stub_create_failures;
/* The placement in error of every scene, or -1. */
extern int stub_errored_placement;
/* Whether the stored-screen boot recovers a screen. */
extern bool stub_screen_recovers;

/* Clears the log and every control above. */
void stub_reset(void);

#endif
