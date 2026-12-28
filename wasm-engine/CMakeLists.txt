# Builds the CSPro data entry engine for the browser: csentryKMP.js, csentryKMP.wasm and csentryKMP.data.
#
# The engine comes from .engine (see scripts/fetch-engine.mjs). Its libraries are described by CSPro's own
# CMake files, so this file lists only what is specific to the web: the port in port/ and the link options.

cmake_minimum_required(VERSION 3.22)
project(csentryKMP LANGUAGES C CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "Configure with the Emscripten toolchain: node scripts/build-engine.mjs")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(ENGINE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/.engine" CACHE PATH "The CSPro checkout made by fetch-engine")
set(CSPRO_DIR "${ENGINE_DIR}/cspro")

if(NOT EXISTS "${CSPRO_DIR}/engine/CMakeLists.txt")
    message(FATAL_ERROR "The engine source is missing. Run: node scripts/fetch-engine.mjs")
endif()


# ---------------------------------------------------------------------------------------------------
# settings shared with the engine's libraries
# ---------------------------------------------------------------------------------------------------

set(CSPRO_BUILD_WASM ON)

set(THIRD_PARTY_SOURCES_DIR "${ENGINE_DIR}/third_party/sources")
set(THIRD_PARTY_PREBUILT_INCLUDE_DIR "${ENGINE_DIR}/third_party/prebuilt/include")
set(THIRD_PARTY_PREBUILT_LIB_DIR "${ENGINE_DIR}/third_party/prebuilt/lib/wasm")
set(THIRD_PARTY_LIB_EXT "$<IF:$<CONFIG:Debug>,d.a,.a>")

include_directories(
    "${CSPRO_DIR}"
    "${THIRD_PARTY_PREBUILT_INCLUDE_DIR}"
    "${THIRD_PARTY_SOURCES_DIR}"
)

# Exceptions use WebAssembly's own instructions rather than JavaScript frames, which JavaScript Promise
# Integration (JSPI) requires: a call can be suspended only if every frame on its stack is WebAssembly.
set(EXCEPTION_OPTIONS -fwasm-exceptions -sWASM_LEGACY_EXCEPTIONS=0)

add_compile_options(
    ${EXCEPTION_OPTIONS}
    -Werror=return-type
    -Wno-switch
    -Wno-unused-value
    "$<$<COMPILE_LANGUAGE:CXX>:SHELL:-include \"${CMAKE_CURRENT_SOURCE_DIR}/port/compat/standard-headers.h\">"
)

# CSPro's synchronization code writes the names of its source files and functions to its log (__FILE__),
# and the compiler would put them into the engine with the folder that they are in. It is told to write
# them from the top of each tree: cspro/zSyncO/SyncRunner.cpp. The engine then holds no path of the
# computer that built it, and is the same whatever the folder that it is built in. Of two folders that
# both match, the compiler takes the longer one, so the engine source can be inside this folder or not.
get_filename_component(ENGINE_ROOT "${ENGINE_DIR}" ABSOLUTE)

add_compile_options(
    "-ffile-prefix-map=${ENGINE_ROOT}/="
    "-ffile-prefix-map=${CMAKE_CURRENT_SOURCE_DIR}/="
    "-ffile-prefix-map=${CMAKE_CURRENT_BINARY_DIR}/=build/"
)

# -O2 rather than CMake's -O3: the engine is smaller and downloads faster, with no measurable slowdown
set(CMAKE_C_FLAGS_RELEASE "-O2 -DNDEBUG")
set(CMAKE_CXX_FLAGS_RELEASE "-O2 -DNDEBUG")

add_compile_definitions(
    WASM=1
    CSPRO_NO_DLLS=1
    UNICODE=1
    _UNICODE=1
    SQLITE_USE_URI=1
)

# Encrypted data files (.csdbe) need a SQLite that can encrypt. The fork has one (SQLite3 Multiple
# Ciphers); the public source has plain SQLite, and an engine built from it reports that it cannot
# open an encrypted file.
if(EXISTS "${ENGINE_DIR}/third_party/sources/sqlite/sqlite3mc_amalgamation.c")
    add_compile_definitions(SQLITE_HAS_CODEC=1)
    set(ENGINE_HAS_ENCRYPTED_SQLITE ON)
else()
    set(ENGINE_HAS_ENCRYPTED_SQLITE OFF)
endif()


# ---------------------------------------------------------------------------------------------------
# the engine
# ---------------------------------------------------------------------------------------------------

set(ENGINE_LIBRARIES
    engine
    zAction zAppO zBridgeO zCaseO zConcatO zDataO zDictO zDiffO zEngineF zEngineO zExcelO zExportO
    zFormatterO zFormO zFreqO zHtml zIndexO zJavaScript zJson zListingO zLogicO zMapping zMarkdown
    zMessageO zMultimediaO zNetwork zPackO zParadataO zPlatformO zReformatO zReportO zSortO zSql zSyncO
    zToolsO zUtilF zUtilO zViewO zXml zZip
)

foreach(library ${ENGINE_LIBRARIES})
    add_subdirectory("${CSPRO_DIR}/${library}" "engine/${library}" EXCLUDE_FROM_ALL)
endforeach()

add_custom_target(engine_libraries DEPENDS ${ENGINE_LIBRARIES})


# ---------------------------------------------------------------------------------------------------
# what this engine source has
#
# The port is written for the CSPro-DS fork. The public CSPro source lacks some of what the fork adds,
# and the port leaves those parts out when it is built from it.
# ---------------------------------------------------------------------------------------------------

function(engine_source_has result file text)
    set(found OFF)
    if(EXISTS "${CSPRO_DIR}/${file}")
        file(READ "${CSPRO_DIR}/${file}" content)
        string(FIND "${content}" "${text}" position)
        if(NOT position EQUAL -1)
            set(found ON)
        endif()
    endif()
    set(${result} ${found} PARENT_SCOPE)
endfunction()

# the changes in patches/ have to be there: without them the engine builds, and then fails in the browser
engine_source_has(ENGINE_IS_PATCHED "zEntryO/CoreEntryEngineInterface.h" "SetFieldValueAndAdvance")
if(NOT ENGINE_IS_PATCHED)
    message(FATAL_ERROR "The engine source does not have the changes in patches/. Run: node scripts/fetch-engine.mjs")
endif()

engine_source_has(ENGINE_HAS_LEVEL_STREAMS "zEntryO/CoreEntryEngineInterface.h" "GetStartableLevels")
engine_source_has(ENGINE_HAS_GEOLOCATION_WATCH "zAction/Geolocation.h" "GeolocationWatcher")
engine_source_has(ENGINE_HAS_GEOLOCATION_READER "zAction/PortableRunner.h" "Geolocation_Read")
engine_source_has(ENGINE_HAS_SERIAL "zAction/PortableRunner.h" "Serial_Open")
engine_source_has(ENGINE_HAS_WIFI_P2P "zAction/PortableRunner.h" "WifiP2p_Call")
engine_source_has(ENGINE_HAS_MULTICAST_LOCK "zAction/PortableRunner.h" "Network_MulticastLock")
engine_source_has(ENGINE_HAS_SECURE_STORE "zPlatformO/PlatformInterface.h" "GetSecureBackend")

if(ENGINE_HAS_GEOLOCATION_WATCH)
    engine_source_has(GEOLOCATION_WATCH_IS_PATCHED "zAction/Geolocation.cpp" "csweb_geolocation_watch_start")
    if(NOT GEOLOCATION_WATCH_IS_PATCHED)
        message(FATAL_ERROR "The engine source does not have patches/geolocation-watch.patch. Run: node scripts/fetch-engine.mjs")
    endif()
endif()

message(STATUS "Engine source: independent levels ${ENGINE_HAS_LEVEL_STREAMS}, position watches ${ENGINE_HAS_GEOLOCATION_WATCH}, "
               "position actions ${ENGINE_HAS_GEOLOCATION_READER}, serial ports ${ENGINE_HAS_SERIAL}, Wi-Fi Direct ${ENGINE_HAS_WIFI_P2P}, "
               "secure store ${ENGINE_HAS_SECURE_STORE}, encrypted data files ${ENGINE_HAS_ENCRYPTED_SQLITE}")

# The CSPro-DS fork writes the date and the time of its compilation into the engine: the release date that
# the About box shows is the date of the build (zUtilO/Versioning.cpp reads __DATE__ and __TIME__), and the
# fork's own builds compile that file every time. Here it is compiled again when build-date.txt changes.
# scripts/build-engine.mjs writes the day of the build to that file, or the SOURCE_DATE_EPOCH that it was
# given. The compiler takes the date and the time from SOURCE_DATE_EPOCH, so two builds that are given the
# same value are the same. The public source has a release date that is written in it.
engine_source_has(ENGINE_HAS_BUILD_DATE "zUtilO/Versioning.cpp" "ParseCompilationDate(__DATE__)")

if(ENGINE_HAS_BUILD_DATE)
    set(BUILD_DATE_FILE "${CMAKE_CURRENT_BINARY_DIR}/build-date.txt")
    if(NOT EXISTS "${BUILD_DATE_FILE}")
        file(WRITE "${BUILD_DATE_FILE}" "")
    endif()
    set_property(SOURCE "${CSPRO_DIR}/zUtilO/Versioning.cpp" TARGET_DIRECTORY zUtilO
                 APPEND PROPERTY OBJECT_DEPENDS "${BUILD_DATE_FILE}")
endif()


# ---------------------------------------------------------------------------------------------------
# the files that the engine reads when it runs, which become csentryKMP.data
#
#   /Assets/system.mgf      the engine's messages
#   /Assets/html/           the HTML dialogs and the scripts that they use
#   /Assets/examples/       the application that the page offers when no other is installed
# ---------------------------------------------------------------------------------------------------

set(ASSETS_DIR "${CMAKE_CURRENT_BINARY_DIR}/assets")

file(REMOVE_RECURSE "${ASSETS_DIR}")
file(COPY "${CSPRO_DIR}/WASM/Assets/system.mgf" DESTINATION "${ASSETS_DIR}")
file(COPY "${CSPRO_DIR}/html" DESTINATION "${ASSETS_DIR}" PATTERN "*.bat" EXCLUDE)
file(COPY "${CMAKE_CURRENT_SOURCE_DIR}/assets/" DESTINATION "${ASSETS_DIR}")


# ---------------------------------------------------------------------------------------------------
# the engine for the browser
# ---------------------------------------------------------------------------------------------------

option(CSENTRY_ASSERTIONS "Build with Emscripten's run-time checks" OFF)
option(CSENTRY_FUNCTION_NAMES "Keep the names of functions, so that a stack trace of the engine can be read" OFF)

# zHtml asks <WASM/WasmController.h> for the server that makes URLs for files; the port has its own
target_include_directories(zHtml BEFORE PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/port")

add_executable(csentryKMP
    port/src/Host.cpp
    port/src/WasmActionInvoker.cpp
    port/src/WasmApplicationInterface.cpp
    port/src/WasmBindings.cpp
    port/src/WasmEngineInterface.cpp
    port/src/WasmHtmlMapUI.cpp
    port/src/WasmHttpConnection.cpp
    port/src/WasmLocalFileServer.cpp
)

# before the engine's directories, for the same reason
target_include_directories(csentryKMP BEFORE PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/port"
    "${CMAKE_CURRENT_SOURCE_DIR}/port/src"
)

target_precompile_headers(csentryKMP PRIVATE port/src/StdAfx.h)

target_compile_definitions(csentryKMP PRIVATE
    $<$<BOOL:${ENGINE_HAS_LEVEL_STREAMS}>:CSWEB_ENGINE_HAS_LEVEL_STREAMS>
    $<$<BOOL:${ENGINE_HAS_GEOLOCATION_WATCH}>:CSWEB_ENGINE_HAS_GEOLOCATION_WATCH>
    $<$<BOOL:${ENGINE_HAS_GEOLOCATION_READER}>:CSWEB_ENGINE_HAS_GEOLOCATION_READER>
    $<$<BOOL:${ENGINE_HAS_SERIAL}>:CSWEB_ENGINE_HAS_SERIAL>
    $<$<BOOL:${ENGINE_HAS_WIFI_P2P}>:CSWEB_ENGINE_HAS_WIFI_P2P>
    $<$<BOOL:${ENGINE_HAS_MULTICAST_LOCK}>:CSWEB_ENGINE_HAS_MULTICAST_LOCK>
    $<$<BOOL:${ENGINE_HAS_SECURE_STORE}>:CSWEB_ENGINE_HAS_SECURE_STORE>
    $<$<BOOL:${ENGINE_HAS_ENCRYPTED_SQLITE}>:CSWEB_ENGINE_HAS_ENCRYPTED_SQLITE>
)

target_link_libraries(csentryKMP PRIVATE ${ENGINE_LIBRARIES})

set(HOST_LIBRARY "${CMAKE_CURRENT_SOURCE_DIR}/port/js/host-library.js")

target_link_options(csentryKMP PRIVATE
    ${EXCEPTION_OPTIONS}
    -lembind

    # a call into the engine can wait for the page: JavaScript Promise Integration suspends its stack
    -sJSPI

    -sALLOW_MEMORY_GROWTH
    -sINITIAL_MEMORY=67108864

    # every call into the engine shares this stack, and the calls that wait keep their part of it
    -sSTACK_SIZE=8388608

    # the output is an ES module whose default export creates the engine
    -sMODULARIZE
    -sEXPORT_ES6
    -sEXPORT_NAME=createCSEntryKMPModule
    -sENVIRONMENT=web,worker,node
    # outside a browser the engine runs in Node.js 26 or later: the tests and the scripts load it there
    -sMIN_NODE_VERSION=260000
    --no-entry

    # FS is how the page puts applications and data into the engine's file system
    -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,UTF8ToString,stringToUTF8,lengthBytesUTF8
    -sEXPORTED_FUNCTIONS=_malloc,_free

    $<IF:$<BOOL:${CSENTRY_ASSERTIONS}>,-sASSERTIONS=1,-sASSERTIONS=0>
    $<$<BOOL:${CSENTRY_FUNCTION_NAMES}>:--profiling-funcs>

    "SHELL:--js-library \"${HOST_LIBRARY}\""
    "SHELL:--preload-file \"${ASSETS_DIR}@/Assets\""
)

# The three files are written to the build folder, and scripts/build-engine.mjs copies them to dist.
# Emscripten writes the path that it is given for its output into csentryKMP.js, as the name of the data
# file. Linked in the build folder, that path is the bare file name; linked into another folder, it would
# be the full path of that folder on the computer that built the engine.
set_target_properties(csentryKMP PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}"
    SUFFIX ".js"
    LINK_DEPENDS "${HOST_LIBRARY}"
)
