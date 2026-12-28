#!/usr/bin/env node
// Checks the documents in docs/ against the records in api/, so that a function that the engine gains or
// loses cannot go unnoticed in what is written about it.
//
//   node scripts/check-api-docs.mjs            fail if a document does not match the records
//   node scripts/check-api-docs.mjs --write    write the tables that are made from the records
//
// Two documents have tables that are written by hand, because each row says what a function does:
//
//   docs/ENGINE_API.md         a row for every function of api/engine-calls.json, with its kind
//   docs/ENGINE_HOST_API.md    a row for every service of api/host-methods.json
//
// Two have tables that are made from the records, between the lines <!-- generated:NAME --> and
// <!-- /generated -->:
//
//   docs/ANDROID_TO_KMP_PORTING_REPORT.md                 android-interface  (api/android-interface.json)
//   docs/CSPro_Logic_Functions_ActionInvoker_Report.md    actions            (api/actions.json)

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const docs = resolve(root, '..', 'docs');
const record = name => JSON.parse(readFileSync(join(root, 'api', name), 'utf8'));
const readDocument = name => readFileSync(join(docs, name), 'utf8');

// the cells of the rows of the tables of a document, without the heading rows
const tableRows = text => text.split(/\r?\n/)
    .filter(line => line.startsWith('|') && !/^\|\s*-/.test(line))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));


// ---------------------------------------------------------------------------------------------------
// the tables that are written by hand
// ---------------------------------------------------------------------------------------------------

export function checkEngineApi(text = readDocument('ENGINE_API.md'), calls = record('engine-calls.json')) {
    const problems = [];
    const kinds = new Set(['immediate', 'exclusive', 'webview']);
    const written = new Map();

    for (const [first, second] of tableRows(text)) {
        const name = /^`(\w+)\(/.exec(first)?.[1];
        if (!name || !kinds.has(second)) continue;
        if (written.has(name)) problems.push(`ENGINE_API.md describes ${name} twice.`);
        written.set(name, second);
    }

    const recorded = new Map();
    for (const owner of Object.values(calls)) {
        for (const [kind, names] of Object.entries(owner)) names.forEach(name => recorded.set(name, kind));
    }

    for (const [name, kind] of recorded) {
        if (!written.has(name)) problems.push(`ENGINE_API.md does not describe ${name}.`);
        else if (written.get(name) !== kind) problems.push(`ENGINE_API.md says that ${name} is ${written.get(name)}; the engine has it as ${kind}.`);
    }

    for (const name of written.keys()) {
        if (!recorded.has(name)) problems.push(`ENGINE_API.md describes ${name}, which the engine does not have.`);
    }

    return problems;
}

export function checkHostApi(text = readDocument('ENGINE_HOST_API.md'), methods = record('host-methods.json')) {
    const problems = [];
    const written = new Map();

    for (const [first] of tableRows(text)) {
        const name = /^`([a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*)`$/.exec(first)?.[1];
        // host.ready and the like are properties of the host object, which the same document describes
        if (name && !name.startsWith('host.')) written.set(name, (written.get(name) ?? 0) + 1);
    }

    for (const name of methods) {
        if (!written.has(name)) problems.push(`ENGINE_HOST_API.md does not describe ${name}.`);
        else if (written.get(name) > 1) problems.push(`ENGINE_HOST_API.md describes ${name} more than once.`);
    }

    for (const name of written.keys()) {
        if (!methods.includes(name)) problems.push(`ENGINE_HOST_API.md describes ${name}, which the engine does not ask for.`);
    }

    return problems;
}


// ---------------------------------------------------------------------------------------------------
// the tables that are made from the records
// ---------------------------------------------------------------------------------------------------

const cell = text => String(text).replaceAll('|', '\\|');

// every function that CSEntry for Android calls in the engine, with its place in the web engine
export function androidInterfaceTable(android = record('android-interface.json'), calls = record('engine-calls.json')) {
    const webNames = new Map();
    for (const owner of Object.values(calls)) {
        for (const names of Object.values(owner)) names.forEach(name => webNames.set(name.toLowerCase(), name));
    }

    const lines = [];

    for (const [className, functions] of Object.entries(android.functions)) {
        lines.push(`### ${className} (${functions.length})`, '', '| Android function | In the web engine | Note |', '|---|---|---|');

        for (const name of functions) {
            const counterpart = android.counterparts[`${className}.${name}`];
            const web = counterpart ? counterpart.web : [webNames.get(name.toLowerCase())];
            lines.push(`| \`${name}\` | ${web.length ? web.map(item => `\`${item}\``).join(', ') : 'none'} | ${cell(counterpart?.note ?? '')} |`);
        }

        lines.push('');
    }

    return lines.join('\n').trimEnd();
}

// every action of the Action Invoker, by namespace
export function actionsTable(actions = record('actions.json')) {
    const lines = ['| Namespace | Actions | Names |', '|---|---|---|'];

    for (const [namespace, names] of Object.entries(actions)) {
        lines.push(`| ${namespace ? `\`${namespace}\`` : 'none'} | ${names.length} | ${names.map(name => `\`${name}\``).join(', ')} |`);
    }

    return lines.join('\n');
}

const generated = {
    'ANDROID_TO_KMP_PORTING_REPORT.md': { 'android-interface': androidInterfaceTable },
    'CSPro_Logic_Functions_ActionInvoker_Report.md': { actions: actionsTable },
};

const region = name => new RegExp(`(<!-- generated:${name} -->\\r?\\n)([\\s\\S]*?)(<!-- /generated -->)`);

// the problems of the generated tables; with write, the documents are brought up to date instead
export function checkGenerated(write = false) {
    const problems = [];

    for (const [name, tables] of Object.entries(generated)) {
        let text = readDocument(name);
        const newline = text.includes('\r\n') ? '\r\n' : '\n';
        let changed = false;

        for (const [tableName, make] of Object.entries(tables)) {
            const match = region(tableName).exec(text);

            if (!match) {
                problems.push(`${name} has no place for the table '${tableName}' (<!-- generated:${tableName} --> ... <!-- /generated -->).`);
                continue;
            }

            const table = make().replaceAll('\n', newline) + newline;
            if (match[2] === table) continue;

            if (write) {
                text = text.replace(region(tableName), (whole, start, old, end) => start + table + end);
                changed = true;
            } else {
                problems.push(`The table '${tableName}' of ${name} does not match the record. Run: node scripts/check-api-docs.mjs --write`);
            }
        }

        if (changed) {
            writeFileSync(join(docs, name), text);
            console.log(`Wrote the tables of docs/${name}`);
        }
    }

    return problems;
}


if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const problems = [...checkEngineApi(), ...checkHostApi(), ...checkGenerated(process.argv.includes('--write'))];

    if (problems.length) {
        console.error(problems.join('\n'));
        process.exit(1);
    }

    console.log('The documents match the records: docs/ENGINE_API.md, docs/ENGINE_HOST_API.md, and the tables of the Android interface and of the actions.');
}
