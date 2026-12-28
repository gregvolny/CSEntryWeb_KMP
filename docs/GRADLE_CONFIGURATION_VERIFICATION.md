# The Gradle build

Gradle builds the Kotlin part of CSEntry Web: the screens, compiled to WebAssembly and bundled for the
browser. It does not build the CSPro engine, which has its own build (`wasm-engine/README.md`). This report
describes the configuration and what each task produces.

It describes the build in December 2026: Gradle 9.8.1 with the Kotlin Gradle plugin 2.5.0.

## What you need

| Tool | Version | Note |
|---|---|---|
| A JDK | 17 or later | Gradle 9 needs it to run. The build was checked with JDK 21. Set `JAVA_HOME` if `java` is not the right one. |
| Gradle | none to install | The wrapper (`gradlew`, `gradlew.bat`) downloads Gradle 9.8.1. |
| Node.js | 26 | For the build there is none to install: the Kotlin plugin downloads Node.js 26.15.1 to run webpack and Karma, the version that `nodejs` in the version catalog names. The development server and the tests that Node runs use the Node.js that you install, which has to be 26 or later. |
| Chrome | for the unit tests | Karma starts it headless. Set `CHROME_BIN` if it is not found. |

## The files

| File | Holds |
|---|---|
| `settings.gradle.kts` | The name of the project and where plugins come from. |
| `build.gradle.kts` | The target, the dependencies, and the task `assembleSite`. |
| `gradle/libs.versions.toml` | The version catalog: every version, once. |
| `gradle.properties` | Memory for Gradle and the Kotlin daemon, and the configuration cache. |
| `gradle/wrapper/gradle-wrapper.properties` | The Gradle version of the wrapper. |
| `webpack.config.d/emscripten-compat.js` | Two additions to the webpack configuration that the Kotlin plugin generates. |
| `kotlin-js-store/wasm/yarn.lock` | The versions of the npm packages that the Kotlin libraries of the project need. There is one, `@js-joda/core`, for kotlinx-datetime. Gradle writes the file, and it is kept in the repository so that every build uses the same versions. |

### `build.gradle.kts`

```kotlin
import org.jetbrains.kotlin.gradle.targets.wasm.nodejs.WasmNodeJsEnvSpec
import org.jetbrains.kotlin.gradle.targets.wasm.nodejs.WasmNodeJsPlugin

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    compilerOptions {
        freeCompilerArgs.add("-Xexpect-actual-classes")
    }

    wasmJs {
        outputModuleName = "csentry-web"
        compilerOptions {
            optIn.add("kotlin.js.ExperimentalWasmJsInterop")
        }
        browser {
            commonWebpackConfig { outputFileName = "csentry-web.js" }
            testTask { useKarma { useChromeHeadless() } }
        }
        binaries.executable()
    }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.kotlinx.coroutines.core)
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.kotlinx.datetime)
        }
        wasmJsMain.dependencies { implementation(libs.kotlinx.browser) }
        commonTest.dependencies { implementation(libs.kotlin.test) }
    }
}

plugins.withType<WasmNodeJsPlugin> {
    the<WasmNodeJsEnvSpec>().version = libs.versions.nodejs.get()
}
```

| Setting | Why |
|---|---|
| `wasmJs { browser { ... } }` | The one target: WebAssembly for browsers. |
| `binaries.executable()` | The output is an application with `main()`, not a library. |
| `outputModuleName`, `outputFileName` | The bundle has fixed names: `csentry-web.js` and `csentry-web.wasm`. The page, the service worker and the documentation name them. |
| `optIn.add("kotlin.js.ExperimentalWasmJsInterop")` | The interop with JavaScript needs this opt-in. Given once here, no file needs an annotation. |
| `-Xexpect-actual-classes` | `expect` and `actual` objects are in Beta; the option says that they are intended. |
| `useKarma { useChromeHeadless() }` | The unit tests run in the Chrome that is installed. |
| `kotlinx-browser` | Declares the browser's API (`window`, `document`, the DOM) for Kotlin/Wasm. |
| `WasmNodeJsEnvSpec.version` | The Node.js that the plugin downloads to run webpack and Karma. Left alone it is the plugin's own choice, which is Node.js 24 for Kotlin 2.5.0; the project uses Node.js 26 for everything. |

### `gradle.properties`

```properties
org.gradle.jvmargs=-Xmx3g -XX:+UseParallelGC
kotlin.daemon.jvmargs=-Xmx3g
org.gradle.configuration-cache=true
kotlin.code.style=official
```

The configuration cache keeps the task graph between builds. It was checked with the test, development,
production and `assembleSite` tasks.

### The additions to webpack

The Kotlin plugin generates the webpack configuration. `webpack.config.d/emscripten-compat.js` adds two
things:

1. The Kotlin/Wasm binary is written as `csentry-web.wasm`, not under a name made of a hash.
2. The bundle asks for `csentry-web.wasm` next to the page (`publicPath = ''`). With webpack's default, the
   bundle takes the folder from a `<script src>` element of the page. The page loads the bundle with
   `import()`, so the element that webpack finds is the engine's loader in `wasm/`, and the binary would be
   asked for in the wrong folder.

The engine is not part of the bundle and is not imported by it. `public/wasm/csentryKMP-loader.js` loads it
into the page.

## The tasks

| Task | npm script | Produces |
|---|---|---|
| `wasmJsBrowserDevelopmentWebpack` | `npm run build:dev` | The development bundle in `build/kotlin-webpack/wasmJs/developmentExecutable/`. |
| `wasmJsBrowserDistribution` | `npm run build:prod` | The production bundle in `build/dist/wasmJs/productionExecutable/`. |
| `assembleSite` | `npm run build` | The site as it is deployed, in `build/site/`: the files of `public/` with the production bundle next to `index.html`. |
| `wasmJsBrowserTest` | `npm test` | Runs the unit tests of `src/commonTest` and `src/wasmJsTest`. |
| `clean` | `npm run clean` | Deletes `build/`. |

The npm scripts call `gradlew`, which works in the Windows command prompt. On Linux and macOS, call the
wrapper yourself: `./gradlew assembleSite`.

**Build the development and the production bundle in separate runs.** A run that asks for both, such as
`./gradlew wasmJsBrowserDevelopmentWebpack assembleSite`, fails under Gradle 9. Both kinds of build of the
Kotlin plugin use the folder `build/wasm/packages/csentry-web/kotlin`, and Gradle stops with "uses this output
of task ':wasmJsProductionExecutableCompileSync' without declaring an explicit or implicit dependency".

### Sizes

| Bundle | `csentry-web.wasm` | `csentry-web.js` |
|---|---|---|
| development | about 5.4 MiB | 3.84 MiB |
| production | 629 KiB | 215 KiB |

The production build keeps only the code that the application reaches and optimizes it. The 59 Kotlin files
that the application does not use are compiled in both builds, and only the development bundle carries them.

The engine is much larger and is not built here: `csentryKMP.wasm` is 11.4 MiB and `csentryKMP.data` 6.2 MiB.

## Running what was built

```
npm start               the files of public/ with the development bundle, on http://localhost:3002
npm run start:site      build/site, as it would be deployed
```

`server.js` is a development server. The site is static files and needs no server of its own kind: any web
server can serve `build/site`, from `https` or from `localhost`.

## What was checked

| Check | Result |
|---|---|
| `./gradlew wasmJsBrowserTest` | 94 tests in 17 classes pass. |
| The Node.js of the build | The tasks of this table ran on the Node.js 26.15.1 that the plugin downloaded. The production bundle has the same size as the one that the plugin's own Node.js 24 made. |
| `./gradlew assembleSite` | Builds `build/site`. |
| `./gradlew wasmJsBrowserDevelopmentWebpack` | Builds the development bundle. |
| The site of `build/site` in Chrome | The application tests pass against it (`CSENTRY_SITE=build/site npm run test:app`). |
| A second run of each task | The configuration cache is reused. |
