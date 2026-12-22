#include "pc_asset_store.h"

bool pc_asset_name_valid(const char* name, size_t length) {
  if (name == NULL || length == 0U || length > PC_ASSET_NAME_MAX) {
    return false;
  }
  for (size_t i = 0; i < length; i++) {
    const unsigned char c = (unsigned char)name[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || (i > 0U && c == '-'))) {
      return false;
    }
  }
  return true;
}

bool pc_asset_size(uint32_t width, uint32_t height, uint32_t frames, uint32_t* bytes) {
  if (bytes == NULL || width == 0U || width > 4096U || height == 0U || height > 4096U || frames == 0U || frames > PC_ASSET_MAX_FRAMES) {
    return false;
  }
  const uint64_t product = (uint64_t)width * height * 3U * frames;
  if (product > PC_ASSET_MAX_BYTES) {
    return false;
  }
  *bytes = (uint32_t)product;
  return true;
}
