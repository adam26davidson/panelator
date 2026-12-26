cmake_minimum_required(VERSION 3.16)
project(panelator_host_tests C ASM)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

set(FIRMWARE ${CMAKE_CURRENT_LIST_DIR}/../..)
set(ROOT ${FIRMWARE}/..)
set(WIDGETS ${ROOT}/target/widgets CACHE PATH "the modules sdk/rust/build-widgets.sh writes")
set(FIXTURES ${CMAKE_BINARY_DIR}/fixtures CACHE PATH "the assembled WAT fixtures")
find_package(Python3 REQUIRED COMPONENTS Interpreter)
find_package(Threads REQUIRED)

# WAMR, at the one commit of firmware/wamr-commit.txt, fetched into the build directory.
file(STRINGS ${FIRMWARE}/wamr-commit.txt WAMR_COMMIT LIMIT_COUNT 1)
set(WAMR_ROOT_DIR ${CMAKE_BINARY_DIR}/wamr-${WAMR_COMMIT})
if(NOT EXISTS ${WAMR_ROOT_DIR}/build-scripts/runtime_lib.cmake)
  file(REMOVE_RECURSE ${WAMR_ROOT_DIR})
  execute_process(COMMAND git init -q ${WAMR_ROOT_DIR} COMMAND_ERROR_IS_FATAL ANY)
  execute_process(COMMAND git -C ${WAMR_ROOT_DIR} fetch -q --depth 1 https://github.com/bytecodealliance/wasm-micro-runtime
                          ${WAMR_COMMIT} COMMAND_ERROR_IS_FATAL ANY)
  execute_process(COMMAND git -C ${WAMR_ROOT_DIR} checkout -q FETCH_HEAD COMMAND_ERROR_IS_FATAL ANY)
endif()

# The fast interpreter and the features of the ABI document's "Module form and limits", no others. The thread manager
# is there only so that a running instance can be terminated; shared memory and every thread library are off.
set(WAMR_BUILD_PLATFORM linux)
set(WAMR_BUILD_TARGET X86_64)
foreach(on INTERP FAST_INTERP BULK_MEMORY REF_TYPES THREAD_MGR)
  set(WAMR_BUILD_${on} 1)
endforeach()
foreach(off AOT JIT FAST_JIT LIBC_BUILTIN LIBC_WASI SIMD SHARED_MEMORY LIB_PTHREAD LIB_WASI_THREADS MULTI_MODULE GC
            EXCE_HANDLING MEMORY64 MULTI_MEMORY TAIL_CALL SHRUNK_MEMORY MINI_LOADER)
  set(WAMR_BUILD_${off} 0)
endforeach()
# Software bounds checks, as on the board.
set(WAMR_DISABLE_HW_BOUND_CHECK 1)
include(${WAMR_ROOT_DIR}/build-scripts/runtime_lib.cmake)
add_library(vmlib STATIC ${WAMR_RUNTIME_LIB_SOURCE})
# WAMR is not ours to hold to our warnings or sanitizers.
target_compile_options(vmlib PRIVATE -w -O2)
target_link_libraries(vmlib PUBLIC Threads::Threads m ${CMAKE_DL_LIBS})

set(OURS -Wall -Wextra -Werror -fsanitize=address,undefined -fno-sanitize-recover=undefined -fno-omit-frame-pointer)
add_link_options(-fsanitize=address,undefined)

enable_testing()

add_library(unity STATIC third_party/unity/unity.c)
target_include_directories(unity PUBLIC third_party/unity)
target_compile_definitions(unity PUBLIC UNITY_INCLUDE_DOUBLE)
# The vendored library is not ours to hold to our warnings.
target_compile_options(unity PRIVATE -w)

# Every portable component: no ESP-IDF header, compiled here with the host compiler.
set(CORE ${FIRMWARE}/components/panelator_core)
set(FONTS ${ROOT}/sdk/conformance/fonts)
set(FONTS_C ${CMAKE_BINARY_DIR}/pc_fonts_generated.c)
add_custom_command(OUTPUT ${FONTS_C}
  COMMAND ${Python3_EXECUTABLE} ${FIRMWARE}/scripts/gen_fonts.py ${FONTS}/spleen-5x8.bdf ${FONTS}/spleen-8x16.bdf ${FONTS_C}
  DEPENDS ${FIRMWARE}/scripts/gen_fonts.py ${FONTS}/spleen-5x8.bdf ${FONTS}/spleen-8x16.bdf VERBATIM)
add_library(panelator_core STATIC ${CORE}/panelator_core.c ${CORE}/pc_panel.c ${CORE}/pc_fb.c ${CORE}/pc_pacing.c
  ${CORE}/pc_asset_store.c ${CORE}/pc_asset_receiver.c ${CORE}/pc_asset_lines.c ${CORE}/pc_pattern.c ${CORE}/pc_compose.c ${CORE}/pc_sha256.c ${CORE}/pc_lines.c ${CORE}/pc_net.c
  ${CORE}/pc_cbor.c ${CORE}/pc_cbor_msg.c ${CORE}/pc_store.c ${CORE}/pc_screen_lines.c ${CORE}/pc_config_depth.c ${CORE}/pc_net_lines.c ${CORE}/pc_clock.c ${CORE}/pc_tz.c ${CORE}/pc_read_ahead.c ${CORE}/pc_time_lines.c ${CORE}/pc_hub75.c ${CORE}/wasm/pc_layer.c
  ${CORE}/wasm/pc_text.c ${FONTS_C})
target_include_directories(panelator_core PUBLIC ${CORE}/include ${CORE}/wasm)
# The portal's portable parts (spec 235 AC-7, AC-8).
target_sources(panelator_core PRIVATE ${CORE}/provisioning/pc_ap_addr.c ${CORE}/provisioning/pc_dns.c ${CORE}/provisioning/pc_form.c ${CORE}/provisioning/pc_page.c ${CORE}/provisioning/pc_portal_channel.c)
target_include_directories(panelator_core PUBLIC ${CORE}/provisioning)
# The setup screens and the button, and the vendored QR code library (not ours to hold to our warnings).
target_sources(panelator_core PRIVATE ${CORE}/pc_setup.c ${CORE}/pc_button.c ${CORE}/third_party/qrcodegen/qrcodegen.c)
target_include_directories(panelator_core PUBLIC ${CORE}/third_party/qrcodegen)
set_source_files_properties(${CORE}/third_party/qrcodegen/qrcodegen.c PROPERTIES COMPILE_OPTIONS -w)
target_compile_options(panelator_core PRIVATE ${OURS})

# The widget host.
set(WH ${FIRMWARE}/components/wasm)
add_library(widget_host STATIC ${WH}/wh_scene.c ${WH}/wh_imports.c ${WH}/wh_load.c ${WH}/wh_inspect.c ${WH}/wh_conformance.c ${WH}/wh_screen.c)
target_include_directories(widget_host PUBLIC ${WH}/include)
target_include_directories(widget_host SYSTEM PRIVATE ${WAMR_ROOT_DIR}/core/iwasm/include ${WAMR_ROOT_DIR}/core/iwasm/interpreter
  ${WAMR_ROOT_DIR}/core/iwasm/common ${WAMR_ROOT_DIR}/core/shared/utils ${WAMR_ROOT_DIR}/core/shared/platform/include
  ${WAMR_ROOT_DIR}/core/shared/platform/linux ${WAMR_ROOT_DIR}/core)
target_link_libraries(widget_host PUBLIC panelator_core PRIVATE vmlib)
target_compile_options(widget_host PRIVATE ${OURS})
# The host tests build the profile in, so that its code compiles and runs under the sanitizers.
target_compile_definitions(widget_host PRIVATE WH_PROFILE=1)

# The tables of the scenes, with the widgets and the fixtures as modules.
set(MODULES spike-clock spike-scroll spike-image clock image)
set(MODULE_ARGS "")
set(MODULE_FILES "")
foreach(m ${MODULES})
  list(APPEND MODULE_ARGS --module ${m}=${WIDGETS}/${m}.wasm)
  list(APPEND MODULE_FILES ${WIDGETS}/${m}.wasm)
endforeach()
file(GLOB FIXTURE_SOURCES ${CMAKE_CURRENT_LIST_DIR}/fixtures/*.wat)
foreach(wat ${FIXTURE_SOURCES})
  get_filename_component(name ${wat} NAME_WE)
  list(APPEND MODULE_ARGS --module ${name}=${FIXTURES}/${name}.wasm)
  list(APPEND MODULE_FILES ${FIXTURES}/${name}.wasm)
endforeach()
set(TABLES_C ${CMAKE_BINARY_DIR}/pn_tables_generated.c)
set(GOLDEN_H ${CMAKE_BINARY_DIR}/golden_generated.h)
add_custom_command(OUTPUT ${TABLES_C} ${GOLDEN_H}
  COMMAND ${Python3_EXECUTABLE} -B ${FIRMWARE}/scripts/gen_tables.py --conformance ${ROOT}/sdk/conformance --live spike
          --widget clock=${ROOT}/widgets/clock/manifest.json --widget image=${ROOT}/widgets/image/manifest.json --out ${TABLES_C} --golden ${GOLDEN_H} ${MODULE_ARGS}
  DEPENDS ${FIRMWARE}/scripts/gen_tables.py ${ROOT}/widgets/clock/manifest.json ${ROOT}/widgets/image/manifest.json ${ROOT}/sdk/conformance/config/vectors.json
          ${MODULE_FILES} VERBATIM)
add_custom_target(gen_pn_tables DEPENDS ${TABLES_C} ${GOLDEN_H})
add_library(pn_tables STATIC ${TABLES_C})
add_dependencies(pn_tables gen_pn_tables)
target_include_directories(pn_tables PUBLIC ${CMAKE_BINARY_DIR})
target_link_libraries(pn_tables PUBLIC widget_host)
target_compile_options(pn_tables PRIVATE ${OURS})

add_executable(test_panelator_core test_panelator_core.c)
target_link_libraries(test_panelator_core PRIVATE panelator_core unity)
target_compile_options(test_panelator_core PRIVATE ${OURS})
add_test(NAME panelator_core COMMAND test_panelator_core)

add_executable(test_panelator_panel test_panelator_panel.c)
target_link_libraries(test_panelator_panel PRIVATE panelator_core unity)
target_compile_options(test_panelator_panel PRIVATE ${OURS})
add_test(NAME panelator_panel COMMAND test_panelator_panel)

add_executable(test_hub75 test_hub75.c)
target_link_libraries(test_hub75 PRIVATE panelator_core unity)
target_compile_options(test_hub75 PRIVATE ${OURS})
add_test(NAME hub75 COMMAND test_hub75)

add_executable(test_network test_network.c)
target_link_libraries(test_network PRIVATE panelator_core unity)
target_compile_options(test_network PRIVATE ${OURS})
add_test(NAME network COMMAND test_network)

add_executable(test_read_ahead test_read_ahead.c)
target_link_libraries(test_read_ahead PRIVATE panelator_core unity)
target_compile_options(test_read_ahead PRIVATE ${OURS})
add_test(NAME read_ahead COMMAND test_read_ahead)

# The fixtures of schemas/product/, as C tables (spec 224 AC-4), and the tz vectors (spec 247 AC-5). One custom target
# makes the file and one library holds it, so that a parallel build runs the generator once (spec 247 AC-2).
set(FIXTURE_DIR ${ROOT}/schemas/product/fixtures)
file(GLOB FIXTURE_FILES ${FIXTURE_DIR}/*)
set(SCENE_VECTORS ${ROOT}/sdk/conformance/screen-scene/vectors.json)
set(TZ_VECTORS ${CMAKE_CURRENT_LIST_DIR}/fixtures/tz-offsets.json)
set(FIXTURE_TABLES_C ${CMAKE_BINARY_DIR}/fixture_tables_generated.c)
add_custom_command(OUTPUT ${FIXTURE_TABLES_C}
  COMMAND ${Python3_EXECUTABLE} -B ${FIRMWARE}/scripts/gen_fixture_tables.py --fixtures ${FIXTURE_DIR} --vectors ${SCENE_VECTORS}
          --tz-vectors ${TZ_VECTORS} --out ${FIXTURE_TABLES_C}
  DEPENDS ${FIRMWARE}/scripts/gen_fixture_tables.py ${FIXTURE_FILES} ${SCENE_VECTORS} ${TZ_VECTORS} VERBATIM)
add_custom_target(gen_fixture_tables_c DEPENDS ${FIXTURE_TABLES_C})
add_library(fixture_tables STATIC ${FIXTURE_TABLES_C})
add_dependencies(fixture_tables gen_fixture_tables_c)
target_include_directories(fixture_tables PUBLIC ${CMAKE_CURRENT_LIST_DIR} ${CORE}/include)
target_compile_options(fixture_tables PRIVATE ${OURS})

add_executable(test_messages test_messages.c)
target_link_libraries(test_messages PRIVATE fixture_tables panelator_core unity)
target_compile_options(test_messages PRIVATE ${OURS})
add_test(NAME messages COMMAND test_messages)

add_executable(test_codec test_codec.c)
target_link_libraries(test_codec PRIVATE fixture_tables panelator_core unity)
target_compile_options(test_codec PRIVATE ${OURS})
add_test(NAME codec COMMAND test_codec)

add_executable(test_time test_time.c)
target_link_libraries(test_time PRIVATE fixture_tables panelator_core unity)
target_compile_options(test_time PRIVATE ${OURS})
add_test(NAME time COMMAND test_time)

add_executable(test_provisioning test_provisioning.c)
target_link_libraries(test_provisioning PRIVATE panelator_core unity)
target_compile_options(test_provisioning PRIVATE ${OURS})
add_test(NAME provisioning COMMAND test_provisioning)
add_test(NAME gen_fixture_tables COMMAND ${Python3_EXECUTABLE} -B ${FIRMWARE}/scripts/test_gen_fixture_tables.py)
add_test(NAME check_generator_targets COMMAND ${Python3_EXECUTABLE} -B ${FIRMWARE}/scripts/test_check_generator_targets.py)

add_executable(test_asset_receiver test_asset_receiver.c)
target_link_libraries(test_asset_receiver PRIVATE panelator_core unity)
target_compile_definitions(test_asset_receiver PRIVATE _POSIX_C_SOURCE=200809L _DEFAULT_SOURCE)
target_compile_options(test_asset_receiver PRIVATE ${OURS})
add_test(NAME asset_receiver COMMAND test_asset_receiver)

# The device's asset mailbox and bounded reclaim wait (spec 376 AC-6, AC-12), not a replacement reclaim hook.
add_executable(test_pn_assets test_pn_assets.c asset_stubs/asset_stubs.c ${FIRMWARE}/main/wasm/pn_assets.c)
target_include_directories(test_pn_assets PRIVATE asset_stubs ${FIRMWARE}/main/wasm)
target_link_libraries(test_pn_assets PRIVATE panelator_core unity)
target_compile_definitions(test_pn_assets PRIVATE _POSIX_C_SOURCE=200809L _DEFAULT_SOURCE)
target_compile_options(test_pn_assets PRIVATE ${OURS})
# Separate processes isolate the production static state without exposing a test-only reset API.
foreach(scenario boot drop replace timeout stale)
  add_test(NAME pn_assets_${scenario} COMMAND test_pn_assets ${scenario})
  set_tests_properties(pn_assets_${scenario} PROPERTIES TIMEOUT 5)
endforeach()

add_executable(test_asset_store test_asset_store.c)
target_link_libraries(test_asset_store PRIVATE panelator_core unity)
target_compile_definitions(test_asset_store PRIVATE _POSIX_C_SOURCE=200809L _DEFAULT_SOURCE)
target_compile_options(test_asset_store PRIVATE ${OURS})
add_test(NAME asset_store COMMAND test_asset_store)

add_executable(test_screen_store test_screen_store.c)
target_link_libraries(test_screen_store PRIVATE panelator_core unity)
target_compile_definitions(test_screen_store PRIVATE _POSIX_C_SOURCE=200809L _DEFAULT_SOURCE)
target_compile_options(test_screen_store PRIVATE ${OURS})
add_test(NAME screen_store COMMAND test_screen_store)

add_executable(test_setup test_setup.c)
target_link_libraries(test_setup PRIVATE panelator_core unity)
target_compile_options(test_setup PRIVATE ${OURS})
add_test(NAME setup COMMAND test_setup)

add_executable(test_drawing test_drawing.c)
target_link_libraries(test_drawing PRIVATE panelator_core unity)
target_compile_options(test_drawing PRIVATE ${OURS})
add_test(NAME drawing COMMAND test_drawing)

add_executable(test_widget_host test_widget_host.c host_platform.c)
target_compile_definitions(test_widget_host PRIVATE _POSIX_C_SOURCE=200809L)
target_include_directories(test_widget_host PRIVATE ${CMAKE_BINARY_DIR} ${CMAKE_CURRENT_LIST_DIR})
target_link_libraries(test_widget_host PRIVATE pn_tables widget_host unity)
add_dependencies(test_widget_host gen_pn_tables)
target_compile_options(test_widget_host PRIVATE ${OURS})
add_test(NAME widget_host COMMAND test_widget_host)

add_executable(test_screen_scene test_screen_scene.c host_platform.c)
target_compile_definitions(test_screen_scene PRIVATE _POSIX_C_SOURCE=200809L)
target_include_directories(test_screen_scene PRIVATE ${CMAKE_BINARY_DIR} ${CMAKE_CURRENT_LIST_DIR})
target_link_libraries(test_screen_scene PRIVATE pn_tables fixture_tables widget_host unity)
add_dependencies(test_screen_scene gen_pn_tables)
target_compile_options(test_screen_scene PRIVATE ${OURS})
add_test(NAME screen_scene COMMAND test_screen_scene)

add_test(NAME gen_tables COMMAND ${Python3_EXECUTABLE} -B ${FIRMWARE}/scripts/test_gen_tables.py)

# The AOT compile script refuses a module whose declared memory limits break the rule, before wamrc (spec 130 AC-6).
add_test(NAME compile_aot COMMAND ${CMAKE_CURRENT_LIST_DIR}/test_compile_aot.sh ${FIRMWARE}/scripts/wasm/compile-aot.sh ${FIXTURES})

# build-wamrc.sh stops when its edit of WAMR's compiler is incomplete (spec 321).
add_test(NAME build_wamrc COMMAND ${CMAKE_CURRENT_LIST_DIR}/test_build_wamrc.sh ${FIRMWARE}/scripts/build-wamrc.sh)

add_executable(test_screen_fallback test_screen_fallback.c)
target_link_libraries(test_screen_fallback PRIVATE widget_host panelator_core unity)
target_compile_definitions(test_screen_fallback PRIVATE _POSIX_C_SOURCE=200809L _DEFAULT_SOURCE)
target_compile_options(test_screen_fallback PRIVATE ${OURS})
add_test(NAME screen_fallback COMMAND test_screen_fallback)

# The start-up of the device's runtime (spec 327), its production source over stubbed dependencies: with the widgets and
# with the pattern.
foreach(content widgets pattern)
  set(t test_runtime_start_${content})
  add_executable(${t} test_runtime_start.c runtime_stubs/runtime_stubs.c ${FIRMWARE}/main/wasm/pn_runtime.c)
  target_include_directories(${t} PRIVATE runtime_stubs ${FIRMWARE}/main/wasm ${WH}/include)
  target_link_libraries(${t} PRIVATE panelator_core unity)
  target_compile_options(${t} PRIVATE ${OURS})
  add_test(NAME runtime_start_${content} COMMAND ${t})
endforeach()
target_compile_definitions(test_runtime_start_widgets PRIVATE CONFIG_PANELATOR_CONTENT_WIDGETS=1)
