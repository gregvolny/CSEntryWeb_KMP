# The port on one page

CSEntry Web is CSEntry for Android carried to the browser: the same CSPro engine, and screens written again
in Kotlin. This page says how much of the Android application is covered, what is left out, and what shows
it. Each line points to the document that has the details.

It describes the project with CSPro 8.1.6, Kotlin 2.5.0 and Emscripten 7.0.5 (December 2026).

## The numbers

| What | Count | Where the details are |
|---|---|---|
| Source files of CSEntry for Android | 236, each with its place or the reason why it has none | [TRANSLATION_VERIFICATION.md](TRANSLATION_VERIFICATION.md) |
| Native functions that the Android application calls in the engine | 128: 75 have a web function of the same name, 41 one of another name or are part of one, 12 are not needed | [ANDROID_TO_KMP_PORTING_REPORT.md](ANDROID_TO_KMP_PORTING_REPORT.md) |
| Functions that the web engine offers to the page | 115, of which 17 are the counterpart of no Android function | [ENGINE_API.md](ENGINE_API.md) |
| Services that the engine asks of the device | 70: the page provides 64, and a browser cannot provide 6 | [ENGINE_HOST_API.md](ENGINE_HOST_API.md) |
| Actions of the Action Invoker | 208: 182 are served, and 26 say that they are not available in a browser (the 10 of `R`, the 12 of `Rdbms` and 4 of the 5 of `Wasm`) | [CSPro_Logic_Functions_ActionInvoker_Report.md](CSPro_Logic_Functions_ActionInvoker_Report.md) |
| Kotlin files of the application | 26 | [FILE_ORGANIZATION.md](FILE_ORGANIZATION.md) |
| Kotlin files of the earlier port that are compiled and not used | 59 | [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md) |

"Served" does not mean that an action does everything that it does on Android. An action that needs
Bluetooth, a socket or another program reaches the engine's code and reports what a browser cannot do. The
report on logic and the Action Invoker says which.

## What is carried over

| Part of CSEntry for Android | In CSEntry Web |
|---|---|
| The engine: the application, its logic, the checks of the values, the data files | The same C++ source, compiled to WebAssembly. Nothing of the engine is written again. |
| The list of applications | `ui/ApplicationsListActivity.kt`. Applications are added from files or a folder of the device. |
| The list of cases: add, modify, insert, view, delete, the operator ID, the locks of the PFF | `ui/CaseListActivity.kt` |
| Entering a case: the fields of a page with every capture type, question text, notes, the userbar, partial save, languages, levels, occurrences | `ui/EntryActivity.kt`, `ui/QuestionnaireFragment.kt`, `ui/FieldInputs.kt` |
| The case tree | `ui/NavigationFragment.kt` |
| Tools that a PFF can run without data entry | `NonEntryApplicationActivity` in `ui/ApplicationLauncher.kt` |
| Settings | `ui/SettingsActivity.kt`, which adds a view of the files that the site keeps |
| The dialogs of the engine and of logic, the questionnaire viewer, reports, pages of the application | The engine's own HTML pages, shown in frames by the page host |
| Position, camera, signature, barcodes, audio, maps | The browser's own means, through the page host |
| Synchronization with CSWeb, Dropbox and Google Drive | The engine's own code, over the browser's `fetch` |
| Saved credentials | Encrypted in the browser's storage |
| The files of the device | The engine's file system in memory, copied to and from the browser's storage for the site |

## What is not there

| Feature | Why |
|---|---|
| A screen that installs applications from a server and updates them | Not written yet. The engine has the six functions (`DeploymentPackageDownloader`), and the tests use them against a stand-in server. |
| Opening an application by a link | Not written yet. The engine has `createPffFromDeepLink`. |
| A map in the list of cases, and the choice of a color style for the case tree | Not written. |
| Synchronization over Bluetooth, FTP servers, sockets | A page has none of them. |
| Recording audio or collecting positions while the page is closed | A page works only while it is open. |
| Drawing or walking a polygon on a map of the device | Needs the device's own map. |
| Shortcuts on the home screen, starting other programs, listing the media of the device | Not available to a page. |
| The actions of R, of relational databases and of WebAssembly modules | The engine's source does not offer them in a browser. |
| Running the Action Invoker for another program of the device | No other program can call into a page. |

Some things work differently because of the browser, and an application may have to allow for them:

- A request to a server is made by the browser. The server has to allow requests from the address of the
  site (CORS), or the site has to use a relay. Dropbox and Google Drive need keys of your own.
- A page of an application that calls the Action Invoker without `Async` cannot be shown a dialog. With
  `Async` it can.
- Only one tab of the site saves.
- A `.pen` file has to be published by the CSPro whose source the engine was built from, in the same
  version.

## What shows it

| Check | What it shows | Result at this update |
|---|---|---|
| `npm run check:engine` | The records of the engine's functions, the host's services, the Android functions and the actions match the code, and the documents match the records. | 5 checks passed |
| `npm run test:engine` | The engine works through its JavaScript API: cases from start to finish, every kind of field, the dialogs, the actions, the logic functions that need the device, wrong and unexpected calls. | 231 tests passed |
| The call recorder | Every function of the engine is called by a test. | 115 of 115 |
| `npm run test:app` | The application works in Chrome as a person uses it. | 10 tests passed |
| `npm test` | The Kotlin code that needs no engine. | 94 tests passed |

The tests of the engine run against two builds: the one that the site ships, from the CSPro-DS fork, and one
from the public CSPro source, which has fewer features. [PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md)
has the results of both, what the tests do not reach, and the faults that they found.

## What is not shown

- **Real servers and services.** The tests talk to a stand-in for a CSWeb server. Nothing was run against
  a CSWeb installation, Dropbox or Google Drive.
- **Real devices.** The camera, the microphone, the GPS, the barcode reader and a serial port are replaced
  by stand-ins in the tests. The application tests ran in Chrome on Windows; Firefox, Safari and phones
  were not tested.
- **Large applications.** The test applications are small. How long a census questionnaire takes to load,
  and how much the browser will keep, was not measured.
- **Every logic function.** The tests cover the functions that need the device. The others are the engine's
  own code, the same as on the other platforms, and are trusted to behave as they do there.
