# One file for both builds: ESP-IDF registers the component; the host project (firmware/test/host)
# compiles the same sources itself.
idf_component_register(SRCS "panelator_core.c" "pc_panel.c" "pc_fb.c" "pc_pacing.c" "pc_pattern.c" INCLUDE_DIRS "include")
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
