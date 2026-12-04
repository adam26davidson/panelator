idf_component_register(SRCS "main.c" "render.c" "tasks.c" INCLUDE_DIRS "." REQUIRES board panel panelator_core nvs_flash esp_psram esp_timer spi_flash esp_system heap)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
target_compile_definitions(${COMPONENT_LIB} PRIVATE PANELATOR_COMMIT="${PANELATOR_COMMIT}")
