# The host of the engine

The CSPro engine does not draw anything and does not talk to the device. When logic shows a message, reads
the GPS or asks a server, the engine asks the place where it runs. In CSEntry for Android that place is the
Java application; in a browser it is the page, through an object called the host.

This document describes what the engine asks of a host, and how the host of this project,
[`public/wasm/csentry-host.js`](../public/wasm/csentry-host.js), answers. The functions that the page calls in
the engine are in [ENGINE_API.md](ENGINE_API.md).

## How the engine asks

A host is an object that the page gives to the module as `csproHost` before the engine is used. Each service
is a method named like `ui.showModalDialog`:

```js
host['ui.showModalDialog'] = ({ title, message, type }, { canWait }) => 'ok';
```

The first argument is one object with the arguments of the service. The second says whether the engine can
wait for a Promise:

- `canWait: true`. The engine was called by a function that returns a Promise. The method may return a
  Promise, and the engine waits for it without blocking the page.
- `canWait: false`. A page made a synchronous call (an Action Invoker call without `Async`). The method has to
  answer at once. The host of this project then shows a message with the browser's own `alert` and `confirm`,
  and reports any other service that needs the user as not available.

A host can provide one method `call(method, args, context)` in place of the named ones.

A method that throws tells the engine that the service failed. A host without the method, or an error with
the property `unsupported`, tells the engine that the place where it runs lacks the feature, and the engine
does what it does on a device without it. An error named `AbortError` is taken as a cancel.

The names of the services are recorded in
[`wasm-engine/api/host-methods.json`](../wasm-engine/api/host-methods.json), which is read from the C++ sources
of the port. `npm run check:engine` compares the record with those sources and with the tables below. There
are 70 services.

## The services

"Engine function" is the function of the engine's platform interface that asks for the service, in
`wasm-engine/port/src/`. The answers are what the engine reads.

### Messages and questions

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `ui.showModalDialog` | `ShowModalDialog` | `title`, `message`, `type` (`ok`, `okCancel`, `yesNo`) | `ok`, `cancel`, `yes` or `no` | A dialog of the page. In a call that cannot wait, `alert` or `confirm`. |
| `ui.showMessage` | `ShowMessage`, `Prompt` | `title`, `message`, `buttons` (labels) | the number of the button, from 1 | A dialog with the buttons, or OK when none is given. In a call that cannot wait, `alert` or `confirm`. |
| `ui.showChoiceDialog` | `ShowChoiceDialog` | `title`, `choices` (labels) | the number of the choice, from 1; 0 for none | A list of buttons. |
| `ui.showShowDialog` | `ShowShowDialog` | `heading`, `columns`, `rows`, `rowTextColors` | the number of the row, from 1; 0 for none | A table of which one row can be chosen. |
| `ui.showSelcaseDialog` | `ShowSelcaseDialog` | `heading`, `multiple`, `columns`, `rows` | the number of the row, or `{ indexes }` when several can be chosen | The same table, with several rows to choose when asked. |
| `ui.editNote` | `EditNote` | `note`, `title` | the text, or `null` when canceled | A box of several lines. |
| `ui.prompt` | `Prompt` | `title`, `initialValue`, `numeric`, `password`, `upperCase`, `multiline` | the text, or `null` when canceled | A box to type in. |
| `ui.getPassword` | `GetPassword` | `title`, `description`, `fileExists` | the password, or `null` when canceled | A password box, typed twice for a file that does not exist yet. |
| `ui.showLoginDialog` | `ShowLoginDialog` | `server`, `showInvalidError` | `{ username, password }`, or `null` when canceled | A sign-in dialog that names the server. |

When the application uses HTML dialogs (CSPro's default), the engine shows most of these itself as pages,
through `ui.showHtmlDialog`, and asks for the services above only when it cannot.

### Progress

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `ui.showProgressDialog` | `ShowProgressDialog` | `message` | `true` | A dialog with a bar and a Cancel button, which calls `cancelProgressDialog` in the engine. |
| `ui.updateProgressDialog` | `UpdateProgressDialog` | `percent`, `message` | `true`, or `false` when no dialog is open | Moves the bar. A negative percentage leaves it moving without an end. |
| `ui.hideProgressDialog` | `HideProgressDialog` | none | `true` | Closes the dialog. |

### The entry form

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `ui.refreshPage` | `RefreshPage` | `contents` | `true` | Dispatches the event `refresh`, and the page reads the engine's page again. |
| `userbar.update` | the engine's userbar | the userbar: whether it is shown, and its buttons | `true` | Keeps it as `host.userbar` and dispatches the event `userbar`. |

### Pages of the engine

The engine shows HTML pages: its dialogs, question text, reports, the questionnaire viewer, maps. They are
described under [The engine's pages](#the-engines-pages).

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `ui.showHtmlDialog` | `ShowHtmlDialog` | `url`, `accessToken`, `displayOptions`, `engineDialog` | what the page gave to `UI.closeDialog`, or `null` | A frame in a panel, sized as the page asks. A dialog of an application gets a close button. |
| `ui.view` | `View`, `ViewWebPage` | `type`, `url`, `path`, `title` | `true` | A page of the engine or a file is shown in a viewer with a close button. A page of another site is opened in a new tab. |
| `webview.getDisplayOptions` | the Action Invoker | the web view | the options, or `null` | The size and title that the page asked for. |
| `webview.setDisplayOptions` | the Action Invoker | the web view, `displayOptions` | `true` | Sizes the frame. |
| `webview.close` | the Action Invoker | the web view, `result` | `true`, or `null` for a page that cannot be closed | Closes the dialog or viewer with the result. |
| `webview.engineProgramControlExecuted` | the Action Invoker | the web view | `true` for question text, otherwise `false` | Notes that logic run from question text moved in the case, so that the form follows. |
| `webview.postMessage` | `OnPostWebMessage` | the web view, `message`, `targetOrigin` | `true` | Posts the message to the page's window. |
| `webview.setOptions` | `OnSetWebViewOptions` | the web view, `permissions` | `true` | Sets what the frame may ask the browser for: camera, geolocation, microphone. |
| `webview.log` | `OnLogDebugMessage` | `message` | `true` | Writes to the console. |

### Maps

A map is a page of the engine (`/Assets/html/mapping`) that draws with MapLibre. The engine sends it messages
and waits for its events.

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `map.show` | `WasmHtmlMapUI::Show` | `mapId`, `url` | `true` | The map page in a frame over the whole window, with a close button that calls `mapNotifyClosed`. |
| `map.hide` | `WasmHtmlMapUI::Hide` | `mapId` | `true` | Closes it. |
| `map.setTitle` | `OnSetWindowTitle` | `mapId`, `title` | `true` | Sets the title. |
| `map.postMessage` | `OnPostActionMessage` | `mapId`, `message` | `true` | Gives the message to the map page. |
| `map.showCurrentLocation` | `OnShowCurrentLocation` | `mapId` | `true`, or `false` without geolocation | Watches the position and sends it to the map. |
| `map.hideCurrentLocation` | `OnHideCurrentLocation` | `mapId` | `true` | Stops watching. |
| `map.saveSnapshot` | `SaveSnapshot` | `mapId`, `path` | `true` when the picture was written | Saves the map's canvas as PNG or JPEG. This fails when the browser does not let the canvas be read, which is the case for tiles of servers that do not allow it. |

### Position

A reading is `{ latitude, longitude, altitude, accuracy, satellites, readTime }`. The browser gives no number
of satellites.

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `gps.open` | `GpsOpen` | none | `true` when the browser has geolocation | Starts watching the position. |
| `gps.close` | `GpsClose` | none | `true` | Stops watching. |
| `gps.readLast` | `GpsReadLast` | none | the last reading, or `null` | |
| `gps.read` | `GpsRead` | `waitTime`, `accuracy`, `dialogText` | a reading, or `null` | Waits for a reading of the accuracy asked for, up to the time given. With a text, a dialog shows it with a Cancel button. In a call that cannot wait, the last reading. |
| `gps.readInteractive` | `GpsReadInteractive` | `mode`, `message` | a reading, or `cancel` | Shows the position as it is read, for the user to accept. For `select`, this host has no map to pick a position on, so the user types the coordinates. |

### Camera, barcodes and sound

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `ui.captureImage` | `CaptureImage` | `action` (`takePhoto`, `captureSignature`), `overlayMessage`, `suggestedPath` | the path of the image file, or `null` | The camera of the device, or a picture that the user chooses when there is no camera. A signature is drawn in the page. |
| `ui.barcodeRead` | `BarcodeRead` | `message` | the text of the barcode, or `null` | The camera with the browser's `BarcodeDetector` where the browser has one, and a box to type the barcode. |
| `audio.play` | `AudioPlay` | `path`, `message` | `true` | A player in a dialog. |
| `audio.startRecording` | `AudioStartRecording` | `path`, `seconds`, `samplingRate` | `true` when recording started | Records from the microphone into the file. |
| `audio.stopRecording` | `AudioStopRecording` | none | `true` when a recording was saved | |
| `audio.recordInteractive` | `AudioRecordInteractive` | `path`, `message`, `samplingRate` | `true` when a recording was saved | A dialog to record, stop and save. |

CSPro's audio files are MPEG-4 (AAC). A browser that cannot record in that format refuses to record.

### The clipboard, serial ports and documents

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `clipboard.getText` | `Clipboard_GetText` | none | the text | The browser's clipboard, which can only be read in a call that can wait. |
| `clipboard.putText` | `Clipboard_PutText` | `text` | `true` | The browser's clipboard. |
| `serial.listPorts` | `Serial_ListPorts` | none | the ports that the user has allowed | Web Serial, where the browser has it (Chrome and Edge on a computer). |
| `serial.open` | `Serial_Open` | `port`, `baudRate`, `dataBits`, `parity`, `stopBits` | a handle | A port that the user allowed before, or one that the browser asks the user to choose. |
| `serial.write` | `Serial_Write` | `handle`, `data` (Base64) | the number of bytes written | |
| `serial.read` | `Serial_Read` | `handle`, `maxBytes`, `timeout` | the bytes as Base64, or `null` | |
| `serial.close` | `Serial_Close` | `handle` | `true` | |
| `system.selectDocument` | `System_ShowSelectDocumentDialog` | `mimeTypes`, `multiple` | `[{ path, name }]`, or `null` | The browser's file chooser. The files are copied to `/tmp/documents` in the engine's file system. |

### The device and other programs

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `device.getInfo` | the engine's start | none | `deviceId`, `username`, `osVersion`, `maxDisplayWidth`, `maxDisplayHeight`, `localeLanguage`, `screenWidth`, `screenHeight`, and what the browser tells of the device | The device ID is made up once and kept with the site's data. The user name is the setting `username`. The version names the browser. |
| `device.getState` | `ParadataDeviceStateQuery` | none | `gpsEnabled`, `wifiEnabled`, `batteryLevel`, `batteryCharging`, `screenOrientationPortrait` | What the browser tells. |
| `device.isNetworkConnected` | `IsNetworkConnected` | none | a boolean | `navigator.onLine`. |
| `system.exec` | `ExecSystem` | `command` | `true` when it was carried out | A browser runs no programs. An address (`https:`, `mailto:`, `tel:`, `sms:`, `geo:`) is opened in a new tab. |
| `system.execPff` | `ExecPff` | `path` | `true` when the page will run it | Calls `host.onExecPff`, which the page sets: the application runs when the current one has ended. |
| `system.getProperty` | `GetProperty` | `name` | the value, or `null` | Properties that logic sets with `setproperty`, kept by the page. |
| `system.setProperty` | `SetProperty` | `name`, `value` | `true` | Keeps the value and dispatches the event `property`. |

### Credentials, secrets and servers

| Service | Engine function | Arguments | Answer | In this host |
|---|---|---|---|---|
| `credentials.store` | `StoreCredential` | `attribute`, `value` | `true` | Kept encrypted in the browser's storage for the site. |
| `credentials.retrieve` | `RetrieveCredential` | `attribute` | the value, or empty text | |
| `secureStore.getBackend` | `GetSecureBackend` | none | `software`, or empty text when nothing can be kept | The key is kept by the browser, not by hardware. |
| `secureStore.store` | `StoreSecret` | `alias`, `value` | `true` when it was kept | |
| `secureStore.retrieve` | `RetrieveSecret` | `alias` | the value, or `null` | |
| `secureStore.delete` | `DeleteSecret` | `alias` | `true` when there was one | |
| `http.request` | `WebHost::HttpRequest` | `method`, `url`, `headers`, `followRedirects`, `body`, `signal` | a `Response`, or a Promise of one | `fetch`, without cookies. `signal` is that of an `AbortController`, which the engine aborts when the user cancels (`Module.cancelProgressDialog()`); an error named `AbortError` tells the engine that the request was canceled. With the setting `httpProxy`, the request goes to the relay. |
| `oauth2.authorize` | `OAuth2Authorize` | `clientName`, `clientId`, `authorizationEndpoint`, `parameters` | `{ authorizationCode, redirectUri }`, `{ error }`, or `null` when canceled | A window in which the user signs in to the service, which comes back to `oauth2-callback.html` with a code. |

Credentials and secrets are encrypted with an AES-GCM key that the browser keeps in IndexedDB and does not
give out. That keeps them out of plain files; it does not protect them from a script that runs in the page.

A request to a server is made by the browser, so the server has to allow requests from the address of the
site (CORS). See [Servers](#servers).

### Services that a browser cannot provide

The host of this project does not define these. The engine is told that the feature is not available.

| Service | Engine function | Why |
|---|---|---|
| `device.getMediaFilePaths` | `GetMediaFilePaths` | A page cannot list the pictures, music and videos of the device. |
| `geometry.tracePolygon` | `CapturePolygonTrace` | Drawing a polygon on a map of the device is not available. The map page of the engine draws geometry itself. |
| `geometry.walkPolygon` | `CapturePolygonWalk` | A page cannot record a walked polygon in the background. |
| `paradata.driverManager` | `ParadataDriverManager` | A page collects no positions in the background. |
| `system.createShortcut` | `System_CreateShortcut` | A page cannot add a shortcut to the home screen or the desktop. |
| `system.execApp` | `ExecSystemApp` | A page cannot start another program. |

## The engine's pages

The pages that the engine shows are files in the engine's file system: the HTML of CSPro
(`/Assets/html`), the files of the application, and pages that the engine writes when they are asked for.
They exist only in the page that runs the engine, so the service worker
([`public/sw.js`](../public/sw.js)) answers their requests:

1. The engine is told that its files are served at `<the folder of the site>/engine/<instance>/`
   (`setEnvironment`, `fileServerBaseUrl`). The instance is a name that the page makes up, so that the site
   can be open in several tabs, each with its own engine.
2. The host puts a page in a frame with an address such as `…/engine/<instance>/wlfs/<path>`.
3. The service worker passes the request to the page that runs that engine, which answers with
   `getVirtualFile`. A page also asks for the engine's scripts and styles by paths from the root of the site
   (`/action-invoker.js`, `/external/…`); those are answered in the same way.
4. Every HTML page gets a short script that connects its window to the engine before its own scripts run
   (`connectPage`). The page then calls actions with the engine's own `action-invoker.js`, unchanged.

Because the frames are of the same origin as the page, a synchronous Action Invoker call of a page runs the
engine directly and returns its answer. The engine cannot wait for the user in such a call.

The pages need a service worker, and a service worker needs `https` or `localhost`. Without one the host says
so (`host.pages.available` is `false`), HTML dialogs are replaced by the dialogs of the page, and question
text is not shown.

The site must not send the headers for cross-origin isolation (`Cross-Origin-Embedder-Policy`,
`Cross-Origin-Opener-Policy`). The engine has one thread and does not need them, and with them the browser
refuses the map tiles of other servers.

## What the page uses

`createCSEntryHost(options)` returns the host, which is an `EventTarget`.

### Settings

| Setting | Default | What it is |
|---|---|---|
| `baseUrl` | the folder of the page | The folder that `sw.js` is in. The engine's files are served under it. |
| `instance` | made up | The name of this page's engine in the addresses of its files. |
| `htmlDirectory` | `/Assets/html` | Where the engine keeps its HTML. |
| `storagePrefix` | `csentry` | The name under which credentials, secrets and the device ID are kept. Two installations on the same origin need different names. |
| `username` | none | What logic gets from `getusername()`. A browser does not tell a page who uses it. |
| `httpProxy` | none | The URL of a relay for servers that do not allow requests from web pages, which gets the address as `?url=`; or a function that gives the address to ask. |
| `serviceWorkerUrl` | `sw.js` in `baseUrl` | The service worker to register. |

A site sets them in [`public/csentry-config.js`](../public/csentry-config.js), as `window.CSEntryOptions.host`.

### Events

| Event | Detail | When |
|---|---|---|
| `refresh` | `{ contents, processRequests, webViewId }` | The engine's page changed and has to be read again. With `processRequests`, logic run from question text asked for a movement: the page calls `processPossibleRequests`. |
| `userbar` | the userbar | Logic changed the userbar. |
| `property` | `{ name, value }` | Logic set a property. |

### Hooks and functions

| Name | What it is |
|---|---|
| `host.ready` | A Promise that settles when the service worker and the stored secrets are ready. |
| `host.attach(Module)` | Gives the host the engine's module. |
| `host.fileServerBaseUrl` | What to give `setEnvironment`. |
| `host.beforePageMessage` | Set by the page. Called before question text has the engine run something, so that the engine sees what is typed in the fields. |
| `host.onExecPff` | Set by the page. Called with the path of the PFF that logic asks to run next. |
| `host.services` | The names of the services that this host provides. |
| `host.dialogs` | Dialogs for the page's own questions, drawn as the engine's are: `alert`, `confirm`, `choose`, `prompt`, `chooseFiles`, `dismissTop()` (for the Back button) and `open`. |
| `host.pages` | `available`, `showInFrame(frame, url, options)`, `releaseFrame(frame)` and `readFile`, for the page to show question text in a frame of its own. |
| `host.credentials` | `count()` and `clear()`, for a settings screen. |
| `host.userbar` | The userbar as the engine last gave it. |

### Colors

The host draws its dialogs with its own styles. A page sets these custom properties of CSS on `:root` to give
them its colors: `--cs-accent`, `--cs-accent-dark`, `--cs-accent-focus`, `--cs-accent-soft`,
`--cs-accent-soft-border`, `--cs-accent-selected`. This project sets them in `public/styles.css`.

## Servers

A browser lets a page ask a server only if the server allows it. CSWeb, Dropbox and other servers that an
application synchronizes with have to send CORS headers for the address of the site. For a server that does
not, the site can pass requests through a relay of its own:

- Set `host.httpProxy` in `csentry-config.js` to the address of the relay.
- The development server (`server.js`) has one at `api/relay`. It passes on requests to the servers named in
  the environment variable `CSENTRY_RELAY_ALLOW` (host names separated by commas) and refuses all others.
  Cookies are not passed on.

A sign-in with a service (OAuth 2) returns to `oauth2-callback.html` in the folder of the site. Register
that address as the redirect URI with the service.

CSPro identifies itself to CSWeb, Dropbox and Google Drive with a client ID and secret that are compiled into
the engine. The engine that this project ships has none, because anything in a browser download can be read
by anyone. A deployment that synchronizes with these services builds the engine with its own keys: see
[`wasm-engine/README.md`](../wasm-engine/README.md).

Synchronization over Bluetooth and over FTP, and anything else that needs a socket, is not possible in a
browser. The engine refuses to open a socket and says so.

## Keeping this document right

`wasm-engine/scripts/write-host-methods.mjs` writes the record from the sources, and
`wasm-engine/scripts/check-api-docs.mjs` fails when a service of the record is missing from the tables above or
when a table names a service that the record does not have. Both run in `npm run check:engine`.
