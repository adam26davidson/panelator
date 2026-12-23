/* Console lines for the asset family (spec 376), separate from provisioning's variant range. */
#ifndef PANELATOR_PC_ASSET_LINES_H
#define PANELATOR_PC_ASSET_LINES_H

#include "pc_asset_receiver.h"

/* Returns length, or -1 and an empty buffer for invalid input or insufficient capacity. */
int pc_format_assets_boot(char* out, size_t capacity, bool mounted, size_t count, uint32_t bytes, size_t removed);
int pc_format_asset_result(char* out, size_t capacity, const pc_asset_event_t* event);
int pc_format_asset_drop(char* out, size_t capacity, size_t names, size_t removed);
int pc_format_asset_refused(char* out, size_t capacity, pc_backend_type_t type, pc_msg_kind_t kind);

#endif
