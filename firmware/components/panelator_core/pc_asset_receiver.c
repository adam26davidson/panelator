#include "pc_asset_receiver.h"

#include <string.h>

void pc_asset_receive_disconnect(pc_asset_receiver_t* receiver) {
  pc_asset_write_abort(&receiver->writer);
  pc_asset_release(receiver->incoming);
  receiver->incoming = NULL;
  receiver->received = 0;
  memset(&receiver->hash, 0, sizeof receiver->hash);
  memset(receiver->expected_hash, 0, sizeof receiver->expected_hash);
}

static pc_asset_event_t result_of(const pc_asset_metadata_t* metadata, pc_asset_result_t result) {
  pc_asset_event_t event = {.has_result = true, .result = result, .bytes = metadata->bytes};
  memcpy(event.name, metadata->name, sizeof event.name);
  return event;
}

pc_asset_event_t pc_asset_receive_begin(pc_asset_receiver_t* receiver, const pc_asset_begin_t* begin) {
  pc_asset_receive_disconnect(receiver);
  pc_asset_metadata_t metadata = {.width = begin->width, .height = begin->height, .frames = begin->frames, .bytes = begin->bytes};
  /* The caller supplies decoded messages. Still bound the borrowed name before copying it. */
  if (!pc_asset_name_valid(begin->name.text, begin->name.length)) {
    return (pc_asset_event_t){0};
  }
  memcpy(metadata.name, begin->name.text, begin->name.length);
  const bool replacing = pc_asset_store_find(receiver->store, metadata.name) != NULL;
  if (replacing && !pc_asset_store_remove(receiver->store, metadata.name)) {
    return result_of(&metadata, PC_ASSET_FAILED);
  }
  pc_asset_event_t event = {.changed = replacing};
  if (receiver->store->count >= PC_ASSET_MAX_HELD || metadata.bytes > PC_ASSET_BUDGET_BYTES - receiver->store->bytes) {
    event = result_of(&metadata, PC_ASSET_NO_SPACE);
    event.changed = replacing;
    return event;
  }
  receiver->incoming = pc_asset_create(receiver->store, &metadata);
  /* A removed asset's memory is free only once every reader has let go of it. The table has room, so wait for that
   * hand-back and try once more: a begin that follows a drop finds the dropped room free (AC-6). */
  if (receiver->incoming == NULL && receiver->store->allocator.reclaim != NULL && receiver->store->allocator.reclaim()) {
    receiver->incoming = pc_asset_create(receiver->store, &metadata);
  }
  if (receiver->incoming == NULL) {
    event = result_of(&metadata, PC_ASSET_NO_SPACE);
    event.changed = replacing;
    return event;
  }
  if (!pc_asset_write_begin(&receiver->writer, receiver->store, &metadata)) {
    event = result_of(&metadata, PC_ASSET_FAILED);
    event.changed = replacing;
    pc_asset_receive_disconnect(receiver);
    return event;
  }
  pc_sha256_init(&receiver->hash);
  memcpy(receiver->expected_hash, begin->sha256, sizeof receiver->expected_hash);
  return event;
}

static pc_asset_event_t finish_with(pc_asset_receiver_t* receiver, pc_asset_result_t result) {
  const pc_asset_event_t event = result_of(&receiver->incoming->metadata, result);
  pc_asset_receive_disconnect(receiver);
  return event;
}

pc_asset_event_t pc_asset_receive_chunk(pc_asset_receiver_t* receiver, const pc_asset_chunk_t* chunk) {
  if (receiver->incoming == NULL) {
    receiver->ignored_chunks++;
    return (pc_asset_event_t){0};
  }
  pc_stored_asset_t* asset = receiver->incoming;
  if (chunk->offset != receiver->received || chunk->data == NULL || chunk->length == 0U || chunk->length > PC_ASSET_CHUNK_BYTES ||
      chunk->length > asset->metadata.bytes - receiver->received) {
    return finish_with(receiver, PC_ASSET_CORRUPT);
  }
  if (!pc_asset_write_chunk(&receiver->writer, chunk->data, chunk->length)) {
    return finish_with(receiver, PC_ASSET_FAILED);
  }
  memcpy(asset->pixels + receiver->received, chunk->data, chunk->length);
  pc_sha256_update(&receiver->hash, chunk->data, chunk->length);
  receiver->received += (uint32_t)chunk->length;
  if (receiver->received < asset->metadata.bytes) {
    return (pc_asset_event_t){0};
  }
  uint8_t digest[PC_SHA256_BYTES];
  pc_sha256_finish(&receiver->hash, digest);
  if (memcmp(digest, receiver->expected_hash, sizeof digest) != 0) {
    return finish_with(receiver, PC_ASSET_CORRUPT);
  }
  if (!pc_asset_write_commit(&receiver->writer)) {
    return finish_with(receiver, PC_ASSET_FAILED);
  }
  /* Admission reserved this space at begin, and no other writer mutates the table during a transfer. */
  if (!pc_asset_store_publish(receiver->store, asset)) {
    return finish_with(receiver, PC_ASSET_FAILED);
  }
  pc_asset_event_t event = result_of(&asset->metadata, PC_ASSET_STORED);
  event.changed = true;
  receiver->incoming = NULL; /* the table now owns the reference */
  pc_asset_receive_disconnect(receiver);
  return event;
}

pc_asset_event_t pc_asset_receive_drop(pc_asset_receiver_t* receiver, const pc_asset_drop_t* drop) {
  pc_asset_event_t event = {0};
  for (size_t i = 0; i < drop->count && i < PC_ASSET_MAX_HELD; i++) {
    const pc_text_t* name = &drop->names[i];
    if (!pc_asset_name_valid(name->text, name->length)) {
      continue;
    }
    char terminated[PC_ASSET_NAME_MAX + 1U] = {0};
    memcpy(terminated, name->text, name->length);
    if (receiver->incoming != NULL && strcmp(receiver->incoming->metadata.name, terminated) == 0) {
      pc_asset_receive_disconnect(receiver);
    }
    if (pc_asset_store_remove(receiver->store, terminated)) {
      event.removed++;
      event.changed = true;
    }
  }
  return event;
}
