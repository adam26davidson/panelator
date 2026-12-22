#include "host_platform.h"

#include <pthread.h>
#include <stdlib.h>
#include <time.h>

uint32_t host_random_calls = 0;
uint32_t host_time_calls = 0;
uint8_t* host_stack_floor = NULL;
size_t host_refuse_alloc_size = 0;

/* One alarm at a time: a thread that waits for the deadline or for the cancel, which joins it. */
static struct {
  pthread_t thread;
  pthread_mutex_t lock;
  pthread_cond_t changed;
  bool armed;
  bool cancelled;
  struct timespec deadline;
  void (*fire)(void* arg);
  void* arg;
} s_alarm = {.lock = PTHREAD_MUTEX_INITIALIZER, .changed = PTHREAD_COND_INITIALIZER};

static void* wait_alarm(void* unused) {
  (void)unused;
  pthread_mutex_lock(&s_alarm.lock);
  int timed_out = 0;
  while (!s_alarm.cancelled && timed_out == 0) {
    timed_out = pthread_cond_timedwait(&s_alarm.changed, &s_alarm.lock, &s_alarm.deadline);
  }
  const bool fire = !s_alarm.cancelled;
  pthread_mutex_unlock(&s_alarm.lock);
  if (fire) {
    s_alarm.fire(s_alarm.arg);
  }
  return NULL;
}

static bool alarm_arm(void* ctx, uint64_t us, void (*fire)(void* arg), void* arg) {
  (void)ctx;
  clock_gettime(CLOCK_REALTIME, &s_alarm.deadline);
  const uint64_t nanos = (uint64_t)s_alarm.deadline.tv_nsec + us * 1000U;
  s_alarm.deadline.tv_sec += (time_t)(nanos / 1000000000U);
  s_alarm.deadline.tv_nsec = (long)(nanos % 1000000000U);
  s_alarm.cancelled = false;
  s_alarm.fire = fire;
  s_alarm.arg = arg;
  s_alarm.armed = pthread_create(&s_alarm.thread, NULL, wait_alarm, NULL) == 0;
  return s_alarm.armed;
}

static void alarm_cancel(void* ctx) {
  (void)ctx;
  if (!s_alarm.armed) {
    return;
  }
  pthread_mutex_lock(&s_alarm.lock);
  s_alarm.cancelled = true;
  pthread_cond_signal(&s_alarm.changed);
  pthread_mutex_unlock(&s_alarm.lock);
  pthread_join(s_alarm.thread, NULL);
  s_alarm.armed = false;
}

static void* host_alloc(void* ctx, size_t size) {
  (void)ctx;
  return host_refuse_alloc_size != 0U && size == host_refuse_alloc_size ? NULL : malloc(size);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the platform table's signature
static void* host_realloc(void* ctx, void* pointer, size_t size) {
  (void)ctx;
  return realloc(pointer, size);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the platform table's signature
static void host_free(void* ctx, void* pointer) {
  (void)ctx;
  free(pointer);
}

static uint64_t monotonic_us(void* ctx) {
  (void)ctx;
  struct timespec now;
  clock_gettime(CLOCK_MONOTONIC, &now);
  return (uint64_t)now.tv_sec * 1000000U + (uint64_t)now.tv_nsec / 1000U;
}

static int64_t unix_ms(void* ctx) {
  (void)ctx;
  host_time_calls++;
  return 1000;
}

static int32_t utc_offset_s(void* ctx) {
  (void)ctx;
  return 3600;
}

static uint32_t random_u32(void* ctx) {
  (void)ctx;
  return ++host_random_calls;
}

static uint8_t* stack_floor(void* ctx) {
  (void)ctx;
  return host_stack_floor;
}

const wh_platform_t* host_platform(void) {
  static const wh_platform_t k_platform = {.alloc = host_alloc,
                                           .realloc = host_realloc,
                                           .free = host_free,
                                           .monotonic_us = monotonic_us,
                                           .unix_ms = unix_ms,
                                           .utc_offset_s = utc_offset_s,
                                           .random_u32 = random_u32,
                                           .alarm_arm = alarm_arm,
                                           .alarm_cancel = alarm_cancel,
                                           .stack_floor = stack_floor};
  return &k_platform;
}
