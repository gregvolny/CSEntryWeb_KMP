// The engine as a JavaScript module: what it offers, how its functions are called and how they fail,
// and the functions that work without an application.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { checkAndroidInterface } from '../scripts/check-android-interface.mjs';
import { callsFor, describeCalls } from '../scripts/write-engine-calls.mjs';
import { readHostMethods } from '../scripts/write-host-methods.mjs';
import { createHost, cswebServer, distDirectory, loadEngine, messageServices, rejection, SimpleCapi, zip } from './support/engine.mjs';

const record = name => JSON.parse(readFileSync(new URL(`../api/${name}`, import.meta.url), 'utf8'));
const recordedCalls = record('engine-calls.json');

// A tile package (TPK) with tiles for the first of its two levels of detail.
function tilePackage(extent) {
    return zip({
        'v101/Layers/conf.xml': `<?xml version="1.0" encoding="utf-8"?>
<CacheInfo>
  <TileCacheInfo>
    <TileCols>256</TileCols><TileRows>256</TileRows>
    <LODInfos>
      <LODInfo><LevelID>0</LevelID><Scale>591657527.591555</Scale></LODInfo>
      <LODInfo><LevelID>1</LevelID><Scale>295828763.795777</Scale></LODInfo>
    </LODInfos>
  </TileCacheInfo>
  <TileImageInfo><CacheTileFormat>PNG8</CacheTileFormat></TileImageInfo>
  <CacheStorageInfo><StorageFormat>esriMapCacheStorageModeCompactV2</StorageFormat><PacketSize>128</PacketSize></CacheStorageInfo>
</CacheInfo>`,
        'v101/Layers/_alllayers/L00/R0000C0000.bundle': Buffer.alloc(64),
        'servicedescriptions/mapserver/mapserver.json': JSON.stringify({ resourceInfo: { geoInitialExtent: extent, geoFullExtent: extent } }),
    });
}

describe('the engine module', () => {
    let Module, engine, host, expectedCalls;
    const messages = [];

    before(async () => {
        ({ Module, engine, host } = await loadEngine(createHost(messageServices(messages))));

        // the record is of an engine whose source has every feature; this one may have been built without some
        expectedCalls = callsFor(recordedCalls, Module.getEngineFeatures());
    });

    test('says what the source that it was built from can do', () => {
        const features = Module.getEngineFeatures();
        assert.deepEqual(Object.keys(features).sort(), ['encryptedDataFiles', 'geolocation', 'geolocationWatch', 'independentLevels',
                                                        'multicastLock', 'secureStore', 'serialPorts', 'wifiDirect']);
        for (const [name, value] of Object.entries(features)) assert.equal(typeof value, 'boolean', name);
    });

    test('offers exactly the functions recorded in api/engine-calls.json', () => {
        assert.deepEqual(describeCalls(Module.engineCalls), expectedCalls);
    });

    test('has every recorded function, on the module or on its class', () => {
        for (const [owner, kinds] of Object.entries(expectedCalls)) {
            const target = owner === 'module' ? Module : Module[owner].prototype;
            for (const name of Object.values(kinds).flat()) {
                assert.equal(typeof target[name], 'function', `${owner}.${name}`);
            }
        }
    });

    test('has a place for every function that CSEntry for Android calls in the engine', () => {
        assert.deepEqual(checkAndroidInterface(), []);
    });

    test('asks of its host exactly the services recorded in api/host-methods.json', () => {
        assert.deepEqual(readHostMethods(), record('host-methods.json'));
    });

    test('gives the page the file system and the memory helpers that it uses', () => {
        for (const name of ['FS', 'HEAPU8', 'UTF8ToString', 'stringToUTF8', 'lengthBytesUTF8', '_malloc', '_free']) {
            assert.ok(Module[name], name);
        }
        for (const name of ['stat', 'readFile', 'writeFile', 'mkdir', 'readdir', 'symlink', 'unlink', 'isDir']) {
            assert.equal(typeof Module.FS[name], 'function', `FS.${name}`);
        }
    });

    test('packages the messages, the HTML dialogs and the example application', () => {
        for (const path of ['/Assets/system.mgf', '/Assets/html/action-invoker.js', '/Assets/html/dialogs/errmsg.html',
                            SimpleCapi.pff, SimpleCapi.pen]) {
            assert.ok(Module.FS.stat(path).size > 0, path);
        }
    });

    // The engine has to be the same wherever it is built, and must not tell where that was. Two things
    // would carry the folder of the build: the name that Emscripten gives the data file in the script, and
    // the names of source files that CSPro's synchronization code writes to its log. CMakeLists.txt says
    // how the build keeps the folder out of both.
    test('holds no path of the computer that built it', () => {
        const script = readFileSync(join(distDirectory, 'csentryKMP.js'), 'latin1');
        assert.deepEqual([...new Set(script.match(/datafile_[^'"`]*/g))], ['datafile_csentryKMP.data']);

        const binary = readFileSync(join(distDirectory, 'csentryKMP.wasm'), 'latin1');

        // a source file is named from the top of CSPro's tree...
        assert.ok(binary.includes('\0cspro/zSyncO/SyncRunner.cpp\0'), 'the engine names SyncRunner.cpp from the top of its tree');

        // ...so nothing comes before "cspro" in the name of any of them
        const withFolder = binary.match(/[\\/]cspro[\\/]\w+[\\/][\w.]+\.(?:cpp|h)\b/g) ?? [];
        assert.deepEqual(withFolder, []);
    });

    test('creates the folders that it keeps applications, settings and downloads in', () => {
        for (const path of ['/tmp', '/csentry', '/csentry/.settings', '/csentry/downloads']) {
            assert.ok(Module.FS.isDir(Module.FS.stat(path).mode), path);
        }
    });

    describe('how functions are called', () => {
        test('an immediate function returns its value', () => {
            assert.equal(engine.isApplicationOpen(), false);
        });

        test('a function that can run logic returns a Promise', async () => {
            const result = engine.endApplication();
            assert.ok(result instanceof Promise);
            assert.equal(await result, undefined);
        });

        test('an immediate function throws a CSProEngineError', () => {
            assert.throws(() => engine.getSequentialCaseIds(), { name: 'CSProEngineError', message: 'No application is open.' });
        });

        test('a function that returns a Promise rejects with a CSProEngineError', async () => {
            const error = await rejection(engine.start());
            assert.ok(error instanceof Error);
            assert.equal(error.name, 'CSProEngineError');
            assert.equal(error.message, 'No application is open.');
        });

        test('the engine works after an error', () => {
            assert.throws(() => Module.setEnvironment('{oops'), { name: 'CSProEngineError' });
            assert.throws(() => Module.setEnvironment('[1]'), { message: 'The environment has to be an object.' });
            assert.equal(engine.isApplicationOpen(), false);
        });

        test('calls that return Promises run one at a time, in the order in which they were made', async () => {
            const order = [];
            const calls = [
                engine.processAction('Hash.createMd5', JSON.stringify({ text: 'a' })).then(() => order.push(1)),
                engine.processAction('Hash.createMd5', JSON.stringify({ text: 'b' })).then(() => order.push(2)),
                rejection(engine.start()).then(() => order.push(3)),
                engine.processAction('Hash.createMd5', JSON.stringify({ text: 'c' })).then(() => order.push(4)),
            ];
            await Promise.all(calls);
            assert.deepEqual(order, [1, 2, 3, 4]);
        });
    });

    describe('without an application', () => {
        test('reports that nothing is open', () => {
            assert.equal(engine.isApplicationOpen(), false);
            assert.equal(engine.getCurrentPage(), null);
            assert.equal(engine.getCaseTree(), null);
            assert.equal(engine.getStopCode(), -1);
            assert.equal(Module.useHtmlDialogs(), false);
        });

        test('gives its version and build date', () => {
            assert.match(Module.getInformationForAbout(true), /^8\.1\.\d+ /);
            assert.match(Module.getInformationForAbout(false), /^[A-Z][a-z]+ \d{1,2}, \d{4}/);
        });

        test('reads system settings with a default', () => {
            assert.equal(Module.getSystemSettingString('CSEntry.Setting.NotThere', 'fallback'), 'fallback');
            assert.equal(Module.getSystemSettingBoolean('CSEntry.Setting.NotThere', true), true);
            assert.equal(Module.getSystemSettingBoolean('CSEntry.Setting.NotThere', false), false);
        });

        test('gives the text of a system message, or the text passed when there is none', () => {
            assert.equal(Module.getRuntimeString(89221, 'fallback'), 'Partial Save');
            assert.equal(Module.getRuntimeString(987654, 'fallback'), 'fallback');
        });

        test('parses the dimensions that dialogs ask for', () => {
            assert.equal(Module.parseDimensionText('300', false), 300);
            const half = Module.parseDimensionText('50%', true);
            assert.ok(half > 0);
            assert.equal(Module.parseDimensionText('100%', true), half * 2);
        });

        test('turns a file specification into a regular expression', () => {
            const expression = new RegExp(Module.createRegularExpressionFromFileSpec('*.csdb;*.dat'));
            assert.ok(expression.test('Survey.CSDB'));
            assert.ok(expression.test('data.dat'));
            assert.ok(!expression.test('data.txt'));
        });

        test('reads what a package of map tiles holds, and refuses a file that is not one', () => {
            const extent = { ymin: 18, xmin: -74.5, ymax: 20.1, xmax: -71.6 };
            Module.FS.mkdirTree('/csentry/work');
            Module.FS.writeFile('/csentry/work/tiles.tpk', tilePackage(extent));

            assert.deepEqual(JSON.parse(Module.getTpkMetadataAsJson('/csentry/work/tiles.tpk')), {
                tileWidth: 256,
                tileHeight: 256,
                tileMimeTypes: ['image/png'],
                packetSize: 128,
                v1BundleType: false,
                // the level that has no tiles is left out
                zoomLevelBundlePathMap: { 0: 'v101/Layers/_alllayers/L00' },
                initialExtent: extent,
                fullExtent: extent,
            });

            Module.FS.writeFile('/csentry/work/not-tiles.tpk', 'no tiles here');
            assert.throws(() => Module.getTpkMetadataAsJson('/csentry/work/not-tiles.tpk'), { name: 'CSProEngineError', message: /not a valid ZIP file/ });
            assert.throws(() => Module.getTpkMetadataAsJson('/csentry/work/missing.tpk'), { name: 'CSProEngineError' });
        });

        test('does not open a file that is missing or is not a PFF', async () => {
            messages.length = 0;
            assert.equal(await engine.initApplication('/nowhere/missing.pff'), false);
            assert.equal(engine.isApplicationOpen(), false);
            assert.equal(messages.length, 1, 'the user is told why');
        });

        test('tells the user when a PFF is not a program that it can run', async () => {
            messages.length = 0;
            assert.equal(await Module.runNonEntryApplication(SimpleCapi.pff), undefined);
            assert.match(messages[0], /not a program that can run in a web browser/);
        });
    });

    describe('PFF files', () => {
        test('describes a PFF', () => {
            assert.deepEqual(Module.getPffInfo(SimpleCapi.pff), {
                description: 'Simple CAPI (Sample Questionnaire)',
                isEntryApplication: true,
                canRun: true,
                showInApplicationListing: 0,
                appFilename: SimpleCapi.pen,
                inputFilename: SimpleCapi.data,
                writeFilename: '',
                onExitFilename: '',
                externalFilenames: [],
                userFilenames: [],
            });
        });

        test('gives nothing for a file that does not exist', () => {
            assert.equal(Module.getPffInfo('/nowhere/missing.pff'), null);
        });

        test('writes a copy of a PFF with more properties', () => {
            const path = Module.createPffWithProperties(SimpleCapi.pff, JSON.stringify({ Key: '0017', Lock: 'Modify', OperatorID: 'ADA' }));
            assert.notEqual(path, SimpleCapi.pff);

            const lines = Module.FS.readFile(path, { encoding: 'utf8' }).split(/\r?\n/);
            for (const line of ['Key=0017', 'Lock=Modify', 'OperatorID=ADA']) assert.ok(lines.includes(line), line);

            // the copy still runs the same application
            assert.equal(Module.getPffInfo(path).appFilename, SimpleCapi.pen);
        });

        test('refuses properties that are not an object', () => {
            assert.throws(() => Module.createPffWithProperties(SimpleCapi.pff, '[1]'), { name: 'CSProEngineError' });
        });

        describe('named by a link', () => {
            before(() => {
                Module.FS.mkdir('/csentry/survey');
                Module.FS.writeFile('/csentry/survey/Simple CAPI.pff', Module.FS.readFile(SimpleCapi.pff));
                Module.FS.writeFile('/csentry/survey/Simple CAPI.pen', Module.FS.readFile(SimpleCapi.pen));
            });

            test('is found by its path under the CSEntry folder', () => {
                assert.equal(Module.createPffFromDeepLink('survey/Simple%20CAPI.pff'), '/csentry/survey/Simple CAPI.pff');
            });

            test('is found by its name alone, and takes the properties of the link', () => {
                const path = Module.createPffFromDeepLink('Simple%20CAPI.pff?Key=0042&Lock=Add%2CModify');
                const lines = Module.FS.readFile(path, { encoding: 'utf8' }).split(/\r?\n/);
                assert.ok(lines.includes('Key=0042'));
                assert.ok(lines.includes('Lock=Add,Modify'));
                assert.equal(Module.getPffInfo(path).appFilename, '/csentry/survey/Simple CAPI.pen');
            });

            test('is not found outside the CSEntry folder', () => {
                assert.throws(() => Module.createPffFromDeepLink('../Assets/examples/Simple%20CAPI.pff'), { message: /^No PFF found/ });
                assert.throws(() => Module.createPffFromDeepLink('Nope.pff?Key=1'), { message: 'No PFF found with the filename: Nope.pff' });
                assert.throws(() => Module.createPffFromDeepLink(''), { message: 'You must specify the path to a PFF.' });
            });
        });
    });

    describe('the folders', () => {
        test('are set by the page before it uses the engine', async () => {
            // a separate engine: the folders are read once, when they are first needed
            const { Module: other } = await loadEngine();
            other.setEnvironment(JSON.stringify({
                csentryDirectory: '/work/apps',
                internalStorageDirectory: '/work/settings',
                downloadsDirectory: '/work/downloads',
                tempDirectory: '/work/tmp',
                fileServerBaseUrl: 'https://example.org/app/',
            }));

            for (const path of ['/work/apps', '/work/settings', '/work/downloads', '/work/tmp']) {
                assert.ok(other.FS.isDir(other.FS.stat(path).mode), `${path} is created`);
            }

            const special = JSON.parse(await new other.CSProEngine().processAction('Path.getSpecialPaths', ''));
            assert.equal(special.downloads, '/work/downloads');
            assert.equal(special.temp, '/work/tmp');
        });
    });

    test('asked nothing of the host that the host does not have', () => {
        assert.deepEqual(host.calls.map(call => call.method).filter(method => !(method in messageServices())), []);
    });
});

// Applications are installed from a CSWeb server and updated from it (the "Add Application" screen of
// CSEntry for Android). The server here is a stand-in that answers as CSWeb does (support/engine.mjs).
// These tests run in order.
describe('applications that a server offers', () => {
    let Module, engine, host, downloader;
    const server = cswebServer();
    const credentials = new Map();
    const messages = [];
    const timeZone = process.env.TZ;

    const builtAt = '2026-11-02T08:30:00Z';
    const rebuiltAt = '2026-12-05T10:00:00Z';
    const folder = '/csentry/Simple CAPI';
    const text = path => Module.FS.readFile(path, { encoding: 'utf8' });
    const requestsMade = () => server.requests.splice(0).map(request => `${request.method} ${request.pathname}`);

    before(async () => {
        // The times of a server are times in UTC, whatever the time zone of the browser is. The tests run in
        // a zone that is hours away from UTC, so that a time read in the zone of the computer would show.
        process.env.TZ = 'Asia/Kolkata';
        assert.equal(new Date(2026, 10, 2).getTimezoneOffset(), -330);

        host = createHost({
            ...messageServices(messages),
            'ui.showProgressDialog': () => true,
            'ui.updateProgressDialog': () => true,
            'ui.hideProgressDialog': () => true,
            'ui.showLoginDialog': () => ({ username: server.username, password: server.password }),
            'credentials.retrieve': ({ attribute }) => credentials.get(attribute) ?? '',
            'credentials.store': ({ attribute, value }) => { credentials.set(attribute, value); return true; },
            'http.request': server.serve,
        });

        ({ Module, engine } = await loadEngine(host));

        // the server offers the example application
        server.packages.set('Simple CAPI', {
            description: 'A household roster',
            buildTime: builtAt,
            files: { 'Simple CAPI.pen': Module.FS.readFile(SimpleCapi.pen), 'Simple CAPI.pff': Module.FS.readFile(SimpleCapi.pff) },
        });

        downloader = new Module.DeploymentPackageDownloader();
    });

    after(() => {
        downloader?.delete();
        if (timeZone === undefined) delete process.env.TZ;
        else process.env.TZ = timeZone;
    });

    test('the user logs in to the server', async () => {
        assert.equal(await downloader.connectToServer(server.url, null, null), 1);

        assert.deepEqual(host.callsOf('ui.showLoginDialog'), [{ server: `${server.url}/`, showInvalidError: false }]);
        assert.deepEqual(requestsMade(), ['POST /api/token', 'GET /api/server']);
        assert.equal(host.callsOf('ui.showProgressDialog').length, 1, 'the user sees that something is going on');
    });

    test('the server lists its applications, with the time at which each was built', async () => {
        assert.deepEqual(await downloader.listPackages(), {
            result: 1,
            packages: [{
                name: 'Simple CAPI',
                description: 'A household roster',
                buildTime: Date.parse(builtAt),
                installedVersionBuildTime: null,
                serverUrl: '',
                deploymentType: 0,
            }],
        });

        assert.deepEqual(requestsMade(), ['GET /api/apps']);
    });

    test('an application is installed, and opens', async () => {
        assert.equal(await downloader.installPackage('Simple CAPI', false), 1);
        assert.deepEqual(requestsMade(), ['GET /api/apps/Simple%20CAPI']);

        assert.deepEqual(Module.FS.readdir(folder).filter(name => !name.startsWith('.')).sort(), ['Simple CAPI.pen', 'Simple CAPI.pff', 'package.json']);
        assert.ok(Module.FS.stat('/csentry/Packages/Simple CAPI.zip').size > 0, 'the package is kept for the next update');
        assert.equal(JSON.parse(text(`${folder}/package.json`)).buildTime, builtAt);

        assert.equal(await engine.initApplication(`${folder}/Simple CAPI.pff`), true);
        assert.equal(engine.getApplicationDescription(), 'Simple CAPI (Sample Questionnaire)');
        await engine.endApplication();
    });

    test('the list then says which version is installed', async () => {
        const { packages: [offered] } = await downloader.listPackages();
        assert.equal(offered.installedVersionBuildTime, Date.parse(builtAt));
        assert.equal(offered.buildTime, offered.installedVersionBuildTime);
        requestsMade();
    });

    test('nothing is downloaded while the server has nothing newer', async () => {
        assert.equal(await downloader.installPackage('Simple CAPI', false), 1);

        // the engine says which version it has, and what its files are
        const [request] = server.requests;
        assert.equal(request.pathname, '/api/apps/Simple%20CAPI');
        assert.equal(request.ifNoneMatch, createHash('md5').update(Module.FS.readFile(`${folder}/package.json`)).digest('hex'));
        assert.equal(request.packageBuildTime, builtAt);

        const files = JSON.parse(inflateSync(Buffer.from(request.packageFiles, 'base64')).toString('utf8'));
        assert.deepEqual(files.map(file => file.path).sort(), ['./Simple CAPI.pen', './Simple CAPI.pff']);
        assert.equal(files.find(file => file.path === './Simple CAPI.pen').signature,
                     createHash('md5').update(Module.FS.readFile(SimpleCapi.pen)).digest('hex'));
        requestsMade();
    });

    test('a newer version on the server is found, and installed over the one that is there', async () => {
        const description = 'Description=Simple CAPI, second version';

        server.packages.set('Simple CAPI', {
            description: 'A household roster, revised',
            buildTime: rebuiltAt,
            files: {
                'Simple CAPI.pen': Module.FS.readFile(SimpleCapi.pen),
                'Simple CAPI.pff': text(SimpleCapi.pff).replace(/^Description=.*$/m, description),
            },
        });

        // the applications are looked up on the servers that they were installed from
        await downloader.disconnect();
        const updatable = await downloader.listUpdatablePackages();

        assert.deepEqual(updatable, {
            result: 1,
            packages: [{
                name: 'Simple CAPI',
                description: 'A household roster, revised',
                buildTime: Date.parse(rebuiltAt),
                installedVersionBuildTime: Date.parse(builtAt),
                serverUrl: `${server.url}/`,
                deploymentType: 1,
            }],
        });

        requestsMade();
        assert.equal(await downloader.updatePackage('Simple CAPI', updatable.packages[0].serverUrl), 1);
        assert.ok(requestsMade().includes('GET /api/apps/Simple%20CAPI'));

        assert.ok(text(`${folder}/Simple CAPI.pff`).split(/\r?\n/).includes(description));
        assert.equal(JSON.parse(text(`${folder}/package.json`)).buildTime, rebuiltAt);
        assert.deepEqual(await downloader.listUpdatablePackages(), { result: 1, packages: [] });
        assert.equal(host.callsOf('ui.showLoginDialog').length, 1, 'the user logged in once: the engine kept what the server gave it');
    });

    test('a request is given up when the user cancels', async () => {
        assert.equal(await downloader.connectToServer(server.url, null, null), 1);

        // the server does not answer the request for the list
        server.waitAt = '/api/apps';
        const waiting = server.waiting();
        const listing = downloader.listPackages();
        await waiting;

        // the Cancel button of the progress dialog
        Module.cancelProgressDialog();
        assert.deepEqual(await listing, { result: -1, packages: [] });

        server.waitAt = null;
        assert.equal((await downloader.listPackages()).result, 1, 'the next request is answered');
    });

    test('after disconnecting, the server is not asked', async () => {
        await downloader.disconnect();
        requestsMade();
        messages.length = 0;

        assert.deepEqual(await downloader.listPackages(), { result: 0, packages: [] });
        assert.deepEqual(requestsMade(), []);
        assert.equal(messages.length, 1);
    });
});
