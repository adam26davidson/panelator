/* The widget host: the board's side of widget ABI 0.2 (docs/widget-abi.md, spec 128). It is the sandbox boundary:
 * every call into WAMR and every read or write of a module's memory is behind this interface. Portable: no ESP-IDF
 * header; what it needs from the platform it takes from wh_platform_t. Not thread safe: one task calls it. */
#ifndef PANELATOR_WH_HOST_H
#define PANELATOR_WH_HOST_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_fb.h"
#include "pc_layer.h"

#ifdef __cplusplus
extern "C" {
#endif

#define WH_PAGE_BYTES 65536U
#define WH_MAX_PAGES 4U
#define WH_MAX_PLACEMENTS 16U
/* The guard of one call in the conformance profile (spec 128 AC-10). */
#define WH_GUARD_US 1000000U

typedef struct {
  void* ctx;
  /* Memory for layers and for WAMR. */
  void* (*alloc)(void* ctx, size_t size);
  void* (*realloc)(void* ctx, void* pointer, size_t size);
  void (*free)(void* ctx, void* pointer);
  uint64_t (*monotonic_us)(void* ctx);
  int64_t (*unix_ms)(void* ctx);
  int32_t (*utc_offset_s)(void* ctx);
  uint32_t (*random_u32)(void* ctx);
  /* After us microseconds call fire(arg) once, from another context than the caller's. */
  bool (*alarm_arm)(void* ctx, uint64_t us, void (*fire)(void* arg), void* arg);
  /* Cancels the alarm; on return fire is neither running nor going to run. */
  void (*alarm_cancel)(void* ctx);
  /* The lowest address the calling task's native stack may reach under a module call, with the room the platform keeps
   * below it for what the call uses unchecked (imports, WAMR's own functions, interrupt frames). A call that would go
   * lower traps: AOT code keeps its frames on the native stack and is checked against this. NULL leaves WAMR's own
   * answer, which is no check at all where its port cannot tell where the stack ends (ESP-IDF's default). */
  uint8_t* (*stack_floor)(void* ctx);
} wh_platform_t;

/* Why a placement is in error; WH_OK while it runs. */
typedef enum {
  WH_OK = 0,
  WH_ERR_VERSION,
  WH_ERR_IMPORT,
  WH_ERR_EXPORT,
  WH_ERR_START,
  WH_ERR_MEMORY,
  WH_ERR_DECLARATION,
  WH_ERR_LOAD,
  WH_ERR_TRAP,
  WH_ERR_BUDGET,
  WH_ERR_MISSING /* the screen names a widget this image does not hold (spec 224 AC-8) */
} wh_error_t;

/* The token of an error as the console prints it; "ok" for WH_OK. */
const char* wh_error_token(wh_error_t error);

/* Starts WAMR with the platform's allocator and registers the nineteen imports. The table must live until wh_stop. */
bool wh_start(const wh_platform_t* platform);
void wh_stop(void);
/* The version of the embedded WAMR, "major.minor.patch". */
const char* wh_wamr_version(void);

typedef struct {
  const char* module_name;
  const uint8_t* module; /* .wasm in the interpreter, wamrc's file in AOT; NULL is a load error */
  size_t module_len;
  int32_t x;
  int32_t y;
  uint32_t width; /* of the layer, 1 to 4096 */
  uint32_t height;
  int32_t z;
  uint8_t opacity;
  const char* config; /* in the document's canonical form */
  size_t config_len;
  uint32_t seed; /* of random_u32 in the conformance profile */
  bool missing;  /* no module: the placement is in error with the token missing and draws nothing */
} wh_placement_def_t;

typedef struct {
  const wh_placement_def_t* placements; /* with all it points to, must outlive the scene */
  size_t count;                         /* at most WH_MAX_PLACEMENTS */
  const pc_asset_t* assets;
  size_t asset_count;
} wh_scene_def_t;

typedef struct {
  /* The conformance profile: the scene's clock and seeds and a 1 s guard on each call. Otherwise the platform's
   * clock and random numbers and the budgets below. */
  bool conformance;
  int64_t start_unix_ms; /* conformance only */
  int32_t utc_offset_s;  /* conformance only */
  uint32_t init_budget_us;
  uint32_t update_budget_us;
  /* Told when a placement ends in error after the scene was created; may be NULL. */
  void (*on_error)(void* ctx, size_t index, uint64_t tick);
  void* ctx;
} wh_scene_options_t;

typedef struct {
  wh_error_t error;
  uint32_t hz; /* 0 when the module did not get as far as declaring it */
  uint32_t overruns;
  uint32_t calls;          /* pn_update calls that returned within the budget (spec 191 AC-3) */
  const char* import_name; /* offending 0.2 function in a module declaring 0.1, or NULL */
} wh_placement_state_t;

/* The pn_update calls of a placement that returned within the budget since the previous take: how many, their total
 * and the longest, in microseconds. */
/* The groups of imports whose time the profile reports (spec 191 AC-16): fill, pixel, line, rect and circle; text and
 * text width; image. The other imports return a number at once and are not timed. */
enum { WH_HOST_DRAW, WH_HOST_TEXT, WH_HOST_IMAGE, WH_HOST_GROUPS };

typedef struct {
  uint32_t count;
  uint64_t sum_us;
  uint32_t max_us;
  /* The profile of those calls (spec 191 AC-16): the copy of the layer before each, and the time inside each group of
   * imports, totals in microseconds. */
  uint64_t copy_sum_us;
  uint64_t host_sum_us[WH_HOST_GROUPS];
  /* The layer's composition over compose_n frames, in profiling builds only (0 otherwise). */
  uint64_t compose_sum_us;
  uint32_t compose_n;
} wh_call_interval_t;

typedef struct wh_scene wh_scene_t;

/* Whether a placement's config is past the depth bound (pc_config_depth.h), with the first such placement's index in
 * *index, which may be NULL. It reads at most WH_MAX_PLACEMENTS placements and calls nothing of a module. */
bool wh_scene_config_too_deep(const wh_scene_def_t* def, size_t* index);

/* Loads every module, gives each placement a layer and calls pn_init in table order. A module that is refused or
 * fails leaves its placement in error. NULL when the scene itself cannot be built (too many placements, a config past the depth bound,
 * before any module is loaded, or no memory). */
wh_scene_t* wh_scene_create(const wh_scene_def_t* def, const wh_scene_options_t* options);
void wh_scene_destroy(wh_scene_t* scene);
/* Gives every placement a new asset table between frames, without creating the scene again (spec 376 AC-12). The table must
 * outlive the scene or its next replacement. Render task only, never inside a call. */
void wh_scene_set_assets(wh_scene_t* scene, const pc_asset_t* assets, size_t count);
/* Calls every due placement, in ascending z, ties in table order. */
void wh_scene_step(wh_scene_t* scene, uint64_t tick);
/* Writes the whole frame from the running placements' layers. */
void wh_scene_compose(wh_scene_t* scene, pc_fb_t* fb);
size_t wh_scene_count(const wh_scene_t* scene);
wh_placement_state_t wh_scene_state(const wh_scene_t* scene, size_t index);
/* Reads the interval's numbers and starts the next one; zeros when there were no calls. */
wh_call_interval_t wh_scene_take_interval(wh_scene_t* scene, size_t index);
/* The content's RGBA bytes (content width * content height * 4), or NULL for a bad index or a placement without one. */
const uint8_t* wh_scene_layer(wh_scene_t* scene, size_t index);

#ifdef __cplusplus
}
#endif

#endif
