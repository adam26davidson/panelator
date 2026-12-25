/* Portable logic of the firmware: the boot and status lines and the reset-count rule (the panel's own
 * logic is in the pc_*.h headers beside this one).
 * Includes no ESP-IDF header, so it builds and is tested on the host. */
#ifndef PANELATOR_CORE_H
#define PANELATOR_CORE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Every line but the status line is never longer than this, terminator included (the longest commit is 40 hex +
 * "-dirty"). The status line's bound is PC_STATUS_LINE_MAX. */
#define PC_LINE_MAX 912U

/* The status line is never longer than this, terminator included (spec 444 AC-1). A later field of the line raises this
 * constant and no other buffer. */
#define PC_STATUS_LINE_MAX 960U

/* The reset reasons, in the component's own numbering (the glue maps esp_reset_reason_t). */
typedef enum {
  PC_RESET_UNKNOWN = 0,
  PC_RESET_POWERON,
  PC_RESET_EXT,
  PC_RESET_SW,
  PC_RESET_PANIC,
  PC_RESET_INT_WDT,
  PC_RESET_TASK_WDT,
  PC_RESET_WDT,
  PC_RESET_DEEPSLEEP,
  PC_RESET_BROWNOUT,
  PC_RESET_SDIO,
  PC_RESET_USB,
  PC_RESET_JTAG,
  PC_RESET_COUNT
} pc_reset_reason_t;

/* The lower-case name of a reason; "unknown" for a value out of range. */
const char* pc_reset_name(pc_reset_reason_t reason);

/* True for the reasons the firmware did not choose: they count as unexpected resets. */
bool pc_reset_counted(pc_reset_reason_t reason);

typedef struct {
  const char* sha;
  const char* idf_version;
  uint32_t flash_mb;
  uint32_t psram_mb;
  pc_reset_reason_t reason;
} pc_banner_t;

typedef struct {
  const char* sha;
  uint64_t uptime_s;
  int32_t resets; /* -1 when the count could not be read or written */
  uint32_t free_heap;
  uint32_t free_psram;
  /* The content loop (spec 123 AC-11); all 0 when the panel did not start. */
  uint64_t frames;        /* presented since boot */
  uint64_t late;          /* skipped since boot */
  uint32_t window_frames; /* presented since the previous status line */
  uint64_t window_us;     /* the time since then; fps is the one over the other */
  uint32_t frame_us_max;  /* longest draw plus present since the previous status line */
  /* The widget runtime (spec 128 AC-18); all 0 with the pattern or before the loop. */
  uint32_t frame_us_avg;   /* mean draw plus present since the previous status line */
  uint32_t widgets_us_max; /* longest one tick's widget calls since then */
  uint32_t compose_us_max; /* longest composition since then, present not included */
  uint32_t overruns;       /* since boot, over the live placements */
  uint32_t stopped;        /* live placements in state error */
  /* The present path (spec 183 AC-4), at the end of the line; 0 when the panel did not start or before a frame. */
  uint32_t present_us_max; /* longest present call since the previous status line */
  uint32_t flip_us_max;    /* longest buffer handover a present waited on since then */
  /* The network (spec 182 AC-12), all since boot. */
  const char* net; /* down, wifi or up; NULL is off */
  uint32_t connects;
  uint64_t rx;
  uint64_t rx_bytes;
  uint64_t rx_malformed;
  uint64_t tx;
  uint64_t tx_bytes;
  uint64_t tx_skipped;
  /* The screen (spec 224 AC-14), at the end of the line. */
  const char* screen; /* live, config or pattern; NULL is live */
  uint64_t pushes;    /* config pushes received since boot */
  uint64_t push_refused;
  uint64_t rx_unknown; /* filler frames and unknown families */
  /* The setup screens (spec 235 AC-10), at the end of the line. */
  const char* setup;    /* none, portal, code, claimed or reset; NULL is none */
  uint64_t msg_refused; /* binary messages refused since boot */
  bool clock_set;       /* spec 247 AC-10: the board's clock has been set by a time message */
  uint64_t unix_s;      /* the clock's time in whole seconds */
  int32_t utc_offset_s; /* time_utc_offset_s at that time */
  /* The longest send of one WebSocket frame and the longest receive step since the previous status line, 0 when there
     was none (spec 356 AC-3). Printed as at most UINT32_MAX. */
  uint64_t relay_send_us_max;
  uint64_t relay_read_us_max;
  /* Spec 444 AC-1: the free internal RAM (less RTC memory) and its low-water mark since boot, in bytes. */
  uint32_t free_internal;
  uint32_t min_internal;
} pc_status_t;

/* Both write one line without a newline into buf (size bytes, terminator included) and return its
 * length, or -1 when it does not fit; buf then holds an empty string. They never write past size. */
int pc_format_banner(char* buf, size_t size, const pc_banner_t* banner);
int pc_format_status(char* buf, size_t size, const pc_status_t* status);

typedef struct {
  bool write_sha; /* the stored sha must be replaced by the image's */
  int32_t resets; /* the count to store */
} pc_reset_update_t;

/* The rule of the unexpected-reset count. stored_sha is NULL when missing. */
pc_reset_update_t pc_reset_rule(const char* stored_sha, int32_t stored_resets, const char* image_sha, pc_reset_reason_t reason);

#ifdef __cplusplus
}
#endif

#endif
