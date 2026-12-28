// Where the built engine is, for the scripts and the tests that load it.
//
// It is the folder that CSENTRY_ENGINE_DIST names. Without that variable it is the engine that was built
// here, wasm-engine/dist, and when none was built, the engine that the site ships, public/wasm. A clone
// of the repository can therefore run the tests and the checks without building the engine.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function engineDist() {
    if (process.env.CSENTRY_ENGINE_DIST) return resolve(process.env.CSENTRY_ENGINE_DIST);

    const built = join(root, 'dist');
    return existsSync(join(built, 'csentryKMP.js')) ? built : resolve(root, '..', 'public', 'wasm');
}

// The engine waits for the page with WebAssembly JSPI, which Node.js 26 has. An older Node.js fails in a
// way that does not say why, so the scripts and the tests ask before they load the engine.
export function needJspi() {
    if (typeof WebAssembly.Suspending !== 'function') {
        throw new Error(`Node.js ${process.versions.node} cannot run the engine: it does not have WebAssembly JSPI. ` +
                        'Use Node.js 26 or later.');
    }
}
