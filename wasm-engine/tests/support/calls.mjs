// Which functions of the engine do the tests call?
//
// With CSENTRY_TEST_CALLS=<file>, every test process adds the functions that it called to the file, and
// scripts/list-untested-calls.mjs compares the file with the record of the engine's functions:
//
//   CSENTRY_TEST_CALLS=calls.txt npm run test:engine
//   CSENTRY_TEST_CALLS=calls.txt npm run test:app
//   node wasm-engine/scripts/list-untested-calls.mjs calls.txt
//
// Without the variable nothing is watched, and the tests call the engine's own functions.

import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const callsFile = process.env.CSENTRY_TEST_CALLS ? path.resolve(process.env.CSENTRY_TEST_CALLS) : null;

const record = JSON.parse(readFileSync(new URL('../../api/engine-calls.json', import.meta.url), 'utf8'));

/** The names of the functions that the record has, by the object that has them. */
export const recordedNames = Object.fromEntries(Object.entries(record).map(([object, kinds]) => [object, Object.values(kinds).flat()]));

/**
 * Puts a function in the place of each function of the engine, which calls note(key) and then the
 * function itself. A key is the object and the name, such as "CSProEngine.nextField".
 *
 * The application tests run the text of this function in the page, so it uses nothing but its arguments.
 */
export function watchCalls(Module, names, note) {
    const watch = (target, object) => {
        for (const name of names[object]) {
            const original = target?.[name];
            if (typeof original !== 'function' || original.watchesCalls) continue;

            target[name] = function (...args) {
                note(`${object}.${name}`);
                return original.apply(this, args);
            };
            target[name].watchesCalls = true;
        }
    };

    watch(Module, 'module');
    watch(Module.CSProEngine?.prototype, 'CSProEngine');
    watch(Module.DeploymentPackageDownloader?.prototype, 'DeploymentPackageDownloader');
}

const called = new Set();
let writesAtTheEnd = false;

/** Adds calls to those that this process writes to the file when it ends. */
export function noteCalls(keys) {
    if (!callsFile) return;

    if (!writesAtTheEnd) {
        writesAtTheEnd = true;
        process.once('exit', () => appendFileSync(callsFile, [...called].map(key => key + '\n').join('')));
    }

    for (const key of keys) called.add(key);
}

/** For the engine tests: watches a module that was just loaded, when the calls are asked for. */
export function watchModule(Module) {
    if (callsFile) watchCalls(Module, recordedNames, key => noteCalls([key]));
}

/** For the application tests: the script that watches the engine of a page, and tells the calls on the console. */
export const pageScript = `(() => {
    if (window.top !== window) return;

    const watchCalls = ${watchCalls};
    const names = ${JSON.stringify(recordedNames)};
    const told = new Set();
    let csentry;

    // the loader of the engine sets window.CSEntry once, when the engine is ready
    Object.defineProperty(window, 'CSEntry', {
        configurable: true,
        get: () => csentry,
        set(value) {
            csentry = value;
            watchCalls(value.Module, names, key => {
                if (!told.has(key)) {
                    told.add(key);
                    console.debug('[engine call] ' + key);
                }
            });
        },
    });
})();`;

/** The calls that a page told on its console; lines are what the test browser kept of the console. */
export const callsOf = lines => lines.map(line => /^debug: \[engine call\] (\S+)$/.exec(line)?.[1]).filter(Boolean);
