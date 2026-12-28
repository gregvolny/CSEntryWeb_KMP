// The Action Invoker: every action that a page can call is known to the engine and ends, the ones that the
// web version does not have say so, and the ones that it has work, from a page and from the page that
// hosts the engine.
//
// The engine is built from one of two sources (wasm-engine/engine-source.json). The actions that only one
// of them has are tested when the engine has them: Module.getEngineFeatures() and the page's own script
// say which those are.

import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { createHost, cswebServer, loadEngine, messageServices, openSimpleCapi, Page, plain, rejection, SimpleCapi } from './support/engine.mjs';

const Md5OfAbc = '900150983cd24fb0d6963f7d28e17f72';
const Sha256OfAbc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

// The actions that the engine does not have when it runs in a browser. This is a decision of the engine
// source (the functions exist and report it), not of this port.
const notOnThisPlatform = [
    ...['call', 'eval', 'get', 'interrupt', 'run', 'set', 'source', 'start', 'status', 'stop'].map(name => `R.${name}`),
    ...['begin', 'catalog', 'close', 'commit', 'copyFrom', 'copyTo', 'exec', 'fetch', 'open', 'prepare', 'query', 'rollback'].map(name => `Rdbms.${name}`),
    ...['getInfo', 'load', 'run', 'unload'].map(name => `Wasm.${name}`),
];

// every action of the page's script, as [ 'File.readText', function that calls it asynchronously ]
function listActions(CS) {
    const actions = ['execute', 'registerAccessToken', 'throwException'].map(name => [name, CS[`${name}Async`].bind(CS)]);

    for (const [namespace, functions] of Object.entries(CS)) {
        if (!functions || typeof functions !== 'object') continue;
        for (const name of Object.keys(functions)) {
            if (!name.endsWith('Async')) actions.push([`${namespace}.${name}`, functions[`${name}Async`]]);
        }
    }

    return actions;
}

// whether the page's script has an action, which is to say whether the engine's source has it
const has = (CS, action) => {
    const [namespace, name] = action.split('.');
    return typeof CS[namespace]?.[name] === 'function';
};

const NotInThisSource = 'the source that this engine was built from does not have it';


describe('every action of the Action Invoker', () => {
    let Module, page, outcomes;

    before(async () => {
        ({ Module } = await openSimpleCapi(createHost(messageServices())));
        page = new Page(Module);

        // each action is called without arguments: most refuse, which is an answer
        outcomes = new Map();

        for (const [name, call] of listActions(page.CS)) {
            const outcome = await Promise.race([
                call({}).then(value => ({ value }), error => ({ error })),
                new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 5000)),
            ]);
            outcomes.set(name, outcome);
        }
    });

    test('is in the page\'s script: more than two hundred from the full source, more than eighty from the public one', () => {
        const least = Module.getEngineFeatures().geolocation ? 200 : 80;
        assert.ok(outcomes.size >= least, `${outcomes.size} actions`);
    });

    test('is known to the engine', () => {
        const unknown = [...outcomes].filter(([, outcome]) => /^The action name .* is invalid/.test(outcome.error?.message ?? '')).map(([name]) => name);
        assert.deepEqual(unknown, []);
    });

    test('answers or refuses, and none waits forever', () => {
        assert.deepEqual([...outcomes].filter(([, outcome]) => outcome.timeout).map(([name]) => name), []);
    });

    test('refuses with an error of the Action Invoker', () => {
        const others = [...outcomes].filter(([, outcome]) => outcome.error && outcome.error.name !== 'ActionInvokerError')
                                    .map(([name, outcome]) => `${name}: ${outcome.error.name}`);
        assert.deepEqual(others, []);
    });

    test('that the engine does not have in a browser says so', () => {
        const refused = [...outcomes]
            .filter(([, outcome]) => /is not supported on this platform|cannot be run in this version of CSPro/.test(outcome.error?.message ?? ''))
            .map(([name]) => name)
            .sort();
        assert.deepEqual(refused, notOnThisPlatform.filter(name => outcomes.has(name)).sort());

        if (outcomes.has('Wasm.isAvailable')) assert.equal(outcomes.get('Wasm.isAvailable').value, false);
        if (outcomes.has('WifiP2p.getState')) assert.deepEqual(plain(outcomes.get('WifiP2p.getState').value), { ok: true, supported: false });
    });

    test('leaves the engine working', () => {
        assert.equal(page.CS.Hash.createMd5({ text: 'abc' }), Md5OfAbc);
    });
});


describe('actions', () => {
    let Module, engine, host, page, CS, features;
    const clipboard = { text: '' };
    const requests = [];
    const serial = { opened: [], written: [], closed: [] };
    const secrets = new Map();

    // an action run for the page that hosts the engine, which gets text
    const hostAction = (name, args = {}) => engine.processAction(name, JSON.stringify(args));

    before(async () => {
        host = createHost({
            ...messageServices(),
            'clipboard.putText': ({ text }) => { clipboard.text = text; return true; },
            'clipboard.getText': () => clipboard.text,
            'gps.open': () => true,
            'gps.close': () => true,
            'gps.read': async () => ({ latitude: 18.5392, longitude: -72.3364, altitude: 98, accuracy: 4.5, satellites: 9 }),
            'gps.readLast': () => ({ latitude: 18.6, longitude: -72.4 }),
            'device.isNetworkConnected': () => true,
            'system.createShortcut': () => true,
            'system.selectDocument': () => [{ path: '/csentry/work/chosen.txt', name: 'chosen.txt' }],

            // a serial port: the bytes cross as Base64 text
            'serial.listPorts': () => [{ port: 'web-1', description: 'USB serial' }],
            'serial.open': args => { serial.opened.push(args); return 7; },
            'serial.write': args => { serial.written.push(args); },
            'serial.read': () => Buffer.from('pong').toString('base64'),
            'serial.close': args => { serial.closed.push(args); return true; },

            // a place for secrets that says how well it keeps them
            'secureStore.getBackend': () => 'software',
            'secureStore.store': ({ alias, value }) => { secrets.set(alias, value); return true; },
            'secureStore.retrieve': ({ alias }) => secrets.get(alias) ?? null,
            'secureStore.delete': ({ alias }) => secrets.delete(alias),

            // a server: the engine gives the request, the host answers as fetch would
            'http.request': async request => {
                requests.push({ method: request.method, url: request.url, headers: request.headers, body: request.body && new TextDecoder().decode(request.body) });

                if (request.url.endsWith('/missing')) return { status: 404, headers: ['Content-Type: text/plain'], body: 'Not here' };

                return {
                    status: 200,
                    headers: ['Content-Type: application/json', 'X-Test: yes'],
                    body: JSON.stringify({ greeting: 'bonjour', method: request.method }),
                };
            },
        });

        ({ Module, engine } = await openSimpleCapi(host));
        features = Module.getEngineFeatures();
        assert.equal(await engine.start(), true);
        await engine.setFieldValueAndAdvance('17');

        page = new Page(Module);
        CS = page.CS;
        CS.Path.createDirectory({ path: '/csentry/work' });
    });

    describe('for files', () => {
        test('write, read, copy and list', () => {
            CS.File.writeText({ path: '/csentry/work/a.txt', text: 'première ligne\nsecond line' });
            assert.equal(CS.File.readText({ path: '/csentry/work/a.txt' }), 'première ligne\nsecond line');
            assert.deepEqual(plain(CS.File.readLines({ path: '/csentry/work/a.txt' })), ['première ligne', 'second line']);

            assert.equal(CS.File.copy({ source: '/csentry/work/a.txt', destination: '/csentry/work/b.txt' }), '/csentry/work/b.txt');
            assert.deepEqual([...Module.FS.readFile('/csentry/work/b.txt')], [...Module.FS.readFile('/csentry/work/a.txt')]);

            CS.File.writeLines({ path: '/csentry/work/lines.txt', lines: ['one', 'two'] });
            assert.equal(CS.File.readText({ path: '/csentry/work/lines.txt' }), 'one\ntwo\n');

            assert.deepEqual(plain(CS.Path.getDirectoryListing({ path: '/csentry/work' })), {
                path: '/csentry/work',
                parent: '/csentry',
                paths: ['/csentry/work/a.txt', '/csentry/work/b.txt', '/csentry/work/lines.txt'],
            });

            const detailed = plain(CS.Path.getDirectoryListing({ path: '/csentry/work', detailed: true, filter: 'a.*' }));
            assert.deepEqual(detailed.paths.map(entry => [entry.name, entry.type, entry.size, entry.contentType]), [['a.txt', 'file', 27, 'text/plain']]);

            assert.equal(plain(CS.Path.getPathInfo({ path: '/csentry/work/a.txt' })).type, 'file');
            assert.equal(plain(CS.Path.getPathInfo({ path: '/csentry/work/none.txt' })).exists, false);
        });

        test('read and write bytes, as Base64, as hexadecimal digits and as a data URL', () => {
            CS.File.writeBytes({ path: '/csentry/work/bytes.bin', bytes: 'AAEC/w==', bytesFormat: 'Base64' });
            assert.deepEqual([...Module.FS.readFile('/csentry/work/bytes.bin')], [0, 1, 2, 255]);

            assert.equal(CS.File.readBytes({ path: '/csentry/work/bytes.bin', bytesFormat: 'Base64' }), 'AAEC/w==');
            assert.equal(CS.File.readBytes({ path: '/csentry/work/bytes.bin', bytesFormat: 'hex' }), '000102ff');
            assert.equal(CS.File.readBytes({ path: '/csentry/work/bytes.bin' }), 'data:application/octet-stream;base64,AAEC/w==');

            CS.File.writeBytes({ path: '/csentry/work/hex.bin', bytes: '000102ff', bytesFormat: 'hex' });
            assert.deepEqual([...Module.FS.readFile('/csentry/work/hex.bin')], [0, 1, 2, 255]);
        });

        test('hash text and files', () => {
            assert.equal(CS.Hash.createMd5({ text: 'abc' }), Md5OfAbc);
            assert.equal(CS.Hash.createHash({ text: 'abc', type: 'SHA-256' }), Sha256OfAbc);

            // without a type the hash is one for passwords, which takes its time on purpose
            const passwordHash = CS.Hash.createHash({ text: 'abc' });
            assert.match(passwordHash, /^[0-9a-f]{64}$/);
            assert.notEqual(passwordHash, Sha256OfAbc);

            CS.File.writeText({ path: '/csentry/work/abc.txt', text: 'abc' });
            assert.equal(CS.Hash.createMd5({ path: '/csentry/work/abc.txt' }), Md5OfAbc);
        });

        test('are served to pages as URLs, as is text and the result of an action', () => {
            const textUrl = CS.Localhost.mapText({ text: '<p>from the application</p>', contentType: 'text/html' });
            assert.match(textUrl, /^http:\/\/localhost\/wlfs\//);
            assert.equal(Module.getVirtualFileContent(textUrl), '<p>from the application</p>');
            assert.match(Module.getVirtualFile(textUrl).contentType, /^text\/html/);

            CS.File.writeText({ path: '/csentry/work/served.txt', text: 'served' });
            const fileUrl = CS.Localhost.mapFile({ path: '/csentry/work/served.txt' });
            assert.match(fileUrl, /\/wlfs\/.*\/csentry\/work\/served\.txt$/);
            assert.equal(Module.getVirtualFileContent(fileUrl), 'served');

            const actionUrl = CS.Localhost.mapActionResult({ action: 'Hash.createMd5', arguments: { text: 'abc' } });
            assert.equal(Module.getVirtualFileContent(actionUrl), Md5OfAbc);
        });

        test('move, date and delete a file, remove a folder and hash a file in blocks', t => {
            if (!has(CS, 'File.move')) return t.skip(NotInThisSource);

            CS.Path.createDirectory({ path: '/csentry/moves' });
            CS.File.writeText({ path: '/csentry/moves/from.txt', text: '12345678' });

            CS.File.move({ path: '/csentry/moves/from.txt', newPath: '/csentry/moves/to.txt' });
            assert.equal(plain(CS.Path.getPathInfo({ path: '/csentry/moves/from.txt' })).exists, false);
            assert.equal(CS.File.readText({ path: '/csentry/moves/to.txt' }), '12345678');

            CS.File.setModifiedTime({ path: '/csentry/moves/to.txt', modifiedTime: 1700000000000 });
            assert.equal(plain(CS.Path.getPathInfo({ path: '/csentry/moves/to.txt' })).modifiedTime, '2023-11-14T22:13:20Z');

            const blocks = plain(CS.Hash.createBlockHashes({ path: '/csentry/moves/to.txt', blockSize: 4 }));
            assert.equal(blocks.size, 8);
            assert.equal(blocks.hashes.length, 2);

            assert.throws(() => CS.Path.removeDirectory({ path: '/csentry/moves' }), { message: /could not be removed/ });
            CS.File.delete({ path: '/csentry/moves/to.txt' });
            CS.Path.removeDirectory({ path: '/csentry/moves' });
            assert.equal(plain(CS.Path.getPathInfo({ path: '/csentry/moves' })).exists, false);
        });
    });

    describe('for settings and databases, in synchronous calls of a page', () => {
        test('keep a setting', () => {
            CS.Settings.putValue({ key: 'interviewer', value: 'Ada' });
            assert.equal(CS.Settings.getValue({ key: 'interviewer' }), 'Ada');
            assert.equal(CS.Settings.getValue({ key: 'not-set', value: 'default' }), 'default');
            assert.throws(() => CS.Settings.getValue({ key: 'not-set' }), { message: /No setting exists/ });
        });

        test('keep a setting of any type in a table of the application', () => {
            CS.Settings.putValue({ key: 'visits', value: { count: 3, last: 'Tuesday' }, source: 'Survey' });
            assert.deepEqual(plain(CS.Settings.getValue({ key: 'visits', source: 'Survey' })), { count: 3, last: 'Tuesday' });
        });

        test('run SQL on a database', () => {
            const db = CS.Sqlite.open({ path: '/csentry/work/test.db', openFlags: 'readWriteCreate' });
            assert.equal(typeof db, 'number');

            // the statements of one call are all prepared before the first runs, so a table is made in a call of its own
            CS.Sqlite.exec({ db, sql: 'CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT);' });
            CS.Sqlite.exec({ db, sql: "INSERT INTO people (name) VALUES ('Ada'), ('Bea');" });

            assert.deepEqual(plain(CS.Sqlite.exec({ db, sql: 'SELECT id, name FROM people ORDER BY id;' })), [{ id: 1, name: 'Ada' }, { id: 2, name: 'Bea' }]);
            assert.deepEqual(plain(CS.Sqlite.exec({ db, sql: 'SELECT id, name FROM people ORDER BY id;', rowFormat: 'array' })), [[1, 'Ada'], [2, 'Bea']]);
            assert.equal(CS.Sqlite.exec({ db, sql: 'SELECT COUNT(*) FROM people;' }), 2);
            assert.equal(CS.Sqlite.exec({ db, sql: 'SELECT name FROM people WHERE id = @id;', bindings: { '@id': 2 } }), 'Bea');
            assert.equal(CS.Sqlite.exec({ db, sql: 'SELECT name FROM people WHERE id = ?;', bindings: [1] }), 'Ada');

            CS.Sqlite.close({ db });
            assert.throws(() => CS.Sqlite.exec({ db, sql: 'SELECT 1;' }), { name: 'ActionInvokerError' });

            // the database is a file like any other, and opens again
            const again = CS.Sqlite.open({ path: '/csentry/work/test.db' });
            assert.equal(CS.Sqlite.exec({ db: again, sql: 'SELECT COUNT(*) FROM people;' }), 2);
            CS.Sqlite.close({ db: again });
        });

        test('give a database a key, where the engine has encryption', () => {
            const db = CS.Sqlite.open({ path: '/csentry/work/locked.db', openFlags: 'readWriteCreate' });
            CS.Sqlite.exec({ db, sql: 'CREATE TABLE secrets (word TEXT);' });
            CS.Sqlite.exec({ db, sql: "INSERT INTO secrets VALUES ('sesame');" });

            if (!features.encryptedDataFiles) {
                assert.throws(() => CS.Sqlite.rekey({ db, encryptionKey: 'key' }), { message: /encryption is not enabled/ });
                CS.Sqlite.close({ db });
                return;
            }

            CS.Sqlite.rekey({ db, encryptionKey: 'key' });
            CS.Sqlite.close({ db });

            assert.throws(() => CS.Sqlite.open({ path: '/csentry/work/locked.db' }), { message: /not a valid SQLite database/ });

            const unlocked = CS.Sqlite.open({ path: '/csentry/work/locked.db', encryptionKey: 'key' });
            assert.equal(CS.Sqlite.exec({ db: unlocked, sql: 'SELECT word FROM secrets;' }), 'sesame');
            CS.Sqlite.close({ db: unlocked });
        });
    });

    describe('for data', () => {
        test('give the case that is being entered', () => {
            const entered = plain(CS.Data.getCase({}));
            assert.equal(entered.key, '0017');
            assert.equal(entered.SIMPLECAPI_LEVEL.HOUSEHOLD_ID.code, 17);
            assert.equal(entered.SIMPLECAPI_LEVEL.PERSON_REC[0].FIRST_NAME.entryStatus, 'current');
        });

        test('use the data file of the application by the name of its dictionary', () => {
            const dataId = CS.Data.open({ name: 'SIMPLECAPI_DICT' });
            assert.equal(CS.Data.countCases({ dataId }), 0);
            assert.deepEqual(plain(CS.Data.queryKeys({ dataId })), []);
            assert.deepEqual(plain(CS.Data.getSyncStatus({ dataId })), { casesPendingSync: 0 });
            CS.Data.close({ dataId });
        });

        test('write, find, read and delete cases in another data file', () => {
            const dataId = CS.Data.open({ connection: '/csentry/work/other.csdb', openFlags: 'readWriteCreate', dictionary: CS.Dictionary.getDictionary() });

            const household = id => ({ SIMPLECAPI_LEVEL: { HOUSEHOLD_ID: { code: id }, PERSON_REC: [{ FIRST_NAME: { code: 'Ada' } }] } });
            CS.Data.writeCase({ dataId, case: household(5) });
            CS.Data.writeCase({ dataId, case: household(6) });

            assert.equal(CS.Data.countCases({ dataId }), 2);
            assert.deepEqual(plain(CS.Data.queryKeys({ dataId })), ['0005', '0006']);
            assert.equal(CS.Data.contains({ dataId, key: '0005' }), true);
            assert.equal(CS.Data.contains({ dataId, key: '0099' }), false);

            const read = plain(CS.Data.readCase({ dataId, key: '0005' }));
            assert.equal(read.key, '0005');
            assert.match(read.uuid, /^[0-9a-f-]{36}$/);
            assert.equal(read.SIMPLECAPI_LEVEL.PERSON_REC[0].FIRST_NAME.code, 'Ada');

            assert.deepEqual(plain(CS.Data.queryCases({ dataId })).map(entry => entry.key), ['0005', '0006']);

            CS.Data.deleteCase({ dataId, key: '0005' });
            assert.equal(CS.Data.countCases({ dataId }), 1);
            assert.throws(() => CS.Data.readCase({ dataId, key: '0005' }), { name: 'ActionInvokerError' });

            CS.Data.close({ dataId });
            assert.ok(Module.FS.stat('/csentry/work/other.csdb').size > 0);
        });
    });

    describe('for the application that is open', () => {
        test('describe its dictionary and forms', () => {
            assert.equal(CS.Dictionary.getDictionary().name, 'SIMPLECAPI_DICT');
            assert.equal(CS.Application.getFormFile().name, 'SIMPLECAPI_FF');
            assert.deepEqual(Object.keys(CS.Application.getQuestionnaireContent()), ['dictionary', 'forms', 'questionText', 'case']);
            assert.deepEqual(plain(CS.Application.getQuestionText().languages), [{ name: 'EN', label: 'English' }]);
        });

        test('describe a symbol of logic and give its value', () => {
            const item = plain(CS.Logic.getSymbolMetadata({ name: 'HOUSEHOLD_ID' }));
            assert.equal(item.type, 'Variable');
            assert.equal(item.item.contentType, 'numeric');

            // the value of a dictionary is the case; an item has none of its own
            const dictionary = plain(CS.Logic.getSymbolValue({ name: 'SIMPLECAPI_DICT' }));
            assert.equal(dictionary.case.key, '0017');
            assert.equal(dictionary.case.SIMPLECAPI_LEVEL.HOUSEHOLD_ID.code, 17);
            assert.equal(dictionary.dataSource.connection.path, SimpleCapi.data);
            assert.equal(CS.Logic.getSymbolValue({ name: 'HOUSEHOLD_ID' }), null);

            assert.throws(() => CS.Logic.getSymbol({ name: 'NOT_A_SYMBOL' }), { name: 'ActionInvokerError' });
            assert.throws(() => CS.Localhost.mapSymbol({ name: 'SIMPLECAPI_DICT' }), { message: /not a binary symbol/ });
        });

        test('format the application\'s and the engine\'s messages', () => {
            assert.equal(CS.Message.formatText({ text: '%d people in %s', arguments: [3, 'the household'] }), '3 people in the household');
            assert.equal(CS.Message.getText({ number: 89221, type: 'system' }), 'Partial Save');
        });

        test('write a dictionary that is ready to use', t => {
            if (!has(CS, 'Dictionary.finalize')) return t.skip(NotInThisSource);

            const result = plain(CS.Dictionary.finalize({ path: '/csentry/work/New.dcf', dictionary: CS.Dictionary.getDictionary() }));
            assert.equal(result.name, 'SIMPLECAPI_DICT');
            assert.equal(JSON.parse(Module.FS.readFile('/csentry/work/New.dcf', { encoding: 'utf8' }).replace(/^\uFEFF/, '')).name, 'SIMPLECAPI_DICT');
        });
    });

    describe('that need the page', () => {
        test('use the clipboard of the host', () => {
            CS.Clipboard.putText({ text: 'copied' });
            assert.equal(clipboard.text, 'copied');
            assert.equal(CS.Clipboard.getText(), 'copied');
        });

        test('know the size of the display and the pages that are open', () => {
            const dimensions = plain(CS.UI.getMaxDisplayDimensions());
            assert.ok(dimensions.width > 0 && dimensions.height > 0);

            const webViews = plain(CS.UI.enumerateWebViews());
            assert.equal(webViews.webViewId, page.id);
            assert.ok(webViews.webViews.some(webView => webView.webViewId === page.id));
        });

        test('ask a server through the host, for text, JSON, bytes or a file', async () => {
            requests.length = 0;
            assert.deepEqual(plain(await CS.Network.fetchJsonAsync({ url: 'https://example.org/api/greeting' })), { greeting: 'bonjour', method: 'GET' });
            assert.equal(requests.length, 1);
            assert.equal(requests[0].url, 'https://example.org/api/greeting');

            // a body that is text is said to be text: without a format the engine takes it for encoded bytes
            const text = await CS.Network.fetchTextAsync({ url: 'https://example.org/api/greeting', method: 'POST', body: 'hello', bodyFormat: 'text' });
            assert.equal(JSON.parse(text).method, 'POST');
            assert.equal(requests[1].body, 'hello');
            assert.ok(requests[1].headers.some(header => /^content-type:\s*text\/plain/i.test(header)));

            await CS.Network.fetchTextAsync({ url: 'https://example.org/api/greeting', method: 'POST', body: { count: 3 } });
            assert.equal(requests[2].body, '{"count":3}');
            assert.ok(requests[2].headers.some(header => /^content-type:\s*application\/json/i.test(header)));

            const bytes = await CS.Network.fetchBytesAsync({ url: 'https://example.org/api/greeting', responseBodyFormat: 'hex' });
            assert.equal(Buffer.from(bytes, 'hex').toString('utf8'), '{"greeting":"bonjour","method":"GET"}');

            assert.equal(await CS.Network.fetchFileAsync({ url: 'https://example.org/api/greeting', path: '/csentry/work/fetched.json' }), '/csentry/work/fetched.json');
            assert.equal(Module.FS.readFile('/csentry/work/fetched.json', { encoding: 'utf8' }), '{"greeting":"bonjour","method":"GET"}');
        });

        test('read the answer of a server in two steps: the status and headers, then the body', async () => {
            const response = plain(await CS.Network.fetchAsync({ url: 'https://example.org/api/greeting' }));
            assert.equal(response.status, 200);
            assert.equal(response.ok, true);
            assert.deepEqual(response.headers, { 'Content-Type': 'application/json', 'X-Test': 'yes' });
            assert.equal(await CS.Network.fetchBodyAsync({ fetchId: response.fetchId, bodyFormat: 'text' }), '{"greeting":"bonjour","method":"GET"}');

            // a request that the server refused has no body to read later: what the server said is the error
            const missing = plain(await CS.Network.fetchAsync({ url: 'https://example.org/missing' }));
            assert.deepEqual([missing.status, missing.ok, missing.error, missing.fetchId], [404, false, 'Not here', undefined]);
        });

        test('cannot ask a server in a call that does not wait, and say so', () => {
            assert.throws(() => CS.Network.fetchText({ url: 'https://example.org/api/greeting' }), { name: 'ActionInvokerError', message: /asynchronous form/ });
        });

        test('give a file to share, make a shortcut and let the user choose a document', async () => {
            assert.equal(CS.System.getSharableUri({ path: SimpleCapi.pff }), SimpleCapi.pff);

            await CS.System.createShortcutAsync({ target: SimpleCapi.pff, label: 'Simple CAPI' });
            const shortcut = host.callsOf('system.createShortcut').at(-1);
            assert.equal(shortcut.targetPath, SimpleCapi.pff);
            assert.equal(shortcut.label, 'Simple CAPI');
            assert.ok(shortcut.id);

            assert.deepEqual(plain(await CS.System.selectDocumentAsync({ contentType: 'text/plain' })), { path: '/csentry/work/chosen.txt', name: 'chosen.txt' });
            assert.deepEqual(host.callsOf('system.selectDocument').at(-1), { mimeTypes: ['text/plain'], multiple: false });
        });

        test('read a position, asking the host for as long as the page said', async t => {
            if (!features.geolocation) return t.skip(NotInThisSource);

            host.calls.length = 0;
            const position = plain(await CS.Geolocation.getCurrentPositionAsync({ timeout: 2500, desiredAccuracy: 10 }));
            assert.deepEqual(position.coords, { latitude: 18.5392, longitude: -72.3364, altitude: 98, accuracy: 4.5, satellites: 9 });
            assert.ok(position.timestamp > 0);

            // the wait is in milliseconds, as it is when logic reads a position
            assert.deepEqual(host.callsOf('gps.read'), [{ waitTime: 2500, accuracy: 10 }]);

            assert.deepEqual(plain(await CS.Geolocation.getLastPositionAsync({})).coords, { latitude: 18.6, longitude: -72.4 });
        });

        test('watch the position, which arrives as messages on a channel', async t => {
            if (!features.geolocationWatch) return t.skip(NotInThisSource);

            host.calls.length = 0;
            const watchId = await CS.Geolocation.watchPositionAsync({ interval: 1000, timeout: 500, channel: 'places', reportUnchanged: true });
            assert.deepEqual(plain(CS.Geolocation.listWatches({})).map(watch => [watch.watchId, watch.interval, watch.channel]), [[watchId, 1000, 'places']]);

            const message = plain(await CS.MessageBus.waitAsync({ channel: 'places', timeout: 3000 }));
            assert.equal(message.source, 'geolocation');
            assert.equal(message.data.coords.latitude, 18.5392);
            assert.deepEqual(host.callsOf('gps.read')[0], { waitTime: 500, accuracy: 0 });

            CS.Geolocation.clearWatch({ watchId });
            assert.deepEqual(plain(CS.Geolocation.listWatches({})), []);
        });

        test('pass messages between pages', async t => {
            if (!has(CS, 'MessageBus.post')) return t.skip(NotInThisSource);

            const other = new Page(Module);

            other.CS.MessageBus.post({ channel: 'news', data: { headline: 'first' } });
            const [message] = plain(CS.MessageBus.poll({ channel: 'news' }));
            assert.equal(message.channel, 'news');
            assert.equal(message.source, 'webview');
            assert.deepEqual(message.data, { headline: 'first' });
            assert.deepEqual(plain(CS.MessageBus.poll({ channel: 'news' })), []);

            // a page that waits gets the message as soon as another page posts it
            const started = Date.now();
            const waiting = CS.MessageBus.waitAsync({ channel: 'news', timeout: 5000 });
            setTimeout(() => other.CS.MessageBus.postAsync({ channel: 'news', data: 'late' }), 50);
            assert.equal(plain(await waiting).data, 'late');
            assert.ok(Date.now() - started < 3000, 'the wait ended when the message was posted');

            // and nothing when the time runs out
            assert.equal(await CS.MessageBus.waitAsync({ channel: 'news', timeout: 100 }), undefined);

            other.release();
        });

        test('use a serial port of the host', async t => {
            if (!features.serialPorts) return t.skip(NotInThisSource);

            assert.deepEqual(plain(await CS.Serial.listPortsAsync({})), [{ port: 'web-1', description: 'USB serial' }]);

            const serialId = await CS.Serial.openAsync({ port: 'web-1', baudRate: 9600 });
            assert.deepEqual(serial.opened, [{ port: 'web-1', transport: 'serial', baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1, timeout: 1000 }]);

            assert.equal(await CS.Serial.writeAsync({ serialId, text: 'ping' }), 4);
            assert.deepEqual(serial.written, [{ handle: 7, data: Buffer.from('ping').toString('base64') }]);

            assert.equal(await CS.Serial.readAsync({ serialId, timeout: 100 }), 'pong');

            await CS.Serial.closeAsync({ serialId });
            assert.deepEqual(serial.closed, [{ handle: 7 }]);
        });

        test('cannot open a socket, which a web page does not have, and say so', async t => {
            if (!has(CS, 'Socket.open')) return t.skip(NotInThisSource);

            for (const args of [{ host: '127.0.0.1', port: 9 }, { port: 5555 }, { port: 5556, protocol: 'udp' }]) {
                const error = await rejection(CS.Socket.openAsync(args));
                assert.equal(error.name, 'ActionInvokerError');
                assert.match(error.message, /sockets are not available in a web browser/);
            }

            assert.throws(() => CS.Socket.open({ port: 5557 }), { message: /sockets are not available in a web browser/ });
            assert.deepEqual(plain(CS.Socket.getLocalAddresses({})), []);
        });

        test('keep secrets for the application, but not for a page', async t => {
            if (!features.secureStore) return t.skip(NotInThisSource);

            // a page is HTML that could have come from anywhere
            assert.throws(() => CS.SecureStore.put({ alias: 'pin', value: '1234' }), { message: /cannot be used by an external caller/ });

            assert.deepEqual(JSON.parse(await hostAction('SecureStore.getInfo')), { backend: 'software', hardwareBacked: false, available: true });

            assert.equal(await hostAction('SecureStore.put', { alias: 'pin', value: '1234' }), 'true');
            assert.deepEqual([...secrets.values()], ['1234']);
            assert.match([...secrets.keys()][0], /^cspro\.app\.[0-9a-f]+\.pin$/, 'the secret is kept under a name of the application');

            assert.equal(await hostAction('SecureStore.contains', { alias: 'pin' }), 'true');
            assert.equal(await hostAction('SecureStore.get', { alias: 'pin' }), '1234');

            assert.equal(await hostAction('SecureStore.remove', { alias: 'pin' }), 'true');
            assert.equal(await hostAction('SecureStore.contains', { alias: 'pin' }), 'false');
            assert.equal(secrets.size, 0);

            assert.match(await hostAction('SecureStore.getRandomBytes', { length: 8, format: 'hex' }), /^[0-9a-f]{16}$/);
        });
    });

    describe('from the page that hosts the engine', () => {
        test('run one at a time, and give text, an object or an error', async () => {
            assert.equal(await hostAction('Hash.createMd5', { text: 'abc' }), Md5OfAbc);
            assert.equal(JSON.parse(await engine.processAction('Dictionary.getDictionary', '')).name, 'SIMPLECAPI_DICT');
            assert.deepEqual(JSON.parse(await engine.processAction('Nope.nope', '')), { error: "The action name 'Nope.nope' is invalid" });
        });

        test('run a list of actions', async () => {
            const results = JSON.parse(await Module.runActions(JSON.stringify([
                { action: 'Hash.createMd5', text: 'abc' },
                { action: 'Nope.nope' },
                { action: 'Message.formatText', text: 'after the error' },
            ]), false));

            assert.deepEqual(results, [
                { type: 'string', value: Md5OfAbc },
                { type: 'exception', value: { name: 'ActionInvokerError', message: "The action name 'Nope.nope' is invalid" } },
                { type: 'string', value: 'after the error' },
            ]);
        });

        test('stop a list of actions at the first error when asked to', async () => {
            const results = JSON.parse(await Module.runActions(JSON.stringify([
                { action: 'Nope.nope' },
                { action: 'Hash.createMd5', text: 'abc' },
            ]), true));

            assert.equal(results.length, 1);
            assert.equal(results[0].type, 'exception');
        });
    });
});


describe('actions for a CSWeb server', () => {
    const Api = 'https://csweb.example.org/api';
    let CS, host;
    const server = cswebServer();

    before(async () => {
        host = createHost({
            ...messageServices(),
            'ui.showProgressDialog': () => true,
            'ui.updateProgressDialog': () => true,
            'ui.hideProgressDialog': () => true,
            'ui.showLoginDialog': () => ({ username: 'ada', password: 'engine' }),
            'credentials.retrieve': () => '',
            'credentials.store': () => true,
            'http.request': server.serve,
        });

        const { Module, engine } = await openSimpleCapi(host);
        assert.equal(await engine.start(), true);
        CS = new Page(Module).CS;
    });

    test('connect, say what they are connected to, and disconnect', async () => {
        const syncId = await CS.Sync.connectAsync({ connection: Api });
        assert.equal(typeof syncId, 'number');
        assert.deepEqual(host.callsOf('ui.showLoginDialog'), [{ server: `${Api}/`, showInvalidError: false }]);
        assert.deepEqual(server.requests.map(request => `${request.method} ${request.pathname}`), ['POST /api/token', 'GET /api/server']);

        const info = plain(await CS.Sync.getConnectionInfoAsync({ syncId }));
        assert.equal(info.syncId, syncId);
        assert.equal(info.deviceId, 'server-device');

        await CS.Sync.disconnectAsync({ syncId });
        assert.equal((await rejection(CS.Sync.getConnectionInfoAsync({ syncId }))).name, 'ActionInvokerError');
    });
});


describe('actions without an application', () => {
    test('work for what does not need one, and say what does', async () => {
        const { Module, engine } = await loadEngine(createHost(messageServices()));
        const page = new Page(Module);

        assert.equal(page.CS.Hash.createMd5({ text: 'abc' }), Md5OfAbc);
        assert.deepEqual(plain(page.CS.Path.getSpecialPaths()), { CSPro: '/csentry', downloads: '/csentry/downloads', html: '/Assets/html', temp: '/tmp' });
        assert.throws(() => page.CS.Dictionary.getDictionary(), { message: /No applicable application component exists/ });
        assert.match(JSON.parse(await engine.evalLogic('AddNumbers(1, 1);')).error, /logic interpreter is not available/);
    });

    test('give the folder of the application once one is open', async () => {
        const { Module } = await openSimpleCapi();
        const special = plain(new Page(Module).CS.Path.getSpecialPaths());
        assert.equal(special.application, '/Assets/examples');
    });
});
