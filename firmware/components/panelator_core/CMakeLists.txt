# One file for both builds: ESP-IDF registers the component; the host project (firmware/test/host)
# compiles the same sources itself. The font tables are generated into the build directory (spec 128 AC-6).
set(fonts_c "${CMAKE_CURRENT_BINARY_DIR}/pc_fonts_generated.c")
set(font_dir "${CMAKE_CURRENT_LIST_DIR}/../../../sdk/conformance/fonts")
set(font_gen "${CMAKE_CURRENT_LIST_DIR}/../../scripts/gen_fonts.py")
idf_component_register(SRCS "panelator_core.c" "pc_panel.c" "pc_fb.c" "pc_pacing.c" "pc_pattern.c" "pc_compose.c" "pc_sha256.c"
                            "pc_asset_store.c" "pc_asset_receiver.c" "pc_asset_lines.c" "pc_lines.c" "pc_net.c" "pc_cbor.c" "pc_cbor_msg.c" "pc_store.c" "pc_screen_lines.c" "pc_config_depth.c" "pc_net_lines.c" "pc_clock.c" "pc_tz.c" "pc_read_ahead.c" "pc_time_lines.c" "pc_hub75.c" "pc_setup.c" "pc_button.c" "third_party/qrcodegen/qrcodegen.c" "provisioning/pc_ap_addr.c" "provisioning/pc_dns.c" "provisioning/pc_form.c" "provisioning/pc_page.c" "wasm/pc_layer.c" "wasm/pc_text.c" "${fonts_c}"
                       INCLUDE_DIRS "include" "provisioning" "wasm")
if(NOT CMAKE_BUILD_EARLY_EXPANSION)
  idf_build_get_property(python PYTHON)
  add_custom_command(OUTPUT "${fonts_c}"
    COMMAND ${python} "${font_gen}" "${font_dir}/spleen-5x8.bdf" "${font_dir}/spleen-8x16.bdf" "${font_dir}/unifont-18.0.02.bdf.gz" "${font_dir}/unscii-8.hex" "${fonts_c}"
    DEPENDS "${font_gen}" "${font_dir}/spleen-5x8.bdf" "${font_dir}/spleen-8x16.bdf" "${font_dir}/unifont-18.0.02.bdf.gz" "${font_dir}/unscii-8.hex"
    VERBATIM)
endif()
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror)
# Project Nayuki's QR code library, vendored unchanged: not ours to hold to our warnings (spec 235 AC-11).
target_include_directories(${COMPONENT_LIB} PRIVATE "third_party/qrcodegen")
set_source_files_properties("third_party/qrcodegen/qrcodegen.c" PROPERTIES COMPILE_OPTIONS "-w")
