#!/usr/bin/env node
// Lists the functions of the engine that no test called.
//
//   CSENTRY_TEST_CALLS=calls.txt npm run test:engine
//   CSENTRY_TEST_CALLS=calls.txt npm run test:app
//   node wasm-engine/scripts/list-untested-calls.mjs calls.txt
//
// The tests add the functions that they call to the file (tests/support/calls.mjs). This script compares
// the file with the record of the engine's functions, api/engine-calls.json.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];

if (!file || !existsSync(file)) {
    console.error('list-untested-calls: give the file that the tests wrote (CSENTRY_TEST_CALLS).');
    process.exit(2);
}

const record = JSON.parse(readFileSync(join(root, 'api', 'engine-calls.json'), 'utf8'));
const called = new Set(readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean));

let functions = 0;
const untested = [];

for (const [object, kinds] of Object.entries(record)) {
    for (const [kind, names] of Object.entries(kinds)) {
        for (const name of names) {
            functions++;
            if (!called.has(`${object}.${name}`)) untested.push(`${object}.${name} (${kind})`);
        }
    }
}

console.log(`${functions} functions of the engine; the tests called ${functions - untested.length}.`);

if (untested.length > 0) {
    console.log('Not called by a test:');
    for (const name of untested) console.log(`  ${name}`);
}
