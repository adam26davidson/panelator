set(tables "${CMAKE_CURRENT_BINARY_DIR}/pn_tables_generated.c")
idf_component_register(SRCS "main.c" "render.c" "tasks.c" "wasm/pn_platform.c" "wasm/pn_runtime.c" "${tables}"
                       INCLUDE_DIRS "." "wasm"
                       REQUIRES board panel panelator_core wasm nvs_flash esp_psram esp_timer spi_flash esp_system heap pthread
                                esp_hw_support)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
target_compile_definitions(${COMPONENT_LIB} PRIVATE PANELATOR_COMMIT="${PANELATOR_COMMIT}")

# What the image embeds (spec 128 AC-6, AC-9, AC-12): build.sh puts the modules under target/firmware/ before the build.
if(NOT CMAKE_BUILD_EARLY_EXPANSION)
  idf_build_get_property(python PYTHON)
  set(root "${CMAKE_CURRENT_LIST_DIR}/../..")
  if(CONFIG_PANELATOR_WASM_MODE_AOT)
    set(modules "${root}/target/firmware/aot")
    set(ext aot)
  else()
    set(modules "${root}/target/firmware/modules")
    set(ext wasm)
  endif()
  set(module_args "")
  set(module_files "")
  foreach(m spike-clock spike-scroll spike-image overrun)
    if(NOT EXISTS "${modules}/${m}.${ext}")
      message(FATAL_ERROR "${modules}/${m}.${ext} is missing: build with firmware/scripts/build.sh")
    endif()
    list(APPEND module_args --module "${m}=${modules}/${m}.${ext}")
    list(APPEND module_files "${modules}/${m}.${ext}")
  endforeach()
  file(GLOB scene_files "${root}/sdk/conformance/scenes/*.json")
  add_custom_command(OUTPUT "${tables}"
    COMMAND ${python} "${CMAKE_CURRENT_LIST_DIR}/../scripts/gen_tables.py" --conformance "${root}/sdk/conformance"
            --live "${CONFIG_PANELATOR_LIVE_SCENE}" --out "${tables}" ${module_args}
    DEPENDS "${CMAKE_CURRENT_LIST_DIR}/../scripts/gen_tables.py" ${module_files} ${scene_files}
            "${root}/sdk/conformance/assets/spike-image.rgb"
    VERBATIM)
endif()
