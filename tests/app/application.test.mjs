// The application as a person uses it: the real page, with the real engine, in a browser without a window.
//
//   npm run test:app
//
// Every test opens the site at an address of its own, so that it starts with empty storage. The tests are
// skipped where no browser is found or the application was not built (support/app.mjs says where it looks).

import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
    FIXTURES, addApplicationFiles, addCase, addExample, backToApplications, caseList, chooseFilesOfDevice, chooseInDialog, chooseResponse,
    click, clickCardButton, clickFrameButton, clickMenu, clickTreeNode, clickTreeOption, endInterview, enginePage, enterPerson,
    fieldTypesFiles, fillHousehold, focused, frameDialog, giveFiles, historyState, hostPanel, menuItems, moved, next, noDialogOnTop,
    onApplications, openExample, openListed, pressBack, pressEnter, pressKey, pressKeys, pressPanel, pressQuestionTextLink, readEngineMessage, setDateParts, setSlider, shownValue, site, sleep, stopQuestionOnTop, treeOptions, treeRows, typeInto, typingLimit, viewerText,
    waitForApplications, waitForCaseList, waitForEngineDialog, waitForEntry, waitForHostDialog, waitForNoDialog, where, whyNotHere,
    withApplication,
} from './support/app.mjs';

const skip = whyNotHere() ?? false;

const TEXT_BOX = 'input.field-input-text.android-style';

const position = async page => (await page.evaluate(where)).position;
const cases = async page => (await page.evaluate(caseList)).cases;

// only the properties that are named are compared
const assertHas = (actual, wanted, message) => assert.deepEqual(Object.fromEntries(Object.keys(wanted).map(key => [key, actual?.[key]])), wanted, message);

describe(`CSEntry in a browser (${site()?.name ?? 'not built'})`, { skip, concurrency: 4 }, () => {

    test('a household of the example is entered, saved, and still there when the page is opened again', () => withApplication(async ({ page, server }) => {
        await waitForApplications(page);
        assert.match(await page.evaluate(() => document.querySelector('.no-apps-message').innerText), /no applications/i);
        assert.match(await page.evaluate(() => window.CSEntry.Module.getInformationForAbout(true)), /^8\.\d+\.\d+/, 'the engine says its version');

        await openExample(page);
        await addCase(page);
        assert.equal(await page.evaluate(focused), TEXT_BOX, 'the cursor is in the first field');

        await page.evaluate(typeInto, 0, '17');
        await next(page);
        assert.equal(await position(page), 'FIRST_NAME[1]');

        // the question text is a page of the engine, in a frame that is as high as its text
        const questionText = await page.evaluate(() => {
            const frame = document.querySelector('#questionnaire-fragment iframe');
            return { path: frame.contentWindow.location.pathname, text: frame.contentDocument.body.innerText, height: frame.offsetHeight, content: frame.contentDocument.documentElement.scrollHeight };
        });
        assert.match(questionText.path, /^\/engine\/[^/]+\/wlfs\//, 'the question text comes from the engine, through the service worker');
        assert.match(questionText.text, /You are entering person 1\./, 'logic filled the question text');
        assert.equal(questionText.height, questionText.content, 'the frame is as high as the question text');

        await enterPerson(page, { first: 'Ada', last: 'Lovelace' });
        const third = await enterPerson(page, { first: 'Bea', last: 'Lovelace', age: '9', sex: 1, relationship: 2, languages: [3], main: 0 });
        assert.equal(third.position, 'FIRST_NAME[3]');

        // a person without a name: the application's message, in the dialog of the engine
        await page.evaluate(click, '#btn-next-field');
        await waitForEngineDialog(page, 'the message');
        await sleep(300);
        const message = await page.evaluate(frameDialog);
        assert.equal(message.url, 'dialogs/errmsg.html');
        assert.match(message.text, /You must enter both a first and last name\./);
        assert.ok(message.frame[1] >= message.content[1], `the frame (${message.frame}) shows the whole dialog (${message.content})`);
        await page.evaluate(clickFrameButton, 'OK');
        await waitForNoDialog(page);

        // the link of the question text runs logic, which asks with a dialog of the engine
        await pressQuestionTextLink(page);
        await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.querySelector('a.list-group-item'), { what: 'the choice dialog' });
        await sleep(350);
        const choice = await page.evaluate(frameDialog);
        assert.match(choice.text, /Are you finished entering household members\?.*End Interview/);
        assert.ok(choice.frame[1] >= choice.content[1], `the frame (${choice.frame}) shows the whole dialog (${choice.content})`);
        await page.evaluate(chooseInDialog, 'End Interview');
        await waitForCaseList(page);

        assert.deepEqual(await cases(page), ['Household #17 | Head: Ada Lovelace']);
        assert.match((await page.evaluate(caseList)).title, /1 Case$/);

        const storage = await page.evaluate(() => ({
            available: window.CSEntry.storage.available, exclusive: window.CSEntry.storage.exclusive, restored: window.CSEntry.storage.restored,
            files: window.CSEntry.Module.FS.readdir('/csentry/applications/Simple CAPI').filter(name => !name.startsWith('.')).sort(),
        }));
        assertHas(storage, { available: true, exclusive: true, restored: true }, 'the browser keeps the files of the page');
        for (const file of ['Simple CAPI Data.csdb', 'Simple CAPI.pen', 'Simple CAPI.pff']) assert.ok(storage.files.includes(file), `${file} is among ${storage.files}`);

        // the page is opened again: what was saved without being asked for is there
        await sleep(1500);
        await page.goto(`${server.origin}/`);
        await page.waitFor(() => !!document.querySelector('.app-list-item'), { timeout: 60000, what: 'the application after the page was opened again' });
        await openListed(page, 'Simple CAPI');
        assert.deepEqual(await cases(page), ['Household #17 | Head: Ada Lovelace']);
    }));

    test('the Back button of the browser closes dialogs and screens, and does not leave an open case', () => withApplication(async ({ page }) => {
        await waitForApplications(page);
        assertHas(await page.evaluate(historyState), { kind: 'base', screen: 'applications' }, 'the list of applications is on the entry that the page was opened with');

        await openExample(page);
        const length = (await page.evaluate(historyState)).length;
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'cases' }, 'the case list is on the entry above');

        await pressBack(page, onApplications, 'the list of applications');
        assertHas(await page.evaluate(historyState), { kind: 'base', screen: 'applications', hash: '#ApplicationsListActivity' }, 'Back on the case list closes the application');
        assert.equal(await page.evaluate(() => window.CSEntry.engine.isApplicationOpen()), false);

        await openListed(page, 'Simple CAPI');
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'cases', length }, 'opening it again adds no entry');

        await addCase(page);
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'entry', warns: true, length }, 'the browser warns before the page is left with a case open');

        await pressBack(page, stopQuestionOnTop, 'the question about the case');
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'entry', layers: 1 }, 'Back in a case asks what to do');
        assert.match((await page.evaluate(hostPanel)).text, /^Stop Adding\?/);

        await pressBack(page, noDialogOnTop, 'the question to close');
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'entry', layers: 0 }, 'Back on the question dismisses it');
        assert.equal(await position(page), 'HOUSEHOLD_ID[0]');

        // a dialog of the engine
        await page.evaluate(typeInto, 0, '23');
        await next(page);
        await enterPerson(page, { first: 'Cy', last: 'Young' });
        await pressQuestionTextLink(page);
        await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.querySelector('a.list-group-item'), { what: 'the choice dialog' });
        await sleep(400);
        assert.equal((await page.evaluate(frameDialog)).focusInFrame, true, 'the dialog has the keyboard');

        await page.evaluate(() => document.querySelector('.cs-layer iframe').contentDocument.querySelector('a.list-group-item:nth-child(2)').click());
        await sleep(300);
        assertHas(await page.evaluate(historyState), { length, layers: 1 }, 'a click on a line of the dialog adds no entry to the history');

        await pressBack(page, noDialogOnTop, 'the dialog of the engine to close');
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'entry', layers: 0, length }, 'Back closes the dialog of the engine');

        // the Close button, and the case is discarded
        await page.evaluate(click, '#btn-close');
        await page.waitFor(() => !!document.querySelector('.cs-panel .cs-choice'), { what: 'the stop question' });
        const stop = await page.evaluate(hostPanel);
        assert.deepEqual(stop.choices, ['Discard Changes', 'Cancel'], 'the choices are the engine\'s, without a second Cancel');
        await page.evaluate(pressPanel, 'Discard Changes');
        await waitForCaseList(page);
        assertHas(await page.evaluate(historyState), { kind: 'top', screen: 'cases', warns: false, layers: 0 }, 'nothing warns any more');
        assert.deepEqual(await cases(page), []);
    }));

    test('cases are inserted, sorted, modified through the case tree, viewed and deleted', () => withApplication(async ({ page }) => {
        await openExample(page);
        await addCase(page);
        await fillHousehold(page, 11, [{ first: 'Ada', last: 'Lovelace' }]);
        await addCase(page);
        await fillHousehold(page, 22, [{ first: 'Bea', last: 'Byron', sex: 1 }]);

        await page.evaluate(clickCardButton, 1, 'Insert');
        await waitForEntry(page);
        await fillHousehold(page, 5, [{ first: 'Di', last: 'Diaz', sex: 1 }]);
        const inFileOrder = ['Household #11 | Head: Ada Lovelace', 'Household #5 | Head: Di Diaz', 'Household #22 | Head: Bea Byron'];
        assert.deepEqual(await cases(page), inFileOrder, 'a case is inserted before the case that was chosen');

        await page.evaluate(() => { const box = document.querySelector('.case-list-activity input[type=search], .case-list-activity .search-input'); box.value = 'Bea'; box.dispatchEvent(new Event('input', { bubbles: true })); });
        await sleep(300);
        assert.deepEqual(await cases(page), ['Household #22 | Head: Bea Byron'], 'the search box filters the list');
        await page.evaluate(() => { const box = document.querySelector('.case-list-activity input[type=search], .case-list-activity .search-input'); box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); });
        await sleep(300);

        assert.ok(await page.evaluate(clickMenu, 'Sort Alphabetically'));
        await sleep(250);
        assert.deepEqual(await cases(page), [...inFileOrder].sort(), 'the list is sorted');
        assert.ok(await page.evaluate(clickMenu, '\u2713 Sort Alphabetically'), 'the menu marks the sorting');
        await sleep(250);
        assert.deepEqual(await cases(page), inFileOrder);

        // modify the first case, going to a field through the case tree
        await page.evaluate(() => document.querySelector('#cases-list .case-card').click());
        await waitForEntry(page);
        await sleep(300);
        assert.ok(await page.evaluate(clickTreeNode, 'Person Roster', 'group-node'));
        await sleep(200);
        assert.ok(await page.evaluate(clickTreeNode, 'Person Roster (1)', 'group-node') || await page.evaluate(clickTreeNode, 'Ada Lovelace', 'group-node'));
        await sleep(200);
        assert.ok(await page.evaluate(clickTreeNode, 'Age', 'field-node'));
        await page.waitFor(`(${where})().position === 'AGE[1]'`, { what: 'the age' });
        assert.equal(await page.evaluate(shownValue), '36', 'the field shows what was entered');

        await page.evaluate(typeInto, 0, '41');
        await next(page);
        assert.equal(await position(page), 'RELATIONSHIP[1]');
        assert.deepEqual(await page.evaluate(shownValue), ['Head of Household'], 'the response that was chosen is marked');

        await page.evaluate(click, '#btn-prev-field');
        await page.waitFor(`(${where})().position === 'AGE[1]'`, { what: 'the age again' });
        assert.equal(await page.evaluate(shownValue), '41', 'Previous goes back to the new value');

        for (let i = 0; i < 10 && await position(page) !== 'FIRST_NAME[2]'; i++) await next(page);
        await endInterview(page);
        assert.deepEqual(await cases(page), inFileOrder, 'the modified case kept its place');

        // the questionnaire of a case
        await page.evaluate(clickCardButton, 0, 'View');
        await page.waitFor(() => /Lovelace|L\s*o\s*v\s*e/.test(document.querySelector('.cs-layer iframe')?.contentDocument?.body?.innerText ?? ''), { timeout: 30000, what: 'the questionnaire view' });
        const view = await page.evaluate(() => ({ title: document.querySelector('.cs-layer .cs-title')?.innerText.split('\n')[0], text: document.querySelector('.cs-layer iframe').contentDocument.body.innerText.replace(/\s+/g, '') }));
        assert.equal(view.title, 'Questionnaire Viewer');
        assert.match(view.text, /AdaLovelace/, 'the view shows the case as it was saved');
        await pressBack(page, noDialogOnTop, 'the view to close');
        assert.deepEqual(await page.evaluate(() => ({ layers: document.querySelectorAll('.cs-layer').length, cases: !!document.querySelector('.case-list-activity') })), { layers: 0, cases: true }, 'Back closes the view');

        // delete: No, then Yes
        await page.evaluate(clickCardButton, 0, 'Delete');
        await waitForHostDialog(page, 'the delete question');
        assert.match((await page.evaluate(hostPanel)).text, /Are you sure that you want to delete "Household #11/);
        await page.evaluate(pressPanel, 'No');
        await sleep(500);
        assert.equal((await cases(page)).length, 3, 'No keeps the case');

        await page.evaluate(clickCardButton, 0, 'Delete');
        await waitForHostDialog(page, 'the delete question');
        await page.evaluate(pressPanel, 'Yes');
        await page.waitFor(() => document.querySelectorAll('#cases-list .case-card').length === 2, { what: 'the list without the case' });
        assert.deepEqual(await cases(page), inFileOrder.slice(1));
    }));

    test('an application is added from files of the device, and asks before its files are replaced', () => withApplication(async ({ page }) => {
        const files = ['WebChecks.pen', 'WebChecks.pff', 'WebChecksNative.pen', 'WebChecksNative.pff'].map(name => path.join(FIXTURES, 'web-checks', name));

        await waitForApplications(page);
        await giveFiles(page, files);
        await chooseFilesOfDevice(page);
        await page.waitFor(() => !document.getElementById('add-app-modal') && document.querySelectorAll('.app-list-item').length === 2, { timeout: 20000, what: 'the two applications in the list' });

        const stored = await page.evaluate(() => window.CSEntry.Module.FS.readdir('/csentry/applications/WebChecks').filter(name => !name.startsWith('.')).sort());
        assert.deepEqual(stored, ['WebChecks.pen', 'WebChecks.pff', 'WebChecksNative.pen', 'WebChecksNative.pff']);

        // the same files again
        await chooseFilesOfDevice(page);
        await waitForHostDialog(page, 'the question');
        assert.match((await page.evaluate(hostPanel)).text, /"WebChecks" was added before\. Replace its files/);
        await page.evaluate(pressPanel, 'No');
        await sleep(400);
        assert.equal(await page.evaluate(() => !!document.querySelector('.cs-panel')), false);
        await page.evaluate(() => document.querySelector('#add-app-modal .modal-close-btn')?.click());

        // the application runs: without an operator ID in its PFF, the engine asks for one
        await page.evaluate(() => [...document.querySelectorAll('.app-list-item')].find(item => !/Native/.test(item.innerText)).click());
        await waitForEngineDialog(page, 'the question for the operator ID');
        const dialog = await page.evaluate(frameDialog);
        assert.equal(dialog.url, 'dialogs/text-input.html');
        assert.match(dialog.text, /Operator ID/i);
    }));

    test('a tool that is not data entry runs to its end, shows its results, and runs the PFF that it names', () => withApplication(async ({ page, server }) => {
        const FOLDER = '/csentry/applications/Join';
        const tool = name => path.join(FIXTURES, 'tools', name);
        const lines = name => page.evaluate(file => window.CSEntry.Module.FS.readFile(file, { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean), `${FOLDER}/${name}`);
        const clickListed = name => page.evaluate(text => [...document.querySelectorAll('.app-list-item')].find(item => item.innerText.includes(text)).click(), name);
        const shown = async title => (await page.waitFor(viewerText, { args: [title], timeout: 30000, what: `${title} in a viewer` })).split(/\r?\n/).map(line => line.trim()).filter(Boolean);

        await addApplicationFiles(page, ['Join.pff', 'JoinAgain.pff', 'Sync.pff', 'first.dat', 'second.dat'].map(tool), 'Join two files');

        // a PFF that asks not to be listed is not
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.app-list-item')].map(item => item.innerText.trim()).sort()), ['A synchronization', 'Join two files']);

        // a kind of application that the engine does not run in CSEntry
        await clickListed('A synchronization');
        await waitForHostDialog(page, 'the refusal');
        assert.match((await page.evaluate(hostPanel)).text, /Application Startup Error.*cannot run the kind of application that Sync\.pff describes/);
        await page.evaluate(pressPanel, 'OK');
        await waitForNoDialog(page);
        assert.equal(await page.evaluate(onApplications), true);

        // the concatenation tool: the engine shows its listing, then its results
        await clickListed('Join two files');

        const listing = await shown('Join.lst');
        assert.ok(listing.includes('Number of files concatenated:  2'), listing.join(' | '));
        assert.ok(listing.includes('Concatenation successful.'), listing.join(' | '));
        assert.match(await page.evaluate(() => document.getElementById('app').innerText), /Running Join\.pff/);
        assertHas(await page.evaluate(historyState), { kind: 'top', layers: 1 });

        // Back closes what is on top, and the tool goes on
        await page.evaluate(() => history.back());
        assert.deepEqual(await shown('joined.dat'), ['1 Ada', '1 Grace', '2 Edsger']);
        await page.evaluate(() => document.querySelector('.cs-frame-panel .cs-close').click());

        // the PFF that the tool names for its end runs next, without showing anything; then the list is back
        await page.waitFor(onApplications, { timeout: 30000, what: 'the list of applications after the tools' });
        assert.equal(await page.evaluate(() => document.querySelectorAll('.cs-layer').length), 0);
        assert.deepEqual(await lines('joined-again.dat'), ['1 Ada', '1 Grace', '2 Edsger', '2 Edsger']);
        assert.ok((await lines('JoinAgain.lst')).includes('Concatenation successful.'));

        // what the tools wrote is kept
        await sleep(1500);
        await page.goto(`${server.origin}/`);
        await page.waitFor(() => !!document.querySelector('.app-list-item'), { timeout: 60000, what: 'the applications after the page was opened again' });
        assert.deepEqual(await lines('joined-again.dat'), ['1 Ada', '1 Grace', '2 Edsger', '2 Edsger']);
    }));

    test('every kind of field takes its value as CSEntry does, and gives it back when the case is modified', () => withApplication(async ({ page }) => {
        const onField = async name => assert.equal(await position(page), `${name}[0]`);

        await addApplicationFiles(page, fieldTypesFiles(), 'Field Types');
        await openListed(page, 'Field Types');
        await addCase(page);

        await onField('FT_ID');
        assert.equal(await page.evaluate(focused), TEXT_BOX, 'the cursor is in the field when the form opens');
        await page.evaluate(typeInto, 0, '7');
        await next(page);

        await onField('FT_TEXT');
        assert.equal(await page.evaluate(focused), TEXT_BOX, 'the cursor is in the next field after a move');
        await page.evaluate(typeInto, 0, 'hello');
        await page.evaluate(pressEnter);
        await moved(page, 'FT_TEXT[0]');

        await onField('FT_UPPER');      // Enter moved on
        await page.evaluate(typeInto, 0, 'abc');
        await next(page);

        await onField('FT_MULTILINE');
        await page.evaluate(typeInto, 0, 'line one\nline two');
        await page.evaluate(pressEnter);
        await sleep(250);
        await onField('FT_MULTILINE');  // Enter is a new line there
        await next(page);

        await onField('FT_NUMBER');
        await page.evaluate(typeInto, 0, '2a1x');
        assert.equal(await page.evaluate(shownValue), '21', 'a number field keeps digits only');

        // The field has three digits. The engine has no room for a number with more, so the box takes none.
        assert.equal(await page.evaluate(typingLimit), 3);
        await page.evaluate(typeInto, 0, '');
        await pressKeys(page, '1234');
        assert.equal(await page.evaluate(shownValue), '123', 'a key that would give the number a digit too many types nothing');
        await page.evaluate(typeInto, 0, '2100');
        assert.equal(await page.evaluate(shownValue), '210', 'and a number that is put in the box whole is cut to the field');

        // Whatever else puts a longer number in the box: the engine does not take it, and the person is told.
        await page.evaluate(() => { document.querySelector('#questionnaire-fragment .field-container input').value = '2100'; });
        await page.evaluate(click, '#btn-next-field');
        await waitForHostDialog(page, 'the refusal of a number with a digit too many');
        assert.match((await page.evaluate(hostPanel)).text, /not a value that the field can hold/);
        await page.evaluate(pressPanel, 'OK');
        await onField('FT_NUMBER');

        await page.evaluate(typeInto, 0, '13');
        await page.evaluate(click, '#btn-next-field');
        assert.equal(await readEngineMessage(page), 'Message (100) 13 is not a number for this field.', 'a message of the application\'s logic');
        await onField('FT_NUMBER');
        await sleep(150);
        assert.equal(await page.evaluate(focused), TEXT_BOX, 'the cursor is back in the field after the message');
        await page.evaluate(typeInto, 0, '200');
        await page.evaluate(click, '#btn-next-field');
        assert.match(await readEngineMessage(page), /out of range/i);
        await onField('FT_NUMBER');
        await page.evaluate(typeInto, 0, '21');
        await next(page);

        await onField('FT_DECIMAL');    // the protected FT_DOUBLE is passed over

        // seven characters with two decimals: four places, the decimal point, two places
        assert.equal(await page.evaluate(typingLimit), 7);
        await page.evaluate(typeInto, 0, '');
        await pressKeys(page, '12345.6');
        assert.equal(await page.evaluate(shownValue), '1234.6', 'the whole part takes no fifth digit');
        await pressKey(page, 'Home', 36);
        await pressKeys(page, '9');
        assert.equal(await page.evaluate(shownValue), '1234.6', 'nor one that is typed in front of the others');
        await pressKey(page, 'End', 35);
        await pressKeys(page, '78');
        assert.equal(await page.evaluate(shownValue), '1234.67', 'and there are two decimals');

        await page.evaluate(typeInto, 0, '12,5');
        assert.equal(await page.evaluate(shownValue), '12.5', 'a comma is taken as the decimal point');
        await next(page);

        await onField('FT_RADIO');
        await page.evaluate(chooseResponse, 0, 'No');
        await sleep(100);
        assert.deepEqual(await page.evaluate(shownValue), ['No']);
        await page.evaluate(chooseResponse, 0, 'Yes');
        await sleep(100);
        assert.deepEqual(await page.evaluate(shownValue), ['Yes'], 'one radio button at a time');
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelectorAll('.value-row .value-label')[2]).color), 'rgb(204, 0, 0)', 'the color that the value set gives a response');
        if (await position(page) === 'FT_RADIO[0]') await next(page);

        await onField('FT_CHECK');
        for (const label of ['Radio', 'Television', 'Telephone', 'Computer']) await page.evaluate(chooseResponse, 0, label);
        await sleep(100);
        assert.deepEqual(await page.evaluate(shownValue), ['Radio', 'Television', 'Telephone'], 'as many check boxes as the field holds');
        await page.evaluate(chooseResponse, 0, 'Television');
        await sleep(100);
        assert.deepEqual(await page.evaluate(shownValue), ['Radio', 'Telephone'], 'a second click takes the mark away');
        await next(page);

        await onField('FT_DROP_DOWN');
        await page.evaluate(chooseResponse, 0, 'South');
        await sleep(100);
        if (await position(page) === 'FT_DROP_DOWN[0]') await next(page);

        await onField('FT_COMBO');
        await page.evaluate(() => document.querySelector('.combobox-dropdown-toggle').click());
        await sleep(100);
        assert.equal(await page.evaluate(() => document.querySelector('.combobox-dropdown-panel').classList.contains('show')), true);
        assert.equal(await page.evaluate(() => document.querySelectorAll('.combobox-dropdown-panel td.value-code').length), 0, 'no column of codes when the application shows none');
        await page.evaluate(() => [...document.querySelectorAll('.combobox-dropdown-panel tr')].find(row => row.innerText.trim() === 'Two').click());
        await sleep(100);
        assert.equal(await page.evaluate(shownValue), '2', 'a line of the list puts its code in the box');
        await page.evaluate(typeInto, 0, '15');
        await next(page);

        await onField('FT_DATE');
        assert.equal(await page.evaluate(() => document.querySelector('.field-container input').type), 'date');
        await page.evaluate(typeInto, 0, '2026-12-27');
        await next(page);

        await onField('FT_MONTH');
        await page.evaluate(setDateParts, ['13', '2024']);
        await page.evaluate(click, '#btn-next-field');
        await waitForHostDialog(page, 'the refusal of month 13');
        assert.match((await page.evaluate(hostPanel)).text, /not a value that the field can hold/);
        await page.evaluate(pressPanel, 'OK');
        await onField('FT_MONTH');
        await page.evaluate(setDateParts, ['5', '2024']);
        await next(page);

        await onField('FT_SLIDER');
        assert.deepEqual(await page.evaluate(shownValue), ['0', '\u2014'], 'a slider has no value until it is moved');
        await page.evaluate(setSlider, '40');
        assert.deepEqual(await page.evaluate(shownValue), ['40', '40']);
        await next(page);

        await onField('FT_TOGGLE');
        await page.evaluate(() => document.querySelector('.toggle-switch').click());
        await sleep(100);
        assert.equal(await page.evaluate(shownValue), 'true');
        if (await position(page) === 'FT_TOGGLE[0]') await next(page);

        await onField('FT_BARCODE');
        assert.equal(await page.evaluate(() => [...document.querySelectorAll('.field-container button')].some(button => button.innerText.trim() === 'Scan')), true);
        await page.evaluate(typeInto, 0, '4006381333931');
        await next(page);

        await onField('FT_LAST');
        await page.evaluate(typeInto, 0, 'end');
        await page.evaluate(pressEnter);
        await waitForCaseList(page);
        assert.equal((await cases(page)).length, 1, 'the case ends after its last field');

        // the case as it was stored
        await page.evaluate(() => document.querySelector('#cases-list .case-card').click());
        await waitForEntry(page);
        await sleep(300);

        const stored = {};

        for (let i = 0; i < 20; i++) {
            const at = await page.evaluate(where);
            stored[at.position.replace(/\[.*/, '')] = await page.evaluate(shownValue);
            if (at.position === 'FT_LAST[0]') break;
            await next(page);
        }

        assert.deepEqual(stored, {
            FT_ID: '7', FT_TEXT: 'hello', FT_UPPER: 'ABC', FT_MULTILINE: 'line one\nline two', FT_NUMBER: '21', FT_DECIMAL: '12.50',
            FT_RADIO: ['Yes'], FT_CHECK: ['Radio', 'Telephone'], FT_DROP_DOWN: ['South'], FT_COMBO: '15', FT_DATE: '2026-12-27',
            FT_MONTH: ['5', '2024'], FT_SLIDER: ['40', '40'], FT_TOGGLE: 'true', FT_BARCODE: '4006381333931', FT_LAST: 'end',
        });
        assert.ok((await page.evaluate(treeRows)).some(row => /Twice the number=42/.test(row)), 'logic gave the protected field its value');
    }));

    test('the case tree shows labels or names, leaves out the fields that were skipped until they are asked for, and scrolls under its header', () => withApplication(async ({ page, server }) => {
        const rows = async () => (await page.evaluate(treeRows)).map(row => row.trim());
        const skipped = () => [...document.querySelectorAll('#navigation-fragment .tree-node.field-color-skipped .node-label')].map(label => label.innerText.trim());

        await addApplicationFiles(page, fieldTypesFiles(), 'Field Types');
        await openListed(page, 'Field Types');
        await addCase(page);
        assert.equal(await page.evaluate(() => window.CSEntry.engine.isSystemControlled()), true, 'the application is system controlled');

        for (const value of ['8', 'hello', 'abc', 'one line', '21', '1.5']) {
            await page.evaluate(typeInto, 0, value);
            await next(page);
        }

        // after this answer, the logic of the application skips the check boxes
        assert.equal(await position(page), 'FT_RADIO[0]');
        await page.evaluate(chooseResponse, 0, 'Does not know');
        await sleep(250);
        if (await position(page) === 'FT_RADIO[0]') await next(page);
        assert.equal(await position(page), 'FT_DROP_DOWN[0]', 'the field after the one that was skipped');

        // as in the Android CSEntry: labels, and no field that was skipped
        assert.deepEqual(await page.evaluate(treeOptions), ['Show Names', 'Show Skipped Fields']);
        let shown = await rows();
        assert.ok(shown.includes('Radio buttons=Does not know') && shown.includes('Drop-down list <'), `the fields that were passed: ${shown.join(' | ')}`);
        assert.ok(!shown.includes('Check boxes'), 'the field that was skipped is left out');

        assert.equal(await page.evaluate(clickTreeOption, 'Show Skipped Fields'), true);
        shown = await rows();
        assert.equal(shown[shown.indexOf('Radio buttons=Does not know') + 1], 'Check boxes', 'the field that was skipped, at its place');
        assert.deepEqual(await page.evaluate(skipped), ['Check boxes'], 'and it is marked as skipped');
        assert.deepEqual(await page.evaluate(treeOptions), ['Show Names', 'Hide Skipped Fields']);

        assert.equal(await page.evaluate(clickTreeOption, 'Show Names'), true);
        shown = await rows();
        assert.equal(shown[0], 'FT_LEVEL');
        assert.deepEqual(shown.slice(shown.indexOf('FT_RADIO=Does not know'), shown.indexOf('FT_RADIO=Does not know') + 3), ['FT_RADIO=Does not know', 'FT_CHECK', 'FT_DROP_DOWN <'],
                         'names in the place of labels, and the values as before');
        assert.deepEqual(await page.evaluate(treeOptions), ['Show Labels', 'Hide Skipped Fields']);

        // the header of the tree stays where it is, and the tree scrolls by itself so that the current field is in view
        const panel = await page.evaluate(() => {
            const box = selector => document.querySelector(selector).getBoundingClientRect();
            const sidebar = document.getElementById('navigation-sidebar');
            const tree = box('#navigation-fragment .case-tree');
            const current = box('#navigation-fragment .current-node');

            return {
                headerAtTheTop: Math.round(box('#navigation-fragment .navigation-header').top) === Math.round(box('#navigation-sidebar').top),
                panelCutsTheTreeOff: sidebar.scrollHeight > sidebar.clientHeight,
                treeEndsInThePanel: Math.round(tree.bottom) <= Math.round(box('#navigation-sidebar').bottom),
                currentFieldInView: current.top >= tree.top - 1 && current.bottom <= tree.bottom + 1,
            };
        });
        assert.deepEqual(panel, { headerAtTheTop: true, panelCutsTheTreeOff: false, treeEndsInThePanel: true, currentFieldInView: true });

        // the search of the tree looks at what the tree shows
        const search = text => {
            const box = document.querySelector('#navigation-fragment input[type=search]');
            box.value = text;
            box.dispatchEvent(new Event('input', { bubbles: true }));
        };
        await page.evaluate(search, 'ft_ch');
        assert.equal((await rows()).at(-1), 'FT_CHECK');
        await page.evaluate(search, '');

        // the browser keeps both choices: they are there for the next case, after the page was opened again
        await page.evaluate(click, '#btn-close');
        await page.waitFor(() => !!document.querySelector('.cs-panel .cs-choice'), { what: 'the stop question' });
        await page.evaluate(pressPanel, 'Discard Changes');
        await waitForCaseList(page);

        await page.goto(`${server.origin}/`);
        await page.waitFor(() => !!document.querySelector('.app-list-item'), { timeout: 60000, what: 'the applications after the page was opened again' });
        await openListed(page, 'Field Types');
        await addCase(page);
        assert.equal((await rows())[0], 'FT_LEVEL', 'names, as the user chose before');
        assert.deepEqual(await page.evaluate(treeOptions), ['Show Labels', 'Hide Skipped Fields']);

        assert.equal(await page.evaluate(clickTreeOption, 'Show Labels'), true);
        assert.equal((await rows())[0], 'Field Types');
    }));

    test('notes, occurrences, the controls of the form and partial save work from the menu of a case', () => withApplication(async ({ page }) => {
        const writeNote = text => {
            const content = document.querySelector('.cs-layer iframe').contentDocument;
            const box = content.getElementById('noteTextarea');
            const before = box.value;
            box.value = text;
            box.dispatchEvent(new Event('input', { bubbles: true }));
            content.getElementById('okButton').click();
            return before;
        };

        await openExample(page);
        await addCase(page);
        assert.deepEqual(await page.evaluate(menuItems), ['Edit Field Note', 'Edit Case Note', 'Review Notes', 'Advance to End', 'Insert Occurrence', 'Add Occurrence After',
                                                         'Delete Occurrence', 'Hide Navigation Controls', 'Hide Case Tree', 'View Questionnaire', 'Help']);

        await page.evaluate(typeInto, 0, '44');
        await next(page);
        await enterPerson(page, { first: 'Dee', last: 'Dunn' });
        await enterPerson(page, { first: 'Eve', last: 'Evans', sex: 1, relationship: 1 });
        assert.equal(await position(page), 'FIRST_NAME[3]');

        // notes
        await page.evaluate(clickMenu, 'Edit Field Note');
        await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.getElementById('noteTextarea'), { what: 'the note dialog' });
        assert.equal(await page.evaluate(writeNote, 'a note of the field'), '');
        await waitForNoDialog(page);
        await sleep(300);
        assert.equal(await position(page), 'FIRST_NAME[3]', 'the field stays where it was');
        assert.equal(await page.evaluate(() => document.querySelector('#questionnaire-fragment .field-note-button').classList.contains('has-note')), true, 'the field shows that it has a note');

        await page.evaluate(clickMenu, 'Edit Field Note');
        await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.getElementById('noteTextarea'), { what: 'the note dialog' });
        assert.equal(await page.evaluate(writeNote, 'a note of the field, changed'), 'a note of the field', 'the note is there to be edited');
        await waitForNoDialog(page);
        await sleep(200);

        await page.evaluate(clickMenu, 'Edit Case Note');
        await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.getElementById('noteTextarea'), { what: 'the case note dialog' });
        await page.evaluate(writeNote, 'a note of the case');
        await waitForNoDialog(page);
        await sleep(200);

        await page.evaluate(clickMenu, 'Review Notes');
        await page.waitFor(() => /a note of the case/.test(document.querySelector('.cs-layer iframe')?.contentDocument?.body?.innerText ?? ''), { what: 'the review of the notes' });
        assert.match((await page.evaluate(frameDialog)).text, /a note of the field, changed/);
        await pressBack(page, noDialogOnTop, 'the review to close');
        assert.equal(await position(page), 'FIRST_NAME[3]', 'Back closes the review, and the case stays open');

        // occurrences of the roster, from the first person
        assert.ok(await page.evaluate(clickTreeNode, 'Dee Dunn'));
        await sleep(400);
        assert.ok(await page.evaluate(clickTreeNode, 'First Name'));
        await page.waitFor(`(${where})().position === 'FIRST_NAME[1]'`, { what: 'the first person' });

        const afterMenu = async line => { assert.ok(await page.evaluate(clickMenu, line)); await sleep(900); return page.evaluate(enginePage); };
        assert.deepEqual(await afterMenu('Insert Occurrence'), ['FIRST_NAME[1]=', 'LAST_NAME[1]='], 'room is made before the person');
        assert.deepEqual(await afterMenu('Delete Occurrence'), ['FIRST_NAME[1]=Dee', 'LAST_NAME[1]=Dunn'], 'and taken away again');
        assert.deepEqual(await afterMenu('Add Occurrence After'), ['FIRST_NAME[2]=', 'LAST_NAME[2]='], 'room is made after the person');
        await afterMenu('Delete Occurrence');
        assert.ok(await page.evaluate(clickTreeNode, 'Eve Evans'));
        await sleep(400);
        assert.deepEqual((await page.evaluate(treeRows)).filter(row => /First Name=/.test(row)).map(row => row.trim().replace(' <', '')), ['First Name=Dee', 'First Name=Eve'], 'the persons are as they were');

        // advance to end stops at what is not entered yet
        assert.ok(await page.evaluate(clickMenu, 'Advance to End'));
        assert.match(await readEngineMessage(page), /You must enter both a first and last name\./);
        assert.equal(await position(page), 'FIRST_NAME[3]');

        // the buttons under the form, and the case tree
        const footerShown = () => document.querySelector('.entry-footer').offsetHeight > 0;
        const treeShown = () => document.getElementById('navigation-sidebar').offsetWidth > 0;
        assert.equal(await page.evaluate(footerShown), true);
        await page.evaluate(clickMenu, 'Hide Navigation Controls');
        await sleep(200);
        assert.equal(await page.evaluate(footerShown), false);
        assert.ok(await page.evaluate(clickMenu, 'Show Navigation Controls'));
        await sleep(200);
        assert.equal(await page.evaluate(footerShown), true);

        assert.equal(await page.evaluate(treeShown), true);
        await page.evaluate(clickMenu, 'Hide Case Tree');
        await sleep(900);
        assert.equal(await page.evaluate(treeShown), false);
        assert.ok(await page.evaluate(clickMenu, 'Show Case Tree'));
        await sleep(900);
        assert.equal(await page.evaluate(treeShown), true);

        // the questionnaire of the case that is open
        await page.evaluate(clickMenu, 'View Questionnaire');
        await page.waitFor(() => /Simple CAPI/.test(document.querySelector('.cs-layer iframe')?.contentDocument?.body?.innerText ?? ''), { timeout: 30000, what: 'the questionnaire view' });
        await pressBack(page, noDialogOnTop, 'the view to close');
        assert.equal((await page.evaluate(where)).screen, 'entry', 'Back closes the view, and the case stays open');

        // the example does not allow a case to be saved before its end
        await page.evaluate(click, '#btn-save');
        await waitForHostDialog(page);
        assert.match((await page.evaluate(hostPanel)).text, /does not allow a case to be saved before it is complete/);
        await page.evaluate(pressPanel, 'OK');
        await sleep(600);
        await page.evaluate(click, '#btn-close');
        await page.waitFor(() => !!document.querySelector('.cs-panel .cs-choice'), { what: 'the stop question' });
        await page.evaluate(pressPanel, 'Discard Changes');
        await waitForCaseList(page);
        await backToApplications(page);

        // an application that allows it
        await addApplicationFiles(page, fieldTypesFiles(), 'Field Types');
        await openListed(page, 'Field Types');
        await addCase(page);
        assert.ok((await page.evaluate(menuItems)).includes('Partial Save'));
        await page.evaluate(typeInto, 0, '9');
        await next(page);
        await page.evaluate(typeInto, 0, 'half done');
        await next(page);

        await page.evaluate(click, '#btn-save');
        await waitForHostDialog(page);
        assert.match((await page.evaluate(hostPanel)).text, /The current case has been saved/);
        await page.evaluate(pressPanel, 'OK');
        await sleep(600);

        await page.evaluate(click, '#btn-close');
        await page.waitFor(() => !!document.querySelector('.cs-panel .cs-choice'), { what: 'the stop question' });
        assert.deepEqual((await page.evaluate(hostPanel)).choices, ['Partial Save', 'Discard Changes', 'Cancel']);
        await page.evaluate(pressPanel, 'Partial Save');
        await waitForCaseList(page);

        const filter = name => [...document.querySelectorAll('.btn-filter')].find(button => button.innerText.trim() === name).click();
        const listed = () => [...document.querySelectorAll('#cases-list .case-card')].map(card => !!card.querySelector('.badge-partial'));
        assert.deepEqual(await page.evaluate(listed), [true], 'the case is marked as partial');
        await page.evaluate(filter, 'Complete');
        await sleep(200);
        assert.deepEqual(await page.evaluate(listed), []);
        await page.evaluate(filter, 'Partial');
        await sleep(200);
        assert.deepEqual(await page.evaluate(listed), [true]);

        // it is opened where it was left
        await page.evaluate(() => document.querySelector('#cases-list .case-card').click());
        await waitForHostDialog(page, 'the question about the last position');
        assert.match((await page.evaluate(hostPanel)).text, /partially saved case\. Do you want to go to the last position\?/);
        await page.evaluate(pressPanel, 'Yes');
        await page.waitFor(`(${where})().position === 'FT_UPPER[0]'`, { timeout: 20000, what: 'the place where the case was left' });
        assert.ok((await page.evaluate(treeRows)).some(row => /Text=half done/.test(row)), 'with what was entered before');
    }));

    test('a sign-in with a service comes back to the page with the code that the service gave', () => withApplication(async ({ page, server }) => {
        await waitForApplications(page);

        const answer = await page.evaluate(endpoint => window.CSEntry.host['oauth2.authorize'](
            { clientName: 'Test service', clientId: 'the-client', authorizationEndpoint: endpoint, parameters: { scope: 'files' } }, { canWait: true }), `${server.origin}/authorize`);

        assert.deepEqual(answer, { authorizationCode: 'code-for-the-client-files', redirectUri: `${server.origin}/oauth2-callback.html` });
        assert.equal(await page.evaluate(() => !!document.querySelector('.cs-layer')), false, 'the dialog that waited is closed');
    }, {
        routes: {
            // a service that signs everybody in: it sends the browser back with a code, as OAuth 2.0 has it
            '/authorize': (request, response) => {
                const asked = new URL(request.url, 'http://localhost').searchParams;
                const back = new URL(asked.get('redirect_uri'));

                back.searchParams.set('code', `code-for-${asked.get('client_id')}-${asked.get('scope')}`);
                back.searchParams.set('state', asked.get('state'));
                response.writeHead(asked.get('response_type') === 'code' ? 302 : 400, { Location: back.href }).end();
            },
        },
    }));

    test('the settings show the files of the page, delete them, and clear everything', () => withApplication(async ({ page }) => {
        const browser = () => ({
            open: !!document.getElementById('opfs-browser-modal'),
            path: document.getElementById('opfs-breadcrumb')?.innerText.replace(/\s+/g, ' '),
            files: [...document.querySelectorAll('#opfs-file-list .opfs-file-item')].map(row => row.querySelector('.opfs-file-name').innerText + (row.querySelector('.opfs-file-icon.folder') ? '/' : '')),
        });
        const clickItem = title => [...document.querySelectorAll('.settings-item')].find(item => item.querySelector('.settings-item-title')?.innerText === title).click();
        const openFolder = name => [...document.querySelectorAll('#opfs-file-list .folder-name')].find(folder => folder.innerText === name).click();
        const tick = name => [...document.querySelectorAll('#opfs-file-list .opfs-file-item')].find(row => row.querySelector('.opfs-file-name').innerText === name).querySelector('.opfs-file-checkbox').click();
        const tool = text => [...document.querySelectorAll('#opfs-browser-modal .opfs-tool-btn')].find(button => button.innerText.trim() === text).click();
        const openExampleFolder = async () => {
            await page.evaluate(clickItem, 'Browse Files');
            await page.waitFor(() => document.querySelectorAll('#opfs-file-list .opfs-file-item').length > 0, { what: 'the file browser' });
            await page.evaluate(openFolder, 'applications');
            await page.waitFor(() => !!document.querySelector('#opfs-file-list .folder-name') && /applications$/.test(document.getElementById('opfs-breadcrumb').innerText.replace(/\s+/g, ' ').trim()), { what: 'the applications folder' });
            await page.evaluate(openFolder, 'Simple CAPI');
            await page.waitFor(() => /Simple CAPI$/.test(document.getElementById('opfs-breadcrumb').innerText.replace(/\s+/g, ' ').trim()), { what: 'the folder of the example' });
            await sleep(200);
        };

        await openExample(page);
        await addCase(page);
        await fillHousehold(page, 11, [{ first: 'Ada', last: 'Lovelace' }]);
        await backToApplications(page);

        assert.ok(await page.evaluate(clickMenu, 'Settings'));
        await page.waitFor(() => !!document.querySelector('.settings-activity'), { what: 'the settings' });
        assertHas(await page.evaluate(historyState), { kind: 'top', hash: '#SettingsActivity' });
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.settings-section .section-title')].map(title => title.innerText.toUpperCase())), ['GENERAL', 'SYNCHRONIZATION', 'STORAGE', 'ABOUT']);
        assert.match(await page.evaluate(() => document.querySelector('.settings-activity').innerText), /CSPro engine 8\.\d+\.\d+/);

        // the files
        await page.evaluate(clickItem, 'Browse Files');
        await page.waitFor(() => document.querySelectorAll('#opfs-file-list .opfs-file-item').length > 0, { what: 'the file browser' });
        assert.deepEqual((await page.evaluate(browser)).files.filter(name => name !== '.settings/' && name !== 'downloads/'), ['applications/']);
        await pressBack(page, () => !document.getElementById('opfs-browser-modal') && history.state?.csentry === 'top', 'the file browser to close');
        assert.deepEqual(await page.evaluate(() => ({ browser: !!document.getElementById('opfs-browser-modal'), settings: !!document.querySelector('.settings-activity') })), { browser: false, settings: true }, 'Back closes the file browser only');

        await openExampleFolder();
        assert.deepEqual((await page.evaluate(browser)).files.sort(), ['Simple CAPI Data.csdb', 'Simple CAPI.pen', 'Simple CAPI.pff']);

        await page.evaluate(tick, 'Simple CAPI Data.csdb');
        await sleep(100);
        await page.evaluate(tool, 'Delete');
        await waitForHostDialog(page, 'the delete question');
        assert.match((await page.evaluate(hostPanel)).text, /Delete "Simple CAPI Data\.csdb"\? This cannot be undone\./);
        await page.evaluate(pressPanel, 'No');
        await sleep(400);
        assert.ok((await page.evaluate(browser)).files.includes('Simple CAPI Data.csdb'), 'No keeps the file');

        if (!await page.evaluate(() => [...document.querySelectorAll('#opfs-file-list .opfs-file-checkbox')].some(box => box.checked))) await page.evaluate(tick, 'Simple CAPI Data.csdb');
        await page.evaluate(tool, 'Delete');
        await waitForHostDialog(page, 'the delete question');
        await page.evaluate(pressPanel, 'Yes');
        await page.waitFor(() => ![...document.querySelectorAll('#opfs-file-list .opfs-file-name')].some(name => name.innerText === 'Simple CAPI Data.csdb'), { what: 'the folder without the file' });
        assert.equal(await page.evaluate(() => window.CSEntry.Module.FS.analyzePath('/csentry/applications/Simple CAPI/Simple CAPI Data.csdb').exists), false);
        await page.evaluate(() => document.querySelector('#opfs-browser-modal .modal-close-btn').click());
        await sleep(200);

        // a setting is kept
        const hidden = () => ({ checked: document.getElementById('setting-show-hidden').checked, stored: localStorage.getItem('csentry.showHiddenApplications') });
        assertHas(await page.evaluate(hidden), { checked: false });
        await page.evaluate(() => document.getElementById('setting-show-hidden').click());
        await sleep(150);
        assert.deepEqual(await page.evaluate(hidden), { checked: true, stored: 'true' });

        await page.evaluate(clickItem, 'Clear Credentials');
        await waitForHostDialog(page);
        assert.match((await page.evaluate(hostPanel)).text, /There are no saved credentials\./);
        await page.evaluate(pressPanel, 'OK');
        await sleep(200);

        // everything is cleared: No, then Yes
        await page.evaluate(clickItem, 'Clear All Data');
        await waitForHostDialog(page, 'the question');
        assert.match((await page.evaluate(hostPanel)).text, /Remove everything\?/);
        await page.evaluate(pressPanel, 'No');
        await sleep(400);
        assert.equal(await page.evaluate(() => window.CSEntry.Module.FS.analyzePath('/csentry/applications/Simple CAPI/Simple CAPI.pen').exists), true, 'No clears nothing');

        await page.evaluate(clickItem, 'Clear All Data');
        await waitForHostDialog(page, 'the question');
        await page.evaluate(pressPanel, 'Yes');
        await page.waitFor(() => /Everything was removed/.test(document.querySelector('.cs-panel')?.innerText ?? ''), { timeout: 20000, what: 'the report' });
        await page.evaluate(() => { window.pageBeforeItStartedAgain = true; });
        await page.evaluate(pressPanel, 'OK');
        await page.waitFor(() => !window.pageBeforeItStartedAgain && !!document.querySelector('.no-apps-message, .app-list-item'), { timeout: 60000, what: 'the page after it started again' });

        assert.deepEqual(await page.evaluate(() => ({ none: !!document.querySelector('.no-apps-message'), listed: document.querySelectorAll('.app-list-item').length })), { none: true, listed: 0 });
        assertHas(await page.evaluate(historyState), { kind: 'base', screen: 'applications' });
        assert.equal(await page.evaluate(() => window.CSEntry.Module.FS.analyzePath('/csentry/applications/Simple CAPI').exists), false);
    }));
});
