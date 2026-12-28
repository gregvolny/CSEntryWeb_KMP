#!/usr/bin/env node
// Checks out the CSPro C++ engine into wasm-engine/.engine so that CMake can compile it.
//
//   node scripts/fetch-engine.mjs                       public csprousers/cspro (default)
//   node scripts/fetch-engine.mjs --source cspro-ds     the CSPro-DS fork (needs access)
//   node scripts/fetch-engine.mjs --path D:\CSPro-DS    a local checkout, copied at its HEAD commit
//   node scripts/fetch-engine.mjs --commit <sha>        another commit of the chosen source
//   node scripts/fetch-engine.mjs --into <folder>       check out there instead of wasm-engine/.engine
//                                                       (then configure CMake with -DENGINE_DIR=<folder>)
//   node scripts/fetch-engine.mjs --force               start again even if .engine is up to date
//
// The checkout is disposable: it is git-ignored, and this script is the only thing that edits it.
// It blanks compiled-in credentials, applies patches/*.patch and adds the prebuilt libraries.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
    options: {
        source: { type: 'string' },
        path: { type: 'string' },
        commit: { type: 'string' },
        into: { type: 'string' },
        force: { type: 'boolean', default: false },
    },
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engineDir = options.into ? resolve(options.into) : join(root, '.engine');
const stampFile = join(engineDir, '.csentry-engine.json');
const patchesDir = join(root, 'patches');
const localKeys = join(root, 'local', 'ApiKeys.h');

const manifest = JSON.parse(readFileSync(join(root, 'engine-source.json'), 'utf8'));

// The folders the WebAssembly target compiles or includes. The desktop applications are left out.
const enginePaths = [
    'cspro/CSProRuntime.*.mgf', 'cspro/StandardIncludes/', 'cspro/WASM/', 'cspro/engine/', 'cspro/html/',
    'cspro/z*/', '!cspro/zScintilla/', '!cspro/zWasm/', 'third_party/', 'LICENSE.md',
    // headers of the desktop applications that engine sources include
    '/cspro/CSEntry/UWM.h', '/cspro/CSEntry/MessageOverrides.h', '/cspro/CSEntry/PenFileExtractor.h',
    '/cspro/CSDocument/UWM.h',
];

const git = (args, settings = {}) =>
    execFileSync('git', args, { cwd: engineDir, stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 1 << 28, ...settings });

const sha256 = data => createHash('sha256').update(data).digest('hex');

function fail(message) {
    console.error(`fetch-engine: ${message}`);
    process.exit(1);
}


// ---------------------------------------------------------------------------------------------------
// source
// ---------------------------------------------------------------------------------------------------

function resolveSource() {
    if (options.path) {
        const path = resolve(options.path);
        const commit = options.commit
            ?? execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
        return { name: 'local', url: path, commit, version: 'local' };
    }

    const name = options.source ?? manifest.default;
    const source = manifest.sources[name];
    if (!source) fail(`unknown source '${name}'. Known: ${Object.keys(manifest.sources).join(', ')}`);
    return { name, ...source, commit: options.commit ?? source.commit };
}

function checkout(source) {
    // the folder is replaced, so it has to be one that this script made (or an empty one)
    if (options.into && existsSync(engineDir) && readdirSync(engineDir).length > 0 && !existsSync(stampFile)) {
        fail(`${engineDir} is not empty and was not made by this script; choose another folder`);
    }

    rmSync(engineDir, { recursive: true, force: true });
    mkdirSync(engineDir, { recursive: true });
    writeFileSync(stampFile, '{}');

    git(['init', '--quiet']);
    git(['config', 'core.autocrlf', 'false']);
    git(['config', 'core.longpaths', 'true']);
    git(['remote', 'add', 'origin', source.url]);
    git(['config', 'remote.origin.promisor', 'true']);
    git(['config', 'remote.origin.partialclonefilter', 'blob:none']);
    git(['sparse-checkout', 'set', '--no-cone', '--stdin'], { input: enginePaths.join('\n') + '\n' });
    git(['fetch', '--quiet', '--depth', '1', '--filter=blob:none', 'origin', source.commit]);
    git(['checkout', '--quiet', '--detach', 'FETCH_HEAD']);
}


// ---------------------------------------------------------------------------------------------------
// credentials
//
// A credential in a browser download is public, so none may be compiled in. Constants are blanked
// where they are declared, and then the whole checkout is searched for the values that were removed.
// wasm-engine/local/ApiKeys.h (git-ignored) can supply real keys for a private deployment.
// ---------------------------------------------------------------------------------------------------

function blankConstants(relativePath, placeholder, names) {
    const path = join(engineDir, relativePath);
    if (!existsSync(path)) return [];

    const removed = [];
    const pattern = new RegExp(`(\\b(?:${names.join('|')})\\b\\s*=\\s*)"((?:[^"\\\\]|\\\\.)*)"`, 'g');
    const text = readFileSync(path, 'utf8').replace(pattern, (_, declaration, value) => {
        if (value !== '' && value !== placeholder) removed.push(value);
        return `${declaration}"${placeholder}"`;
    });

    writeFileSync(path, text);
    return removed;
}

function removeCredentials() {
    const secrets = [
        ...blankConstants('cspro/zToolsO/ApiKeys.h', 'api_key_goes_here', ['client_id', 'client_secret']),
        ...blankConstants('cspro/zUtilO/SecureStoreDefaults.h', '', ['DSCloudUsername', 'DSCloudPassword']),
    ].filter(value => value.length >= 8); // shorter values are ordinary words, such as a role name

    if (secrets.length > 0) {
        return git(['grep', '--no-index', '-l', '-F', '-f', '-', '--', 'cspro', 'third_party'], {
            input: secrets.join('\n') + '\n', encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'],
        });
    }
    return '';
}

function checkCredentials() {
    try {
        const files = removeCredentials().trim();
        if (files) fail(`a credential is still present in:\n${files}`);
    } catch (error) {
        if (error.status !== 1) throw error; // git grep exits with 1 when nothing matches
    }

    if (existsSync(localKeys)) {
        writeFileSync(join(engineDir, 'cspro/zToolsO/ApiKeys.h'), readFileSync(localKeys));
        console.warn('Using local/ApiKeys.h: do not publish this build, its keys can be read by anyone.');
        return 'local';
    }
    return 'none';
}


// ---------------------------------------------------------------------------------------------------
// patches and prebuilt libraries
// ---------------------------------------------------------------------------------------------------

const listPatches = () => readdirSync(patchesDir).filter(name => name.endsWith('.patch')).sort();

// A patch changes engine files for the web. One whose files are all missing is for a part of the engine
// that this source does not have, and is left out; any other patch has to apply.
function applyPatches() {
    const applied = [];

    for (const name of listPatches()) {
        const path = join(patchesDir, name);
        const files = [...readFileSync(path, 'utf8').matchAll(/^\+\+\+ b\/(.+)$/gm)].map(match => match[1].trim());

        if (!files.some(file => existsSync(join(engineDir, file)))) {
            console.log(`  left out ${name}: this engine source has no ${files.join(', ')}`);
            continue;
        }

        try {
            git(['apply', '--whitespace=nowarn', '--ignore-whitespace', path]);
        } catch {
            fail(`patches/${name} does not apply to this engine source: update the patch for it`);
        }

        applied.push(name);
        console.log(`  applied ${name}`);
    }

    return applied;
}

async function addPrebuiltLibraries() {
    const { url, sha256: expected } = manifest.prebuiltLibraries;
    const cache = join(root, '.cache');
    const archive = join(cache, `${expected.slice(0, 16)}.zip`);

    if (!existsSync(archive) || sha256(readFileSync(archive)) !== expected) {
        console.log(`  downloading ${url}`);
        const response = await fetch(url);
        if (!response.ok) fail(`the prebuilt libraries could not be downloaded: HTTP ${response.status}`);
        const data = Buffer.from(await response.arrayBuffer());
        if (sha256(data) !== expected) fail('the prebuilt libraries do not match the expected checksum');
        mkdirSync(cache, { recursive: true });
        writeFileSync(archive, data);
    }

    for (const [command, args] of [
        ['tar', ['-xf', archive]],                             // bsdtar: Windows, macOS
        ['unzip', ['-q', '-o', archive]],                      // Linux
        ['python3', ['-I', '-m', 'zipfile', '-e', archive, '.']],
    ]) {
        try {
            execFileSync(command, args, { cwd: engineDir, stdio: 'ignore' });
            if (existsSync(join(engineDir, 'third_party/prebuilt/lib/wasm/libz.a'))) return;
        } catch { /* try the next tool */ }
    }
    fail('the prebuilt libraries could not be unpacked: install unzip');
}


// ---------------------------------------------------------------------------------------------------

const source = resolveSource();
const stamp = {
    source: source.name,
    commit: source.commit,
    version: source.version,
    keys: existsSync(localKeys) ? sha256(readFileSync(localKeys)).slice(0, 12) : 'none',
    libraries: manifest.prebuiltLibraries.sha256,
    patches: Object.fromEntries(listPatches().map(name => [name, sha256(readFileSync(join(patchesDir, name))).slice(0, 12)])),
};

if (!options.force && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === JSON.stringify(stamp, null, 2)) {
    console.log(`The engine is up to date: ${source.name} ${source.commit.slice(0, 8)} (CSPro ${source.version})`);
    process.exit(0);
}

console.log(`Fetching CSPro ${source.version} from ${source.name} at ${source.commit.slice(0, 8)}`);
checkout(source);
checkCredentials();
applyPatches();
await addPrebuiltLibraries();
writeFileSync(stampFile, JSON.stringify(stamp, null, 2));
console.log(`The engine is ready in ${engineDir}`);
