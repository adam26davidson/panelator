cmake_minimum_required(VERSION 3.16)

# The commit this image is built from (spec 106 AC-2): PANELATOR_COMMIT when set, else git, else an error.
if(DEFINED ENV{PANELATOR_COMMIT} AND NOT "$ENV{PANELATOR_COMMIT}" STREQUAL "")
  if(NOT "$ENV{PANELATOR_COMMIT}" MATCHES "^[0-9a-f]+$")
    message(FATAL_ERROR "PANELATOR_COMMIT must be 40 lower-case hex digits, got '$ENV{PANELATOR_COMMIT}'")
  endif()
  string(LENGTH "$ENV{PANELATOR_COMMIT}" _commit_len)
  if(NOT _commit_len EQUAL 40)
    message(FATAL_ERROR "PANELATOR_COMMIT must be 40 hex digits, got ${_commit_len}")
  endif()
  set(PANELATOR_COMMIT "$ENV{PANELATOR_COMMIT}")
  # build.sh sets this only beside a commit it read from git itself, never beside a caller's.
  if("$ENV{PANELATOR_COMMIT_DIRTY}" STREQUAL "1")
    string(APPEND PANELATOR_COMMIT "-dirty")
  endif()
else()
  execute_process(COMMAND git rev-parse HEAD WORKING_DIRECTORY "${CMAKE_CURRENT_LIST_DIR}"
                  OUTPUT_VARIABLE _head OUTPUT_STRIP_TRAILING_WHITESPACE RESULT_VARIABLE _head_rc ERROR_QUIET)
  if(NOT _head_rc EQUAL 0 OR _head STREQUAL "")
    message(FATAL_ERROR "Cannot tell which commit this is: set PANELATOR_COMMIT to the 40 hex digits of the commit, or build inside a git checkout")
  endif()
  execute_process(COMMAND git diff-index --quiet HEAD -- WORKING_DIRECTORY "${CMAKE_CURRENT_LIST_DIR}" RESULT_VARIABLE _dirty_rc ERROR_QUIET)
  if(_dirty_rc EQUAL 0)
    set(PANELATOR_COMMIT "${_head}")
  else()
    set(PANELATOR_COMMIT "${_head}-dirty")
  endif()
endif()
message(STATUS "panelator commit: ${PANELATOR_COMMIT}")

# The execution mode (spec 128 AC-2): build.sh passes PANELATOR_WASM_MODE. Each mode names its own sdkconfig, so a cached path
# from the other mode never wins; aot also has its own defaults.
set(SDKCONFIG_DEFAULTS "${CMAKE_CURRENT_LIST_DIR}/sdkconfig.defaults")
if("$ENV{PANELATOR_WASM_MODE}" STREQUAL "aot")
  list(APPEND SDKCONFIG_DEFAULTS "${CMAKE_CURRENT_LIST_DIR}/sdkconfig.defaults.aot")
  set(SDKCONFIG "${CMAKE_CURRENT_LIST_DIR}/build/sdkconfig.aot")
else()
  set(SDKCONFIG "${CMAKE_CURRENT_LIST_DIR}/sdkconfig")
endif()

# The live scene and budget of a measurement run (spec 191 AC-5), written by build.sh.
if(EXISTS "${CMAKE_CURRENT_LIST_DIR}/build/sdkconfig.run")
  list(APPEND SDKCONFIG_DEFAULTS "${CMAKE_CURRENT_LIST_DIR}/build/sdkconfig.run")
endif()

# WAMR's options its Kconfig has none for: the thread manager only so that a running instance can be terminated; no
# SIMD; the module's memory is not shrunk, so its size is what the module declares.
set(WAMR_BUILD_THREAD_MGR 1)
set(WAMR_BUILD_SIMD 0)
set(WAMR_BUILD_SHRUNK_MEMORY 0)
set(WAMR_BUILD_BULK_MEMORY 1)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(panelator)

# WAMR's Xtensa relocator (put_imm16_to_addr) writes an int16 through a pointer into a buffer it reads back as int32.
# Under strict aliasing GCC drops the write whenever the field is not at address 3 mod 4, so AOT code runs with its
# literal loads unrelocated. WAMR is third-party C: build all of it without the assumption, in aot builds only.
if(CONFIG_WAMR_ENABLE_AOT)
  idf_component_get_property(wamr_lib wasm-micro-runtime COMPONENT_LIB)
  target_compile_options(${wamr_lib} PRIVATE -fno-strict-aliasing)
endif()
