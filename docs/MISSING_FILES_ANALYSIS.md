# What is missing, and what is there without being used

This document is for someone who looks for a file or a feature and does not find it, or who finds a file
and wonders whether anything uses it. It has four parts:

1. [files that the update to CSPro 8.1.6 removed](#files-that-the-update-removed), and what does their work now;
2. [Kotlin files that are compiled and not used](#kotlin-files-that-are-compiled-and-not-used);
3. [folders and files that are superseded](#folders-and-files-that-are-superseded) and still in the repository;
4. [features of CSEntry for Android that the web version does not have](#features-that-the-web-version-does-not-have).

## Files that the update removed

The update removed 89 files: 27 Kotlin files and 62 static files of the site. All of them were copies in
Kotlin or JavaScript of work that the engine or the page host now does once.

| Removed | Files | What does the work now |
|---|---|---|
| `dialogs/` (`CSProDialogManager`, `NativeDialogFunctions`, `WasmDialogBridge`) and `engine/functions/` (ten classes such as `GPSFunction`, `LoginDialogFunction`, `MapFunctions`) | 13 | The engine's own HTML dialogs, and the services of the page host (`public/wasm/csentry-host.js`). [ENGINE_HOST_API.md](ENGINE_HOST_API.md) lists the services. |
| `engine/ActionInvoker.kt`, `CSProJavaScriptInterface.kt`, `EngineFunctionDispatcher.kt`, `QuestionTextJsBridge.kt`, `events/WasmEventBridge.kt` | 5 | The engine's Action Invoker (`wasm-engine/port/src/WasmActionInvoker.cpp`). The page host carries the messages between the engine and its pages. |
| `engine/Messenger.kt` | 1 | Nothing. It was Android's queue of messages between two threads; the web engine has one thread. |
| `platform/CSProEngineModule.kt`, `CSProModuleFactory.kt`, `CSProWasmModule.kt` | 3 | `platform/CSEntryRuntime.kt`: one file declares what Kotlin uses of the page (`window.CSEntry`). |
| `storage/OpfsService.kt`, `storage/WasmFsBridge.kt`, `util/FileUtils.kt` | 3 | `public/wasm/csentry-storage.js` copies the engine's files to and from the browser's storage. `storage/EngineFiles.kt` reads and writes the engine's files from Kotlin. |
| `ui/AddApplicationActivity.kt` | 1 | The "Add Application" dialog of `ui/ApplicationsListActivity.kt`. |
| `ui/CSEntryApp.kt` | 1 | `Main.kt` and `ui/ActivityRouter.kt`. |
| `public/dialogs/` | 56 | The engine carries CSPro's dialogs in `csentryKMP.data` (`/Assets/html/dialogs/`), taken from the engine's source when it is built. The service worker serves them to frames. |
| `public/questionnaire-view/`, `public/action-invoker.js` | 5 | The same: the engine's own pages and scripts, from `/Assets/html/`. |
| `public/offline.html` | 1 | The service worker (`public/sw.js`) keeps the files of the site, so the page itself opens without a network. |

Their last versions are in the history of the repository, before the commit of the update.

## Kotlin files that are compiled and not used

`src/` has 85 Kotlin files outside the tests. The application reaches 26 of them from `Main.kt`. The other
59 files (17,247 lines) are from the earlier port. They compile, nothing calls them, and the production
bundle leaves their code out. They are in the repository because removing them is a decision for its
owner.

| Folder | Files | Lines | What it was for | What does the work now |
|---|---|---|---|---|
| `smartsync/` (common and wasmJs) | 16 | 3,511 | Synchronization, FTP, Bluetooth, installing applications, written in Kotlin | The engine synchronizes by itself over HTTP. FTP and Bluetooth are not possible in a page. Installing from a server is not written. |
| `platform/` (all but `CSEntryRuntime.kt`) | 7 | 4,042 | Services of the device in Kotlin: sharing files, USB storage, settings, system settings | The page host. The engine keeps its settings itself. |
| `ui/widgets/` | 7 | 2,311 | One class for each kind of field | `ui/FieldInputs.kt` |
| `maps/` | 4 | 1,952 | A map and its snapshot in Kotlin | The engine's own map page, shown by the host |
| `media/` | 2 | 1,497 | Recording sound, capturing a signature | The host's `audio.*` services; the engine's signature dialog |
| `export/` | 3 | 1,253 | Exporting data, also to Excel, written in Kotlin | Nothing. The engine runs these tools from a PFF: comparing, concatenating, indexing, packing, reformatting, sorting and viewing data. Exporting is not one of them. |
| `pwa/PWAManager.kt` | 1 | 1,047 | Installing the site as an application | `public/manifest.json` and `public/sw.js` |
| `engine/` (`IEngineInterface`, `IEngineMessageListener`, `ParadataDriver`, `UserbarHandler`, `functions/EngineFunction`, `EngineDataClasses`) | 6 | 628 | The interface of the Android engine, in Kotlin | `engine/CSProEngineService.kt` |
| `location/` | 2 | 388 | Reading the position | The host's `gps.*` services |
| `util/` (`CSEntryDirectory`, `CredentialStore`, `FileInfo`, `CSEntryDirectoryWasm`, `CredentialStoreWasm`, `Logger`) | 6 | 294 | Folders, saved logins, a logger | `storage/EngineFiles.kt`, `host.credentials`, the browser's console |
| `camera/` | 2 | 273 | Scanning a barcode | The host's `ui.barcodeRead` |
| `data/ActionInvokerResult.kt`, `data/CaseInfo.kt` | 2 | 39 | A case of the list and the result of an action, as the earlier port described them | `CaseSummary` in `data/DataModels.kt`. The engine answers the Action Invoker itself. |
| `exception/PathException.kt` | 1 | 12 | An exception of Android | The engine's error, as a Kotlin exception |

Unit tests are left for classes of these files: `GpsReadingTest`, `MapDataTest`, and one test of `CaseSummaryTest`.

How the list was made: starting at `Main.kt`, every Kotlin file that a reached file names (a class, a
function, a property) is reached too. The production bundle agrees with the result. Of 163 texts that only
the 59 files have, the production bundle holds none.

## Folders and files that are superseded

These are tracked by Git and no build, test or page of the current version reads them.

| Path | What it is | Superseded by |
|---|---|---|
| `cspro-dev/` (6,964 files) | A copy of the CSPro 8.0.1 sources | The engine's source is checked out when it is built: `wasm-engine/scripts/fetch-engine.mjs`. |
| `wasm-engine/src/` (2,991 files) | The engine sources that the earlier build compiled | The same checkout, and `wasm-engine/port/` for the code of the web port. |
| `wasm-engine/CMakeLists-old.txt`, `CMakeLists-local.txt`, `CMakeLists-external.txt`, `setup-sources.ps1`, `build-wasm.ps1` | The earlier build of the engine. `CMakeLists-old.txt` is the build file that the update replaced. | `wasm-engine/CMakeLists.txt` and `wasm-engine/scripts/build-engine.mjs` |
| `public/sqlite3/` (10 files), `public/sqlite-settings-store.js` | A copy of SQLite for the page, which kept settings in it | The engine's own SQLite. `index.html` does not load these files, but `assembleSite` copies them to the site with the rest of `public/`. |
| `Backup/` (29 files) | Earlier bundles, scripts and logs | Nothing: they are a backup. |
| In `package.json`: `@sqlite.org/sqlite-wasm`, `copy-webpack-plugin`, `webpack`, `webpack-cli` | Dependencies of the earlier build | The Kotlin plugin installs its own webpack. Nothing imports the SQLite package. |

Generated files are tracked too, about 23,200 of them: `node_modules/`, `build/`, `.gradle/`, `.kotlin/`,
`wasm-engine/build/` and several logs. The update adds a `.gitignore` that names them, but Git goes on
tracking the files that it tracked before, so an `npm install` or a build shows many of them as changed.
`git rm -r --cached <folder>` stops that. Git then deletes these files from every working folder that gets
the commit; `npm install` and the builds make them again.

Some paths under `cspro-dev/cspro/WASM/build/` have 185 characters. On Windows, Git cannot write them in a
folder whose own path is long: see "Getting started" in the [README](../README.md).

## Features that the web version does not have

### A page cannot do it

| Feature of CSEntry for Android | Why |
|---|---|
| Synchronization and installation over Bluetooth | A page has no Bluetooth connection between two devices. |
| FTP servers; sockets from logic (the `Socket` actions) | A page has no sockets. |
| Recording sound or collecting positions while the application is closed | A page works only while it is open. |
| Drawing or walking a polygon on the device's map (`geometry.tracePolygon`, `geometry.walkPolygon`) | It needs the map of the device. |
| A shortcut on the home screen, starting another program (`system.createShortcut`, `system.execApp`) | Not available to a page. |
| Receiving a file that another program shares | Not available to a page in the way Android does it. |
| Another program calling the Action Invoker (`ActionInvokerActivity`) | No other program can call into a page. |
| The paths of the device's media folders (`device.getMediaFilePaths`) | A page has no such folders. |

### The engine's source does not offer it in a browser

The actions of `R` (10), of relational databases (`Rdbms`, 12) and four of the five actions of `Wasm` exist
and answer that they are not available. `Wasm.isAvailable` answers false.

### It is not written yet

| Feature | What exists |
|---|---|
| Installing an application from a server, and "Update Installed Applications" | The engine has `DeploymentPackageDownloader` with 6 functions. No screen calls them. |
| Opening an application by a link | The engine has `createPffFromDeepLink`. The page does not read the address it was opened with. |
| The cases of the list on a map | The engine gives the mapping options of an application. The list of cases does not use them. |
| The choice among color styles ("Style Options") | The colors are CSS variables in `public/styles.css`. |
| Eight functions of `CSProEngineService` that no screen calls | `evalLogic`, `invokeLogicFunction`, `processAction`, `getAllNotes`, `deleteNote`, `goToNoteField`, `endLevelOcc`, `setFieldValueAndAdvance`. The functions of the engine under them are tested; the eight Kotlin functions themselves are run by no test. |

### It depends on the source that the engine is built from

The engine that this repository ships is built from the CSPro-DS fork. An engine built from the public CSPro
source has fewer actions (85 in place of 208) and no encrypted data files.
[`wasm-engine/README.md`](../wasm-engine/README.md) has the list.
