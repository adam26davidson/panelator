# The widget host. One source list for both builds: the host project (firmware/test/host) compiles the same files.
idf_component_register(SRCS "wh_scene.c" "wh_imports.c" "wh_load.c" "wh_inspect.c" "wh_conformance.c"
                       INCLUDE_DIRS "include" REQUIRES panelator_core PRIV_REQUIRES wasm-micro-runtime)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
if(NOT CMAKE_BUILD_EARLY_EXPANSION)
  idf_component_get_property(wamr_lib wasm-micro-runtime COMPONENT_LIB)
  idf_component_get_property(wamr_dir wasm-micro-runtime COMPONENT_DIR)
  # wh_inspect.c reads WAMR's module structure: its headers (not held to our warnings) and exactly its definitions.
  target_include_directories(${COMPONENT_LIB} SYSTEM PRIVATE ${wamr_dir}/core ${wamr_dir}/core/iwasm/interpreter
    ${wamr_dir}/core/iwasm/aot ${wamr_dir}/core/iwasm/common ${wamr_dir}/core/shared/utils
    ${wamr_dir}/core/shared/platform/include ${wamr_dir}/core/shared/platform/esp-idf)
  target_compile_definitions(${COMPONENT_LIB} PRIVATE $<TARGET_PROPERTY:${wamr_lib},COMPILE_DEFINITIONS>)
endif()
