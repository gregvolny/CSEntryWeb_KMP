# How the Kotlin application uses the engine

The screens of CSEntry Web are written in Kotlin and compiled to WebAssembly. The CSPro engine is another
WebAssembly module, compiled from C++. The two do not share memory: the Kotlin application calls the engine's
JavaScript functions and gets JSON back. This report describes that path and says which functions of the
engine the application uses.

The functions of the engine themselves are described in [ENGINE_API.md](ENGINE_API.md).

## The three files

| File in `src/wasmJsMain/kotlin/gov/census/cspro/` | Role |
|---|---|
| `platform/CSEntryRuntime.kt` | The only place where Kotlin reaches `window.CSEntry`. It waits for the engine, calls a function by name, and turns an error into an `EngineException`. |
| `engine/CSProEngineService.kt` | One Kotlin function for each thing that a screen asks of the engine. It is the counterpart of `EngineInterface.java` of CSEntry for Android. |
| `storage/EngineFiles.kt` | The engine's files: listing, reading, importing what the user chooses, downloading, deleting, and saving to the browser's storage. |

The screens (`ui/*.kt`) use `CSProEngineService` and `EngineFiles`. None of them calls JavaScript of the
engine directly.

## Calling a function

`public/wasm/csentryKMP-loader.js` loads the engine and sets `window.CSEntry = { Module, engine, host, storage }`
and the Promise `window.CSEntryReady`. `CSEntryRuntime` has two ways to call:

```kotlin
// a function that may wait for the user, a position or a server ("exclusive"): a suspend function
suspend fun call(target: EngineTarget, method: String, vararg arguments: Any?): JsonElement

// a function that answers at once ("immediate")
fun callNow(target: EngineTarget, method: String, vararg arguments: Any?): JsonElement
```

`EngineTarget` names the object: `Engine` (the `CSProEngine` object), `Module`, `Storage`, `Dialogs`, `Host`
and `Credentials`.

- **Arguments and results are JSON text.** The arguments are encoded in Kotlin and parsed in JavaScript; the
  result comes back the other way and is read with `kotlinx.serialization`. Unknown keys are ignored, so
  an engine that adds a field does not break the application.
- **An error comes back as a value, not as a JavaScript exception.** The JavaScript wrapper catches what the
  function throws or rejects with and returns `{ ok: false, name, message, unsupported }`. Kotlin throws an
  `EngineException` from it. An error of the engine has the name `CSProEngineError`.
- **A Promise is awaited with coroutines.** `call` uses `Promise.await()` of `kotlinx-coroutines`, so a
  screen calls the engine in a coroutine and its code reads from top to bottom.

A function of the engine that is declared `suspend` in `CSProEngineService` may show a dialog of the engine
while it runs. The dialogs are the host's (`public/wasm/csentry-host.js`); the Kotlin application does not
draw them and does not take part.

## What the application uses

`CSProEngineService` has a function for 72 of the 83 functions of `CSProEngine`. It does not use:

| Function of the engine | Why not |
|---|---|
| `setFieldValue`, `setFieldNumericValue`, `setFieldAlphaValue` | The application sets a value by the field's name with `setFieldValueByName`, `setFieldSelectedIndex`, `setFieldCheckedIndices` and `setFieldBlank`. |
| `setFieldNote` | Notes are edited with the engine's own dialog (`editFieldNote`, `editCaseNote`). |
| `getQuestionText` | The page that the engine gives has the URL of the question text, which is shown in a frame. |
| `getFormData`, `getCapiDebugInfo` | Not needed by a screen. |
| `getMappingOptions`, `getBaseMapSelection`, `formatCoordinates` | The case list has no map. Maps of logic are the engine's own pages. |
| `getParadataCachedEvents` | The engine records paradata itself. |

Of the 26 functions of the module, the application calls 7: `getPffInfo`, `runNonEntryApplication`,
`useHtmlDialogs`, `getInformationForAbout`, `getRuntimeString`, `getSystemSettingString` and
`getSystemSettingBoolean`. Of the other 19:

- The host calls 9: the four `actionInvoker` functions for pages, `getVirtualFile`, `mapNotifyClosed`,
  `mapNotifyWebMessage`, `cancelProgressDialog` and `oldCSProJavaScriptInterfaceGetAccessToken`.
- The loader calls `setEnvironment`, and the engine's own JavaScript calls `geolocationWatchReading`.
- Nothing in the page calls the other 8: `createPffFromDeepLink`, `createPffWithProperties`, `runActions`,
  `getTpkMetadataAsJson`, `getVirtualFileContent`, `parseDimensionText`,
  `createRegularExpressionFromFileSpec` and `getEngineFeatures`. The engine tests call them.

The application does not use `DeploymentPackageDownloader`: it has no screen that installs applications from
a server.

Eight functions of `CSProEngineService` are not called by a screen: `evalLogic`, `invokeLogicFunction`,
`processAction`, `getAllNotes`, `deleteNote`, `goToNoteField`, `endLevelOcc` and `setFieldValueAndAdvance`.
They are there for a screen that needs them, as they are in the Android class.

## Entering a case

The application follows the same order as CSEntry for Android:

1. `openApplication(pffPath)` opens the application of a PFF. `queryPffStartMode()` says whether the PFF asks
   to add a case or to modify one, and at which level.
2. `start()`, `modifyCase(position)` or `insertCase(position)` begins a case. `getCurrentPage()` gives the
   page: the fields that are shown together, with their values, value sets, notes and the URLs of the
   question text.
3. The user fills the fields. When the user moves on, the screen gives the engine the value of every field
   that can be edited (`setFieldValueByName` and the others), and then calls `nextField()` once. The engine
   runs the logic of the fields and answers with the page that it is on.
4. A movement that answers no page means that the case has ended. The screen calls `stopCase()` and goes
   back to the case list.

`EntryActivity.perform` is the one place that does steps 3 and 4. Every request of the user goes through it:
next and previous field, a field of the case tree, end group, end level, advance to end, occurrences, notes,
partial save, a button of the userbar, and stop. While the engine works on one request, the screen takes no
other.

## What the engine tells the application

The host raises events, and `CSProEngineService` passes them to the screen that listens
(`EngineEventListener`):

| From the host | In Kotlin | When |
|---|---|---|
| event `refresh` | `onRefreshPage(processRequests)` | Logic that a page of the form ran (a button in the question text) changed what the form shows. With `processRequests`, logic asked for a movement, and the screen has the engine carry it out with `processPossibleRequests()`. |
| event `userbar` | `onUserbarChanged()` | Logic changed the buttons of the userbar. |
| hook `beforePageMessage` | `beforePageMessage` | A page of the form is about to call the engine. The screen first gives the engine what is typed in the fields, so that logic reads the current values. |
| hook `onExecPff` | `takePendingPff()` | Logic called `execpff`. The application runs that PFF when the one that is running has ended. |

## Files and the browser's storage

The engine works on a file system in memory. Its folder `/csentry` is copied from the browser's storage for
the site when the page loads and copied back when the application asks (`EngineFiles.save()`).
`CSProEngineService` saves after each piece of work that writes: `stopCase`, `partialSave`, `deleteCase`,
`syncApp`, `endApplication` and `runNonEntryApplication`. The loader also saves when the page is hidden.

`CSEntryRuntime.storageState` says whether the browser keeps the files and whether this tab is the one that
writes them. The application shows a notice when it is not, because the data then lasts only until the page
is closed.

## The PFF

`bridge/CNPifFile.kt` (common code, with `expect`) and `bridge/CNPifFileWasm.kt` (`actual`) describe a PFF as
the Android class `CNPifFile` does. The web version asks the engine: `Module.getPffInfo(path)` reads the file
with CSPro's own code and gives the description, the application type, whether it is shown in the list of
applications, and whether this engine can run it.

## How this is checked

- The Kotlin unit tests (`./gradlew wasmJsBrowserTest`, 94 tests in 17 classes) cover the code that needs no
  engine: PFF properties, date formats, numbers of fields, the data models, the case tree with its options,
  and how an error of JavaScript reaches Kotlin.
- The application tests (`npm run test:app`, 10 tests) run the site in Chrome with the real engine. They add
  an application from files, enter, insert, modify, view and delete cases, set every kind of field, and use
  the case tree and its options, notes, occurrences, partial save, the browser's Back button, the settings,
  and a tool that is not data entry. Every call in these tests goes through the three files above.
- `npm run check:engine` keeps the names of the engine's functions in the record
  `wasm-engine/api/engine-calls.json`. The Kotlin code calls functions by name, so a name that the engine no
  longer has would fail at run time: the application tests are what would show it.
