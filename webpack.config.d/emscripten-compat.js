// Additions to the webpack configuration that the Kotlin Gradle plugin generates for the Kotlin/Wasm UI bundle.
// Files in webpack.config.d/ are appended to that generated configuration; `config` is its configuration object.
// The same additions are applied to the bundle that Karma builds for the unit tests.

// The CSPro engine (public/wasm/csentryKMP.js, an Emscripten module) is not part of this bundle and is not
// imported by it: public/wasm/csentryKMP-loader.js loads it into the page, and the Kotlin code reaches it
// through window.CSEntry (platform/CSEntryRuntime.kt).

// Emit the Kotlin/Wasm binary under its own name (csentry-web.wasm) instead of a content-hash name, so that the
// file served next to csentry-web.js keeps a stable name for the page, the service worker and the documentation.
config.module.rules.push({
    test: /\.wasm$/,
    type: 'asset/resource',
    generator: {
        filename: '[name][ext]'
    }
});

// Request csentry-web.wasm relative to the page.
// With webpack's default (publicPath "auto") the bundle takes the folder from a <script src> element of the page.
// public/index.html loads the bundle with a dynamic import(), so the element webpack finds is the engine loader
// (wasm/csentryKMP-loader.js) and the binary would be requested from wasm/csentry-web.wasm, which does not exist.
// Only the application bundle has an output section; the Karma test bundle keeps webpack's default.
if (config.output) {
    config.output.publicPath = '';
}
