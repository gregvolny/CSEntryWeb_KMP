import org.jetbrains.kotlin.gradle.targets.wasm.nodejs.WasmNodeJsEnvSpec
import org.jetbrains.kotlin.gradle.targets.wasm.nodejs.WasmNodeJsPlugin

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
}

group = "gov.census.cspro"
version = "1.0.0"

repositories {
    mavenCentral()
}

kotlin {
    compilerOptions {
        // commonMain declares its platform services as expect classes/objects (still Beta in Kotlin 2.5).
        freeCompilerArgs.add("-Xexpect-actual-classes")
    }

    // Target: WebAssembly for browsers
    wasmJs {
        outputModuleName = "csentry-web"
        compilerOptions {
            // The whole UI talks to the browser and to the CSPro engine through JS interop (@JsFun, JsAny,
            // Promise, external declarations). Kotlin/Wasm is Stable since 2.5.0, but its JS interop surface
            // still requires this opt-in, so it is granted once for the module instead of in every file.
            optIn.add("kotlin.js.ExperimentalWasmJsInterop")
        }
        browser {
            commonWebpackConfig {
                outputFileName = "csentry-web.js"
            }
            testTask {
                // Unit tests (src/commonTest, src/wasmJsTest) run in the locally installed Chrome, headless.
                useKarma {
                    useChromeHeadless()
                }
            }
        }
        binaries.executable()
    }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.kotlinx.coroutines.core)
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.kotlinx.datetime)
        }

        wasmJsMain.dependencies {
            // Kotlin/Wasm specific dependencies - provides window, document, console APIs
            implementation(libs.kotlinx.browser)
        }

        commonTest.dependencies {
            implementation(libs.kotlin.test)
        }
    }
}

// The Kotlin plugin downloads a Node.js of its own to run webpack and Karma. Left alone, that is the older
// Node.js that the plugin was released with; the project uses Node.js 26 for everything (package.json asks
// for it too), so the version is named here, from the version catalog.
plugins.withType<WasmNodeJsPlugin> {
    the<WasmNodeJsEnvSpec>().version = libs.versions.nodejs.get()
}

// The site as it is deployed: the static files of public/ with the Kotlin/Wasm bundle next to index.html.
// Any static file server can serve build/site, from https or from localhost ("node server.js --site" does).
tasks.register<Sync>("assembleSite") {
    group = "distribution"
    description = "Assembles the deployable site in build/site."

    from(layout.projectDirectory.dir("public"))
    from(tasks.named("wasmJsBrowserDistribution"))
    into(layout.buildDirectory.dir("site"))
}
