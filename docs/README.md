# The technical documentation of CSEntry Web

CSEntry Web runs CSPro data entry applications in a browser. This folder describes how it is made, how it
compares with CSEntry for Android, and how it is tested. To install and run the project, start with the
[README of the repository](../README.md).

The documents describe the project with CSPro 8.1.6, Kotlin 2.5.0, Gradle 9.8.1 and Emscripten 7.0.5
(December 2026).

## The architecture in short

One page holds two WebAssembly programs and the JavaScript between them.

```
 public/index.html
 ┌───────────────────────────────────────────────────────────────────────────────────────┐
 │  The screens                                  The host                                │
 │  Kotlin compiled to WebAssembly               JavaScript: wasm/csentry-host.js        │
 │  csentry-web.js, csentry-web.wasm             dialogs, frames, GPS, camera, servers   │
 │  (from src/)                                                                          │
 │        │                                             ▲                                │
 │        │ calls 115 functions                         │ is asked for 70 services       │
 │        ▼                                             │                                │
 │  The CSPro engine                                                                     │
 │  CSPro's C++ compiled to WebAssembly: wasm/csentryKMP.js, .wasm, .data                │
 │        │                                                                              │
 │        │ reads and writes files in memory                                             │
 │        ▼                                                                              │
 │  wasm/csentry-storage.js  copies those files to and from the browser's storage (OPFS) │
 └───────────────────────────────────────────────────────────────────────────────────────┘
 sw.js, the service worker, serves the engine's files to the pages that the engine shows,
 and keeps the site's own files for use without a network.
```

- **The engine** is the same C++ code that CSEntry for Windows and Android run. It reads the application,
  runs its logic, checks the values, and reads and writes the data files. It draws nothing.
- **The screens** show what the engine gives them: the list of applications, the list of cases, the fields of
  the current page, the case tree. They hand the values that the user entered to the engine, and the engine
  says which page comes next.
- **The host** does for the engine what the Java application does on Android: it shows the engine's dialogs
  and pages in frames, reads the GPS, takes pictures, records audio, and makes the requests to servers.
- **The storage** keeps what the engine writes. The engine works on a file system in memory, and the
  storage copies the changed files to the browser's storage for the site, and back when the page is opened.

The engine has one thread. When it has to wait for the user or for a server, it suspends its WebAssembly
stack with JavaScript Promise Integration and continues when the host's Promise settles. That is why the
site needs Chrome or Edge 137, Firefox 153, Safari 27, or a later version. Because the engine uses no
threads, the site needs no cross-origin isolation headers from its server.

### How the page starts

1. `csentry-config.js` sets the options of the installation (`window.CSEntryOptions`).
2. `wasm/csentryKMP-loader.js` checks that the browser can run the engine, creates the host, loads the
   engine, registers the service worker, and puts back the files that the browser keeps. Then it creates the
   engine's interface (`new Module.CSProEngine()`) and publishes `window.CSEntry`, which holds the module, the
   engine, the host and the storage. `window.CSEntryReady` is a Promise of the same object.
3. `csentry-web.js` starts the Kotlin program. `Main.kt` waits for the engine and opens the first screen, the
   list of applications. From there the screens take turns (`ui/ActivityRouter.kt`).

## The documents

### To find your way

| Document | What it tells you |
|---|---|
| [README of the repository](../README.md) | What the project does and does not do, what it needs, how to build, run and test it. |
| [FILE_ORGANIZATION.md](FILE_ORGANIZATION.md) | Where things are: the folders, the files of the application, what is built from what. |
| [PORTING_VERIFICATION_SUMMARY.md](PORTING_VERIFICATION_SUMMARY.md) | The state of the port on one page: what is covered, what is not, and the numbers. |

### Reference

| Document | What it tells you |
|---|---|
| [ENGINE_API.md](ENGINE_API.md) | Every function that the engine offers to the page, with its arguments, its result and its rules. |
| [ENGINE_HOST_API.md](ENGINE_HOST_API.md) | Every service that the engine asks of the page, and what the page of this project does for each. |
| [README of `wasm-engine`](../wasm-engine/README.md) | How the engine is fetched, patched, built and tested. |

### How the parts work

| Document | What it tells you |
|---|---|
| [WASM_INTERFACE_FUNCTIONS_REPORT.md](WASM_INTERFACE_FUNCTIONS_REPORT.md) | How the engine and the page talk to each other, and how a call can wait. |
| [WASM_KMP_ENGINE_INTERFACE_VERIFICATION.md](WASM_KMP_ENGINE_INTERFACE_VERIFICATION.md) | How the Kotlin screens call the engine, and which functions they use. |
| [OPFS_AND_UI_COMPLIANCE_VERIFICATION.md](OPFS_AND_UI_COMPLIANCE_VERIFICATION.md) | How the data is kept in the browser, and how the screens are built. |
| [SQLITE_AND_DIALOG_CHANGES.md](SQLITE_AND_DIALOG_CHANGES.md) | The database and the dialogs, which are now the engine's own. |
| [KOTLIN_MULTIPLATFORM_COMPLIANCE_REPORT.md](KOTLIN_MULTIPLATFORM_COMPLIANCE_REPORT.md) | How the Kotlin project is set up, and which features of Kotlin for the web it uses. |
| [GRADLE_CONFIGURATION_VERIFICATION.md](GRADLE_CONFIGURATION_VERIFICATION.md) | The Gradle build of the screens, and what each task produces. |

### Compared with CSEntry for Android

| Document | What it tells you |
|---|---|
| [ANDROID_TO_KMP_PORTING_REPORT.md](ANDROID_TO_KMP_PORTING_REPORT.md) | How each part of the Android application is carried over, and the 128 native functions with the web function of each. |
| [TRANSLATION_VERIFICATION.md](TRANSLATION_VERIFICATION.md) | The 236 source files of the Android application, package by package, and where the work of each is done. |
| [CSPro_Logic_Functions_ActionInvoker_Report.md](CSPro_Logic_Functions_ActionInvoker_Report.md) | What logic functions and the 208 actions of the Action Invoker do in a browser. |

### What was checked

| Document | What it tells you |
|---|---|
| [PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md) | The tests and checks: how to run them, what they cover, what they do not, and their results. |
| [SOURCE_VERIFICATION_REPORT.md](../wasm-engine/SOURCE_VERIFICATION_REPORT.md) of `wasm-engine` | Where the engine's source comes from, what is changed in it, and how to check that the built engine comes from it. |
| [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md) | The files that the update removed, the Kotlin files that are compiled and not used, and the features that are not there. |

## Which document answers which question

| Question | Document |
|---|---|
| Does CSEntry Web do what my application needs? | [README of the repository](../README.md), then [PORTING_VERIFICATION_SUMMARY.md](PORTING_VERIFICATION_SUMMARY.md) |
| Does this logic function or this action work in a browser? | [CSPro_Logic_Functions_ActionInvoker_Report.md](CSPro_Logic_Functions_ActionInvoker_Report.md) |
| I want to run the engine in a page of my own. | [ENGINE_API.md](ENGINE_API.md) and [ENGINE_HOST_API.md](ENGINE_HOST_API.md) |
| I want to change a screen. | [FILE_ORGANIZATION.md](FILE_ORGANIZATION.md), then [WASM_KMP_ENGINE_INTERFACE_VERIFICATION.md](WASM_KMP_ENGINE_INTERFACE_VERIFICATION.md) |
| I want to build the engine, or update it to a newer CSPro. | [README of `wasm-engine`](../wasm-engine/README.md) |
| Where is the data, and can it be lost? | [OPFS_AND_UI_COMPLIANCE_VERIFICATION.md](OPFS_AND_UI_COMPLIANCE_VERIFICATION.md) |
| Where did this Android class go? | [TRANSLATION_VERIFICATION.md](TRANSLATION_VERIFICATION.md) |
| A file that I knew is gone. | [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md) |
| How do I know that it works? | [PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md) |

## How the documents are kept right

Four lists are too long to keep right by reading, so they are records in `wasm-engine/api/`, and scripts
compare them with the code:

| Record | Holds | Compared with |
|---|---|---|
| `engine-calls.json` | the 115 functions that the engine offers to the page | the built engine, which the record is written from |
| `host-methods.json` | the 70 services that the engine asks of the page | the sources of the port, which the record is written from |
| `actions.json` | the 208 actions of the Action Invoker | the engine's own script for pages, which the record is written from |
| `android-interface.json` | the 128 native functions of CSEntry for Android, with the web function of each | the JNI sources of CSPro, when the check is given their folder. The record is kept by hand. |

`npm run check:engine` runs these comparisons, and one more, of the documents with the records
(`wasm-engine/scripts/check-api-docs.mjs`):

- [ENGINE_API.md](ENGINE_API.md) and [ENGINE_HOST_API.md](ENGINE_HOST_API.md) are written by hand, because
  each row says what a function does. The check fails when a function or a service of the records has no row,
  when a row names one that the records do not have, or when a function's kind is not the one of the record.
- The tables between `<!-- generated:... -->` and `<!-- /generated -->` in
  [ANDROID_TO_KMP_PORTING_REPORT.md](ANDROID_TO_KMP_PORTING_REPORT.md) and
  [CSPro_Logic_Functions_ActionInvoker_Report.md](CSPro_Logic_Functions_ActionInvoker_Report.md) are made
  from the records. The check fails when they differ, and
  `node wasm-engine/scripts/check-api-docs.mjs --write` makes them again.

Counts of tests and sizes of files are written by hand, and are those of the update named at the top.

Three reports are also here as PDF, made from the Markdown files of the same name:
`ANDROID_TO_KMP_PORTING_REPORT.pdf`, `CSPro_Logic_Functions_ActionInvoker_Report.pdf` and
`WASM_INTERFACE_FUNCTIONS_REPORT.pdf`. The Markdown file is the source. After changing one, make the PDF files
again with `npm install` and `npm run docs:pdf` (`make-pdfs.mjs`), which turns the links into links to GitHub.
