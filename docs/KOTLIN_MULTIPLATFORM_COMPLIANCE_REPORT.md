# Kotlin Multiplatform in CSEntry Web

The screens of CSEntry Web are a Kotlin Multiplatform project with one target, WebAssembly for browsers
(`wasmJs`). This report says how the project is set up, which features of Kotlin for the web it uses, and
which it leaves out and why.

It describes the project in December 2026, with Kotlin 2.5.0.

## Versions

| Part | Version | Was |
|---|---|---|
| Kotlin and the Kotlin Gradle plugin | 2.5.0 | 2.0.21 |
| kotlinx-coroutines | 1.11.0 | 1.8.0 |
| kotlinx-serialization-json | 1.13.0 | 1.6.3 |
| kotlinx-datetime | 0.9.1 | 0.5.0 |
| kotlinx-browser | 0.6.1 | 0.3 |
| Gradle | 9.8.1 | 8.5 |

The versions are in one place, the version catalog `gradle/libs.versions.toml`.

## Target and source sets

| Source set | Files | Holds |
|---|---|---|
| `src/commonMain` | 35 | Code that needs no browser: the data models (a page of fields, a field, the case tree, a case of the list), the description of a PFF, date formats, numbers of fields. |
| `src/wasmJsMain` | 50 | Everything that touches the browser or the engine: the screens, the calls to the engine, the engine's files. |
| `src/commonTest` | 11 | Unit tests of the common code. |
| `src/wasmJsTest` | 6 | Unit tests that need the browser: errors of JavaScript, the PFF loader, the case tree, the text of number fields. |

The project has one target, so the common code is shared with nothing yet. It is kept apart because it is the
part that another target could use as it is.

**Only 26 of the 85 main files are part of the application.** `Main.kt` reaches them; the other 59 are
compiled and not used. They are what an earlier version of this port left: a second set of widgets, and
classes for synchronization, maps, media, export and others that the engine and the host now do. The list is
in [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md). What follows describes the 26.

## `expect` and `actual`

One declaration uses it: `CNPifFileLoader`, which reads the description of a PFF.

```kotlin
// src/commonMain/kotlin/gov/census/cspro/bridge/CNPifFile.kt
expect object CNPifFileLoader {
    fun load(filename: String): CNPifFileData
    suspend fun loadAsync(filename: String): CNPifFileData
}

// src/wasmJsMain/kotlin/gov/census/cspro/bridge/CNPifFileWasm.kt
actual object CNPifFileLoader { /* asks the engine: Module.getPffInfo(path) */ }
```

`expect` and `actual` classes and objects are still in Beta in Kotlin 2.5, so the build passes
`-Xexpect-actual-classes` to say that this is intended.

## Calling JavaScript

The application calls JavaScript in five files, and each call is a top-level function whose body is
JavaScript:

```kotlin
private fun jsPagesAvailable(): Boolean = js("!!(window.CSEntry && window.CSEntry.host.pages.available)")
```

| File | What it calls |
|---|---|
| `platform/CSEntryRuntime.kt` | the engine, the host and the storage (`window.CSEntry`) |
| `storage/EngineFiles.kt` | the engine's file system, the browser's file chooser, downloads |
| `ui/ActivityRouter.kt` | the browser's history, and the time |
| `ui/Dom.kt` | whether two objects are the same, scrolling an element into view, the warning before the page is left |
| `ui/QuestionnaireFragment.kt` | the current year, for date fields |

The rules that this code follows:

- **Types.** Numbers, booleans and strings cross as they are. An object of JavaScript is a `JsAny`, and an
  element of the page has its type from `kotlinx-browser` (`org.w3c.dom`). Structured data crosses as JSON
  text and is read with `kotlinx.serialization.json`.
- **Promises.** A function of JavaScript that returns a Promise is declared with `kotlin.js.Promise`, and a
  coroutine waits for it with `await()` from `kotlinx-coroutines`.
- **Callbacks.** A Kotlin function is passed to JavaScript as a parameter of function type. Nothing is
  exported: the project has no `@JsExport`, because nothing calls into the Kotlin bundle by name.
- **Errors.** What JavaScript throws reaches Kotlin as a `JsException`, which is a `Throwable` and not an
  `Exception`: `catch (e: Exception)` does not see it. The application catches `Throwable` where an error of
  JavaScript can arrive, and logs the original value with its stack from `JsException.thrownValue`
  (`util/JsErrors.kt`). Two test classes fix this behavior: `JsInteropExceptionTest` and `JsErrorsTest`.
  Calls to the engine avoid the question: an error comes back as a value (`CSEntryRuntime`).
- **Opt-in.** The interop declarations need `kotlin.js.ExperimentalWasmJsInterop`. The build gives it once
  for the module, in `build.gradle.kts`, in place of an annotation in each file.

## Coroutines

Each screen has a `MainScope()` and cancels it when the screen is destroyed. A call to the engine that may
wait is a `suspend` function, so the code of a screen reads in order:

```kotlin
scope.launch {
    val page = engine.nextField()     // may show a dialog of the engine and wait for the user
    showPage(page)
}
```

There is one thread. A coroutine does not make the engine run in parallel; it lets the screen stay
responsive while the engine waits.

## Features of Kotlin for the web

| Feature | Used | Note |
|---|---|---|
| Kotlin/Wasm, Stable since 2.5.0 | yes | Comes with the upgrade. The interop with JavaScript is outside of what became stable, hence the opt-in above. |
| Incremental compilation for Wasm, on by default since 2.4.0 | yes | Nothing to configure. The property that turned it on before is gone from `gradle.properties`. |
| Strings of JavaScript without copies (JS string builtins, 2.3.20) | yes | The compiler uses them by itself: the bundle imports `wasm:js-string`. |
| `JsException.thrownValue` (2.2.20) | yes | See Errors above. |
| `compilerOptions` in the Gradle build | yes | Carries the opt-in and `-Xexpect-actual-classes`. |
| `outputModuleName` | yes | The bundle is `csentry-web.js` and `csentry-web.wasm`. |
| Version catalog, configuration cache | yes | See [GRADLE_CONFIGURATION_VERIFICATION.md](GRADLE_CONFIGURATION_VERIFICATION.md). |
| Browser tests with Playwright (2.5.0, Experimental) | no | It cannot be combined with Karma and downloads its own browser. The tests run with Karma in the Chrome that is installed. |
| Bundling without webpack, `browser(bundler = NONE)` (2.5.0, not yet stable) | no | It changes the output to ES modules with import maps. The page, the server and the service worker would have to change with it. |
| Compilation to several modules, `kotlin.wasm.compilationMode` (2.4.20) | no | It produces several `.wasm` files. One application gains nothing from it. |
| `-Xwasm-use-new-exception-proposal` | no | An option with no effect that the application needs. |
| Shared source sets `webMain` and `webTest` (2.2.20) | no | They are the parent of `js` and `wasmJs`. This project has no `js` target. |
| `@JsExport`, the Component Model, `@WasmImport` and `@WasmExport` | no | Nothing calls into the Kotlin bundle, and the engine is a separate module that is reached through JavaScript. |
| Node.js toolchain settings plugin (2.5.0, Experimental) | no | The plugin's own download of Node.js works. |

The standard library's newer parts (`kotlin.uuid.Uuid`, `kotlin.time`, `kotlin.io.encoding.Base64`) appear
only in files that the application does not use and in one test. The application has no need for them.

## Unit tests

`./gradlew wasmJsBrowserTest` compiles the tests to WebAssembly and runs them with Karma in headless Chrome:
94 tests in 17 classes, all passing. Set `CHROME_BIN` when Chrome is not where Karma looks for it.

| Class | Source set | Subject |
|---|---|---|
| `CNPifFileTest` | common | the description of a PFF |
| `CaptureDateFormatTest` | common | date formats of date fields |
| `CaptureTypeTest` | common | the kinds of field |
| `CaseSummaryTest` | common | a case of the list |
| `CaseTreeNodeTest` | common | the case tree |
| `FieldNumberTest` | common | numbers as CSPro writes them |
| `StartModeTest` | common | the start mode of a PFF |
| `UtilTest` | common | helpers for paths |
| `Base64EncodingTest` | common | the standard library's Base64 encoder, against a reference |
| `GpsReadingTest`, `MapDataTest` | common | classes of the files that are not used |
| `CNPifFileLoaderTest` | wasmJs | the PFF loader without an engine |
| `FileSpecRegexTest` | wasmJs | file specifications with wildcards |
| `JsInteropExceptionTest`, `JsErrorsTest` | wasmJs | errors of JavaScript in Kotlin |
| `NavigationFragmentTest` | wasmJs | the case tree and its two options, in a page without an engine |
| `FieldInputsTest` | wasmJs | what a number field lets the user type: the characters, and the places before and after the decimal point |

These tests do not start the engine. One of them builds a screen: the case tree, which needs only a page.
The screens are tested with the real engine by the application tests
(`npm run test:app`): see [PORTING_VERIFICATION_REPORT.md](PORTING_VERIFICATION_REPORT.md).
