#!/usr/bin/env node
// Writes api/engine-calls.json: every function that the built engine offers to the page, and how the page
// calls it. The file is the record of the engine's interface: the tests compare the engine with it, and
// the Kotlin declarations and docs/ENGINE_API.md are checked against it.
//
//   node scripts/write-engine-calls.mjs            write the file from the built engine (engine-dist.mjs)
//   node scripts/write-engine-calls.mjs --check    fail if the file does not match the engine
//
// The record is of an engine built from a source that has every feature (Module.getEngineFeatures()).
// An engine built from a source without one of them is compared with the record less the functions of
// that feature, and the record is not written from it.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { engineDist, needJspi } from './engine-dist.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = engineDist();
const file = join(root, 'api', 'engine-calls.json');

// the functions that the engine only has when its source has a feature
export const callsOfFeatures = {
    geolocationWatch: ['geolocationWatchReading'],
};

// immediate: answers at once.  exclusive: answers with a Promise and waits its turn.
// webview: answers with a Promise, in the order of the messages of one page.
export function describeCalls(engineCalls) {
    const calls = {};
    for (const { className, kind, names } of engineCalls) {
        const owner = calls[className || 'module'] ??= { immediate: [], exclusive: [], webview: [] };
        owner[kind].push(...names);
    }
    for (const owner of Object.values(calls)) {
        for (const kind of Object.keys(owner)) owner[kind].sort();
    }
    return calls;
}

// the features of the record that an engine does not have
export const missingFeatures = features => Object.keys(callsOfFeatures).filter(feature => !features[feature]);

// what the record says of an engine with these features
export function callsFor(recorded, features) {
    const absent = new Set(missingFeatures(features).flatMap(feature => callsOfFeatures[feature]));
    const calls = {};
    for (const [owner, kinds] of Object.entries(recorded)) {
        calls[owner] = {};
        for (const [kind, names] of Object.entries(kinds)) calls[owner][kind] = names.filter(name => !absent.has(name));
    }
    return calls;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    needJspi();
    const { default: createModule } = await import(pathToFileURL(join(dist, 'csentryKMP.js')).href);
    const Module = await createModule({ locateFile: name => join(dist, name), print: () => {}, printErr: () => {} });
    const calls = describeCalls(Module.engineCalls);
    const features = Module.getEngineFeatures();
    const missing = missingFeatures(features);

    if (process.argv.includes('--check')) {
        const recorded = JSON.parse(readFileSync(file, 'utf8'));
        if (JSON.stringify(calls) !== JSON.stringify(callsFor(recorded, features))) {
            console.error('api/engine-calls.json does not match the engine. Run: node scripts/write-engine-calls.mjs');
            process.exit(1);
        }
        console.log(`api/engine-calls.json matches the engine${missing.length ? ` (built without: ${missing.join(', ')})` : ''}.`);
    } else if (missing.length) {
        console.error(`The record is written from an engine with every feature. This one was built without: ${missing.join(', ')}.`);
        process.exit(1);
    } else {
        writeFileSync(file, JSON.stringify(calls, null, 2) + '\n');
        console.log(`Wrote ${file}`);
    }

    process.exit(0);
}
