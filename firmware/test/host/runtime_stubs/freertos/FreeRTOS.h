/* One task runs the host startup test: the critical sections do nothing. */
#ifndef PANELATOR_RUNTIME_STUBS_FREERTOS_H
#define PANELATOR_RUNTIME_STUBS_FREERTOS_H

typedef int portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED 0
#define portENTER_CRITICAL(lock) ((void)(lock))
#define portEXIT_CRITICAL(lock) ((void)(lock))

#endif
