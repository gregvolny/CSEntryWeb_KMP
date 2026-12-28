#!/usr/bin/env node
// Builds the engine in wasm-engine/out and copies its three files, csentryKMP.js, csentryKMP.wasm and
// csentryKMP.data, to wasm-engine/dist.
//
//   node scripts/build-engine.mjs                  configure and build
//   node scripts/build-engine.mjs --install        then copy the three files to public/wasm
//   node scripts/build-engine.mjs --jobs 4         compile this many files at a time
//   node scripts/build-engine.mjs --engine <dir>   an engine checkout other than wasm-engine/.engine
//                                                  (made by fetch-engine.mjs --into <dir>)
//   node scripts/build-engine.mjs --debug-names    keep the names of functions, for a readable stack trace
//   node scripts/build-engine.mjs --assertions     build with Emscripten's run-time checks
//
// It needs the Emscripten SDK of the version in engine-source.json (emcc on the PATH, or the folder of
// the SDK in EMSDK), CMake 3.22 or later and Ninja. The engine source is checked out first if it is not
// there (scripts/fetch-engine.mjs). A first build compiles about 800 files and takes a while; later ones
// compile what changed.
//
// The engine does not depend on the folder that it is built in: the same source, built with the same
// Emscripten on the same kind of computer, gives the same three files. The build checks that none of them
// holds a path of this computer.
//
// The CSPro-DS fork writes the date and the time of the build into the engine. To build the same engine
// again, give the build the time of the first one in SOURCE_DATE_EPOCH (seconds since 1970, which the
// compiler writes as a date and a time in UTC).

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
    options: {
        install: { type: 'boolean', default: false },
        jobs: { type: 'string' },
        engine: { type: 'string' },
        'debug-names': { type: 'boolean', default: false },
        assertions: { type: 'boolean', default: false },
    },
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'engine-source.json'), 'utf8'));
const engineDir = options.engine ? resolve(options.engine) : join(root, '.engine');
const buildDir = join(root, 'out');
const distDir = join(root, 'dist');
const outputs = ['csentryKMP.js', 'csentryKMP.wasm', 'csentryKMP.data'];

function fail(message) {
    console.error(`build-engine: ${message}`);
    process.exit(1);
}

// whether a program on the PATH can be run
const runs = program => spawnSync(program, ['--version'], { stdio: 'ignore' }).status === 0;

function run(program, args) {
    console.log(`> ${program} ${args.join(' ')}`);
    const result = spawnSync(program, args, { stdio: 'inherit' });
    if (result.status !== 0) fail(`${program} ended with ${result.status ?? result.signal ?? result.error?.message}.`);
}


// ---------------------------------------------------------------------------------------------------
// the tools
// ---------------------------------------------------------------------------------------------------

// Emscripten: the folder with emcc and the CMake toolchain file
function findEmscripten() {
    const candidates = [];
    if (process.env.EMSDK) candidates.push(join(process.env.EMSDK, 'upstream', 'emscripten'));

    const located = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['emcc'], { encoding: 'utf8' });
    if (located.status === 0) candidates.push(dirname(located.stdout.split(/\r?\n/)[0].trim()));

    return candidates.find(folder => existsSync(join(folder, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake'))) ?? null;
}

const emscripten = findEmscripten();
if (!emscripten) {
    fail(`The Emscripten SDK was not found. Install version ${manifest.emscripten} (https://emscripten.org/docs/getting_started/downloads.html), ` +
         'then activate it in this shell (emsdk_env) or set EMSDK to its folder.');
}

// the SDK says which version it is in a file, which spares starting the compiler to ask
const versionFile = join(emscripten, 'emscripten-version.txt');
const emscriptenVersion = existsSync(versionFile) ? readFileSync(versionFile, 'utf8').replace(/["\s]/g, '') : 'an unknown version';
if (emscriptenVersion !== manifest.emscripten) {
    console.warn(`build-engine: the engine is built and tested with Emscripten ${manifest.emscripten}; this is ${emscriptenVersion}.`);
}

for (const [program, url] of [['cmake', 'https://cmake.org/download/'], ['ninja', 'https://ninja-build.org/']]) {
    if (!runs(program)) fail(`${program} was not found on the PATH (${url}).`);
}


// ---------------------------------------------------------------------------------------------------
// the engine source
// ---------------------------------------------------------------------------------------------------

if (!existsSync(join(engineDir, 'cspro'))) {
    if (options.engine) fail(`${engineDir} is not an engine checkout. Make one with: node scripts/fetch-engine.mjs --into "${engineDir}"`);
    console.log('The engine source is not checked out; fetching it.');
    execFileSync(process.execPath, [join(root, 'scripts', 'fetch-engine.mjs')], { stdio: 'inherit' });
}


// ---------------------------------------------------------------------------------------------------
// configure, build, install
// ---------------------------------------------------------------------------------------------------

const jobs = options.jobs ?? String(Math.max(1, Math.min(availableParallelism() - 1, 8)));

// Emscripten runs parts of itself in Node.js, and its SDK brings an older one along for that. The project
// uses one Node.js for everything, so Emscripten is given the one that runs this script.
process.env.EM_NODE_JS ??= process.execPath;

run('cmake', [
    '-S', root, '-B', buildDir, '-G', 'Ninja',
    '-DCMAKE_BUILD_TYPE=Release',
    `-DCMAKE_TOOLCHAIN_FILE=${join(emscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake')}`,
    `-DENGINE_DIR=${engineDir}`,
    `-DCSENTRY_FUNCTION_NAMES=${options['debug-names'] ? 'ON' : 'OFF'}`,
    `-DCSENTRY_ASSERTIONS=${options.assertions ? 'ON' : 'OFF'}`,
]);

// The version code of the CSPro-DS fork holds the date and the time at which it is compiled, and is
// compiled again when this file changes (CMakeLists.txt). Without SOURCE_DATE_EPOCH the file holds the day,
// so the release date of the engine is the day of its build, as in the fork's other builds. With it, the
// compiler writes that time, and the file holds the value, so that another value is compiled in.
const day = new Date();
const buildDate = process.env.SOURCE_DATE_EPOCH
    ? `SOURCE_DATE_EPOCH=${process.env.SOURCE_DATE_EPOCH}`
    : `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
const buildDateFile = join(buildDir, 'build-date.txt');

if (!existsSync(buildDateFile) || readFileSync(buildDateFile, 'utf8') !== buildDate) writeFileSync(buildDateFile, buildDate);

run('cmake', ['--build', buildDir, '--target', 'csentryKMP', '--parallel', jobs]);

// A path of this computer in the engine would make the engine differ from one built elsewhere, and would
// publish the name of a folder of whoever built it. CMakeLists.txt says how the build keeps them out.
// A folder with a very short path is not looked for: its text could be in the engine by chance.
function pathOfThisComputerIn(content) {
    const text = content.toString('latin1').replaceAll('\\', '/').toLowerCase();
    const folders = [root, engineDir, buildDir, homedir()].map(folder => folder.replaceAll('\\', '/').toLowerCase());
    return folders.find(folder => folder.length >= 8 && text.includes(folder)) ?? null;
}

mkdirSync(distDir, { recursive: true });

for (const name of outputs) {
    const built = join(buildDir, name);
    if (!existsSync(built)) fail(`${name} was not built.`);

    const content = readFileSync(built);
    const folder = pathOfThisComputerIn(content);
    if (folder) fail(`${name} holds a path of this computer (${folder}). The engine has to be the same wherever it is built: see CMakeLists.txt.`);

    // On Windows, Emscripten ends the lines of the script as Windows does. The copy ends them with a line
    // feed alone, so that the script is the same on every computer.
    if (name.endsWith('.js')) writeFileSync(join(distDir, name), content.toString('utf8').replaceAll('\r\n', '\n'));
    else copyFileSync(built, join(distDir, name));

    console.log(`${name.padEnd(16)} ${(statSync(join(distDir, name)).size / 1048576).toFixed(1)} MB`);
}

if (options.install) {
    const target = resolve(root, '..', 'public', 'wasm');
    mkdirSync(target, { recursive: true });
    for (const name of outputs) copyFileSync(join(distDir, name), join(target, name));
    console.log(`Copied to ${target}`);
}

console.log('Built. Test it with: npm run test:engine');
