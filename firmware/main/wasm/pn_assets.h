/* The board's image assets (spec 376): the store and receiver the relay task writes, and the table the render task draws
 * from. The relay task publishes an immutable snapshot of the held assets; the render task takes it between frames. */
#ifndef PANELATOR_PN_ASSETS_H
#define PANELATOR_PN_ASSETS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_asset_lines.h"
#include "pc_asset_receiver.h"
#include "pc_layer.h"

/* Main task, after the storage is mounted and before the render task starts: loads what /storage/assets holds and prints
 * the boot line (spec 376 AC-5). */
void pn_assets_boot(bool mounted);

/* Whether the hello advertises assets: storage mounted and widget content. */
bool pn_assets_available(void);

/* The relay task's side. The receiver is NULL when assets are not available. */
pc_asset_receiver_t* pn_assets_receiver(void);
/* Discards an incomplete asset, at the end of a connection (spec 376 AC-8). */
void pn_assets_disconnect(void);
/* The held assets by byte order of name, up to capacity; returns how many. Entries borrow the store's names. */
size_t pn_assets_inventory(pc_asset_inventory_entry_t* out, size_t capacity);
/* Hands the held assets to the render task (replacing a table it has not yet taken). */
void pn_assets_publish(void);

/* The render task's side. The table is valid until the next pn_assets_poll that returns true. */
const pc_asset_t* pn_assets_current(size_t* count);
/* Takes the published table, if there is a new one. True when current changed; the caller then gives it to the scene. */
bool pn_assets_poll(void);
/* After the scene let go of the table before the last poll: its references are released, and a begin that waits for
 * a removed asset's memory is told (spec 376 AC-6). */
void pn_assets_retire(void);

#endif
