# The panel (spec 123 AC-2, AC-4, AC-5): the configuration of the build, and the glue to the HUB75 DMA library.
# panel_hub75.cpp is the only file of the firmware that includes the library; the component manager fetches it
# (idf_component.yml) and adds it to this component's requirements.
idf_component_register(SRCS "panel_config.c" "panel_hub75.cpp" INCLUDE_DIRS "include" REQUIRES board panelator_core PRIV_REQUIRES esp_timer heap)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
