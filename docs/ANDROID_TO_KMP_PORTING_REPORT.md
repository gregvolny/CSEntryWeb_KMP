# From CSEntry for Android to CSEntry for the web

CSEntry Web runs the same CSPro engine as CSEntry for Android, in a browser. This report says how each part
of the Android application is carried over, what was left out, and where the web version behaves differently
on purpose.

It describes the state of the project with CSPro 8.1.6, Kotlin 2.5.0 and Emscripten 7.0.5 (December 2026).
The Android source that it compares with is `cspro/CSEntryDroid` of the CSPro-DS fork at commit `06d643aa`.

## The parts, side by side

CSEntry for Android has three parts: the C++ engine, a JNI layer that connects it to Java, and the Java and
Kotlin application that shows the screens and talks to the device. The web version has the same three parts.

| Part | Android | Web |
|---|---|---|
| Engine | The CSPro C++ engine, built with the Android NDK | The same source, built with Emscripten into `public/wasm/csentryKMP.wasm` |
| What the application calls in the engine | 128 JNI functions in 9 Java classes (`EngineInterface.java` and others) | 115 JavaScript functions (`wasm-engine/port/src/WasmBindings.cpp`): [ENGINE_API.md](ENGINE_API.md) |
| What the engine asks of the device | `ApplicationInterface.java` and the classes in `engine/functions` | 70 services of the page host (`public/wasm/csentry-host.js`): [ENGINE_HOST_API.md](ENGINE_HOST_API.md) |
| Screens | Activities and fragments in Java and Kotlin | Kotlin/Wasm (`src/wasmJsMain`), which builds the page with the DOM |
| Files | The storage of the device | The engine's file system in memory, copied to and from the browser's storage for the site (OPFS) |
| Engine thread | A thread of its own; the UI thread sends it messages (`Messenger`, `EngineMessage`) | One thread. A call that waits for the user suspends its WebAssembly stack (JavaScript Promise Integration) |

The engine source is not copied into this repository. `wasm-engine/scripts/fetch-engine.mjs` checks it out at
a pinned commit and applies nine small patches. See [`wasm-engine/README.md`](../wasm-engine/README.md).

## Screens

| Android | Web | What it does |
|---|---|---|
| `ApplicationsListActivity`, `ApplicationsFragment` | `ui/ApplicationsListActivity.kt` | Lists the applications by the description of their PFF and starts one. |
| `CaseListActivity`, `CasesFragment`, `GetOperatorIdFragment` | `ui/CaseListActivity.kt` | Opens the application, lists its cases, starts adding, modifying, inserting, viewing and deleting. |
| `EntryActivity` | `ui/EntryActivity.kt` | Enters one case: the form, the case tree, the menu. |
| `QuestionnaireFragment`, `QuestionListAdapter`, `QuestionWidget*` (18 classes) | `ui/QuestionnaireFragment.kt`, `ui/FieldInputs.kt` | Shows the fields of the engine's page with the input of each capture type. |
| `NavigationFragment`, `CaseTreeAdapter` | `ui/NavigationFragment.kt` | The case tree, with its two options: names in the place of labels, and the fields that were skipped. |
| `NonEntryApplicationActivity` | `NonEntryApplicationActivity` in `ui/ApplicationLauncher.kt` | Runs a PFF that is not data entry to its end. |
| `SettingsActivity` | `ui/SettingsActivity.kt` | Shows hidden applications and clears saved credentials. The web version adds a browser for the files that the site keeps. |
| `AboutActivity` | The About dialog of the applications list | Version and release date of the engine. |
| `ViewQuestionnaireActivity`, `GenericWebViewActivity`, `DialogWebViewFragment` | The page host | Pages of the engine in frames. |
| `AddApplicationActivity`, `UpdateApplicationsActivity` and their fragments | "Add Application" in `ApplicationsListActivity.kt` | The web version adds an application from files or a folder of the device. Installing from a server is not offered yet. |
| `DeepLinkActivity` | not offered | The engine has `createPffFromDeepLink`; the page does not read links yet. |
| `FileShareActivity` | not offered | A page cannot receive files from other programs in that way. |

Each web screen follows the rules of its Android counterpart: which PFFs are listed, when the operator ID is
asked for, what the locks of the PFF take away, what a start mode in the PFF skips. The comments at the top of
each Kotlin file list them.

The entry form talks to the engine as Android does. Before the engine is asked for anything, the value of
every field that the user can change is handed over (`setFieldValueByName` and the setters for chosen
responses); then one call is made, such as `nextField`. The engine checks the values, runs the application's
logic, and answers with the page that it led to. No page means that the case has ended.

## The engine's interface

The Android application calls 128 native functions. The record
[`wasm-engine/api/android-interface.json`](../wasm-engine/api/android-interface.json) lists them with the
place of each in the web engine, and `npm run check:engine` checks that every one has a web function or a
reason for not having one. When the engine is updated, the same check, given the JNI folder of the new
source, shows the functions that Android gained or lost:

```
node wasm-engine/scripts/check-android-interface.mjs --jni <engine source>/cspro/CSEntryDroid/app/src/main/jni
```

Of the 128 functions, 75 have a web function of the same name, 41 have a web function of another name or are
part of one, and 12 have none because the web version does not need them. The table is made from the record.

<!-- generated:android-interface -->
### EngineInterface (86)

| Android function | In the web engine | Note |
|---|---|---|
| `ActionInvokerCancelAndWaitOnActionsInProgress` | `actionInvokerReleaseWebView` | releasing a web view cancels the actions that it has in progress |
| `ActionInvokerCreateWebController` | `actionInvokerCreateWebView` | the page gets the ID of a web view in place of a pointer |
| `ActionInvokerProcessMessage` | `actionInvokerProcessMessage` |  |
| `AdvanceToEnd` | `advanceToEnd` |  |
| `AllowsPartialSave` | `allowsPartialSave` |  |
| `ChangeLanguage` | `changeLanguage` |  |
| `ContainsMultipleLanguages` | `containsMultipleLanguages` |  |
| `CreateRegularExpressionFromFileSpec` | `createRegularExpressionFromFileSpec` |  |
| `DeleteCase` | `deleteCase` |  |
| `DeleteNote` | `deleteNote` |  |
| `DeleteOcc` | `deleteOcc` |  |
| `DoNotShowCaseListing` | `doNotShowCaseListing` |  |
| `EditCaseNote` | `editCaseNote` |  |
| `EndApplication` | `endApplication` |  |
| `EndGroup` | `endGroup` |  |
| `EndLevel` | `endLevel` |  |
| `EndLevelOcc` | `endLevelOcc` |  |
| `FormatCoordinates` | `formatCoordinates` |  |
| `GetAddLockFlag` | `getAddLockFlag` |  |
| `GetAllNotes` | `getAllNotes` |  |
| `GetApplicationDescription` | `getApplicationDescription` |  |
| `GetAskOpIDFlag` | `getAskOpIDFlag` |  |
| `GetAutoAdvanceOnSelectionFlag` | `getAutoAdvanceOnSelectionFlag` |  |
| `GetBaseMapSelection` | `getBaseMapSelection` |  |
| `GetCaseListingLockFlag` | `getCaseListingLockFlag` |  |
| `GetCaseTree` | `getCaseTree` |  |
| `GetCurrentPage` | `getCurrentPage` |  |
| `GetDeleteLockFlag` | `getDeleteLockFlag` |  |
| `GetDisplayCodesAlongsideLabelsFlag` | `getDisplayCodesAlongsideLabelsFlag` |  |
| `GetInformationForAbout` | `getInformationForAbout` |  |
| `GetLevelLabel` | `getLevelLabel` |  |
| `GetMappingOptions` | `getMappingOptions` |  |
| `GetModifyLockFlag` | `getModifyLockFlag` |  |
| `GetOpIDFromPff` | `getOpIDFromPff` |  |
| `GetParadataCachedEvents` | `getParadataCachedEvents` |  |
| `GetRuntimeString` | `getRuntimeString` |  |
| `GetSequentialCaseIds` | `getSequentialCaseIds` |  |
| `GetShowCaseTreeFlag` | `getShowCaseTreeFlag` |  |
| `GetStartableLevelIndexes` | `getStartableLevelIndexes` |  |
| `GetStartKeyString` | `getStartKeyString` |  |
| `GetStartPffKey` | `getStartPffKey` |  |
| `GetSystemControlled` | `isSystemControlled` |  |
| `GetSystemSettingBoolean` | `getSystemSettingBoolean` |  |
| `GetSystemSettingString` | `getSystemSettingString` |  |
| `GetThreadWaitId` | none | Android runs the engine on a thread of its own and wakes it with these; here a call that waits for the page is suspended (JavaScript Promise Integration) and resumes when the host's Promise settles |
| `GetTpkMetadataAsJson` | `getTpkMetadataAsJson` |  |
| `GetViewLockFlag` | `getViewLockFlag` |  |
| `GetVirtualFile` | `getVirtualFile` |  |
| `GoToField` | `goToField` |  |
| `GoToNoteField` | `goToNoteField` |  |
| `HasPersistentFields` | `hasPersistentFields` |  |
| `HasSync` | `hasSync` |  |
| `HtmlMapNotifyLifecycle` | `mapNotifyClosed` | a map in a page has one event of its lifecycle that the engine waits for: that it was closed |
| `HtmlMapNotifyWebMessageReceived` | `mapNotifyWebMessage` |  |
| `InitApplication` | `initApplication` |  |
| `InitNativeEngineInterface` | `CSProEngine` | new Module.CSProEngine() creates the engine's interface |
| `InsertCase` | `insertCase` |  |
| `InsertOcc` | `insertOcc` |  |
| `InsertOccAfter` | `insertOccAfter` |  |
| `ModifyCase` | `modifyCase` |  |
| `NextField` | `nextField` |  |
| `oldCSProJavaScriptInterfaceGetAccessToken` | `oldCSProJavaScriptInterfaceGetAccessToken` |  |
| `OnProgressDialogCancel` | `cancelProgressDialog` |  |
| `ParseDimensionText` | `parseDimensionText` |  |
| `PrevField` | `previousField` |  |
| `PreviousPersistentField` | `previousPersistentField` |  |
| `QueryPffStartMode` | `queryPffStartMode` |  |
| `ReviewNotes` | `reviewNotes` |  |
| `RunActionInvoker` | `runActions`, `processAction` | a list of actions, or one action, run for the page that hosts the engine |
| `RunNonEntryApplication` | `runNonEntryApplication` |  |
| `RunUserbarFunction` | `runUserbarFunction` |  |
| `RunUserTriggedStop` | `runUserTriggeredStop` |  |
| `SavePartial` | `partialSave` |  |
| `SetAndroidEnvironmentVariables` | `setEnvironment` | the folders and the base URL of the file server, as one JSON object |
| `SetOperatorId` | `setOperatorId` |  |
| `SetThreadWaitComplete` | none | see GetThreadWaitId; a dialog's result reaches the engine as the answer of the host method ui.showHtmlDialog or through the action UI.closeDialog |
| `ShowRefusals` | `showRefusals` |  |
| `ShowsRefusalsAutomatically` | `showsRefusalsAutomatically` |  |
| `Start` | `start` |  |
| `Stop` | `onStop` |  |
| `StopCode` | `getStopCode` |  |
| `SyncApp` | `syncApp` |  |
| `UpdateCaseTree` | `updateCaseTree` |  |
| `UseHtmlDialogs` | `useHtmlDialogs` |  |
| `ViewCase` | `viewCase` |  |
| `ViewCurrentCase` | `viewCurrentCase` |  |

### CNPifFile (13)

| Android function | In the web engine | Note |
|---|---|---|
| `ClosePif` | none | getPffInfo keeps nothing open |
| `CreatePffFromDeepLinkUrl` | `createPffFromDeepLink` |  |
| `CreatePffFromIntentExtras` | `createPffWithProperties` | the properties come as a JSON object in place of the extras of an intent |
| `GetAppFilename` | `getPffInfo` | appFilename |
| `GetDescription` | `getPffInfo` | description |
| `GetExternalFilenames` | `getPffInfo` | externalFilenames |
| `GetInputFilename` | `getPffInfo` | inputFilename |
| `GetOnExitFilename` | `getPffInfo` | onExitFilename |
| `GetShowInApplicationListing` | `getPffInfo` | showInApplicationListing |
| `GetUserFilenames` | `getPffInfo` | userFilenames |
| `GetWriteFilename` | `getPffInfo` | writeFilename |
| `IsAppTypeEntry` | `getPffInfo` | isEntryApplication |
| `LoadPif` | `getPffInfo` | one call reads the PFF and gives all of the values below |

### CDEField (6)

| Android function | In the web engine | Note |
|---|---|---|
| `setAlphaValue` | `setFieldAlphaValue` |  |
| `setBlankValue` | `setFieldBlank` |  |
| `setCheckedIndices` | `setFieldCheckedIndices` |  |
| `setNote` | `setFieldNote` | a field is named by its index on the page |
| `setNumericValue` | `setFieldNumericValue` |  |
| `setSelectedIndex` | `setFieldSelectedIndex` |  |

### EntryPage (6)

| Android function | In the web engine | Note |
|---|---|---|
| `GetBlockHelpTextUrl` | `getCurrentPage` | blockHelpTextUrl, when the block has help text |
| `GetBlockLabel` | `getCurrentPage` | blockLabel |
| `GetBlockName` | `getCurrentPage` | blockName |
| `GetBlockQuestionTextUrl` | `getCurrentPage` | blockQuestionTextUrl, when the block has question text |
| `GetOccurrenceLabel` | `getCurrentPage` | occurrenceLabel of the page object |
| `GetPageFields` | `getCurrentPage` | fields |

### SyncListenerWrapper (4)

| Android function | In the web engine | Note |
|---|---|---|
| `getTotal` | none | see onProgress |
| `isCanceled` | `cancelProgressDialog` | the page tells the engine that the user canceled |
| `onProgress` | none | progress is shown by the host methods ui.showProgressDialog, ui.updateProgressDialog and ui.hideProgressDialog |
| `setTotal` | none | see onProgress: the engine gives the host a percentage |

### DeploymentPackageDownloader (7)

| Android function | In the web engine | Note |
|---|---|---|
| `CleanupNativeInstance` | `DeploymentPackageDownloader` | delete() of the object, and disconnect |
| `ConnectToServer` | `connectToServer` |  |
| `CreateNativeInstance` | `DeploymentPackageDownloader` | new Module.DeploymentPackageDownloader() |
| `InstallPackage` | `installPackage` |  |
| `ListPackages` | `listPackages` |  |
| `ListUpdatablePackages` | `listUpdatablePackages` |  |
| `UpdatePackage` | `updatePackage` |  |

### IStreamWrapper (2)

| Android function | In the web engine | Note |
|---|---|---|
| `read__` | none | Android hands Java streams to the engine for HTTP and Bluetooth; here the body of a request and of a response cross as bytes through the host method http.request |
| `read___3BII` | none | see read__ |

### OStreamWrapper (3)

| Android function | In the web engine | Note |
|---|---|---|
| `flush` | none | see IStreamWrapper.read__ |
| `write___3BII` | none | see IStreamWrapper.read__ |
| `write__I` | none | see IStreamWrapper.read__ |

### AndroidBluetoothAdapter (1)

| Android function | In the web engine | Note |
|---|---|---|
| `isCanceled` | none | a web page has no Bluetooth connection between devices, so synchronization over Bluetooth is not offered |
<!-- /generated -->

The web engine has 17 functions that are the counterpart of no Android function, because a page needs them:
`getEngineFeatures`, `getVirtualFileContent`, `actionInvokerProcessMessageAsync`, `geolocationWatchReading`,
`isApplicationOpen`, `getFormData`, `getQuestionText`, `getCapiDebugInfo`, `setFieldValue`,
`setFieldValueByName`, `setFieldValueAndAdvance`, `editFieldNote`, `processPossibleRequests`, `startAtLevel`,
`evalLogic`, `invokeLogicFunction`, and `disconnect` of `DeploymentPackageDownloader`.

## What the engine asks of the device

On Android the engine calls `ApplicationInterface.java`, which starts an activity or a dialog fragment for
each request (the 23 classes of `engine/functions` and the 11 of `engine/functions/fragments`). In the web
version the engine calls the page host, and the host answers with what a browser has.

| Feature | Android | Web |
|---|---|---|
| Messages, choices, prompts, lists | Dialog fragments, or CSPro's HTML dialogs in a web view | CSPro's HTML dialogs in a frame, or dialogs of the page |
| Question text, reports, the questionnaire viewer | Web views that load from a virtual file handler | Frames whose requests the service worker answers from the engine |
| Position | Google Play location services, or the GPS alone | The browser's geolocation |
| Camera and signature | `PictureCaptureActivity`, `SignatureActivity` | The camera through the browser, a drawing surface in the page |
| Barcodes | Google's barcode library | The browser's `BarcodeDetector` where there is one, and typing |
| Audio | A player and recorders, also in the background | A player and a recorder in the page, while the page is open |
| Maps | Google Maps, or MapLibre in a web view | MapLibre, the engine's own map page |
| Synchronization over HTTP (CSWeb, Dropbox) | `AndroidHttpConnection` | `fetch`, subject to the browser's rules for other sites |
| Synchronization over Bluetooth and FTP | `AndroidBluetoothAdapter`, `AndroidFtpConnection` | Not possible in a browser |
| Credentials | Preferences of the application, protected by the Android keystore | Encrypted in the browser's storage, with a key that the browser keeps |
| Other programs (`execsystem`, `view`) | Intents | An address is opened in a new tab; a file is shown by the browser |
| Serial ports (CSPro-DS fork) | The serial ports of the device | Web Serial, in browsers that have it |
| Paradata of the device in the background | A service | Not available to a page |

[ENGINE_HOST_API.md](ENGINE_HOST_API.md) has every service with its arguments and what the host does.

## Where the web version differs on purpose

- **Applications come from files.** Android reads applications from the device's storage. A page cannot, so
  the user chooses the files or the folder of an application, and they are copied to what the browser keeps
  for the site. The example application of CSPro (Simple CAPI) is offered when nothing is installed.
- **The Back button of the browser is the Back button of the screen.** It closes the dialog that is on top,
  then the case (with the engine's question what to do with it), then the application. The page is left only
  from the list of applications. While a case is open the browser asks before the page is closed.
- **The commands of the case tree are in menus.** Android shows them after a long press on a row of the
  tree. On the web the two options of the tree are in the menu of its header, and the commands for the
  current occurrence (insert, add after, delete) are in the menu of the case.
- **One tab writes.** The same site in two tabs would have two copies of the data in memory. The tab that
  came second keeps its changes in memory only and says so.
- **A call that cannot wait.** A page of an application can call the Action Invoker without waiting. The
  engine cannot show a dialog in such a call; it shows a message with the browser's own `alert` and reports
  other requests as not available. The same page can make the call with `Async` and get the dialog.
- **Compiled applications only.** As on Android, the engine runs `.pen` files. They are compiled by CSPro for
  Windows of the engine's version.

## What Android has that the web version does not

| Feature | Why |
|---|---|
| Synchronization and installation over Bluetooth | A page has no Bluetooth connection between devices. |
| FTP servers, sockets | A page has no sockets. |
| Installing applications from a server ("Add Application" from CSWeb, Dropbox, FTP) and updating them | The engine has the functions (`DeploymentPackageDownloader`); the screen is not written yet. |
| Opening an application by a link | Not written yet. |
| Recording audio and collecting positions in the background | A page works only while it is open. |
| Drawing or walking a polygon on a map of the device (`geometry.tracePolygon`, `geometry.walkPolygon`) | Needs the device's own map. |
| Shortcuts on the home screen, starting other programs | Not available to a page. |
| The actions of R, of relational databases (`Rdbms`) and of WebAssembly modules (`Wasm`) | The engine's source does not offer them in a browser. The actions exist and say so. |

The Kotlin sources still hold code from the earlier port for some of these (Bluetooth, FTP, maps, export).
The application does not use it: see [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md).

## How this was checked

| Check | What it shows |
|---|---|
| `npm run check:engine` | The records match the engine and the port, every Android function has its place, and the tables of this document match the records. |
| `npm run test:engine` (231 tests) | The engine works through its JavaScript API: cases from start to finish, the values of every kind of field, the dialogs, every action, the logic functions that depend on the device, and every function called at the wrong time. |
| `npm run test:app` (10 tests) | The application works in a browser as a person uses it. |
| `npm test` (94 tests) | The Kotlin code that can be tested without the engine. |

[PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md) describes the tests and their results.
