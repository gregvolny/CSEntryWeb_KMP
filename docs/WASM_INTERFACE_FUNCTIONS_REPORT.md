# The interface between the engine and the page

CSEntry Web runs the CSPro engine as WebAssembly inside a web page. This report describes how the two talk to
each other: which side calls which, how a call can wait, and where the code is. The two reference documents
list every function:

- [ENGINE_API.md](ENGINE_API.md): the 115 functions that the page calls in the engine.
- [ENGINE_HOST_API.md](ENGINE_HOST_API.md): the 70 services that the engine asks of the page.

It describes the engine that this project ships: CSPro 8.1.6 built with Emscripten 7.0.5 (December 2026).

## The parts

```
 the page (public/index.html)
 ┌──────────────────────────────────────────────────────────────────────────┐
 │  Kotlin/Wasm application              the host                           │
 │  src/wasmJsMain  ──────────────┐      public/wasm/csentry-host.js        │
 │  screens, entry, case list     │      dialogs, GPS, camera, frames, HTTP │
 │                                │                  ▲                      │
 │               115 functions    ▼                  │   70 services        │
 │  ┌─────────────────────────────────────────────────────────────────────┐ │
 │  │  the engine: csentryKMP.js + csentryKMP.wasm + csentryKMP.data      │ │
 │  │  CSPro's C++ sources  +  wasm-engine/port (the browser's platform)  │ │
 │  └─────────────────────────────────────────────────────────────────────┘ │
 │                                ▲                                         │
 │   frames with the engine's pages: HTML dialogs, question text, reports,  │
 │   maps. Their script (action-invoker.js) calls the Action Invoker.       │
 └──────────────────────────────────────────────────────────────────────────┘
   the service worker (public/sw.js) answers the URLs of the engine's files
```

| Part | Where | What it is |
|---|---|---|
| The engine | `public/wasm/csentryKMP.js`, `.wasm`, `.data` | CSPro's C++ engine and the port, compiled by Emscripten. The `.data` file holds the engine's assets: its messages, its HTML dialogs and pages, and an example application. |
| The port | `wasm-engine/port/` | The C++ and JavaScript that make the browser a platform of CSPro, as `CSEntryDroid`'s JNI layer does for Android. |
| The loader | `public/wasm/csentryKMP-loader.js` | Loads the engine, the storage and the host, and sets `window.CSEntry`. |
| The host | `public/wasm/csentry-host.js` | Answers what the engine asks of the device. It has no dependency on the Kotlin application. |
| The storage | `public/wasm/csentry-storage.js` | Copies the engine's folder `/csentry` from and to the browser's storage for the site (OPFS). |
| The application | `src/commonMain`, `src/wasmJsMain` | The screens, written in Kotlin and compiled to WebAssembly. |
| The service worker | `public/sw.js` | Answers requests for the engine's files, so that a page in a frame loads them by URL. |

## One thread, and calls that wait

The engine on Windows and Android runs on a thread of its own. When logic calls `accept`, the engine's thread
blocks until the user has chosen. In a browser the engine runs on the page's only thread, which cannot block.

This build uses JavaScript Promise Integration (JSPI, the Emscripten option `-sJSPI`). When the engine has to
wait, the browser suspends the engine's WebAssembly stack and gives the page a Promise. The page keeps
running, shows the dialog, and settles the Promise when the user has answered; the engine then continues
where it stopped. The engine's C++ code stays as it is, with a call that looks blocking.

This is why the engine needs no worker, no shared memory and no special headers from the server, and why it
needs a recent browser: Chrome or Edge 137, Firefox 153, Safari 27.

Two things follow, and the interface is built around them:

- **A call from the page is a Promise when the engine may wait in it.** The other calls return at once.
- **The page may call the engine while the engine waits.** A dialog that is open calls the Action Invoker.
  Emscripten keeps one C stack for all calls, so calls that overlap must finish in the reverse of the order
  in which they started. The port keeps that order (`settle` in `wasm-engine/port/js/host-library.js`).

## From the page to the engine

The engine's functions are bound with Emscripten's `embind` in one file,
`wasm-engine/port/src/WasmBindings.cpp`. Each has one of three kinds, which says how it is called:

| Kind | Returns | When it runs | Functions |
|---|---|---|---|
| immediate | the value | at once, also while another call waits; it never waits for the page | 68 |
| exclusive | a Promise | one at a time, in the order of the calls | 46 |
| webview | a Promise | during the turn of the exclusive call that waits, or in a turn of its own; the messages of one page in order | 1 |

| Object | Functions | What they are for |
|---|---|---|
| the module (`CSEntry.Module`) | 26 | files, PFF files, settings, the Action Invoker for pages, reports from the page |
| `CSProEngine` (`CSEntry.engine`) | 83 | one application: opening it, cases, the page of fields, values, notes, the case tree, logic |
| `DeploymentPackageDownloader` | 6 | applications from a server |

An error of the engine is a `CSProEngineError`: thrown by an immediate call, and the rejection of a Promise.

The engine says how each function is called in `Module.engineCalls`, and the record
`wasm-engine/api/engine-calls.json` is written from it.

The 128 functions of the Android version's JNI layer are the model: 75 have the same name here, 41 have
another name or are part of one function, and 12 have none because a browser has no use for them. The table
is in [ANDROID_TO_KMP_PORTING_REPORT.md](ANDROID_TO_KMP_PORTING_REPORT.md).

## From the engine to the page

The engine asks the page for a service by name, with a JSON object of arguments, and gets JSON back:

```
C++   WebHost::CallAndWait("ui.showChoiceDialog", arguments)      wasm-engine/port/src/Host.h
JS    Module.csproHost['ui.showChoiceDialog']({ title, choices }) public/wasm/csentry-host.js
```

| In C++ | Use |
|---|---|
| `WebHost::Call` | A service that the page answers at once. |
| `WebHost::CallAndWait` | A service that the page may answer with a Promise. It throws when the engine is in a call that cannot wait. |
| `WebHost::Request` | Waits when the engine can, and otherwise takes the answer only if the page has it at once. |
| `WebHost::TryCall`, `TryCallAndWait`, `TryRequest` | The same, and give nothing when the page does not provide the service or reports an error. |
| `WebHost::Pause` | Lets the browser paint and handle events, then continues. |
| `WebHost::WaitForSignal`, `Signal` | One call waits until another call tells it to continue. |
| `WebHost::HttpRequest` | A request to a server, whose answer is read a piece at a time. |

A service gets a second argument, `{ canWait }`, which says whether the engine is in a call that can wait
for a Promise. A service that the page does not provide counts as not supported: the engine then uses its
default or reports that the function is not available. A host can provide `call(method, args, context)`
and gets there every request for which it has no method.

The 70 names are in the record `wasm-engine/api/host-methods.json`, which is read from the port's sources.

### CSPro's application interface

CSPro reaches the device through one C++ class, its application interface (`BaseApplicationInterface`).
Android implements it with JNI calls to Java. The port implements it in
`wasm-engine/port/src/WasmApplicationInterface.cpp`: the 64 functions that the interface has in a build of the
CSPro-DS fork for the web. The public source has 60, without the four of the secure store.

| How the function is answered | Functions |
|---|---|
| It asks a service of the page. Examples: `ShowChoiceDialog` asks `ui.showChoiceDialog`, `GpsRead` asks `gps.read`, `ExecPff` asks `system.execPff`. | 43 |
| It reads what the page said once about the device (`device.getInfo`): `GetMaxDisplaySize`, `GetUsername`, `GetDeviceId`, `GetLocaleLanguage`, `ParadataDeviceInfoQuery`. | 5 |
| It uses another function of the interface: `DisplayErrorMessage` and `EngineAbort` show a message; `DisplayCSHtmlDlg` and `DisplayHtmlDialogFunctionDlg` show an HTML dialog. | 4 |
| It gives an object of the port, which asks the page in turn: `CreateHttpConnection` (`http.request`), `CreateMapUI` (the `map.` services), `CreateUserbar` (`userbar.update`), `GetObjectTransporter`. | 4 |
| The engine answers alone: `PartialSave`, `RunEngineUIProcessor`, `RunPffExecutor`, `GetHtmlDialogsDirectory`, `GetUpTime`. | 5 |
| A browser cannot do it: `ChooseBluetoothDevice`, `CreateBluetoothAdapter`, `CreateFtpConnection`. The connection fails with a message. | 3 |

The Action Invoker has functions of its own that need the device (the clipboard, shortcuts, documents, serial
ports). They are in `wasm-engine/port/src/WasmActionInvoker.cpp` and ask the `clipboard.`, `system.` and
`serial.` services.

### What the engine imports

The services above travel through a few functions that the engine imports from JavaScript
(`wasm-engine/port/js/host-library.js`):

| Functions | Use |
|---|---|
| `csweb_host_has`, `csweb_host_call`, `csweb_host_call_async` | whether the page provides a service; a service answered at once; one that the engine waits for |
| `csweb_task_enter`, `csweb_task_leave`, `csweb_task_is_top`, `csweb_task_wait_until_top` | the order of the calls that overlap |
| `csweb_pause`, `csweb_wait_for_signal`, `csweb_signal` | waiting without a service |
| `csweb_http_request`, `csweb_http_read`, `csweb_http_close`, `csweb_http_cancel_all` | requests to servers |
| `csweb_blob_size`, `csweb_blob_read`, `csweb_blob_free` | bytes that the page gives to the engine |
| `csweb_geolocation_watch_start`, `csweb_geolocation_watch_stop` | positions that the page reads for a watch |
| `csweb_register_calls` | the list behind `Module.engineCalls` |

## The engine's pages

CSPro shows much of its interface as HTML: its dialogs, the question text, reports, maps, and the pages that
an application's logic displays. These pages use CSPro's script `action-invoker.js` to call the engine.

1. The engine asks the page to show a page, for example with `ui.showHtmlDialog`, and gives its URL. The URL
   is under `<site>/engine/<instance>/wlfs/`.
2. The host puts a frame over the window and loads the URL. The service worker receives the request and asks
   the page that runs the engine, which reads the file with `Module.getVirtualFile`.
3. The page in the frame finds the host (`window.CSEntryPageHost`) and connects. The host creates a web view
   in the engine for it with `Module.actionInvokerCreateWebView`.
4. Each call of the page's script reaches the engine through `Module.actionInvokerProcessMessage` (a call
   without `Async`) or `Module.actionInvokerProcessMessageAsync`.
5. When the page closes, the host gives the result to the engine and releases the web view.

The engine's pages are CSPro's own files, unchanged. They need `https` or `localhost`, because a service
worker works only there.

## Features that depend on the source

The engine builds from two sources (`wasm-engine/engine-source.json`). `Module.getEngineFeatures()` says what
the engine that is loaded has:

| Feature | CSPro-DS fork (shipped) | Public CSPro source |
|---|---|---|
| `encryptedDataFiles` | yes | no |
| `independentLevels` | yes | no |
| `geolocation` | yes | no |
| `geolocationWatch` | yes | no |
| `serialPorts` | yes | no |
| `secureStore` | yes | no |
| `wifiDirect` | yes | no |
| `multicastLock` | yes | no |
| Actions of the Action Invoker | 208 | 85 |

The functions of the interface are the same for both sources, except `geolocationWatchReading`, which exists
only with `geolocationWatch`.

## The files of the port

| File in `wasm-engine/port/` | What it holds |
|---|---|
| `src/WasmBindings.cpp` | The functions that the page calls, and their kinds. |
| `src/WasmEngineInterface.cpp` | The engine as the page uses it: one engine, one application at a time. It adds to CSPro's entry interface what Android adds in `AndroidEngineInterface`. |
| `src/WasmApplicationInterface.cpp` | CSPro's application interface for the browser. |
| `src/Host.cpp`, `src/Host.h` | The engine's side of the calls to the page. |
| `js/host-library.js` | The JavaScript side of the same, and the order of the calls. |
| `src/WasmActionInvoker.cpp` | The Action Invoker for pages in frames, and its functions that need the device. |
| `src/WasmHttpConnection.cpp` | HTTP for synchronization and the `Network` actions. |
| `src/WasmLocalFileServer.cpp`, `WASM/WasmController.h` | The engine's files as URLs. |
| `src/WasmHtmlMapUI.cpp` | A map, which is one of CSPro's HTML map pages in a frame. |
| `src/WasmUserbar.h` | The userbar of an application. |
| `compat/standard-headers.h` | Standard headers that CSPro's sources rely on and that Emscripten 7's C++ library no longer includes for them. |

Nine patches change the engine's own sources where the port cannot do it from outside. They are in
`wasm-engine/patches/` and are described in [`wasm-engine/README.md`](../wasm-engine/README.md).

## How the documents stay true

`npm run check:engine` runs five checks and fails when one of them does:

| Check | What it compares |
|---|---|
| `write-engine-calls.mjs --check` | `api/engine-calls.json` with what the built engine reports in `Module.engineCalls` |
| `write-host-methods.mjs --check` | `api/host-methods.json` with the service names in the port's sources |
| `check-android-interface.mjs` | `api/android-interface.json` with `engine-calls.json`: every Android function has its place |
| `write-actions.mjs --check` | `api/actions.json` with the engine's script for pages |
| `check-api-docs.mjs` | The tables of `ENGINE_API.md` and `ENGINE_HOST_API.md` with the records, and the generated tables of two other documents |

The scripts are in `wasm-engine/scripts/` and the records in `wasm-engine/api/`.

## Tests

| Tests | Number | What they use |
|---|---|---|
| `wasm-engine/tests/module.test.mjs` | 41 | the functions of the module, and the built files themselves |
| `wasm-engine/tests/entry.test.mjs` | 51 | `CSProEngine`: cases from start to end, an encrypted data file, an application with two levels |
| `wasm-engine/tests/fields.test.mjs` | 13 | the values that a page gives the fields of each kind |
| `wasm-engine/tests/dialogs.test.mjs` | 20 | HTML dialogs, calls that overlap, access tokens |
| `wasm-engine/tests/actions.test.mjs` | 40 | the Action Invoker |
| `wasm-engine/tests/logic.test.mjs` | 56 | what logic asks of the page |
| `wasm-engine/tests/misuse.test.mjs` | 10 | every function of `CSProEngine` called at the wrong time |
| `tests/app/application.test.mjs` | 10 | the real page in a browser |

The first seven run the engine in Node with a stand-in for the page (`npm run test:engine`, 231 tests). The
last one runs the site in Chrome (`npm run test:app`). The results are in
[PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md).
