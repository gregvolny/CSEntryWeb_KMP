# CSPro logic and the Action Invoker in a browser

An application's logic runs inside the CSPro engine, and the engine in CSEntry Web is the same C++ code as on
Windows and Android. Logic therefore behaves as it does there, except where it needs the device: a dialog, the
GPS, the camera, a server, another program. This report says what happens to those functions and to the
actions of the Action Invoker when the engine runs in a browser.

It describes the engine that this project ships: CSPro 8.1.6, built from the CSPro-DS fork (December 2026).

## The Action Invoker

The Action Invoker is CSPro's way for a page, and for logic, to call the engine by the name of an action, such
as `File.readText` or `Logic.eval`. In CSEntry Web an action is called from four places:

| Caller | How |
|---|---|
| A page that the engine shows (an HTML dialog, question text, a report) | CSPro's own script `action-invoker.js`, unchanged: `const CS = new CSProActionInvoker(); await CS.File.readTextAsync({ path })` |
| The logic of the application | The `CS` namespace: `CS.Hash.createMd5(text := content)` |
| The page that runs the engine | `engine.processAction(name, argumentsJson)` and `Module.runActions(actionsJson, abortOnException)` |
| The same, for logic | `engine.evalLogic(logic)` and `engine.invokeLogicFunction(name, argumentsJson)` |

Every action has two forms in a page. `CS.File.readTextAsync(...)` returns a Promise; `CS.File.readText(...)`
returns the result at once.

- **With `Async`** the engine can wait for the user or for a server. Everything in this report works in this
  form unless it says otherwise.
- **Without `Async`** the engine has to answer before the page's script continues, so it cannot wait. An
  action that only computes or reads files works. A message is shown with the browser's own `alert` or
  `confirm`. An action that needs any other dialog, a server, the camera or a serial port fails with an
  error that says to use the asynchronous form. Logic that such a call runs and that asks the user to
  choose gets no answer, and the user is told that the dialog could not be shown.

This differs from Windows and Android, where the engine runs on a thread of its own and a synchronous call
can wait. A page that is written for those platforms and shows a dialog in a synchronous call has to use the
`Async` form here.

## The actions

The engine has 208 actions: 205 in 27 namespaces and 3 without a namespace. The table is made from the
record [`wasm-engine/api/actions.json`](../wasm-engine/api/actions.json), which is read from the engine's own
script for pages.

<!-- generated:actions -->
| Namespace | Actions | Names |
|---|---|---|
| none | 3 | `execute`, `registerAccessToken`, `throwException` |
| `Application` | 3 | `getFormFile`, `getQuestionText`, `getQuestionnaireContent` |
| `Clipboard` | 2 | `getText`, `putText` |
| `Data` | 14 | `close`, `contains`, `countCases`, `deleteCase`, `getCase`, `getCurrentCase`, `getSyncStatus`, `open`, `query`, `queryCases`, `queryKeys`, `readCase`, `sync`, `writeCase` |
| `Dictionary` | 2 | `finalize`, `getDictionary` |
| `File` | 10 | `copy`, `delete`, `move`, `readBytes`, `readLines`, `readText`, `setModifiedTime`, `writeBytes`, `writeLines`, `writeText` |
| `Geolocation` | 5 | `clearWatch`, `getCurrentPosition`, `getLastPosition`, `listWatches`, `watchPosition` |
| `Geometry` | 20 | `area`, `centroid`, `clear`, `distance`, `draw`, `edit`, `getJson`, `getProperty`, `load`, `maxLatitude`, `maxLongitude`, `minLatitude`, `minLongitude`, `perimeter`, `save`, `setJson`, `setProperty`, `stopDrawing`, `tracePolygon`, `walkPolygon` |
| `Hash` | 3 | `createBlockHashes`, `createHash`, `createMd5` |
| `Localhost` | 4 | `mapActionResult`, `mapFile`, `mapSymbol`, `mapText` |
| `Logic` | 7 | `eval`, `getSymbol`, `getSymbolMetadata`, `getSymbolValue`, `invoke`, `setSymbolValue`, `updateSymbolValue` |
| `Map` | 36 | `addGeometry`, `addImageButton`, `addLayer`, `addMarker`, `addTextButton`, `clear`, `clearButtons`, `clearGeometry`, `clearMarkers`, `getBaseMapInfo`, `getMarkerLocation`, `hide`, `prepareGeometry`, `queryRenderedFeatures`, `removeButton`, `removeGeometry`, `removeLayer`, `removeMarker`, `saveSnapshot`, `setBaseMap`, `setBearing`, `setCamera`, `setLayerVisibility`, `setMarkerDescription`, `setMarkerImage`, `setMarkerLocation`, `setMarkerText`, `setPaintProperty`, `setPitch`, `setShowCurrentLocation`, `setStyle`, `setTerrain`, `setTitle`, `show`, `waitForEvent`, `zoomTo` |
| `Message` | 2 | `formatText`, `getText` |
| `MessageBus` | 3 | `poll`, `post`, `wait` |
| `Network` | 6 | `fetch`, `fetchBody`, `fetchBytes`, `fetchFile`, `fetchJson`, `fetchText` |
| `Path` | 7 | `createDirectory`, `getDirectoryListing`, `getPathInfo`, `getSpecialPaths`, `removeDirectory`, `selectFile`, `showFileDialog` |
| `R` | 10 | `call`, `eval`, `get`, `interrupt`, `run`, `set`, `source`, `start`, `status`, `stop` |
| `Rdbms` | 12 | `begin`, `catalog`, `close`, `commit`, `copyFrom`, `copyTo`, `exec`, `fetch`, `open`, `prepare`, `query`, `rollback` |
| `SecureStore` | 6 | `contains`, `get`, `getInfo`, `getRandomBytes`, `put`, `remove` |
| `Serial` | 5 | `close`, `listPorts`, `open`, `read`, `write` |
| `Settings` | 2 | `getValue`, `putValue` |
| `Socket` | 9 | `accept`, `close`, `getInfo`, `getLocalAddresses`, `open`, `receive`, `receiveFile`, `send`, `sendFile` |
| `Sqlite` | 4 | `close`, `exec`, `open`, `rekey` |
| `Sync` | 6 | `connect`, `disconnect`, `getConnectionInfo`, `sendMessage`, `syncData`, `syncParadata` |
| `System` | 3 | `createShortcut`, `getSharableUri`, `selectDocument` |
| `UI` | 13 | `alert`, `close`, `closeDialog`, `enumerateWebViews`, `getDisplayOptions`, `getInputData`, `getMaxDisplayDimensions`, `postWebMessage`, `setDisplayOptions`, `setWebViewOptions`, `showDialog`, `showMessage`, `view` |
| `Wasm` | 5 | `getInfo`, `isAvailable`, `load`, `run`, `unload` |
| `WifiP2p` | 6 | `connect`, `disconnect`, `discover`, `getState`, `start`, `stop` |
<!-- /generated -->

An engine built from the public CSPro source has 85 of these actions, in 16 namespaces. It lacks what the
CSPro-DS fork adds: the namespaces `Geolocation`, `Geometry`, `Map`, `MessageBus`, `R`, `Rdbms`, `SecureStore`,
`Serial`, `Socket`, `Wasm` and `WifiP2p`, and the actions `Dictionary.finalize`, `File.delete`, `File.move`,
`File.setModifiedTime`, `Hash.createBlockHashes` and `Path.removeDirectory`.

### What each namespace does in a browser

"Tested" names a test of `wasm-engine/tests/actions.test.mjs` or `logic.test.mjs` that uses the namespace.
Every action is also called once without arguments, to check that the engine knows it and that it answers
or refuses without hanging.

| Namespace | In a browser | Tested |
|---|---|---|
| none (`execute`, `registerAccessToken`, `throwException`) | `execute` cannot start a program: see `execsystem` below. | every action |
| `Application` | Works. | describes the dictionary and the forms |
| `Clipboard` | `putText` works. `getText` needs the `Async` form, and the browser may ask the user. | with a host that stands in for the clipboard |
| `Data` | Works on the data files of the engine's file system. `sync` needs a server: see [Servers](#servers). | the case being entered; the application's data file; cases written, found, read and deleted in another file |
| `Dictionary` | Works. | a dictionary written ready to use |
| `File` | Works on the engine's file system, which the browser keeps for the site. | write, read, copy, list, move, date, delete, bytes |
| `Geolocation` | The browser's geolocation. For a watch, the page reads the position at the interval asked for, and each reading arrives as a message on the channel of the watch. | a position; a watch that arrives as messages |
| `Geometry` | The calculations are the engine's own. `tracePolygon` and `walkPolygon` need a map of the device and report that they are not available. | every action |
| `Hash` | Works. | text and files |
| `Localhost` | A file, a text or the result of an action gets a URL under the engine's file server, which the service worker answers. | files, text and results served as URLs |
| `Logic` | Works. | eval, invoke, symbols and their values |
| `Map` | The engine's map page (MapLibre) is shown over the window. `saveSnapshot` works only when the browser lets the map's canvas be read. | every action; the `Map` object of logic has a test of its own |
| `Message` | Works. | the application's and the engine's messages |
| `MessageBus` | Works between the pages that the engine shows. A wait suspends the call. | messages between pages |
| `Network` | `fetch` of the browser, without cookies. The server has to allow the site (CORS), or the site has a relay. Needs the `Async` form. | text, JSON, bytes, a file; status and headers before the body |
| `Path` | Works. `selectFile` and `showFileDialog` are dialogs of the engine. | listings, folders |
| `R` | Not available: all 10 actions say so. | every action |
| `Rdbms` | Not available: all 12 actions say so. | every action |
| `SecureStore` | Kept encrypted by the page, with a key that the browser holds. The backend is `software`, not hardware. | secrets for the application, refused for a page |
| `Serial` | Web Serial, where the browser has it (Chrome and Edge on a computer). The user chooses the port. | with a host that stands in for a port |
| `Settings` | Works. | a setting kept, of any type |
| `Socket` | Not available: a page has no sockets. The engine refuses to open one and says so. | the refusal |
| `Sqlite` | Works. `rekey` needs an engine with encryption (`getEngineFeatures().encryptedDataFiles`). | SQL on a database; a key |
| `Sync` | Works with a CSWeb server that the browser may ask. Bluetooth and FTP are not possible. | connect, describe, disconnect |
| `System` | `selectDocument` lets the user choose files of the device, which are copied into the engine's file system. `getSharableUri` gives the path back, as on Windows. `createShortcut` is not available. | with a host that stands in |
| `UI` | The engine's dialogs and pages in frames. | dialogs, display options, messages between pages |
| `WifiP2p` | Not supported: `getState` answers `{ ok: true, supported: false }`. | every action |
| `Wasm` | Not available: `isAvailable` answers `false`, and the other 4 actions say so. | every action |

26 actions refuse because the engine's source does not offer them in a browser: the 10 of `R`, the 12 of
`Rdbms` and 4 of `Wasm`. That is a decision of the engine, not of this port.

## Logic functions that need the device

The table lists the logic functions that the test application of this project uses
(`wasm-engine/tests/fixtures/web-checks`), each of which is called by a test. "Service" is what the engine
asks of the page: see [ENGINE_HOST_API.md](ENGINE_HOST_API.md).

| Logic | Service | In a browser |
|---|---|---|
| `errmsg` with `select` | `ui.showHtmlDialog`, or `ui.showMessage` | CSPro's own error message dialog in a frame. An application that turned HTML dialogs off gets a dialog of the page. |
| `errmsg` in a field's procedure, with `reenter` | the same | The message is shown and the field stays the current one. |
| `accept` | `ui.showHtmlDialog`, or `ui.showChoiceDialog` | A list of choices. |
| `prompt`, also with `password` | `ui.showHtmlDialog`, or `ui.prompt` | A box to type in. |
| `List.show` | `ui.showHtmlDialog`, or `ui.showShowDialog` | A list of which one row is chosen. |
| `htmldialog` | `ui.showHtmlDialog` | The application's own page in a frame, with the Action Invoker. |
| `getos` | `device.getInfo` | 20, the number that the engine gives on every system that is not Windows. The name is `WASM`, and the version is the name and version of the browser. |
| `getdeviceid` | `device.getInfo` | An ID that the page makes up once and keeps with the site's data. |
| `getusername` | `device.getInfo` | The name set in `public/csentry-config.js`, and nothing when none is set. A browser does not tell a page who uses it. |
| `connection` | `device.isNetworkConnected` | Whether the browser is online. |
| `getoperatorid` | none | The operator ID of the PFF, or the one that the user gave. |
| `getproperty`, `setproperty` | `system.getProperty`, `system.setProperty` | Kept by the page while it is open. |
| `gps(open)`, `gps(read, …)`, `gps(readlast)`, `gps(close)` | `gps.open`, `gps.read`, `gps.readLast`, `gps.close` | The browser's geolocation, which asks the user for permission. |
| `gps(select)` | `gps.readInteractive` | A dialog shows the position that the browser reads, and the user can type another. There is no map to pick a position on. |
| `Barcode.read` | `ui.barcodeRead` | The camera where the browser can read barcodes, and a box to type the barcode. |
| `Image.takePhoto` | `ui.captureImage` | The camera, or a picture that the user chooses. |
| `Image.captureSignature` | `ui.captureImage` | The user draws in the page. |
| `Audio.play` | `audio.play` | A player in a dialog. |
| `Audio.record`, `Audio.stop`, `Audio.recordInteractive` | `audio.startRecording`, `audio.stopRecording`, `audio.recordInteractive` | The microphone. The browser has to record MPEG-4 audio, which CSPro's audio files are. |
| `Map.show` | `map.show` and the other `map.` services | The engine's map page over the window. Logic waits until the user closes it. |
| `execsystem` | `system.exec` | An address (`http:`, `https:`, `mailto:`, `tel:`, `sms:`, `geo:`) is opened in a new tab. Nothing else can be run. |
| `execpff` | `system.execPff` | The application runs when the current one has ended. |
| `view` | `ui.view` | A page of the engine or a file in a viewer; a page of another site in a new tab. |
| `userbar` | `userbar.update` | Buttons above the form. A press runs the function. |
| `syncconnect(CSWeb, …)`, `syncfile`, `syncdisconnect` | `http.request`, `ui.showLoginDialog`, `credentials.store`, `credentials.retrieve` | Works with a server that the browser may ask. The login is kept and used again without asking. |
| `savesetting`, `loadsetting` | none | Kept in the engine's files, which the browser keeps for the site. |
| `setcaselabel`, `maketext`, `inc`, and logic that does not need the device | none | As on every platform. |

Logic functions that this project has not tested with a real device or service are not listed. They go
through the same services, so the table of [ENGINE_HOST_API.md](ENGINE_HOST_API.md) says what to expect.

## Servers

A browser lets a page ask a server only if the server allows it (CORS). This applies to `syncconnect` and the
other synchronization functions, to the `Sync` and `Network` actions, and to maps that load tiles.

- A CSWeb server has to allow requests from the address of the site, or the site passes requests through a
  relay (`host.httpProxy` in `public/csentry-config.js`).
- CSPro identifies itself to CSWeb, Dropbox and Google Drive with keys that are compiled into the engine. The
  engine that this project ships has none. A deployment that needs them builds the engine with its own keys
  (`wasm-engine/README.md`).
- Bluetooth and FTP cannot be used from a browser.

## Compiled applications

The engine runs compiled applications (`.pen`), as CSEntry for Android does. An application is compiled by
CSPro for Windows, and the CSPro has to be built from the same source and version as the engine: an engine
built from the public CSPro source refuses the test application that the fork's CSPro compiled, with the
engine's message that the application was created by another version.

## How this is tested

| Tests | What they check |
|---|---|
| `actions.test.mjs` (40) | Every action is known to the engine and answers or refuses; the 26 that the engine does not have in a browser say so; the actions for files, settings, databases, data, the application, the page, servers, serial ports and secrets work. |
| `logic.test.mjs` (56) | Each function of the table above, with a host that records what the engine asks and answers as a device would; the same in the engine's HTML dialogs and in the dialogs of the page; calls that cannot wait. |
| `dialogs.test.mjs` (20) | HTML dialogs that answer through the Action Invoker, calls made while the engine waits, and access tokens. |

These tests run the engine in Node with a stand-in for the page. The application tests
(`tests/app/application.test.mjs`) run the real page in a browser, where the dialogs, the question text and
the sign-in window are the real ones. No test uses a real GPS, camera, microphone, serial port or CSWeb server.

Run them with `npm run test:engine` and `npm run test:app`.
