# The Android classes and their place on the web

CSEntry for Android is 236 source files (105 Java, 131 Kotlin) in `cspro/CSEntryDroid/app/src/main/java/gov/census/cspro`
of the engine's source, counted at the commit that `wasm-engine/engine-source.json` pins for the CSPro-DS
fork. This document goes through them package by package and says where the work of each is done in this
repository.

The web version is not a translation file by file. An Android class has one of five fates:

| Fate | Meaning |
|---|---|
| **Kotlin** | A Kotlin file of `src/` does the work, and the application uses it. |
| **Host** | The page's JavaScript does it: `public/wasm/csentry-host.js` answers what the engine asks of the device. |
| **Engine** | The C++ port in `wasm-engine/port/` or the engine's own HTML pages do it. On Android this part was Java because the device's services are Java. |
| **Not needed** | The class exists because of Android (threads, activities, permissions, view adapters). |
| **Not offered** | The web version does not have the feature. The reason is given. |

"Kept, not used" marks a Kotlin file of the earlier port that still compiles and that the application does
not reach. [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md) lists all of these files.

The engine's side of the same comparison, function by function, is in
[ANDROID_TO_KMP_PORTING_REPORT.md](ANDROID_TO_KMP_PORTING_REPORT.md): the 128 native functions that the
Android classes call, and the web function of each.

## Screens

| Android package and classes | Files | On the web | Fate |
|---|---|---|---|
| `csentry`: `ApplicationsListActivity`, `ApplicationsFragment` | 2 | `ui/ApplicationsListActivity.kt` | Kotlin |
| `csentry`: `CaseListActivity`, `CasesFragment`, `CaseListAdapter`, `CasesViewModel`, `GetOperatorIdFragment`, `AppLoadingFragment` | 6 | `ui/CaseListActivity.kt` | Kotlin |
| `csentry`: `NonEntryApplicationActivity` | 1 | `NonEntryApplicationActivity` in `ui/ApplicationLauncher.kt` | Kotlin |
| `csentry`: `SettingsActivity` | 1 | `ui/SettingsActivity.kt` | Kotlin |
| `csentry`: `AboutActivity` | 1 | The About dialog (`ui/DialogHelper.kt`) | Kotlin |
| `csentry`: `ViewQuestionnaireActivity` | 1 | A page of the engine in a frame (`host.pages`) | Host |
| `csentry`: `CSEntry` (the Android application object) | 1 | `Main.kt` | Kotlin |
| `csentry`: `CSEntryDirectory` | 1 | The engine's folder `/csentry`, kept in the browser's storage (`public/wasm/csentry-storage.js`, `storage/EngineFiles.kt`). `util/CSEntryDirectory.kt` is kept, not used. | Host, Kotlin |
| `csentry`: `SystemSettings` | 1 | The engine reads CSPro's system settings; the screens ask it (`getSystemSettingString` and `getSystemSettingBoolean` of `CSProEngineService`). `platform/SystemSettings.kt` is kept, not used. | Engine |
| `csentry/ui`: `EntryActivity`, `EntryEngineMessage`, `NextPageListener`, `FieldNoteUpdateListener` | 4 | `ui/EntryActivity.kt` | Kotlin |
| `csentry/ui`: `QuestionnaireFragment`, `QuestionListAdapter`, `QuestionTextView`, `QuestionWidgetViewHolder` | 4 | `ui/QuestionnaireFragment.kt` | Kotlin |
| `csentry/ui`: `QuestionWidget`, `QuestionWidgetFactory` and the 15 widgets of the capture types | 17 | `ui/FieldInputs.kt`. The seven files of `ui/widgets/` are kept, not used. | Kotlin |
| `csentry/ui`: `NavigationFragment`, `CaseTreeAdapter` | 2 | `ui/NavigationFragment.kt` | Kotlin |
| `csentry/ui`: `UserbarHandler` | 1 | The strip of buttons in `ui/EntryActivity.kt`, filled by the host's `userbar` event | Kotlin, Host |
| `csentry/ui`: `GenericWebViewActivity`, `WebViewWithJavaScriptInterfaceActivity`, `DialogWebViewFragment` | 3 | Pages of the engine in frames (`host.pages`, `public/sw.js`) | Host |
| `csentry/ui`: `ReviewNotesActivity` | 1 | The engine's HTML dialog `note-review` | Engine |
| `csentry/ui`: `ChooseBluetoothDeviceActivity` | 1 | none | Not offered: a page has no Bluetooth connection between devices. |
| `csentry/ui`: `SelectStyleActivity`, and `commonui`: `CSStyle`, `StyleListAdapter`, `OnCSStyleChangedListener` | 4 | none | Not offered. Android lets the user choose among color styles for the case tree. The web version has one, in CSS variables (`public/styles.css`). |
| `csentry/ui`: `ServiceTermsActivity` | 1 | none | Not offered: the web version shows no terms of service of its own. |
| `commonui`: the input controls (`FieldEditText`, `AlphaFieldEditText`, `NumericFieldEditText`, `NumericFieldTextView`, `MultiBoxAlpha`, `MultiBoxNumeric`, `NumericSliderField`, `SegmentControl`, `SegmentControlItem`, `CheckableRelativeLayout`, `EditTextExt`, `DecimalValueFilter`, `IGenericInputControl`, `IInputControlValueChangedListener`) | 14 | HTML inputs, built in `ui/FieldInputs.kt` and `ui/Dom.kt`. `data/FieldNumber.kt` writes a number as Android writes it. | Kotlin |
| `commonui`: `ErrorDialogFragment`, `ActivityUtil`, `DataBoundListAdapter`, `OnFragmentLayoutChangedListener` | 4 | `ui/DialogHelper.kt`, `ui/Dom.kt` | Kotlin |
| `commonui`: `DeepLinkActivity` | 1 | none | Not offered yet. The engine has `createPffFromDeepLink`; the page does not read links. |
| (root): `ActionInvokerActivity`, `ActionInvokerActivityResult` | 2 | none | Not offered. Through this activity another Android app calls the Action Invoker. No other program can call into a page. |
| `fileshare`: `FileShareActivity`, `FileShareCommand` | 2 | none. `platform/FileShareService.kt` is kept, not used. | Not offered: a page does not receive files from other programs in this way. |

## Data

| Android package and classes | Files | On the web | Fate |
|---|---|---|---|
| `bridge`: `CNPifFile` | 1 | `bridge/CNPifFile.kt` (common) and `bridge/CNPifFileWasm.kt` | Kotlin |
| `form`: `CDEField`, `EntryPage`, `CaseTreeNode`, `CaseTreeUpdate`, `FieldNote`, `OnFormNavigatedListener` | 6 | `data/EntryModels.kt`, `data/DataModels.kt` | Kotlin |
| `data`: `CaseSummary`, `CaseLevels`, and `dict`: `ValuePair` | 3 | `data/DataModels.kt`, `data/EntryModels.kt` | Kotlin |
| `engine`: `PffStartModeParameter`, `Util`, `PathException` | 3 | `data/PffStartModeParameter.kt`, `util/Util.kt`. An error of the engine reaches Kotlin as an exception with the engine's message (`util/JsErrors.kt`); `exception/PathException.kt` is kept, not used. | Kotlin |

## The engine and what it asks of the device

| Android package and classes | Files | On the web | Fate |
|---|---|---|---|
| `engine`: `EngineInterface` | 1 | `engine/CSProEngineService.kt` calls the engine's JavaScript API, which `wasm-engine/port/src/WasmBindings.cpp` defines | Kotlin, Engine |
| `engine`: `ApplicationInterface` | 1 | `wasm-engine/port/src/WasmApplicationInterface.cpp` asks the host's services | Engine, Host |
| `engine`: `Messenger`, `EngineMessage`, `IEngineMessageCompletedListener`, `ActiveActivityTracker` | 4 | none | Not needed. Android runs the engine on a thread of its own and sends it messages. The web engine has one thread; a call that has to wait suspends (JavaScript Promise Integration). |
| `engine`: `ActionInvoker`, `ActionInvokerListener`, `ActionInvokerWebChromeClient`, `CSProJavaScriptInterface` | 4 | `wasm-engine/port/src/WasmActionInvoker.cpp` and the page host, which carries the messages of the engine's pages | Engine, Host |
| `engine`: `AppMappingOptions`, `BaseMapSelection` | 2 | The engine gives both as JSON (`getMappingOptions`, `getBaseMapSelection`). No screen uses them: the list of cases has no map. | Engine |
| `engine`: `ParadataDriver`, `ParadataDeviceQueryRunner` | 2 | The engine asks the host for `device.getInfo`. The host has no `paradata.driverManager`, so GPS readings in the background are not collected. `engine/ParadataDriver.kt` is kept, not used. | Host |
| `engine/functions` (23) and `engine/functions/fragments` (11): one class for each request of the engine that needs a screen, such as `ErrmsgFunction`, `PromptFunction`, `ChoiceDialog`, `ShowListFunction`, `EditNoteFunction`, `LoginDialogFunction`, `PasswordQueryFunction`, `ProgressDialogFunction`, `GPSFunction`, `BarcodeReadFunction`, `SelectDocumentDialog`, `AuthorizeDropboxFunction`, `AuthorizeGoogleDriveFunction`, `ExecSystemFunction`, `PropertyFunction`, `MapShowFunction`, `CapturePolygonMapFunction`, `ChooseBluetoothDeviceFunction` | 34 | The engine's HTML dialogs, and the host's services `ui.*`, `gps.*`, `oauth2.authorize`, `system.*`, `map.*`. Drawing a polygon on a map and the choice of a Bluetooth device are not offered. `engine/functions/EngineFunction.kt` is kept, not used. | Engine, Host |
| `html`: `VirtualFile`, `VirtualFileMappingPathHandler`, `HtmlDirectoryPathHandler`, `WebViewClientWithVirtualFileSupport`, `OkHttpInterceptorWithVirtualFileSupport`, `GlideModuleWithVirtualFileSupport` | 6 | `wasm-engine/port/src/WasmLocalFileServer.cpp` and the service worker `public/sw.js`, which serves the engine's files to its pages | Engine, Host |

## The device

| Android package and classes | Files | On the web | Fate |
|---|---|---|---|
| `camera`: `PictureCaptureActivity`, `BarcodeCaptureActivity` and five helpers | 7 | The host's `ui.captureImage` and `ui.barcodeRead` (the camera of the browser, and its barcode detector where it has one). The two `camera/BarcodeScanner.kt` are kept, not used. | Host |
| `signature` (3) and `signature/util` (3) | 6 | The engine's HTML dialog `Image-captureSignature`. `media/SignatureCapture.kt` is kept, not used. | Engine |
| `media/*`: the audio player, the interactive recorder, the background recorder | 9 | The host's `audio.play`, `audio.recordInteractive`, `audio.startRecording`, `audio.stopRecording` (the browser's recorder). A recording stops when the page is closed. `media/AudioRecorder.kt` is kept, not used. | Host |
| `location`: `GpsReader`, the location providers, `LocationActivity` and its fragments | 9 | The host's `gps.*` services (the browser's geolocation). The two `location/GpsReader.kt` are kept, not used. | Host |
| `maps` (22), `maps/geojson` (3), `maps/offline` (4) | 29 | The engine's own map page, shown in a frame by the host's `map.*` services (`wasm-engine/port/src/WasmHtmlMapUI.cpp`). Drawing or walking a polygon is not offered. `maps/*.kt` (4 files) are kept, not used. | Engine, Host |
| `util`: `CredentialStore` | 1 | `host.credentials`: IndexedDB, encrypted with a key that the page cannot read out. The two Kotlin `CredentialStore` files are kept, not used. | Host |
| `util`: `Media`, `FileInfo`, `Format`, `Constants`, `DataHolder`, `AppDirectoryResourceHandler` | 6 | `storage/EngineFiles.kt` lists and reads the engine's files. `util/FileInfo.kt` is kept, not used. | Kotlin |
| `util`: `CancelableTaskRunner`, `CrashReporter`, `EdgeToEdgeUtils`, `ScrollAwareFABBehavior`, `DbxRequestConfigFactory` | 5 | none | Not needed |

## Synchronization and installing applications

| Android package and classes | Files | On the web | Fate |
|---|---|---|---|
| `smartsync/http`: `AndroidHttpConnection`, `HttpResponse`, `IStreamWrapper`, `OStreamWrapper` | 4 | `wasm-engine/port/src/WasmHttpConnection.cpp`, over the browser's `fetch` (the `csweb_http_*` imports) | Engine |
| `smartsync`: `SyncListenerWrapper`, `SyncError`, `SyncCancelException`, `SyncLoginDeniedError` | 4 | The engine reports progress through the host's progress dialog (`ui.showProgressDialog`, `ui.updateProgressDialog`); an error is the engine's error | Engine, Host |
| `smartsync/addapp`: `AddApplicationActivity`, `UpdateApplicationsActivity`, their fragments, `DeploymentPackage`, `DeploymentPackageDownloader` | 10 | "Add Application" of `ui/ApplicationsListActivity.kt` adds an application from files of the device. Installing from a server and updating are not offered yet: the engine has `DeploymentPackageDownloader` (6 functions), the screen is not written. | Kotlin; not offered yet |
| `smartsync/ftp`: `AndroidFtpConnection` | 1 | none | Not offered: a page has no sockets. |
| `smartsync/p2p`: `AndroidBluetoothAdapter`, `BluetoothObexTransport` | 2 | none | Not offered: a page has no Bluetooth connection between devices. |

The Kotlin folders `smartsync/` of the earlier port (16 files in the two source sets) are kept, not used. Synchronization with CSWeb,
Dropbox and Google Drive is done by the engine, over `WasmHttpConnection`.

## The count

The tables above hold all 236 files:

| Part | Files |
|---|---|
| Screens | 76 |
| Data | 13 |
| The engine and what it asks of the device | 54 |
| The device | 72 |
| Synchronization and installing applications | 21 |
| All | 236 |

## How this was checked

- The list of Android files is the result of listing `*.java` and `*.kt` under the folder named at the top.
- "Kotlin" means that the file is reached from `Main.kt`. The 26 files that are reached and the 59 that are
  not were found by following the references between the Kotlin files. The production bundle agrees: of
  163 texts that only the 59 files have, it holds none, and the development bundle holds 74.
- "Host" names services of the record `wasm-engine/api/host-methods.json`, which `npm run check:engine`
  compares with the engine port and with `csentry-host.js`.
- What works is shown by tests, not by this table:
  [PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md).
