// Loads the CSPro engine into the page and gives it the page as its host.
//
// When the engine is ready:
//   window.CSEntry         { Module, engine, host, storage }
//   window.CSProModule     the engine's module (the functions of wasm-engine/api/engine-calls.json)
//   'csentryKMPReady'      an event on window, with the same object as its detail
// When it cannot be loaded:
//   window.csentryKMPError the error
//   'csentryKMPError'      an event on window, with the error as its detail
//
// window.CSEntryReady is a Promise of the object, for a script that would rather wait than listen.
// A page can set window.CSEntryOptions = { host: {...}, storage: {...} } before this script runs to change
// what createCSEntryHost and createCSEntryStorage are given.

import { createCSEntryHost } from './csentry-host.js';
import { createCSEntryStorage } from './csentry-storage.js';

async function load() {
    // The engine waits for the page (a dialog, a server) by suspending its WebAssembly stack, which needs
    // JavaScript Promise Integration: Chrome and Edge 137, Firefox 153, Safari 27.
    if (typeof WebAssembly !== 'object' || typeof WebAssembly.Suspending !== 'function') {
        throw new Error('This browser cannot run CSEntry: it lacks WebAssembly JavaScript Promise Integration ' +
                        '(Chrome or Edge 137, Firefox 153, Safari 27, or a later version).');
    }

    const options = window.CSEntryOptions ?? {};
    const host = createCSEntryHost(options.host);

    const { default: createModule } = await import('./csentryKMP.js');

    const Module = await createModule({
        csproHost: host,
        locateFile: name => new URL(name, import.meta.url).href,
        print: text => console.log(`[engine] ${text}`),
        printErr: text => console.warn(`[engine] ${text}`),
    });

    host.attach(Module);

    // What the browser keeps for this site is put back before the engine looks at any file, and the page
    // is ready to serve the engine's own pages before the engine shows one.
    const [storage] = await Promise.all([createCSEntryStorage(Module, options.storage), host.ready]);

    // the engine reads where its files are served when it is first asked for one
    Module.setEnvironment(JSON.stringify({ fileServerBaseUrl: host.fileServerBaseUrl }));

    const engine = new Module.CSProEngine();

    // data that was written is kept before the browser may discard the page
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') storage.save();
    });

    return { Module, engine, host, storage };
}

window.CSEntryReady = load().then(
    csentry => {
        window.CSEntry = csentry;
        window.CSProModule = csentry.Module;
        window.dispatchEvent(new CustomEvent('csentryKMPReady', { detail: csentry }));
        return csentry;
    },
    error => {
        console.error('CSEntry: the engine could not be loaded.', error);
        window.csentryKMPError = error;
        window.dispatchEvent(new CustomEvent('csentryKMPError', { detail: error }));
        throw error;
    });

// a page that only listens for the events does not see the rejection as an unhandled one
window.CSEntryReady.catch(() => {});
