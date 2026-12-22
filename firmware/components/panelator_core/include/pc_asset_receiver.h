/* Single in-flight relay asset receiver (spec 376). Portable, single writer. */
#ifndef PANELATOR_PC_ASSET_RECEIVER_H
#define PANELATOR_PC_ASSET_RECEIVER_H

#include "pc_cbor_msg.h"
#include "pc_sha256.h"

typedef struct {
  bool has_result;
  pc_asset_result_t result;
  char name[PC_ASSET_NAME_MAX + 1U];
  uint32_t bytes; /* the begin's declared size */
  bool changed;
  size_t removed;
} pc_asset_event_t;

typedef struct {
  pc_asset_store_t* store;
  pc_stored_asset_t* incoming;
  pc_asset_writer_t writer;
  pc_sha256_t hash;
  uint8_t expected_hash[PC_SHA256_BYTES];
  uint32_t received;
  uint64_t ignored_chunks;
} pc_asset_receiver_t;

/* Zero-initialize, assign store, then call these only with decoded messages. Events are returned by value,
 * so all result data survives discarding incoming memory or reusing the message buffer. */
pc_asset_event_t pc_asset_receive_begin(pc_asset_receiver_t* receiver, const pc_asset_begin_t* begin);
pc_asset_event_t pc_asset_receive_chunk(pc_asset_receiver_t* receiver, const pc_asset_chunk_t* chunk);
pc_asset_event_t pc_asset_receive_drop(pc_asset_receiver_t* receiver, const pc_asset_drop_t* drop);
void pc_asset_receive_disconnect(pc_asset_receiver_t* receiver);

#endif
