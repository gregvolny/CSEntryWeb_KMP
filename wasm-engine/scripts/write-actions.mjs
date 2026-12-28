#!/usr/bin/env node
// Writes api/actions.json: every action of the Action Invoker that a page of an application can call, by
// namespace, as the engine's own script for pages lists them (/Assets/html/action-invoker.js in the built
// engine). The file is the record that docs/CSPro_Logic_Functions_ActionInvoker_Report.md is written from.
//
//   node scripts/write-actions.mjs            write the file from the built engine (engine-dist.mjs)
//   node scripts/write-actions.mjs --check    fail if the file does not match the engine
//
// The record is of an engine built from a source that has every feature (Module.getEngineFeatures()).
// An engine built from the public CSPro source has fewer actions: it is checked to have none that the
// record lacks, and the record is not written from it.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { engineDist, needJspi } from './engine-dist.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = engineDist();
const file = join(root, 'api', 'actions.json');

// The script declares the actions of a namespace as
//     Name = {
//       action: (args)=>{...},
//       actionAsync: (args)=>{...},
// and the three actions without a namespace as methods: execute(args) {...}
export function readActions(script) {
    const actions = { '': [] };
    let namespace = null;

    for (const line of script.split(/\r?\n/)) {
        const opened = /^(\w+) = \{/.exec(line);
        if (opened) {
            namespace = opened[1];
            actions[namespace] = [];
            continue;
        }

        if (/^\};/.test(line)) {
            namespace = null;
            continue;
        }

        const name = namespace ? /^\s+(\w+): \(args\)=>/.exec(line)?.[1] : /^(\w+)\(args\) \{return CSProActionInvoker\.\$Impl\.run\(/.exec(line)?.[1];
        if (name && !name.endsWith('Async')) actions[namespace ?? ''].push(name);
    }

    for (const names of Object.values(actions)) names.sort();
    return Object.fromEntries(Object.entries(actions).sort(([a], [b]) => a.localeCompare(b)));
}

export const countActions = actions => Object.values(actions).reduce((sum, names) => sum + names.length, 0);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    needJspi();
    const { default: createModule } = await import(pathToFileURL(join(dist, 'csentryKMP.js')).href);
    const Module = await createModule({ locateFile: name => join(dist, name), print: () => {}, printErr: () => {} });
    const actions = readActions(Module.FS.readFile('/Assets/html/action-invoker.js', { encoding: 'utf8' }));
    const features = Module.getEngineFeatures();
    const full = Object.values(features).every(Boolean);

    if (process.argv.includes('--check')) {
        const recorded = JSON.parse(readFileSync(file, 'utf8'));

        if (full) {
            if (JSON.stringify(actions) !== JSON.stringify(recorded)) {
                console.error('api/actions.json does not match the engine. Run: node scripts/write-actions.mjs');
                process.exit(1);
            }
            console.log(`api/actions.json matches the engine: ${countActions(actions)} actions.`);
        } else {
            const unknown = Object.entries(actions).flatMap(([namespace, names]) =>
                names.filter(name => !recorded[namespace]?.includes(name)).map(name => (namespace ? `${namespace}.${name}` : name)));

            if (unknown.length) {
                console.error(`api/actions.json lacks actions that this engine has: ${unknown.join(', ')}`);
                process.exit(1);
            }
            console.log(`api/actions.json has the ${countActions(actions)} actions of this engine, which was built from a source without every feature.`);
        }
    } else if (!full) {
        console.error('The record is written from an engine with every feature, and this one lacks some (Module.getEngineFeatures()).');
        process.exit(1);
    } else {
        writeFileSync(file, JSON.stringify(actions, null, 2) + '\n');
        console.log(`Wrote ${file}: ${countActions(actions)} actions.`);
    }

    process.exit(0);
}
