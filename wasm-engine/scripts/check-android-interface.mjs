#!/usr/bin/env node
// Checks api/android-interface.json: that every function that CSEntry for Android calls in the engine has
// its place in the web engine, and, given the JNI folder of an engine source, that the record lists the
// functions of that source.
//
//   node scripts/check-android-interface.mjs
//   node scripts/check-android-interface.mjs --jni <engine source>/cspro/CSEntryDroid/app/src/main/jni
//
// Run it with --jni when the engine is updated: a function that Android gained shows up here, and the web
// engine either gets it or the record says why it has none.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = name => JSON.parse(readFileSync(join(root, 'api', name), 'utf8'));

// the problems of the record, as text: an empty list when there are none
export function checkAndroidInterface(record = read('android-interface.json'), calls = read('engine-calls.json')) {
    const problems = [];
    const classes = new Set(Object.keys(calls).filter(owner => owner !== 'module'));
    const webFunctions = new Map();
    for (const kinds of Object.values(calls)) {
        for (const name of Object.values(kinds).flat()) webFunctions.set(name.toLowerCase(), name);
    }

    const listed = new Set();

    for (const [className, functions] of Object.entries(record.functions)) {
        for (const name of functions) {
            const key = `${className}.${name}`;
            listed.add(key);
            const counterpart = record.counterparts[key];

            if (!counterpart) {
                if (!webFunctions.has(name.toLowerCase())) problems.push(`${key} has no web function of the same name and no counterpart.`);
                continue;
            }

            if (counterpart.web.length === 0 && !counterpart.note) problems.push(`${key} has no web function and no reason.`);

            for (const web of counterpart.web) {
                if (!classes.has(web) && !webFunctions.has(web.toLowerCase())) problems.push(`${key} names ${web}, which the web engine does not have.`);
            }
        }
    }

    for (const key of Object.keys(record.counterparts)) {
        if (!listed.has(key)) problems.push(`${key} has a counterpart but is not a function of the record.`);
    }

    return problems;
}

// the native functions that the C++ files of a JNI folder define, by Java class
export function readJniFunctions(folder) {
    const functions = {};

    for (const file of readdirSync(folder).filter(name => name.endsWith('.cpp')).sort()) {
        const text = readFileSync(join(folder, file), 'utf8');

        for (const [, mangled] of text.matchAll(/JNICALL\s+Java_(\w+)\s*\(/g)) {
            // Java_gov_census_cspro_engine_EngineInterface_InitApplication; _1 is an underscore of the Java name
            const parts = mangled.replaceAll('_1', '\0').split('_');
            const classIndex = parts.findLastIndex((part, index) => index < parts.length - 1 && /^[A-Z]/.test(part));
            const className = parts[classIndex];
            const name = parts.slice(classIndex + 1).join('_').replaceAll('\0', '_');
            functions[className] ??= new Set();
            functions[className].add(name);
        }
    }

    return functions;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const record = read('android-interface.json');
    const problems = checkAndroidInterface(record);
    const jniIndex = process.argv.indexOf('--jni');

    if (jniIndex >= 0) {
        const source = readJniFunctions(resolve(process.argv[jniIndex + 1]));
        const classNames = new Set([...Object.keys(source), ...Object.keys(record.functions)]);

        for (const className of classNames) {
            const inSource = source[className] ?? new Set();
            const inRecord = new Set(record.functions[className] ?? []);
            for (const name of inSource) if (!inRecord.has(name)) problems.push(`${className}.${name} is in the source and not in the record.`);
            for (const name of inRecord) if (!inSource.has(name)) problems.push(`${className}.${name} is in the record and not in the source.`);
        }
    }

    const count = Object.values(record.functions).reduce((sum, functions) => sum + functions.length, 0);

    if (problems.length) {
        console.error(problems.join('\n'));
        process.exit(1);
    }

    console.log(`api/android-interface.json: ${count} Android functions, each with its place in the web engine` +
                (jniIndex >= 0 ? ', and the same functions as the source.' : '.'));
}
