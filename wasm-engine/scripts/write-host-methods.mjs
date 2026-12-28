#!/usr/bin/env node
// Writes api/host-methods.json: every service that the engine asks of the page that hosts it, by the
// name of the method that the host provides ('ui.showModalDialog'). The names are read from the sources
// of the port, so the file is the record that the host of this project (public/wasm/csentry-host.js),
// the tests and docs/ENGINE_HOST_API.md are checked against.
//
//   node scripts/write-host-methods.mjs            write the file
//   node scripts/write-host-methods.mjs --check    fail if the file does not match the sources

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'api', 'host-methods.json');

// A method is named in the C++ sources as a string like "gps.read", and in the JavaScript library where
// the library calls the host itself: CSHost.invoke('gps.read', ...) and host['http.request'].
export function readHostMethods() {
    const names = new Set();
    const sources = join(root, 'port', 'src');

    for (const name of readdirSync(sources).filter(name => /\.(cpp|h)$/.test(name))) {
        const text = readFileSync(join(sources, name), 'utf8');
        for (const [, method] of text.matchAll(/"([a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*)"/g)) names.add(method);
    }

    const library = readFileSync(join(root, 'port', 'js', 'host-library.js'), 'utf8');
    for (const [, method] of library.matchAll(/(?:invoke\(|host\[)'([a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*)'/g)) names.add(method);

    return [...names].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const text = JSON.stringify(readHostMethods(), null, 2) + '\n';

    if (process.argv.includes('--check')) {
        if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== text) {
            console.error('api/host-methods.json does not match the sources of the port. Run: node scripts/write-host-methods.mjs');
            process.exit(1);
        }
        console.log('api/host-methods.json matches the sources of the port.');
    } else {
        writeFileSync(file, text);
        console.log(`Wrote ${file}`);
    }
}
