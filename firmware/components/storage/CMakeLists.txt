# LittleFS on the `storage` partition, mounted into the VFS at /storage (spec 224 AC-1). No network header.
idf_component_register(SRCS "storage.c" INCLUDE_DIRS "include" REQUIRES panelator_core PRIV_REQUIRES esp_partition)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
