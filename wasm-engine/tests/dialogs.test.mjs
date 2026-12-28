// The engine and the pages that it shows: HTML dialogs that answer through the Action Invoker, calls made
// while the engine waits for the user, the order in which waiting calls continue, and access tokens.

import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { createHost, currentField, fieldPosition, loadEngine, Page, plain, rejection, SimpleCapi, sleep } from './support/engine.mjs';

// A host that shows HTML dialogs. A dialog is a Page; onDialog is what the script of that page does.
// The dialog ends when the page closes it with the Action Invoker (webview.close).
function createDialogHost() {
    const state = { Module: null, dialogs: [], onDialog: null, modalAnswer: 'yes', modalDialogs: [], messages: [] };

    const host = createHost({
        'ui.showHtmlDialog': (args, { canWait }) => {
            // a dialog of the page cannot be shown while a synchronous call of a page is running
            if (!canWait) throw Object.assign(new Error('An HTML dialog cannot be shown here.'), { unsupported: true });

            return new Promise(resolve => {
                const page = new Page(state.Module, { accessToken: args.accessToken });
                const dialog = { args, page, resolve, open: true };
                state.dialogs.push(dialog);
                Promise.resolve().then(() => state.onDialog(dialog)).catch(error => { dialog.scriptError = error; });
            });
        },

        // what a browser can show without the engine waiting: window.alert
        'ui.showMessage': (args, { canWait }) => {
            state.messages.push({ ...args, canWait });
            return 1;
        },

        'webview.close': ({ webViewId, result }) => {
            const dialog = state.dialogs.find(candidate => candidate.page.id === webViewId && candidate.open);
            if (!dialog) return null;
            dialog.open = false;
            dialog.resolve(result);
            return true;
        },

        'webview.setDisplayOptions': () => true,
        'webview.getDisplayOptions': ({ webViewId }) => ({ width: 320, height: 200, webViewId }),

        'ui.showModalDialog': args => {
            state.modalDialogs.push(args);
            return state.modalAnswer;
        },
    });

    return { host, state };
}

// what the script of errmsg.html does: read the message, then close with the button that was chosen
const pressButton = (index, { asynchronous = false } = {}) => async dialog => {
    dialog.input = plain(dialog.page.CS.UI.getInputData());
    const result = { result: { index } };
    if (asynchronous) await dialog.page.CS.UI.closeDialogAsync(result);
    else dialog.page.CS.UI.closeDialog(result);
};

describe('dialogs and pages', () => {
    let Module, engine, host, state;

    before(async () => {
        ({ host, state } = createDialogHost());
        ({ Module, engine } = await loadEngine(host));
        state.Module = Module;
        assert.equal(await engine.initApplication(SimpleCapi.pff), true);
        assert.equal(await engine.start(), true);
    });

    beforeEach(() => {
        state.dialogs.length = 0;
        state.modalDialogs.length = 0;
        state.messages.length = 0;
        state.onDialog = pressButton(1);
        host.calls.length = 0;
    });

    describe('a message of the application', () => {
        test('is shown with the engine\'s HTML dialog, which answers through the Action Invoker', async () => {
            const page = await engine.setFieldValueAndAdvance('');
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');

            assert.equal(state.dialogs.length, 1);
            const [dialog] = state.dialogs;
            assert.equal(dialog.scriptError, undefined);

            assert.equal(dialog.args.name, 'errmsg');
            assert.equal(dialog.args.engineDialog, true);
            assert.equal(dialog.args.filePath, '/Assets/html/dialogs/errmsg.html');
            assert.match(dialog.args.url, /^http:\/\/localhost\/wlfs\/.*errmsg\.html$/);
            assert.match(dialog.args.accessToken, /^[0-9a-f]{32}$/);
            assert.match(dialog.args.inputData.message, /Out of range/);

            // the page gets the same input from the Action Invoker
            assert.deepEqual(dialog.input, dialog.args.inputData);
            assert.equal(dialog.input.buttons.length, 1);

            // the file of the dialog is served by the engine
            assert.match(Module.getVirtualFileContent(dialog.args.url), /<html/i);
        });

        test('can be closed by an asynchronous call of the page', async () => {
            state.onDialog = pressButton(1, { asynchronous: true });
            const page = await engine.setFieldValueAndAdvance('');
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal(state.dialogs.length, 1);
            assert.equal(state.dialogs[0].scriptError, undefined);
        });

        test('tells the host whether the engine can wait for its answer', async () => {
            await engine.setFieldValueAndAdvance('');
            const show = host.calls.find(call => call.method === 'ui.showHtmlDialog');
            const close = host.calls.find(call => call.method === 'webview.close');
            assert.equal(show.canWait, true, 'the engine waits for the dialog');
            assert.equal(close.canWait, false, 'the page closed the dialog with a synchronous call');
        });

        test('is asked again until a button is chosen', async () => {
            // a page that closes the dialog without a result, and then one that chooses
            let shown = 0;
            state.onDialog = async dialog => {
                shown++;
                if (shown === 1) dialog.page.CS.UI.closeDialog();
                else dialog.page.CS.UI.closeDialog({ result: { index: 1 } });
            };

            await engine.setFieldValueAndAdvance('');
            assert.equal(shown, 2);
        });
    });

    describe('while the engine waits for a dialog', () => {
        // holds the dialog open until the test releases it
        function holdDialog() {
            let release;
            const released = new Promise(resolve => { release = resolve; });
            let opened;
            const isOpen = new Promise(resolve => { opened = resolve; });
            state.onDialog = async dialog => {
                opened(dialog);
                await released;
                dialog.page.CS.UI.closeDialog({ result: { index: 1 } });
            };
            return { isOpen, release };
        }

        test('the page reads the state of the engine', async () => {
            const { isOpen, release } = holdDialog();
            const advancing = engine.setFieldValueAndAdvance('');
            await isOpen;

            assert.equal(engine.isApplicationOpen(), true);
            assert.equal(currentField(engine.getCurrentPage()).name, 'HOUSEHOLD_ID');
            assert.equal(engine.getCaseTree().name, 'SIMPLECAPI_LEVEL');

            release();
            assert.equal(fieldPosition(await advancing), 'HOUSEHOLD_ID[0]');
        });

        test('a page\'s asynchronous actions run at once', async () => {
            const { isOpen, release } = holdDialog();
            const advancing = engine.setFieldValueAndAdvance('');
            const dialog = await isOpen;

            assert.equal(await dialog.page.CS.Hash.createMd5Async({ text: 'abc' }), '900150983cd24fb0d6963f7d28e17f72');
            assert.equal(dialog.page.CS.Hash.createMd5({ text: 'abc' }), '900150983cd24fb0d6963f7d28e17f72');

            release();
            await advancing;
        });

        test('another call that runs logic waits for its turn', async () => {
            const { isOpen, release } = holdDialog();
            const order = [];

            const first = engine.setFieldValueAndAdvance('').then(() => order.push('first'));
            await isOpen;

            const second = engine.previousField().then(() => order.push('second'));
            const third = engine.processAction('Hash.createMd5', JSON.stringify({ text: 'abc' })).then(() => order.push('third'));

            await sleep(30);
            assert.deepEqual(order, [], 'nothing continues while the dialog is open');

            release();
            await Promise.all([first, second, third]);
            assert.deepEqual(order, ['first', 'second', 'third']);
        });

        test('the asynchronous actions of one page run in the order in which the page sent them', async () => {
            const { isOpen, release } = holdDialog();
            const advancing = engine.setFieldValueAndAdvance('');
            const dialog = await isOpen;

            const order = [];
            const { CS } = dialog.page;
            await Promise.all([
                CS.File.writeTextAsync({ path: '/tmp/order.txt', text: 'one' }).then(() => order.push(1)),
                CS.File.readTextAsync({ path: '/tmp/order.txt' }).then(text => order.push(text)),
                CS.File.writeTextAsync({ path: '/tmp/order.txt', text: 'two' }).then(() => order.push(3)),
                CS.File.readTextAsync({ path: '/tmp/order.txt' }).then(text => order.push(text)),
            ]);
            assert.deepEqual(order, [1, 'one', 3, 'two']);

            release();
            await advancing;
        });

        test('a dialog opened by a page of the first is closed first', async () => {
            // the first dialog shows an alert with the Action Invoker, which is a second dialog
            const events = [];
            let depth = 0;

            state.onDialog = async dialog => {
                const level = ++depth;
                events.push(`open ${level}`);

                if (level === 1) {
                    await dialog.page.CS.UI.alertAsync({ title: 'Nested', text: 'A dialog from a dialog' });
                    events.push('alert returned');
                }

                dialog.page.CS.UI.closeDialog({ result: { index: 1 } });
                events.push(`close ${level}`);
            };

            const page = await engine.setFieldValueAndAdvance('');
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.deepEqual(events, ['open 1', 'open 2', 'close 2', 'alert returned', 'close 1']);
            assert.match(state.dialogs[1].args.inputData.message, /A dialog from a dialog/);
        });

        test('a call that was answered early continues only after the calls that started later', async () => {
            // The first dialog is closed while the alert that its page opened is still showing. The engine
            // has one stack for both calls, so the first one continues when the second has finished.
            const events = [];
            let depth = 0;
            let closeSecond;

            state.onDialog = async dialog => {
                const level = ++depth;

                if (level === 1) {
                    const alert = dialog.page.CS.UI.alertAsync({ title: 'Nested', text: 'Still open' }).then(() => events.push('alert returned'));
                    await sleep(10);
                    assert.equal(depth, 2, 'the alert is showing');

                    // the host closes the first dialog itself, as when the user dismisses it
                    dialog.open = false;
                    dialog.resolve(JSON.stringify({ index: 1 }));
                    events.push('first answered');

                    await sleep(30);
                    events.push('second closed');
                    closeSecond();
                    await alert;
                } else {
                    await new Promise(resolve => { closeSecond = resolve; });
                    dialog.page.CS.UI.closeDialog({ result: { index: 1 } });
                }
            };

            const advancing = engine.setFieldValueAndAdvance('').then(page => { events.push('first continued'); return page; });
            const page = await advancing;
            await sleep(10);

            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal(events.indexOf('first answered') < events.indexOf('second closed'), true);
            assert.equal(events.indexOf('second closed') < events.indexOf('first continued'), true);
            assert.equal(events.includes('alert returned'), true);
        });
    });

    describe('a page', () => {
        test('with a token that the engine gave it is not questioned', () => {
            const page = new Page(Module, { accessToken: 'token-of-this-page' });
            assert.equal(page.CS.Hash.createMd5({ text: 'abc' }), '900150983cd24fb0d6963f7d28e17f72');
            assert.equal(state.modalDialogs.length, 0);
            page.release();
        });

        test('written for CSPro 7 calls with the token of the object named CSPro, and is not questioned either', () => {
            // The host gives such a page the object named CSPro, which calls the Action Invoker with a token
            // of the engine's own. The page itself was given no token.
            const token = Module.oldCSProJavaScriptInterfaceGetAccessToken();
            assert.match(token, /^\S{8,}$/);
            assert.equal(Module.oldCSProJavaScriptInterfaceGetAccessToken(), token, 'the token stays the same');

            const page = new Page(Module, { accessToken: token, registered: false });
            assert.equal(page.CS.Hash.createMd5({ text: 'abc' }), '900150983cd24fb0d6963f7d28e17f72');
            assert.equal(state.modalDialogs.length, 0);
            page.release();
        });

        test('without a token is allowed when the user agrees', async () => {
            state.modalAnswer = 'yes';
            const page = new Page(Module, { registered: false });

            assert.equal(await page.CS.Hash.createMd5Async({ text: 'abc' }), '900150983cd24fb0d6963f7d28e17f72');
            assert.equal(state.modalDialogs.length, 1);
            assert.equal(state.modalDialogs[0].type, 'yesNo');

            // the user is asked once
            assert.equal(page.CS.Hash.createMd5({ text: 'abc' }), '900150983cd24fb0d6963f7d28e17f72');
            assert.equal(state.modalDialogs.length, 1);
            page.release();
        });

        test('without a token is refused when the user declines', async () => {
            state.modalAnswer = 'no';
            const page = new Page(Module, { registered: false });

            const error = await rejection(page.CS.Hash.createMd5Async({ text: 'abc' }));
            assert.match(error.message, /denied access/);
            assert.throws(() => page.CS.Hash.createMd5({ text: 'abc' }), { message: /denied access/ });
            assert.equal(state.modalDialogs.length, 1);
            page.release();
            state.modalAnswer = 'yes';
        });

        test('gets an exception of the Action Invoker as an error', async () => {
            const page = new Page(Module);
            assert.throws(() => page.CS.File.readText({ path: '/nowhere/missing.txt' }), { name: 'ActionInvokerError' });

            const error = await rejection(page.CS.File.readTextAsync({ path: '/nowhere/missing.txt' }));
            assert.equal(error.name, 'ActionInvokerError');

            assert.throws(() => page.CS.throwException({ message: 'from the page', name: 'PageError' }), { name: 'PageError', message: 'from the page' });
            page.release();
        });

        test('that shows a message with a synchronous call gets what the host can show without waiting', () => {
            const page = new Page(Module);
            page.CS.UI.alert({ title: 'Synchronous', text: 'This cannot wait' });

            assert.equal(state.dialogs.length, 0, 'no HTML dialog');
            assert.equal(state.messages.length, 1);
            assert.equal(state.messages[0].message, 'This cannot wait');
            assert.equal(state.messages[0].title, 'Synchronous');
            assert.equal(state.messages[0].canWait, false);
            page.release();
        });

        test('that asks for a dialog with a synchronous call gets no result, and the user is told why', () => {
            const page = new Page(Module);
            assert.equal(page.CS.Path.selectFile({ title: 'Choose' }), undefined);

            const said = [...state.messages, ...state.modalDialogs].map(shown => shown.message);
            assert.equal(said.length, 1);
            assert.match(said[0], /Path-selectFile/);
            page.release();
        });

        test('sets and reads its display options through the host', async () => {
            const page = new Page(Module);
            assert.equal(page.CS.UI.setDisplayOptions({ width: 400, height: 300 }), true);

            const call = host.callsOf('webview.setDisplayOptions').at(-1);
            assert.equal(call.webViewId, page.id);
            assert.deepEqual(call.displayOptions, { width: 400, height: 300 });

            assert.deepEqual(plain(page.CS.UI.getDisplayOptions()), { width: 320, height: 200, webViewId: page.id });
            page.release();
        });

        test('is not known to the engine after it is released', () => {
            const page = new Page(Module);
            page.release();
            assert.throws(() => page.CS.Hash.createMd5({ text: 'abc' }), { name: 'CSProEngineError', message: /not registered/ });
        });

        test('that is released while its action waits lets the engine go on', async () => {
            // a page shows an alert and is then closed by the host, with the alert still open
            let alertDialog;
            state.onDialog = async dialog => { alertDialog = dialog; };

            const page = new Page(Module);
            const alert = page.CS.UI.alertAsync({ text: 'The page goes away' });
            alert.catch(() => {});
            await sleep(10);
            assert.ok(alertDialog, 'the alert is showing');

            page.release();

            // the host closes what the page had opened
            alertDialog.open = false;
            alertDialog.resolve(null);
            await sleep(20);

            assert.equal(await engine.processAction('Hash.createMd5', JSON.stringify({ text: 'abc' })), '900150983cd24fb0d6963f7d28e17f72');
        });
    });
});
