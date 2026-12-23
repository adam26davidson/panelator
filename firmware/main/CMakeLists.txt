set(tables "${CMAKE_CURRENT_BINARY_DIR}/pn_tables_generated.c")
set(dump_srcs "")
if(CONFIG_PANELATOR_FRAME_DUMP)
  set(dump_srcs "frame_dump.c")
endif()
if(CONFIG_PANELATOR_PORTAL_DIAG)
  list(APPEND dump_srcs "portal_diag.c")
endif()
idf_component_register(SRCS ${dump_srcs} "main.c" "render.c" "tasks.c" "net.c" "relay.c" "board_time.c" "button.c" "provisioning/setup_state.c" "provisioning/identity.c" "provisioning/portal.c" "provisioning/wipe.c" "wasm/pn_platform.c" "wasm/pn_runtime.c" "wasm/pn_screen.c" "wasm/pn_assets.c" "wasm/pn_aot_memory.c"
                            "${tables}"
                       INCLUDE_DIRS "." "wasm"
                       REQUIRES board panel panelator_core wasm storage nvs_flash esp_psram esp_timer spi_flash esp_system heap pthread
                                esp_hw_support esp_mm soc
                                esp_wifi esp_netif esp_event tcp_transport esp-tls mbedtls esp_http_server lwip driver vfs)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
target_compile_definitions(${COMPONENT_LIB} PRIVATE PANELATOR_COMMIT="${PANELATOR_COMMIT}")

# AOT code on the ESP32-S3: wasm/pn_aot_memory.c replaces these functions of WAMR's ESP-IDF port, and says why.
if(CONFIG_PANELATOR_WASM_MODE_AOT)
  foreach(f os_mmap os_munmap os_get_dbus_mirror os_dcache_flush)
    target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=${f}" "-Wl,--undefined=__wrap_${f}")
  endforeach()
endif()

# What the image embeds (spec 128 AC-6, AC-9, AC-12): build.sh puts the modules under target/firmware/ before the build.
if(NOT CMAKE_BUILD_EARLY_EXPANSION)
  idf_build_get_property(python PYTHON)
  # IDF 5.5's .flash.rodata also collects .ctors, whose input flags make the output writable in the ELF.
  # Explicitly declare the output READONLY at link time (not by rewriting the ELF after linking). These bytes
  # are already flash-mapped; constructors are read, never modified. Keep IDF's complete layout and ldgen
  # mappings, changing only this output qualifier. Fail closed if the pinned IDF's template contract changes.
  idf_build_get_property(idf_templates __LDGEN_TEMPLATES)
  list(LENGTH idf_templates template_count)
  if(NOT template_count EQUAL 1)
    message(FATAL_ERROR "flash font storage: expected one IDF linker template, got ${idf_templates}")
  endif()
  list(GET idf_templates 0 idf_template)
  set(readonly_template "${CMAKE_CURRENT_BINARY_DIR}/sections-readonly.ld.in")
  set(readonly_script [=[
import pathlib, re, sys
source, target = map(pathlib.Path, sys.argv[1:])
text, count = re.subn(r"(?m)^([ \t]*\.flash\.rodata)([ \t]*):", r"\1 (READONLY)\2:", source.read_text())
if count != 1:
    sys.exit(f"{source}: expected exactly one .flash.rodata output section, got {count}")
target.write_text(text)
]=])
  set(readonly_generator "${CMAKE_CURRENT_BINARY_DIR}/flash_readonly.py")
  file(WRITE "${readonly_generator}" "${readonly_script}")
  add_custom_command(OUTPUT "${readonly_template}"
    COMMAND ${python} "${readonly_generator}" "${idf_template}" "${readonly_template}"
    DEPENDS "${idf_template}" "${readonly_generator}" VERBATIM)
  add_custom_target(flash_readonly_template DEPENDS "${readonly_template}")
  add_dependencies(${COMPONENT_LIB} flash_readonly_template)
  idf_build_set_property(__LDGEN_TEMPLATES "${readonly_template}")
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
  foreach(m spike-clock spike-scroll spike-image clock image overrun conf-text conf-motion text-cost)
    if(NOT EXISTS "${modules}/${m}.${ext}")
      message(FATAL_ERROR "${modules}/${m}.${ext} is missing: build with firmware/scripts/build.sh")
    endif()
    list(APPEND module_args --module "${m}=${modules}/${m}.${ext}")
    list(APPEND module_files "${modules}/${m}.${ext}")
  endforeach()
  file(GLOB scene_files "${root}/sdk/conformance/scenes/*.json" "${root}/firmware/scenes/*.json")
  set(test_widget "")
  if(CONFIG_PANELATOR_FRAME_DUMP)
    set(test_widget --test-widget)
  endif()
  add_custom_command(OUTPUT "${tables}"
    COMMAND ${python} "${CMAKE_CURRENT_LIST_DIR}/../scripts/gen_tables.py" --conformance "${root}/sdk/conformance"
            --scenes "${root}/firmware/scenes" --wasm-dir "${root}/target/firmware/modules"
            --widget "clock=${root}/widgets/clock/manifest.json" --widget "image=${root}/widgets/image/manifest.json" --live "${CONFIG_PANELATOR_LIVE_SCENE}" ${test_widget} --out "${tables}" ${module_args}
    DEPENDS "${CMAKE_CURRENT_LIST_DIR}/../scripts/gen_tables.py" ${module_files} ${scene_files}
            "${root}/sdk/conformance/assets/spike-image.rgb" "${root}/widgets/clock/manifest.json"
            "${root}/widgets/image/manifest.json" "${root}/sdk/conformance/assets/image-still-64x32.rgb"
            "${root}/sdk/conformance/assets/image-gif-64x32.rgb" "${root}/sdk/conformance/assets/image-still-8x8.rgb"
            "${root}/sdk/conformance/assets/image-gif-8x8.rgb"
    VERBATIM)
endif()
