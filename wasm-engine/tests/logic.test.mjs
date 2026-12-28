// The logic of an application, run from a page, and what logic asks of the place where the engine runs:
// questions to the user, facts about the device, the camera, the GPS, other programs, a server.
//
// The application is Web Checks (tests/fixtures/web-checks), whose logic has one function for each of
// these. A page calls a function through the Action Invoker, as the pages of a real application do.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createHost, cswebServer, currentField, dialogs, messageServices, openWebChecks, Page, rejection, WebChecks, webChecksProblem } from './support/engine.mjs';

// an engine built from another source than the one whose CSPro compiled the application does not run it
const skip = await webChecksProblem() ?? false;

// a picture of one pixel
const Png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PngSignature = [0x89, 0x50, 0x4E, 0x47];

// the result of a function of the application, called by a page that can wait for it
const call = (page, functionCall) => page.CS.Logic.evalAsync({ logic: `${functionCall};` });

// starts a case and answers the ID, which leaves the first field of the record as the current one
async function startCase(engine) {
    assert.equal(await engine.start(), true);
    const page = await engine.setFieldValueAndAdvance('7');
    assert.equal(currentField(page).name, 'CHECK_NAME');
}


describe('logic that a page runs', { skip }, () => {
    let Module, engine, page;

    before(async () => {
        ({ Module, engine } = await openWebChecks(createHost(messageServices())));
        await startCase(engine);
        page = new Page(Module);
    });

    test('is a function of the application, given numbers and text', async () => {
        assert.equal(await call(page, 'AddNumbers(2, 3)'), 5);
        assert.equal(await call(page, 'AddNumbers(-2, 1.5)'), -0.5);
        assert.equal(await call(page, 'Greet("Ada")'), 'Hello, Ada');
        assert.equal(await page.CS.Logic.invokeAsync({ function: 'AddNumbers', arguments: { first: 4, second: 5 } }), 9);
        assert.equal(await page.CS.Logic.invokeAsync({ function: 'Greet', arguments: { who: 'Bea' } }), 'Hello, Bea');
    });

    test('keeps what it changes', async () => {
        assert.equal(await call(page, 'CountClick()'), 1);
        assert.equal(await call(page, 'CountClick()'), 2);
        assert.equal(await page.CS.Logic.getSymbolValueAsync({ name: 'clicks' }), 2);

        assert.equal(await call(page, 'ChangeName("Grace")'), 1);
        assert.equal(await call(page, 'ReadName()'), 'Grace');
    });

    test('can be run by a call that does not wait, when it has nothing to wait for', () => {
        assert.equal(page.CS.Logic.eval({ logic: 'AddNumbers(1, 1);' }), 2);
        assert.equal(page.CS.Logic.invoke({ function: 'Greet', arguments: { who: 'Cy' } }), 'Hello, Cy');
    });

    test('can use the Action Invoker itself', async () => {
        assert.equal(await call(page, 'HashText("abc")'), '900150983cd24fb0d6963f7d28e17f72');
    });

    test('can only be one call of a function of the application, with numbers and text', async () => {
        for (const logic of ['sqrt(16);', 'AddNumbers(2, 3)', 'AddNumbers(CHECK_ID, 3);', 'AddNumbers(2);', 'NoSuchFunction();']) {
            const error = await rejection(page.CS.Logic.evalAsync({ logic }));
            assert.equal(error.name, 'ActionInvokerError', logic);
        }

        const error = await rejection(page.CS.Logic.invokeAsync({ function: 'NoSuchFunction' }));
        assert.match(error.message, /no user-defined function with the name exists/);
    });

    test('is run for the page that hosts the engine too', async () => {
        assert.equal(await engine.evalLogic('AddNumbers(20, 22);'), '42');
        assert.equal(await engine.invokeLogicFunction('Greet', JSON.stringify({ who: 'Dee' })), 'Hello, Dee');
        assert.match(JSON.parse(await engine.evalLogic('sqrt(16);')).error, /Logic\.eval/);
    });

    test('keeps settings between runs', async () => {
        assert.equal(await call(page, 'KeepSetting("colour", "blue")'), 1);
        assert.equal(await call(page, 'ReadSetting("colour")'), 'blue');
        assert.equal(page.CS.Settings.getValue({ key: 'colour' }), 'blue');
    });
});


describe('what logic asks of the user, in the dialogs of the engine', { skip }, () => {
    let Module, engine, host, page;
    const messages = [];
    let choose = {};

    const lastDialog = () => host.callsOf('ui.showHtmlDialog').at(-1);

    before(async () => {
        host = createHost({
            ...messageServices(messages),
            'ui.showHtmlDialog': (args, context) => dialogs(choose)(args, context),
        });

        ({ Module, engine } = await openWebChecks(host, { files: { 'custom-dialog.html': '<html><body>A dialog of the application</body></html>' } }));
        await startCase(engine);
        page = new Page(Module);
    });

    test('a message with buttons to choose from', async () => {
        choose = { errmsg: input => ({ index: input.buttons[1].index }) };
        assert.equal(await call(page, 'AskYesNo("Continue?")'), 2);

        const dialog = lastDialog();
        assert.equal(dialog.name, 'errmsg');
        assert.equal(dialog.engineDialog, true);
        assert.equal(dialog.filePath, '/Assets/html/dialogs/errmsg.html');
        assert.match(dialog.url, /\/wlfs\/.*\/Assets\/html\/dialogs\/errmsg\.html$/);
        assert.ok(dialog.accessToken, 'the page of a dialog of the engine is trusted');
        assert.equal(dialog.inputData.message, 'Continue?');
        assert.deepEqual(dialog.inputData.buttons.map(button => button.caption), ['Yes', 'No']);
    });

    test('a message of the application, by its number', async () => {
        choose = {};
        assert.equal(await call(page, 'SayNumbered("Ada")'), 1);
        assert.equal(lastDialog().inputData.title, 'Message (100)');
        assert.equal(lastDialog().inputData.message, 'Hello, Ada');
        assert.deepEqual(lastDialog().inputData.buttons.map(button => button.caption), ['OK']);
    });

    test('one choice of several', async () => {
        choose = { choice: input => ({ index: input.choices.find(choice => choice.caption === 'Third').index }) };
        assert.equal(await call(page, 'ChooseOne("Pick")'), 3);
        assert.equal(lastDialog().name, 'choice');
        assert.equal(lastDialog().inputData.title, 'Pick');
        assert.deepEqual(lastDialog().inputData.choices.map(choice => choice.caption), ['First', 'Second', 'Third']);
    });

    test('a text, and a text that is not shown', async () => {
        choose = { 'text-input': input => ({ textInput: `${input.initialValue}, changed` }) };
        assert.equal(await call(page, 'AskText("Your name")'), 'initial, changed');
        assert.equal(lastDialog().name, 'text-input');
        assert.equal(lastDialog().inputData.title, 'Your name');
        assert.equal(lastDialog().inputData.password, false);

        choose = { 'text-input': () => ({ textInput: 'secret' }) };
        assert.equal(await call(page, 'AskSecret("Password")'), 'secret');
        assert.equal(lastDialog().inputData.password, true);
    });

    test('a row of a list', async () => {
        choose = { select: input => ({ rowIndices: [input.rows[1].index] }) };
        assert.equal(await call(page, 'PickFromList("Pick one")'), 2);
        assert.equal(lastDialog().name, 'select');
        assert.equal(lastDialog().inputData.title, 'Pick one');
        assert.deepEqual(lastDialog().inputData.rows.map(row => row.columns[0].text), ['Alpha', 'Beta', 'Gamma']);
    });

    test('a dialog of the application\'s own', async () => {
        choose = { 'custom-dialog': input => ({ received: input, chosen: 'yes' }) };
        const result = await call(page, `CustomDialog('{"a":1}')`);
        assert.deepEqual(JSON.parse(result), { received: { a: 1 }, chosen: 'yes' });

        const dialog = lastDialog();
        assert.equal(dialog.engineDialog, false);
        assert.equal(dialog.filePath, `${WebChecks.folder}/custom-dialog.html`);
        assert.match(dialog.url, /\/wlfs\/.*\/csentry\/web-checks\/custom-dialog\.html$/);
        assert.equal(Module.getVirtualFileContent(dialog.url), '<html><body>A dialog of the application</body></html>');
        assert.deepEqual(dialog.inputData, { a: 1 });
    });

    test('nothing, when the user closes a dialog without an answer', async () => {
        choose = { 'choice': () => null, 'text-input': () => null, 'select': () => null };
        assert.equal(await call(page, 'ChooseOne("Pick")'), 0);
        assert.equal(await call(page, 'AskText("Your name")'), '');
        assert.equal(await call(page, 'PickFromList("Pick one")'), 0);
    });

    test('a message of the page, when the call cannot wait for a dialog', () => {
        choose = {};
        host.calls.length = 0;
        messages.length = 0;

        assert.equal(page.CS.Logic.eval({ logic: 'AskYesNo("Now?");' }), 1);

        // the engine tried its dialog, was told that it cannot be shown, and used what the page can do at once
        assert.equal(host.calls.find(entry => entry.method === 'ui.showHtmlDialog').canWait, false);
        const message = host.calls.find(entry => entry.method === 'ui.showMessage');
        assert.equal(message.canWait, false);
        assert.equal(message.args.message, 'Now?');
        assert.deepEqual(message.args.buttons, ['Yes', 'No']);
    });

    test('no answer, and a word to the user, when a choice cannot be shown without waiting', () => {
        messages.length = 0;
        assert.equal(page.CS.Logic.eval({ logic: 'ChooseOne("Pick");' }), 0);
        assert.match(messages.join('\n'), /dialog of type 'choice'/);
    });

    test('a message of a field, which keeps the field current', async () => {
        choose = {};
        let entryPage = await engine.setFieldValueAndAdvance('Ada');
        assert.equal(currentField(entryPage).name, 'CHECK_COUNT');

        entryPage = await engine.setFieldValueAndAdvance('500');
        assert.equal(lastDialog().inputData.title, 'Message (101)');
        assert.equal(lastDialog().inputData.message, 'The count cannot be over 100.');
        assert.equal(currentField(entryPage).name, 'CHECK_COUNT');
    });
});


describe('what logic asks of the user, in the dialogs of the page', { skip }, () => {
    let Module, engine, host, page;
    const answers = {};

    before(async () => {
        host = createHost({
            'ui.showModalDialog': () => 'ok',
            'ui.showMessage': args => answers.message?.(args),
            'ui.showChoiceDialog': args => answers.choice(args),
            'ui.prompt': args => answers.prompt(args),
            'ui.showShowDialog': args => answers.show(args),
        });

        ({ Module, engine } = await openWebChecks(host, { native: true }));
        await startCase(engine);
        page = new Page(Module);
    });

    test('is used by an application that turned the HTML dialogs off', () => {
        assert.equal(Module.useHtmlDialogs(), false);
        assert.equal(host.callsOf('ui.showHtmlDialog').length, 0);
    });

    test('a message with buttons to choose from', async () => {
        answers.message = args => args.buttons.indexOf('No') + 1;
        assert.equal(await call(page, 'AskYesNo("Continue?")'), 2);

        const message = host.callsOf('ui.showMessage').at(-1);
        assert.equal(message.message, 'Continue?');
        assert.deepEqual(message.buttons, ['Yes', 'No']);
    });

    test('a message without buttons, which any answer closes', async () => {
        host.calls.length = 0;
        answers.message = () => undefined;

        assert.equal(await call(page, 'SayNumbered("Ada")'), 1);
        assert.deepEqual(host.callsOf('ui.showMessage'), [{ title: 'Message (100)', message: 'Hello, Ada', buttons: [] }]);
    });

    test('one choice of several', async () => {
        answers.choice = () => 2;
        assert.equal(await call(page, 'ChooseOne("Pick")'), 2);
        assert.deepEqual(host.callsOf('ui.showChoiceDialog').at(-1), { title: 'Pick', choices: ['First', 'Second', 'Third'] });
    });

    test('a text, and a text that is not shown', async () => {
        answers.prompt = args => (args.password ? 'secret' : `${args.initialValue}, changed`);
        assert.equal(await call(page, 'AskText("Your name")'), 'initial, changed');
        assert.equal(await call(page, 'AskSecret("Password")'), 'secret');

        const [text, secret] = host.callsOf('ui.prompt').slice(-2);
        assert.deepEqual({ title: text.title, initialValue: text.initialValue, password: text.password }, { title: 'Your name', initialValue: 'initial', password: false });
        assert.equal(secret.password, true);
    });

    test('a row of a list', async () => {
        answers.show = () => 3;
        assert.equal(await call(page, 'PickFromList("Pick one")'), 3);

        const list = host.callsOf('ui.showShowDialog').at(-1);
        assert.equal(list.heading, 'Pick one');
        assert.deepEqual(list.rows, [['Alpha'], ['Beta'], ['Gamma']]);
    });

    test('the operator ID of the PFF, until the page gives another', async () => {
        assert.equal(engine.getAskOpIDFlag(), true);
        assert.equal(engine.getOpIDFromPff(), 'TESTER');
        assert.equal(await call(page, 'ReadOperatorId()'), 'TESTER');

        engine.setOperatorId('SECOND');
        assert.equal(await call(page, 'ReadOperatorId()'), 'SECOND');
    });
});


describe('what logic learns about where it runs', { skip }, () => {
    describe('from a page that says', () => {
        let Module, engine, host, page;
        const properties = new Map();

        before(async () => {
            host = createHost({
                ...messageServices(),
                'ui.showHtmlDialog': dialogs(),
                'device.getInfo': () => ({ deviceId: 'device-1234', username: 'ada', osVersion: 'Browser 1.0; test' }),
                'device.isNetworkConnected': () => true,
                'system.setProperty': ({ name, value }) => { properties.set(name, value); return true; },
                'system.getProperty': ({ name }) => properties.get(name) ?? null,
            });

            ({ Module, engine } = await openWebChecks(host));
            await startCase(engine);
            page = new Page(Module);
        });

        test('the system: the number that is not the one of Windows, and what the page calls itself', async () => {
            assert.equal(await call(page, 'ReadOperatingSystem()'), 20);

            // logic gets the name and the version in one text, with a semicolon between the two
            assert.equal(await call(page, 'ReadOperatingSystemName()'), 'WASM;Browser 1.0, test');
        });

        test('the device and its user', async () => {
            assert.equal(await call(page, 'ReadDeviceId()'), 'device-1234');
            assert.equal(await call(page, 'ReadUserName()'), 'ada');
        });

        test('whether there is a network', async () => {
            assert.equal(await call(page, 'IsConnected()'), 1);
            assert.equal(host.callsOf('device.isNetworkConnected').length, 1);
        });

        test('the operator ID of the PFF, without asking', async () => {
            assert.equal(await call(page, 'ReadOperatorId()'), 'TESTER');
            assert.equal(host.callsOf('ui.showHtmlDialog').length, 0);
        });

        test('properties of the window, which the page keeps', async () => {
            assert.equal(await call(page, 'ChangeProperty("WindowTitle", "Checks")'), 1);
            assert.deepEqual(host.callsOf('system.setProperty').at(-1), { name: 'WindowTitle', value: 'Checks' });
            assert.equal(await call(page, 'ReadProperty("WindowTitle")'), 'Checks');
            assert.deepEqual(host.callsOf('system.getProperty').at(-1), { name: 'WindowTitle' });
        });
    });

    describe('from a page that says nothing', () => {
        let Module, engine, host, page;

        before(async () => {
            host = createHost({ ...messageServices(), 'ui.showHtmlDialog': dialogs({ 'text-input': () => ({ textInput: 'asked' }) }) });
            ({ Module, engine } = await openWebChecks(host, { operatorId: null }));
            await startCase(engine);
            page = new Page(Module);
        });

        test('the operator ID that the user gave when the application opened', async () => {
            const asked = host.callsOf('ui.showHtmlDialog')[0];
            assert.equal(asked.name, 'text-input');
            assert.equal(asked.inputData.title, 'Operator ID');
            assert.equal(await call(page, 'ReadOperatorId()'), 'asked');
        });

        test('a device ID that stays the same, kept with the applications', async () => {
            const deviceId = await call(page, 'ReadDeviceId()');
            assert.match(deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
            assert.equal(await call(page, 'ReadDeviceId()'), deviceId);
            assert.equal(Module.FS.readFile('/csentry/.device-id', { encoding: 'utf8' }), deviceId);
        });

        test('a user name, and what the JavaScript runtime calls itself', async () => {
            assert.equal(await call(page, 'ReadUserName()'), 'user');
            assert.match(await call(page, 'ReadOperatingSystemName()'), /^WASM;[^;]+$/);
        });

        test('properties of the window, which the engine keeps itself', async () => {
            assert.equal(await call(page, 'ChangeProperty("WindowTitle", "Kept")'), 1);
            assert.equal(await call(page, 'ReadProperty("WindowTitle")'), 'Kept');
        });

        test('no position, picture, barcode or sound, and no error other than a message', async () => {
            assert.equal(await call(page, 'ReadLatitude()'), 'NOTAPPL');
            assert.equal(await call(page, 'CapturePhoto("none.png")'), 0);
            assert.equal(await call(page, 'ReadBarcode()'), '');
            assert.equal(await call(page, 'PlaySound("none.m4a")'), 'NOTAPPL');
            assert.equal(await call(page, 'RunPff("None.pff")'), 0);
            assert.equal(await call(page, 'AddNumbers(1, 2)'), 3, 'the engine goes on');
        });
    });
});


describe('devices that logic uses', { skip }, () => {
    let Module, engine, host, page;

    before(async () => {
        host = createHost({
            ...messageServices(),
            'ui.showHtmlDialog': dialogs(),
            'gps.open': () => true,
            'gps.close': () => true,
            'gps.read': () => ({ latitude: 18.5392, longitude: -72.3364, altitude: 98, accuracy: 4.5, satellites: 9 }),
            'gps.readLast': () => ({ latitude: 18.6, longitude: -72.4 }),
            'gps.readInteractive': () => ({ latitude: 18.7, longitude: -72.5 }),
            'ui.barcodeRead': () => '4006381333931',
            // a page writes what the camera gave to a file of the engine and says where
            'ui.captureImage': args => { Module.FS.writeFile(args.suggestedPath, Png); return { path: args.suggestedPath }; },
            'audio.play': () => true,
            'audio.startRecording': () => true,
            'audio.stopRecording': () => true,
            'audio.recordInteractive': args => { Module.FS.writeFile(args.path, new Uint8Array([1, 2, 3, 4])); return true; },
        });

        ({ Module, engine } = await openWebChecks(host, { files: { 'tone.m4a': new Uint8Array([0, 1, 2, 3]) } }));
        await startCase(engine);
        page = new Page(Module);
    });

    test('a position, read for a time', async () => {
        host.calls.length = 0;
        assert.equal(await call(page, 'ReadLatitude()'), 18.5392);
        assert.deepEqual(host.calls.map(entry => entry.method), ['gps.open', 'gps.read', 'gps.close']);
        assert.equal(host.callsOf('gps.read')[0].waitTime, 5000);
    });

    test('the last position, and one that the user picks on a map', async () => {
        assert.equal(await call(page, 'ReadLastLatitude()'), 18.6);
        assert.equal(await call(page, 'PickLatitude()'), 18.7);
        assert.equal(host.callsOf('gps.readInteractive').at(-1).mode, 'select');
    });

    test('a barcode', async () => {
        assert.equal(await call(page, 'ReadBarcode()'), '4006381333931');
    });

    test('a photo, which logic gets as an image and can save', async () => {
        assert.equal(await call(page, 'CapturePhoto("photo.png")'), 1);

        const request = host.callsOf('ui.captureImage').at(-1);
        assert.equal(request.action, 'takePhoto');
        assert.deepEqual([...Module.FS.readFile(`${WebChecks.folder}/photo.png`).subarray(0, 4)], PngSignature);
        assert.throws(() => Module.FS.stat(request.suggestedPath), 'the file that the page wrote is removed once the engine has read it');
    });

    test('a signature', async () => {
        assert.equal(await call(page, 'SignHere("signature.png")'), 1);
        assert.equal(host.callsOf('ui.captureImage').at(-1).action, 'captureSignature');
        assert.deepEqual([...Module.FS.readFile(`${WebChecks.folder}/signature.png`).subarray(0, 4)], PngSignature);
    });

    test('a sound to play, given as a file and as a URL', async () => {
        assert.equal(await call(page, 'PlaySound("tone.m4a")'), 1);

        const request = host.callsOf('audio.play').at(-1);
        assert.equal(request.path, `${WebChecks.folder}/tone.m4a`);
        assert.deepEqual([...Module.getVirtualFile(request.url).content], [0, 1, 2, 3]);
    });

    test('a recording, started and stopped, or made while the user waits', async () => {
        assert.equal(await call(page, 'StartRecording()'), 1);
        const recording = host.callsOf('audio.startRecording').at(-1);
        assert.ok(recording.path.startsWith('/tmp/'));

        // what the page recorded here is not sound that the engine can measure, which logic sees as no length
        assert.equal(await call(page, 'StopRecording()'), 'DEFAULT');
        assert.equal(host.callsOf('audio.stopRecording').length, 1);

        assert.equal(await call(page, 'RecordSound()'), 'DEFAULT');
        assert.ok(host.callsOf('audio.recordInteractive').at(-1).path.startsWith('/tmp/'));
    });
});


describe('other programs and pages that logic uses', { skip }, () => {
    let Module, engine, host, page;

    before(async () => {
        host = createHost({
            ...messageServices(),
            'ui.showHtmlDialog': dialogs(),
            'system.exec': () => true,
            'system.execPff': () => true,
            'ui.view': () => true,
            'userbar.update': () => true,
            'map.show': () => true,
            'map.hide': () => true,
        });

        const otherPff = '[Run Information]\nVersion=CSPro 8.1\nAppType=Entry\n\n[Files]\nApplication=.\\WebChecks.pen\n';
        ({ Module, engine } = await openWebChecks(host, { files: { 'Other.pff': otherPff } }));
        await startCase(engine);
        page = new Page(Module);
    });

    test('a command for the system', async () => {
        assert.equal(await call(page, 'RunCommand("app:example")'), 1);
        assert.deepEqual(host.callsOf('system.exec').at(-1), { command: 'app:example', wait: false });
    });

    test('another application, by its PFF', async () => {
        assert.equal(await call(page, 'RunPff("Other.pff")'), 1);
        assert.deepEqual(host.callsOf('system.execPff').at(-1), { path: `${WebChecks.folder}/Other.pff` });
    });

    test('a page to show', async () => {
        assert.equal(await call(page, 'ShowAddress("https://example.org/")'), 1);

        const view = host.callsOf('ui.view').at(-1);
        assert.equal(view.type, 'html');
        assert.equal(view.url, 'https://example.org/');
    });

    test('buttons of its own, which run a function when the user presses one', async () => {
        assert.equal(await call(page, 'SetUpUserbar()'), 1);

        const userbar = host.callsOf('userbar.update').at(-1);
        assert.equal(userbar.shown, true);
        assert.equal(userbar.items.length, 1);
        assert.equal(userbar.items[0].text, 'Count');
        assert.equal(userbar.items[0].hasFunction, true);

        const before = page.CS.Logic.getSymbolValue({ name: 'clicks' });
        await engine.runUserbarFunction(userbar.items[0].index);
        assert.equal(page.CS.Logic.getSymbolValue({ name: 'clicks' }), before + 1);
    });

    test('a map, which logic waits on until the user closes it', async () => {
        let shown = null;
        host.on('map.show', args => { shown = args; setTimeout(() => Module.mapNotifyClosed(args.mapId), 30); return true; });

        assert.equal(await call(page, 'ShowMap()'), 1);
        assert.ok(Number.isInteger(shown.mapId));
        assert.match(shown.url, /\/Assets\/html\/mapping\/logic-map\.html$/);
        assert.match(Module.getVirtualFileContent(shown.url), /<html/i);
    });

    test('a map whose page has loaded, which gets what logic put on it and says what the user does', async () => {
        const posted = [];
        const camera = { latitude: 18.5392, longitude: -72.3364, zoom: 12 };
        let finished = false;
        let waitingAfterTheClick = null;

        host.on('map.show', ({ mapId }) => {
            // what the page of the map does: it says that it has loaded, and later where the user clicked
            setTimeout(() => {
                Module.mapNotifyWebMessage(mapId, 'something that is not a message, which the engine passes over');
                Module.mapNotifyWebMessage(mapId, JSON.stringify({ action: 'documentLoaded' }));
                Module.mapNotifyWebMessage(mapId, JSON.stringify({ action: 'mapClick', latitude: 18.54, longitude: -72.34, camera }));
            }, 10);
            return true;
        });

        host.on('map.postMessage', ({ mapId, message }) => {
            const action = JSON.parse(message);
            posted.push(action);

            // The engine keeps the place that the map shows, which came with the click, and sends it back.
            // Logic has then seen the click. The user closes the map a while later.
            if (action.action === 'zoomTo') {
                setTimeout(() => { waitingAfterTheClick = !finished; Module.mapNotifyClosed(mapId); }, 30);
            }
            return true;
        });

        assert.equal(await call(page, 'ShowMap()').finally(() => { finished = true; }), 1);

        // the map as logic made it
        const marker = posted.find(action => action.action === 'addMarker');
        assert.equal(marker.latitude, 18.5392);
        assert.equal(marker.longitude, -72.3364);
        assert.deepEqual(posted.slice(0, posted.indexOf(marker)).map(action => action.action), ['setTitle', 'fitMarkers', 'setBaseMap', 'showCompass']);

        assert.deepEqual(posted.at(-1), { action: 'zoomTo', ...camera });
        assert.equal(waitingAfterTheClick, true, 'a click does not close the map: logic waits for the next thing that the user does');
    });
});

// Logic counts time in seconds since 1970 in UTC. A page has the time zone of its browser, and the engine
// must not read a time that is given in UTC as a time of that zone.
describe('dates and times that logic works with, in a time zone that is not UTC', { skip }, () => {
    let page;
    const timeZone = process.env.TZ;

    before(async () => {
        process.env.TZ = 'Asia/Kolkata';
        assert.equal(new Date(2026, 10, 2).getTimezoneOffset(), -330);

        const { Module, engine } = await openWebChecks(createHost(messageServices()));
        await startCase(engine);
        page = new Page(Module);
    });

    after(() => {
        if (timeZone === undefined) delete process.env.TZ;
        else process.env.TZ = timeZone;
    });

    test('a time written in UTC', async () => {
        assert.equal(await call(page, 'TimeOf("2026-11-02T08:30:00Z")'), Date.UTC(2026, 10, 2, 8, 30) / 1000);
    });

    test('a date and an hour in UTC, and in a zone that is hours away from it', async () => {
        assert.equal(await call(page, 'TimeOfDate(2026, 11, 2, 8, 0)'), Date.UTC(2026, 10, 2, 8) / 1000);
        assert.equal(await call(page, 'TimeOfDate(2026, 11, 2, 14, 5.5)'), Date.UTC(2026, 10, 2, 8, 30) / 1000);
        assert.equal(await call(page, 'TimeOfDate(2026, 11, 2, 3, -5)'), Date.UTC(2026, 10, 2, 8) / 1000);
    });

    test('a date without a time, which is not a time to the engine', async () => {
        assert.equal(await call(page, 'TimeOf("2026-11-02")'), 'DEFAULT');
    });
});


describe('a CSWeb server that logic synchronizes with', { skip }, () => {
    const Api = 'https://csweb.example.org/api';
    let Module, engine, host, page;
    const messages = [];
    const credentials = new Map();
    const server = cswebServer();

    before(async () => {
        host = createHost({
            ...messageServices(messages),
            'ui.showHtmlDialog': dialogs(),
            'ui.showProgressDialog': () => true,
            'ui.updateProgressDialog': () => true,
            'ui.hideProgressDialog': () => true,
            'ui.showLoginDialog': () => ({ username: 'ada', password: 'engine' }),
            'credentials.retrieve': ({ attribute }) => credentials.get(attribute) ?? '',
            'credentials.store': ({ attribute, value }) => { credentials.set(attribute, value); return true; },
            'http.request': server.serve,
        });

        ({ Module, engine } = await openWebChecks(host, { files: { 'upload.txt': 'sent from the engine' } }));
        await startCase(engine);
        page = new Page(Module);
    });

    test('refuses a wrong password, with a message', async () => {
        assert.equal(await call(page, `ConnectWithLogin("${Api}", "ada", "wrong")`), 0);
        assert.equal(host.callsOf('ui.showHtmlDialog').at(-1).inputData.title, 'Error (100126)');
    });

    test('is connected to after the user logs in, and the page keeps the login', async () => {
        host.calls.length = 0;
        server.requests.length = 0;

        assert.equal(await call(page, `ConnectToServer("${Api}")`), 1);

        assert.deepEqual(host.callsOf('ui.showLoginDialog'), [{ server: `${Api}/`, showInvalidError: false }]);

        const [token, info] = server.requests;
        assert.deepEqual([token.method, token.pathname], ['POST', '/api/token']);
        const grant = JSON.parse(token.body.toString('utf8'));
        assert.deepEqual([grant.grant_type, grant.username, grant.password], ['password', 'ada', 'engine']);
        assert.deepEqual([info.method, info.pathname, info.authorization], ['GET', '/api/server', 'Bearer token-1']);

        const kept = JSON.parse(credentials.get(`CSPro_sync_${Api}/`));
        assert.equal(kept.refreshToken, 'refresh-1');

        // the user sees that something is going on, and that it has ended
        assert.match(host.callsOf('ui.showProgressDialog')[0].message, /Connecting to/);
        assert.ok(host.callsOf('ui.hideProgressDialog').length >= 1);
    });

    test('takes a file and gives it back', async () => {
        server.requests.length = 0;

        assert.equal(await call(page, 'SendFile("upload.txt", "/checks/upload.txt")'), 1);
        assert.equal(server.files.get('checks/upload.txt').toString('utf8'), 'sent from the engine');

        const put = server.requests.find(request => request.method === 'PUT');
        assert.equal(put.pathname, '/api/files/checks/upload.txt/content');
        assert.equal(put.md5, createHash('md5').update('sent from the engine').digest('hex'));

        assert.equal(await call(page, 'FetchFile("/checks/upload.txt", "download.txt")'), 1);
        assert.equal(Module.FS.readFile(`${WebChecks.folder}/download.txt`, { encoding: 'utf8' }), 'sent from the engine');
    });

    test('is disconnected from', async () => {
        assert.equal(await call(page, 'DisconnectFromServer()'), 1);
    });

    test('is connected to again without asking the user, with the login that the page kept', async () => {
        host.calls.length = 0;
        assert.equal(await call(page, `ConnectToServer("${Api}")`), 1);
        assert.equal(host.callsOf('ui.showLoginDialog').length, 0);
        assert.equal(await call(page, 'DisconnectFromServer()'), 1);
    });

    test('cannot be reached by a call that does not wait, which the user is told', () => {
        messages.length = 0;
        assert.equal(page.CS.Logic.eval({ logic: `ConnectWithLogin("${Api}", "ada", "engine");` }), 0);
        assert.match(messages.join('\n'), /asynchronous form/);
        assert.equal(page.CS.Logic.eval({ logic: 'AddNumbers(1, 2);' }), 3, 'the engine goes on');
    });
});
