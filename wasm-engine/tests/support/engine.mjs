// What the tests share: loading the engine, a host that records what the engine asks of it, a page that
// talks to the Action Invoker as a real one does, and data entry on the example application.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { crc32, inflateSync } from 'node:zlib';
import { engineDist, needJspi } from '../../scripts/engine-dist.mjs';
import { watchModule } from './calls.mjs';

// the engine that is tested: the one that was built here, or else the one that the site ships
export const distDirectory = engineDist();

export const SimpleCapi = {
    pff: '/Assets/examples/Simple CAPI.pff',
    pen: '/Assets/examples/Simple CAPI.pen',
    data: '/Assets/examples/Simple CAPI Data.csdb',
};

// Web Checks is the application of these tests (tests/fixtures/web-checks). Its logic has one function for
// each service that an application can ask of the place where the engine runs.
//
// The engine runs compiled applications, and the one in the fixture was compiled by the CSPro of the
// CSPro-DS source, which an engine built from the public source does not run. CSENTRY_WEB_CHECKS names a
// folder with WebChecks.pen and WebChecksNative.pen compiled by another CSPro (scripts/compile-pen.ps1).
const webChecksSourceDirectory = fileURLToPath(new URL('../fixtures/web-checks/', import.meta.url));
const webChecksDirectory = path.resolve(process.env.CSENTRY_WEB_CHECKS ?? webChecksSourceDirectory);

export const WebChecks = {
    folder: '/csentry/web-checks',
    data: '/csentry/web-checks/WebChecks.csdb',
};

// Levels is the application for what the others do not have (tests/fixtures/levels): two levels, two
// languages, an ID field that is persistent, a value set with a code for a refusal, and the settings of a
// synchronization of its own. The operator controls the entry. A folder named in CSENTRY_WEB_CHECKS can
// hold a Levels.pen compiled by another CSPro too.
const levelsSourceDirectory = fileURLToPath(new URL('../fixtures/levels/', import.meta.url));
const levelsPen = [path.join(webChecksDirectory, 'Levels.pen'), path.join(levelsSourceDirectory, 'Levels.pen')].find(existsSync);

export const Levels = {
    folder: '/csentry/levels',
    pff: '/csentry/levels/Levels.pff',
    data: '/csentry/levels/Levels.csdb',
    // where the application synchronizes its data, as its settings say
    server: 'https://csweb.example.org/api',
    dictionary: 'LEVELS_DICT',
};

// Field Types has one field of each kind that a form can have (tests/fixtures/field-types); the tests of
// the web application answer it as a user does, and the tests of the engine give its fields values of
// every kind. A folder named in CSENTRY_WEB_CHECKS can hold a FieldTypes.pen compiled by another CSPro too.
const fieldTypesSourceDirectory = fileURLToPath(new URL('../fixtures/field-types/', import.meta.url));
const fieldTypesPen = [path.join(webChecksDirectory, 'FieldTypes.pen'), path.join(fieldTypesSourceDirectory, 'FieldTypes.pen')].find(existsSync);

export const FieldTypes = {
    folder: '/csentry/field-types',
    pff: '/csentry/field-types/FieldTypes.pff',
    data: '/csentry/field-types/FieldTypes.csdb',
};


// ---------------------------------------------------------------------------------------------------
// the host
// ---------------------------------------------------------------------------------------------------

// A host has one function for each service that it provides, named as the engine names it
// ('ui.showMessage'). calls lists what the engine asked for, in order.
export function createHost(methods = {}) {
    const host = {
        calls: [],
        // adds or replaces a service
        on(method, implementation) {
            Object.defineProperty(host, method, {
                configurable: true,
                enumerable: true,
                writable: true,
                value(args, context) {
                    host.calls.push({ method, args, canWait: context.canWait });
                    return implementation(args, context);
                },
            });
            return host;
        },
        callsOf(method) {
            return host.calls.filter(call => call.method === method).map(call => call.args);
        },
    };

    // on, callsOf and calls are not services
    for (const name of ['calls', 'on', 'callsOf']) Object.defineProperty(host, name, { enumerable: false });
    for (const [method, implementation] of Object.entries(methods)) host.on(method, implementation);

    return host;
}

// the services that an application needs to say something to the user; messages collects what was said
export function messageServices(messages = []) {
    return {
        'ui.showMessage': args => { messages.push(args.message); return 1; },
        'ui.showModalDialog': (args, { canWait }) => {
            messages.push(args.message);
            const answer = args.type === 'yesNo' ? 'yes' : 'ok';
            // as a host in a browser does: a dialog of the page when the engine can wait for it
            return canWait ? Promise.resolve(answer) : answer;
        },
    };
}


// ---------------------------------------------------------------------------------------------------
// the engine
// ---------------------------------------------------------------------------------------------------

let createModule = null;

// Each call gives a separate engine with its own files, so tests do not see each other's data.
export async function loadEngine(host = createHost()) {
    const script = path.join(distDirectory, 'csentryKMP.js');
    assert.ok(existsSync(script), `The engine is not built: ${script} is missing (npm run build:engine).`);
    needJspi();

    createModule ??= (await import(pathToFileURL(script).href)).default;

    const output = [];
    const Module = await createModule({
        locateFile: name => path.join(distDirectory, name),
        csproHost: host,
        print: text => output.push(text),
        printErr: text => output.push(text),
    });

    watchModule(Module);

    return { Module, engine: new Module.CSProEngine(), host, output };
}

export async function openSimpleCapi(host = createHost(messageServices())) {
    const loaded = await loadEngine(host);
    assert.equal(await loaded.engine.initApplication(SimpleCapi.pff), true);
    return loaded;
}

// Opens Web Checks in an engine of its own. native gives the application built to use the dialogs of the
// place where it runs in place of the engine's HTML dialogs; without operatorId the application asks for
// one; files are written beside the application before it opens.
export async function openWebChecks(host, { native = false, operatorId = 'TESTER', files = {} } = {}) {
    const loaded = await loadEngine(host);
    const { FS } = loaded.Module;
    const name = native ? 'WebChecksNative' : 'WebChecks';

    let pff = readFileSync(path.join(webChecksSourceDirectory, `${name}.pff`), 'utf8');
    if (operatorId) pff = pff.replace('StartMode=Add', `StartMode=Add\nOperatorID=${operatorId}`);

    FS.mkdirTree(WebChecks.folder);
    FS.writeFile(`${WebChecks.folder}/${name}.pen`, readFileSync(path.join(webChecksDirectory, `${name}.pen`)));
    FS.writeFile(`${WebChecks.folder}/${name}.pff`, pff);
    for (const [fileName, content] of Object.entries(files)) FS.writeFile(`${WebChecks.folder}/${fileName}`, content);

    assert.equal(await loaded.engine.initApplication(`${WebChecks.folder}/${name}.pff`), true);
    return loaded;
}

function writeLevels(Module) {
    Module.FS.mkdirTree(Levels.folder);
    Module.FS.writeFile(`${Levels.folder}/Levels.pen`, readFileSync(levelsPen));
    Module.FS.writeFile(Levels.pff, readFileSync(path.join(levelsSourceDirectory, 'Levels.pff'), 'utf8'));
}

// Opens Levels in an engine of its own.
export async function openLevels(host = createHost(messageServices())) {
    const loaded = await loadEngine(host);
    writeLevels(loaded.Module);
    assert.equal(await loaded.engine.initApplication(Levels.pff), true);
    return loaded;
}

function writeFieldTypes(Module) {
    Module.FS.mkdirTree(FieldTypes.folder);
    Module.FS.writeFile(`${FieldTypes.folder}/FieldTypes.pen`, readFileSync(fieldTypesPen));
    Module.FS.writeFile(FieldTypes.pff, readFileSync(path.join(fieldTypesSourceDirectory, 'FieldTypes.pff'), 'utf8'));
}

// Opens Field Types in an engine of its own.
export async function openFieldTypes(host = createHost(messageServices())) {
    const loaded = await loadEngine(host);
    writeFieldTypes(loaded.Module);
    assert.equal(await loaded.engine.initApplication(FieldTypes.pff), true);
    return loaded;
}

// Why this engine does not run an application of the tests as it was compiled, or null when it does. The
// tests that need the application are skipped with this reason.
const compiledProblems = new Map();

function compiledProblem(fixture, pff, write) {
    if (!compiledProblems.has(fixture)) {
        compiledProblems.set(fixture, (async () => {
            const messages = [];
            const { Module, engine } = await loadEngine(createHost(messageServices(messages)));

            write(Module);
            if (await engine.initApplication(pff)) return null;

            return `this engine does not run the compiled test application (${messages.join(' ') || 'no reason given'}); ` +
                   `compile tests/fixtures/${fixture} with the CSPro of the engine's source and name the folder in CSENTRY_WEB_CHECKS`;
        })());
    }

    return compiledProblems.get(fixture);
}

export function webChecksProblem() {
    return compiledProblem('web-checks', `${WebChecks.folder}/WebChecks.pff`, Module => {
        Module.FS.mkdirTree(WebChecks.folder);
        Module.FS.writeFile(`${WebChecks.folder}/WebChecks.pen`, readFileSync(path.join(webChecksDirectory, 'WebChecks.pen')));
        Module.FS.writeFile(`${WebChecks.folder}/WebChecks.pff`,
                            readFileSync(path.join(webChecksSourceDirectory, 'WebChecks.pff'), 'utf8').replace('StartMode=Add', 'StartMode=Add\nOperatorID=TESTER'));
    });
}

export function levelsProblem() {
    return compiledProblem('levels', Levels.pff, writeLevels);
}

export function fieldTypesProblem() {
    return compiledProblem('field-types', FieldTypes.pff, writeFieldTypes);
}

// What a user does in the engine's own dialogs, for a host that shows none: ui.showHtmlDialog answers with
// what the dialog's page sends back when it closes. choose gives the answer for a dialog by its name
// ('errmsg', 'choice', 'select', 'text-input', or the file name of a dialog of the application) from what
// the dialog was given to show; the default is the first button or choice and the text 'typed'.
export function dialogs(choose = {}) {
    const defaults = {
        'errmsg': input => ({ index: input.buttons[0].index }),
        'choice': input => ({ index: input.choices[0].index }),
        'select': input => ({ rowIndices: [input.rows[0].index] }),
        'text-input': () => ({ textInput: 'typed' }),
    };

    return (args, { canWait }) => {
        // a page cannot show a dialog and wait for it while its own script waits for the engine
        if (!canWait) {
            const error = new Error('A dialog cannot be shown during a synchronous call.');
            error.unsupported = true;
            throw error;
        }

        const answer = choose[args.name] ?? defaults[args.name];
        if (!answer) return null;

        const result = answer(args.inputData, args);
        return result === null || result === undefined ? null : JSON.stringify(result);
    };
}

// A ZIP archive whose files are stored as they are: a package of map tiles, or of an application.
export function zip(files) {
    const parts = [];
    const directory = [];
    let offset = 0;

    for (const [name, content] of Object.entries(files)) {
        const data = Buffer.from(content);
        const filePath = Buffer.from(name);

        // the fields that the header of a file and its entry in the directory share
        const fields = Buffer.alloc(26);
        fields.writeUInt16LE(20, 0);                // the version needed to read the file
        fields.writeUInt16LE(0x21, 8);              // 1 January 1980
        fields.writeUInt32LE(crc32(data), 10);
        fields.writeUInt32LE(data.length, 14);
        fields.writeUInt32LE(data.length, 18);
        fields.writeUInt16LE(filePath.length, 22);

        const file = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), fields, filePath, data]);

        const entry = Buffer.alloc(46 + filePath.length);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(20, 4);
        fields.copy(entry, 6);
        entry.writeUInt32LE(offset, 42);
        filePath.copy(entry, 46);

        parts.push(file);
        directory.push(entry);
        offset += file.length;
    }

    const entries = Buffer.concat(directory);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(directory.length, 8);
    end.writeUInt16LE(directory.length, 10);
    end.writeUInt32LE(entries.length, 12);
    end.writeUInt32LE(offset, 16);

    return Buffer.concat([...parts, entries, end]);
}

const md5 = content => createHash('md5').update(content).digest('hex');

// A CSWeb server, as far as the engine needs one: it gives a token to the user 'ada' with the password
// 'engine', says what it is, keeps the files and the cases that it is sent, and offers applications.
// serve is the host's 'http.request'; requests lists what the engine asked.
//
//   files      what the server keeps, by path
//   packages   the applications that it offers, by name: { description, buildTime, files: { path: content } }
//   cases      the cases that it was sent, by the name of the dictionary
//   waitAt     a path that is not answered until the engine gives the request up; waiting() resolves when
//              such a request has come
export function cswebServer(url = 'https://csweb.example.org/api') {
    const server = { url, requests: [], files: new Map(), packages: new Map(), cases: new Map(), username: 'ada', password: 'engine', waitAt: null };
    const json = (status, value, headers = []) => ({ status, headers: ['Content-Type: application/json', ...headers], body: JSON.stringify(value) });
    const binary = (content, headers = []) =>
        ({ status: 200, headers: ['Content-Type: application/octet-stream', `Content-Length: ${content.length}`, ...headers], body: new Uint8Array(content) });

    let stopWaiting = () => {};
    let cameToWait = null;
    server.waiting = () => new Promise(resolve => { cameToWait = resolve; });

    // what CSWeb says about an application: the package.json that is also in the application's ZIP file
    server.packageSpec = name => {
        const { description, buildTime, files } = server.packages.get(name);
        return JSON.stringify({
            name,
            description,
            buildTime,
            deployment: { type: 'CSWeb', cswebUrl: `${server.url}/` },
            files: Object.entries(files).map(([filePath, content]) => ({ path: `./${filePath}`, signature: md5(Buffer.from(content)) })),
        });
    };

    server.serve = async request => {
        const { pathname } = new URL(request.url);
        const header = name => request.headers.find(line => line.toLowerCase().startsWith(`${name.toLowerCase()}:`))
                                              ?.split(':').slice(1).join(':').trim();
        let body = request.body ? Buffer.from(request.body) : null;
        // cases are sent compressed (CSWeb 2 calls the compression gzip; it is the deflate of zlib)
        if (body && header('Content-Encoding')) body = inflateSync(body);

        server.requests.push({
            method: request.method, pathname, body,
            authorization: header('Authorization'), md5: header('Content-MD5'), ifNoneMatch: header('If-None-Match'),
            device: header('x-csw-device'), packageBuildTime: header('x-csw-package-build-time'), packageFiles: header('x-csw-package-files'),
        });

        if (pathname === server.waitAt) {
            return new Promise((resolve, reject) => {
                stopWaiting = () => reject(new DOMException('The request was given up.', 'AbortError'));
                request.signal.addEventListener('abort', () => stopWaiting());
                cameToWait?.();
            });
        }

        if (pathname === '/api/token') {
            const grant = JSON.parse(body.toString('utf8'));
            const valid = grant.grant_type === 'password' ? grant.username === server.username && grant.password === server.password
                                                          : grant.grant_type === 'refresh_token' && grant.refresh_token === 'refresh-1';
            return valid ? json(200, { access_token: 'token-1', expires_in: 3600, token_type: 'Bearer', refresh_token: 'refresh-1' })
                         : json(401, { type: 'error', status: 401, code: 'invalid_grant', message: 'Invalid credentials' });
        }

        if (header('Authorization') !== 'Bearer token-1') return json(401, { type: 'error', status: 401, code: 'unauthorized', message: 'No token' });
        if (pathname === '/api/server') return json(200, { deviceId: 'server-device', apiVersion: 2 });

        // the applications
        if (pathname === '/api/apps' && request.method === 'GET') {
            return json(200, [...server.packages].map(([name, { description, buildTime }]) => ({ name, description, buildTime })));
        }

        const packageName = /^\/api\/apps\/(.+)$/.exec(pathname)?.[1];
        const offered = packageName && server.packages.get(decodeURIComponent(packageName));

        if (offered && request.method === 'GET') {
            const spec = server.packageSpec(decodeURIComponent(packageName));
            // the engine names the version that it has, and gets nothing when that is the server's
            if (header('If-None-Match') === md5(spec)) return { status: 304, headers: [], body: null };

            const content = zip({ ...offered.files, 'package.json': spec });
            return binary(content, [`Content-MD5: ${md5(content)}`]);
        }

        // the cases of a dictionary
        const dictionary = /^\/api\/dictionaries\/([^/]+)\/cases$/.exec(pathname)?.[1];

        if (dictionary && request.method === 'POST') {
            const cases = JSON.parse(body.toString('utf8'));
            server.cases.set(dictionary, [...(server.cases.get(dictionary) ?? []), ...cases]);
            return json(200, { code: 200, description: 'Success' }, [`x-csw-current-revision: ${server.cases.get(dictionary).length}`]);
        }

        // the files
        const name = /^\/api\/files\/(.+)\/content$/.exec(pathname)?.[1];
        const file = name && decodeURIComponent(name);

        if (file && request.method === 'PUT') {
            server.files.set(file, body);
            return json(200, { code: 200, description: 'Success' });
        }

        if (file && request.method === 'GET' && server.files.has(file)) return binary(server.files.get(file));

        return json(404, { type: 'error', status: 404, code: 'not_found', message: `Nothing at ${pathname}` });
    };

    return server;
}

export const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// A value that a Page returned was made by the page's script, in its own JavaScript realm. This gives the
// same value made here, which is what assert.deepEqual compares with.
export const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// resolves with the error that a Promise is rejected with
export async function rejection(promise) {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    assert.fail('The call was expected to fail.');
}


// ---------------------------------------------------------------------------------------------------
// data entry on Simple CAPI
// ---------------------------------------------------------------------------------------------------

export const currentField = page => page.fields[page.currentFieldIndex];

export const fieldPosition = page => {
    const field = currentField(page);
    return `${field.name}[${field.indexes[0]}]`;
};

export function person(firstName, relationship, overrides = {}) {
    return {
        FIRST_NAME: firstName,
        LAST_NAME: 'Lovelace',
        SEX: '2',
        AGE: '36',
        RELATIONSHIP: relationship,
        LITERATE: '1',
        LANGUAGES_SPOKEN: '0405',
        LANGUAGES_SPOKEN_OTHER: '',
        MAIN_LANGUAGE: '04',
        ...overrides,
    };
}

// answers the fields of one person in the order in which the application asks for them
export async function enterPerson(engine, page, answers) {
    const first = currentField(page);
    assert.equal(first.name, 'FIRST_NAME', `expected to be on a person's first field, not on ${fieldPosition(page)}`);
    const occurrence = first.indexes[0];

    for (let count = 0; count < 20; count++) {
        const field = currentField(page);
        if (field.indexes[0] !== occurrence) return page;
        assert.ok(field.name in answers, `no answer for ${field.name}`);
        page = await engine.setFieldValueAndAdvance(answers[field.name]);
        assert.ok(page, `the case ended after ${field.name}`);
    }

    assert.fail('the person did not end');
}

// Enters a household and ends the roster after the last person, which ends the case.
export async function enterHousehold(engine, householdId, people) {
    assert.equal(await engine.start(), true);

    let page = engine.getCurrentPage();
    assert.equal(currentField(page).name, 'HOUSEHOLD_ID');
    page = await engine.setFieldValueAndAdvance(String(householdId));

    for (const answers of people) page = await enterPerson(engine, page, answers);

    assert.equal(fieldPosition(page), `FIRST_NAME[${people.length + 1}]`);
    assert.equal(await engine.endGroup(), null, 'ending the roster ends the case');
    await engine.onStop();
}

export const findNode = (node, name) =>
    node.name === name ? node : (node.children ?? []).map(child => findNode(child, name)).find(Boolean) ?? null;


// ---------------------------------------------------------------------------------------------------
// a page
// ---------------------------------------------------------------------------------------------------

// A page as the engine sees one: a web view that it knows by an ID, running the engine's own
// action-invoker.js. The script takes this for the Android web view, which also hands messages to a
// native object, so the tests exercise the same script and the same messages as a page in a browser.
export class Page {
    // accessToken is what the page gives to the Action Invoker. A page that the engine shows has a token
    // that the engine knows (registered: true); the engine asks the user about any other page.
    constructor(Module, { accessToken = 'test-page-token', registered = true, url = 'https://localhost/tests/page.html' } = {}) {
        this.Module = Module;
        this.id = Module.actionInvokerCreateWebView(registered ? accessToken : null);
        this.posted = [];

        const bridge = {
            run: message => Module.actionInvokerProcessMessage(this.id, message, false),
            runAsync: message => {
                Module.actionInvokerProcessMessageAsync(this.id, message, false).then(
                    answer => { if (answer) this.context.respond(answer.requestId, answer.response); },
                    error => this.posted.push({ error }));
            },
        };

        this.context = vm.createContext({ AndroidActionInvoker: bridge, window: { location: { href: url } }, console });

        const script = Module.FS.readFile('/Assets/html/action-invoker.js', { encoding: 'utf8' });
        vm.runInContext(script, this.context, { filename: 'action-invoker.js' });
        vm.runInContext(
            'globalThis.respond = (requestId, response) => CSProActionInvoker.$Impl.processAsyncResponse(requestId, response);' +
            'globalThis.create = accessToken => new CSProActionInvoker(accessToken);',
            this.context);

        // the object that a page's script uses: CS.Hash.createHash(...), CS.UI.alertAsync(...)
        this.CS = this.context.create(accessToken ?? undefined);
    }

    release() {
        this.Module.actionInvokerReleaseWebView(this.id);
    }
}
