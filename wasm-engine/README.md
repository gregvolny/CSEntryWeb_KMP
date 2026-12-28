# The CSPro engine for the browser

This folder builds the CSPro engine as a WebAssembly module and tests it. The result is three files, which
the site loads from `public/wasm/`:

| File | What it is |
|---|---|
| `csentryKMP.js` | The JavaScript that loads the module (an ES module made by Emscripten). |
| `csentryKMP.wasm` | The engine. |
| `csentryKMP.data` | The files that the engine carries: its messages, its HTML dialogs, the example application. |

The built engine is in the repository, so you need this folder only to build the engine yourself or to
change the port.

## What is here

```
wasm-engine/
├── engine-source.json      which CSPro source and commit the engine is built from
├── CMakeLists.txt          the build
├── port/                   the browser as a platform of CSPro: C++ and JavaScript
├── patches/                the nine changes to CSPro's own sources
├── assets/examples/        the example application that the engine carries
├── scripts/                fetch, build, and the checks of the records
├── api/                    the records: the functions, the services, the actions
└── tests/                  tests of the engine in Node, and their applications
```

The scripts make these folders, which Git does not keep: `.engine/` (CSPro's sources), `.cache/` (the
download of the libraries), `out/` (the build), `dist/` (the built engine) and `local/` (your own keys).

`CMakeLists-old.txt`, `CMakeLists-local.txt`, `CMakeLists-external.txt`, `setup-sources.ps1`,
`build-wasm.ps1`, `src/` and `build/` are the earlier build of the port. Nothing here uses them.

## Building

You need the Emscripten SDK in the version that `engine-source.json` names (7.0.5), CMake 3.22 or later,
Ninja, Git and Node.js 26 or later. Activate the SDK in your shell (`emsdk_env`), or set `EMSDK` to its
folder.

```sh
node wasm-engine/scripts/fetch-engine.mjs       # CSPro's sources, into wasm-engine/.engine
node wasm-engine/scripts/build-engine.mjs       # the engine, into wasm-engine/dist
```

The build is made in `wasm-engine/out/`, and the script copies the three files from there to
`wasm-engine/dist/`.

`npm run fetch:engine` and `npm run build:engine` do the same from the root of the repository; the second
also copies the engine to `public/wasm/`.

A first build compiles about 800 files. Later builds compile what changed.

Emscripten runs parts of itself in Node.js, and its SDK brings an older one along for that. The script gives
it the Node.js that runs the script, so that everything here runs on one Node.js. Set `EM_NODE_JS` to give it
another one.

| Option of `build-engine.mjs` | What it does |
|---|---|
| `--install` | Copies the three files to `public/wasm/` after the build. |
| `--jobs <number>` | Compiles this many files at a time. The default is one less than the processors, and no more than 8. |
| `--engine <folder>` | Builds from an engine checkout in another folder (see `--into` below). |
| `--debug-names` | Keeps the names of functions, so that a stack trace can be read. |
| `--assertions` | Builds with the run-time checks of Emscripten. |

The engine is one thread. It waits for the page with the JavaScript Promise Integration of WebAssembly, and
throws with WebAssembly exceptions. It needs no cross-origin isolation.

### Building the same engine again

The three files do not depend on the folder that the engine is built in. The names of source files that
CSPro writes to its synchronization log are compiled in from the top of their tree, without the folder, and
the engine is linked under its bare name, because Emscripten writes the path of its output into the script.
`build-engine.mjs` searches the three files for paths of the computer and stops when it finds one.

The CSPro-DS fork writes the date and the time of the build into the engine: its release date is the day of
the build. To build the same engine a second time, give the build the time of the first one:

```sh
SOURCE_DATE_EPOCH=1798413083 node wasm-engine/scripts/build-engine.mjs
```

The value is in seconds since 1970, and the compiler writes it as a date and a time in UTC. An engine from
the public source holds no date of its build.

[SOURCE_VERIFICATION_REPORT.md](SOURCE_VERIFICATION_REPORT.md) has the checksums of the engines of this
version, the time that the engine in `public/wasm/` was built with, and how two builds were compared.

## The source of the engine

CSPro's sources are not in this repository. `engine-source.json` names two sources, each with the commit that
the port is built and tested with:

| Name | Source | Commit |
|---|---|---|
| `cspro` (the default) | The public repository, <https://github.com/csprousers/cspro>, branch `dev` | `7700719600806945c9efacca90df58422f93aa3a` |
| `cspro-ds` | The CSPro-DS fork, which is private and needs access | `06d643aae17551bb22fc0c37e5eb40c3218413a8` |

Both are CSPro 8.1.6. The fork has features that the public source does not have, and the port is built for
both: `Module.getEngineFeatures()` says what a build has.

| Option of `fetch-engine.mjs` | What it does |
|---|---|
| `--source cspro-ds` | Fetches the fork. |
| `--path <folder>` | Copies a local checkout at its HEAD commit, without the network. |
| `--commit <sha>` | Fetches another commit of the source. |
| `--into <folder>` | Checks out into another folder than `.engine/`. |
| `--force` | Starts again even when `.engine/` is up to date. |

The script checks out only the folders that the engine is built from. Then it:

1. **Takes out the credentials that CSPro compiles in.** The keys of the sign-in services in
   `cspro/zToolsO/ApiKeys.h` become the placeholder that the public source has, and the defaults in
   `cspro/zUtilO/SecureStoreDefaults.h` become empty. The script then searches the checkout for the values
   that it took out, and stops when it finds one. To build with keys of your own, put your `ApiKeys.h` in
   `wasm-engine/local/`; Git does not keep that folder.
2. **Applies the patches** (below). A patch whose files the source does not have is left out. Any other
   patch has to apply, or the script stops.
3. **Unpacks the libraries** that CSPro publishes already built for WebAssembly. The download is checked
   against the SHA-256 in `engine-source.json`.

## The patches

The port is written beside CSPro's sources, in `port/`. Nine patches change CSPro's own sources where the
port cannot do its work from outside. All changes are inside `#ifdef WASM`, or in a branch that only the
WebAssembly build compiles.

| Patch | Files | Lines | What it does | Applies to |
|---|---|---|---|---|
| `application-interface.patch` | `zToolsO/ApplicationInterfaceCreator.h` | +2 −1 | Gives the engine the application interface of the port, where the source has a placeholder that throws. | both |
| `entry-forms.patch` | `engine/Entifaz.cpp`, `zEntryO/CoreEntryEngineInterface.cpp` and `.h`, `zEntryO/CoreEntryPage.cpp` | +269 | The entry of a page as a browser does it: a typed value that is stored and moves on, the fields of a page, the checks of a typed number and of the place of a note. | both |
| `number-format.patch` | `zToolsO/Varfuncs.cpp` | +10 | A number with a digit too many does not fit its field, as on Windows. Without the patch its first digits were stored. | both |
| `os-version.patch` | `zToolsO/Tools.cpp` | +6 −1 | The version of the system is what the page says that it runs on. | both |
| `sqlite-without-encryption.patch` | `zSql/Encryption.h` | +5 −1 | A data file without a password opens in a build that has no encryption. | both |
| `utc-time.patch` | `zToolsO/DateTime.cpp` | +6 | A time given in UTC is read as UTC. Without the patch it was read in the time zone of the browser. | both |
| `geolocation-watch.patch` | `zAction/Geolocation.cpp` and `.h` | +67 −15 | A watch of the position without a second thread: the page takes the readings. | `cspro-ds` |
| `message-bus.patch` | `zAction/MessageBus.cpp` | +43 | A wait for a message without a second thread. | `cspro-ds` |
| `sockets.patch` | `zNetwork/Socket.cpp` | +5 | A socket is refused with a reason, because a page has none. | `cspro-ds` |

The public source does not have the files of the last three patches.

## The port

`port/src/` is the browser as a platform of CSPro, in the place that the JNI code has in CSEntry for Android:

| File | What it is |
|---|---|
| `WasmBindings.cpp` | The functions that the page calls: the module, `CSProEngine`, `DeploymentPackageDownloader`. |
| `WasmEngineInterface.cpp`, `.h` | The engine for one application, on top of CSPro's `CoreEntryEngineInterface`. |
| `WasmApplicationInterface.cpp`, `.h` | What the engine asks of the device: every request becomes a call of a service of the page. |
| `Host.cpp`, `.h` | The calls of the services of the page, and the waiting for their answers. |
| `WasmActionInvoker.cpp`, `.h` | The Action Invoker for the pages that the page shows. |
| `WasmHtmlMapUI.cpp`, `.h` | Maps, drawn by a page of the engine. |
| `WasmHttpConnection.cpp`, `.h` | Requests to servers, made by the page. |
| `WasmLocalFileServer.cpp`, `.h` | The engine's files under addresses that a service worker answers. |
| `WasmUserbar.h` | The userbar. |

`port/js/host-library.js` is the JavaScript that the C++ code calls.

[docs/ENGINE_API.md](../docs/ENGINE_API.md) describes every function that the page calls, and
[docs/ENGINE_HOST_API.md](../docs/ENGINE_HOST_API.md) every service that the engine asks for.

## The records

Four files in `api/` say what the engine has. Scripts write them from the built engine and from its
sources, and `npm run check:engine` fails when one of them, or a document written from them, is out of date.

| Record | What it holds | Written by |
|---|---|---|
| `engine-calls.json` | The 115 functions that the page calls, with the way each is called | `write-engine-calls.mjs` |
| `host-methods.json` | The 70 services that the engine asks of the page | `write-host-methods.mjs` |
| `actions.json` | The 208 actions of the Action Invoker | `write-actions.mjs` |
| `android-interface.json` | The 128 functions of CSEntry for Android, each with its place here | by hand; `check-android-interface.mjs` checks it |

The records describe an engine built from `cspro-ds`.

## Tests

```sh
npm run test:engine
```

The tests load the engine in Node, with a stand-in for the page, and use it as the page does. They take the
engine that was built here, in `wasm-engine/dist/`, and when none was built, the one that the site ships, in
`public/wasm/`.

The engine waits for the page with WebAssembly JSPI, which Node.js 26 has. With an older Node.js the tests
stop with a message that says so.

There are seven files:

| File | What it tests |
|---|---|
| `module.test.mjs` | The module: how functions are called, PFF files, folders, applications that a server offers, and that the built files hold no path of the computer that built them. |
| `entry.test.mjs` | Cases from start to finish, on the example application and on an application with two levels. |
| `fields.test.mjs` | The values that each kind of field takes, and what is refused. |
| `dialogs.test.mjs` | The dialogs of the engine, pages, and the order of calls that wait. |
| `actions.test.mjs` | The actions of the Action Invoker. |
| `logic.test.mjs` | The logic functions that ask something of the device or of the user. |
| `misuse.test.mjs` | Every function of the engine called at the wrong time, and values that name nothing. |

`tests/support/engine.mjs` is the engine in Node with the stand-in for the page, and a stand-in for a CSWeb
server. `tests/support/browser.mjs` is a small driver for Chrome, which the tests of the application in
`tests/app/` use.

The applications of the tests are in `tests/fixtures/`, each with its sources and the `.pen` file that the
CSPro of the fork compiled. The engine runs only applications that the CSPro of its own source compiled, so
an engine built from the public source skips the tests that need these applications and runs the others on
the example application. `scripts/compile-pen.ps1` compiles an application with a CSPro for Windows.

| Variable | What it does |
|---|---|
| `CSENTRY_ENGINE_DIST` | The folder of the engine to test, in the place of those two. The scripts that write and check the records read it too. |
| `CSENTRY_WEB_CHECKS` | A folder with `WebChecks.pen`, `WebChecksNative.pen`, `Levels.pen` and `FieldTypes.pen` compiled by another CSPro than the fork's. |
| `CSENTRY_TEST_CALLS` | A file in which the tests note every function of the engine that they call. `scripts/list-untested-calls.mjs` then lists the functions that no test called. |

[docs/PORTING_VERIFICATION_REPORT.md](../docs/PORTING_VERIFICATION_REPORT.md) has the results.
