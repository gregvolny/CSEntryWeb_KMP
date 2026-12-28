# Where things are

A map of the repository for someone who opens it for the first time.

## The whole in one view

```
CSEntryWeb_KMP/
├── public/                 the site: static files, with the built engine in public/wasm/
├── src/                    the screens, in Kotlin
├── wasm-engine/            how the CSPro engine is built for the browser, and its tests
├── tests/app/              tests of the whole application in a browser
├── docs/                   the technical documentation
├── build.gradle.kts        the Gradle build of the Kotlin part
├── package.json            the commands (npm scripts) and what the server needs
└── server.js               a development server
```

Three things are built, each by its own tool:

| What | From | With | Into |
|---|---|---|---|
| The engine | CSPro's C++ sources, fetched by a script, and `wasm-engine/port/` | Emscripten and CMake | `public/wasm/csentryKMP.js`, `.wasm`, `.data` |
| The screens | `src/` | Gradle and the Kotlin plugin | `csentry-web.js` and `csentry-web.wasm` in `build/` |
| The site | `public/` and the screens | the Gradle task `assembleSite` | `build/site/` |

The built engine is kept in the repository (with Git LFS), so the site can be built without Emscripten.

## `public/`: the site

| File | Purpose |
|---|---|
| `index.html` | The page. It loads the configuration, the engine's loader, and then the screens. |
| `csentry-config.js` | The settings of a deployment: a relay for servers, the user name, the names used in the browser's storage. |
| `styles.css` | The look of the screens. |
| `manifest.json`, `icons/icon.svg` | What the browser needs to install the site as an application. |
| `sw.js` | The service worker: answers the URLs of the engine's files, and keeps the site's own files for use without a network. |
| `oauth2-callback.html` | Where a service such as Dropbox sends the user back after a sign-in. |
| `csentry-logger.js`, `logs.html` | A development aid: with `?serverlog`, what the page logs is sent to the development server. |
| `.htaccess` | Settings for an Apache server that hosts the site. |
| `wasm/csentryKMP.js`, `.wasm`, `.data` | The engine, as built. |
| `wasm/csentryKMP-loader.js` | Loads the engine, the storage and the host, and sets `window.CSEntry`. |
| `wasm/csentry-host.js` | What the page does for the engine: dialogs, frames, GPS, camera, servers. |
| `wasm/csentry-storage.js` | Keeps the engine's files in the browser's storage. |
| `sqlite-settings-store.js`, `sqlite3/` | Left from the earlier port. Nothing loads them. |

## `src/`: the screens

```
src/
├── commonMain/kotlin/gov/census/cspro/     code that needs no browser
├── wasmJsMain/kotlin/gov/census/cspro/     the application
├── commonTest/                             unit tests of the common code
└── wasmJsTest/                             unit tests that need a browser
```

The application is 26 files:

| File | Purpose |
|---|---|
| `wasmJsMain/.../Main.kt` | The start: waits for the engine and opens the first screen. |
| `wasmJsMain/.../platform/CSEntryRuntime.kt` | Calls the engine and the host. |
| `wasmJsMain/.../engine/CSProEngineService.kt` | One function for each thing that a screen asks of the engine. |
| `wasmJsMain/.../storage/EngineFiles.kt` | The engine's files. |
| `wasmJsMain/.../bridge/CNPifFileWasm.kt` | Reads a PFF through the engine. |
| `wasmJsMain/.../ui/ActivityRouter.kt` | Which screen is shown, and the browser's Back button. |
| `wasmJsMain/.../ui/ApplicationsListActivity.kt` | The list of applications, and adding one. |
| `wasmJsMain/.../ui/ApplicationLauncher.kt` | Starts an application: data entry, or a tool. |
| `wasmJsMain/.../ui/CaseListActivity.kt` | The cases of an application. |
| `wasmJsMain/.../ui/EntryActivity.kt` | Entering a case: the form, its menu, the userbar. |
| `wasmJsMain/.../ui/QuestionnaireFragment.kt` | The fields of the current page, with the question text. |
| `wasmJsMain/.../ui/FieldInputs.kt` | One input for each kind of field. |
| `wasmJsMain/.../ui/NavigationFragment.kt` | The case tree. |
| `wasmJsMain/.../ui/SettingsActivity.kt` | Settings, the files of the page, and what is kept. |
| `wasmJsMain/.../ui/DialogHelper.kt`, `Dom.kt` | Dialogs of the screens, and helpers for building elements. |
| `wasmJsMain/.../util/JsErrors.kt` | Errors of JavaScript, for the log. |
| `commonMain/.../bridge/CNPifFile.kt` | The description of a PFF. |
| `commonMain/.../data/*.kt` (5 files) | The models: a page of fields, a field, the case tree, a case of the list, date formats, numbers. |
| `commonMain/.../ui/IActivity.kt`, `IFragment.kt` | What a screen and a part of a screen are. |
| `commonMain/.../util/Util.kt` | Helpers for paths. |

The other 59 Kotlin files under `src/` are compiled and not used. See
[MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md).

## `wasm-engine/`: the engine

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

| Path | Purpose |
|---|---|
| `scripts/fetch-engine.mjs` | Gets CSPro's sources at the pinned commit, removes credentials, applies the patches, unpacks the prebuilt libraries. |
| `scripts/build-engine.mjs` | Builds the engine in `out/` and copies its three files to `dist/`. With `--install`, copies them to `public/wasm/` too. |
| `scripts/write-engine-calls.mjs`, `write-host-methods.mjs`, `write-actions.mjs` | Write the records in `api/` from the engine and its sources, or check them with `--check`. |
| `scripts/check-android-interface.mjs` | Checks that every function of the Android version has its place here. |
| `scripts/check-api-docs.mjs` | Checks that the reference documents match the records. |
| `scripts/list-untested-calls.mjs` | Lists the functions of the engine that no test called, from the file that the tests write when `CSENTRY_TEST_CALLS` names one. |
| `scripts/compile-pen.ps1` | Compiles the test applications to `.pen` with CSPro for Windows. |
| `api/engine-calls.json` | The 115 functions that the page calls, with their kinds. |
| `api/host-methods.json` | The 70 services that the engine asks of the page. |
| `api/android-interface.json` | The 128 functions of the Android version and their counterparts. |
| `api/actions.json` | The 208 actions of the Action Invoker. |
| `tests/*.test.mjs` | Seven test files: the module, entry, fields, dialogs, actions, logic, and calls that are wrong or come at the wrong time (`misuse`). |
| `tests/support/` | The engine in Node with a stand-in for the page and for a CSWeb server, the recorder of the functions that the tests call, and a small driver for Chrome. |
| `tests/fixtures/` | Three test applications with their sources and the compiled `.pen` (`web-checks`, `levels`, `field-types`), and the files of tools that a PFF runs (`tools`). |

These folders are made by the scripts and are not in the repository: `.engine/` (CSPro's sources), `.cache/`
(the download of the libraries), `out/` (the build), `dist/` (the built engine) and `local/` (your own keys).

## `tests/app/`: the application in a browser

`application.test.mjs` starts the development server and Chrome, and uses the site as a person would.
`support/app.mjs` holds the helpers.

## `docs/`

[README.md](README.md) lists the documents. `make-pdfs.mjs` makes the three PDF files from the Markdown files
of the same name (`npm run docs:pdf`).

## What is not used

These are in the repository from the earlier version of the port. The build does not use them.

| Path | What it is |
|---|---|
| `cspro-dev/` | A copy of the CSPro sources of version 8.0.1. The engine is now built from sources that a script fetches. |
| `wasm-engine/src/` | The copy of the engine's sources that the earlier build compiled. |
| `wasm-engine/CMakeLists-old.txt`, `CMakeLists-local.txt`, `CMakeLists-external.txt`, `setup-sources.ps1`, `build-wasm.ps1` | The earlier build. |
| `Backup/` | Backups of earlier files. |
| 59 Kotlin files under `src/` | See above. |
| `public/sqlite3/`, `public/sqlite-settings-store.js` | A settings store that the page no longer loads. |

## What Git does not keep

`.gitignore` names what tools make: `node_modules/`, `build/`, `.gradle/`, `.kotlin/`, the logs, and the
folders of `wasm-engine/` named above. Files of these folders that were added before there was a `.gitignore`
are still tracked: see [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md).

`.gitattributes` puts `*.wasm`, `*.data` and `*.a` in Git LFS. It also keeps Git from changing the line
endings of the files that the engine's build and tests read byte for byte: the patches, the sources of the
port, the example application, the applications of the tests, and the script of the built engine.
