// A case from start to finish on the example application: add, check, save, list, modify, delete.
// The tests of this file run in order and each continues where the one before it stopped.

import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import {
    createHost, cswebServer, currentField, dialogs, enterHousehold, enterPerson, fieldPosition, findNode, Levels, levelsProblem,
    loadEngine, messageServices, openLevels, openSimpleCapi, person, rejection, SimpleCapi,
} from './support/engine.mjs';

const fieldNames = page => page.fields.map(field => field.name);
const occurrences = tree => findNode(tree, 'PERSON_ROSTER').children;
const valuesOf = occurrence => Object.fromEntries(occurrence.children.map(node => [node.name, node.value]));
const firstNames = tree => occurrences(tree).map(occurrence => valuesOf(occurrence).FIRST_NAME.trim());

describe('data entry on Simple CAPI', () => {
    let Module, engine;
    const messages = [];

    before(async () => {
        ({ Module, engine } = await openSimpleCapi(createHost(messageServices(messages))));
    });

    test('the application describes itself', async () => {
        assert.equal(engine.isApplicationOpen(), true);
        assert.equal(engine.getApplicationDescription(), 'Simple CAPI (Sample Questionnaire)');
        assert.equal(engine.isSystemControlled(), true);
        assert.equal(engine.containsMultipleLanguages(), false);
        assert.equal(engine.getAskOpIDFlag(), false);
        assert.equal(engine.getShowCaseTreeFlag(), true);
        assert.equal(engine.allowsPartialSave(), false);
        assert.equal(engine.hasSync(), false);
        assert.equal(engine.hasPersistentFields(), false);
        assert.equal(Module.useHtmlDialogs(), true);

        for (const flag of ['getAddLockFlag', 'getModifyLockFlag', 'getDeleteLockFlag', 'getViewLockFlag', 'getCaseListingLockFlag']) {
            assert.equal(engine[flag](), false, flag);
        }

        assert.deepEqual(engine.getStartableLevelIndexes(), [0]);
        assert.equal(engine.getLevelLabel(0), 'Simple CAPI Level');
        assert.deepEqual(engine.getSequentialCaseIds(), []);
        assert.deepEqual(await engine.queryPffStartMode(), { action: 'none', modifyCasePosition: 0, levelIndex: 0, errorMessage: '' });
        assert.deepEqual(engine.getMappingOptions(), { latitudeItem: '', longitudeItem: '' });
    });

    test('the forms are described for a page that draws them', () => {
        const formData = engine.getFormData();
        assert.equal(formData.success, true);
        assert.equal(formData.applicationName, 'SIMPLECAPI');

        const form = formData.formFiles[0].forms[0];
        assert.equal(form.fields[0].name, 'HOUSEHOLD_ID');

        const roster = form.rosters[0];
        assert.equal(roster.name, 'PERSON_ROSTER');
        assert.equal(roster.maxOccurrences, 20);

        const rosterFields = roster.columns.flatMap(column => column.fields.map(field => field.name));
        assert.deepEqual(rosterFields, ['FIRST_NAME', 'LAST_NAME', 'SEX', 'AGE', 'RELATIONSHIP', 'LITERATE', 'LANGUAGES_SPOKEN',
                                        'LANGUAGES_SPOKEN_OTHER', 'MAIN_LANGUAGE']);
    });

    describe('adding a case', () => {
        let page;

        test('starts on the first field', async () => {
            assert.equal(engine.getCurrentPage(), null);
            assert.equal(await engine.start(), true);

            page = engine.getCurrentPage();
            assert.deepEqual(fieldNames(page), ['HOUSEHOLD_ID']);
            assert.equal(page.currentFieldIndex, 0);
            assert.equal(page.isSystemControlled, true);

            const field = currentField(page);
            assert.equal(field.label, 'Household ID');
            assert.equal(field.isNumeric, true);
            assert.equal(field.integerPartLength, 4);
            assert.equal(field.isReadOnly, false);
            assert.equal('numericValue' in field, false, 'a blank numeric field has no value');
        });

        test('serves the question text of the field as a file', () => {
            const { questionTextUrl } = currentField(page);
            assert.match(questionTextUrl, /^http:\/\/localhost\/wlfs\//);

            const file = Module.getVirtualFile(questionTextUrl);
            assert.ok(file.content instanceof Uint8Array);
            assert.match(file.contentType, /^text\/html/);

            const html = Module.getVirtualFileContent(questionTextUrl);
            assert.equal(html.length > 0 && file.content.length > 0, true);
            assert.match(html, /^<!doctype html>/i);

            // the same file by the part of its URL that follows the server's address
            assert.equal(Module.getVirtualFileContent(questionTextUrl.replace('http://localhost/', '')), html);

            const questionText = engine.getQuestionText();
            assert.equal(questionText.fieldName, 'HOUSEHOLD_ID');
            assert.equal(questionText.questionTextHtml, html);
        });

        test('refuses a value that is out of range, and says why', async () => {
            messages.length = 0;
            page = await engine.setFieldValueAndAdvance('');
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal(messages.length, 1);
            assert.match(messages[0], /Out of range/);
        });

        test('shows the fields of a block together', async () => {
            page = await engine.setFieldValueAndAdvance('17');
            assert.equal(page.blockName, 'NAME_BLOCK');
            assert.deepEqual(fieldNames(page), ['FIRST_NAME', 'LAST_NAME']);
            assert.equal(fieldPosition(page), 'FIRST_NAME[1]');
            assert.equal(currentField(page).alphaLength, 25);
        });

        test('takes values for the field that is being entered and for the others on the page', async () => {
            assert.equal(engine.setFieldValueByName('LAST_NAME', 'Lovelace'), true);
            assert.equal(engine.setFieldValue('Ada'), true);

            const values = engine.getCurrentPage().fields.map(field => field.alphaValue.trim());
            assert.deepEqual(values, ['Ada', 'Lovelace']);

            page = await engine.setFieldValueAndAdvance('Ada');
            assert.equal(fieldPosition(page), 'LAST_NAME[1]');
            page = await engine.setFieldValueAndAdvance('Lovelace');
            assert.equal(fieldPosition(page), 'SEX[1]');
        });

        test('gives the responses of a field with a value set', () => {
            const field = currentField(page);
            assert.deepEqual(field.responses.map(response => [response.code, response.label]), [['1', 'Male'], ['2', 'Female']]);
            assert.equal(page.occurrenceLabel, 'Ada Lovelace');
        });

        test('enters the rest of the person, with a value set that logic made', async () => {
            const answers = person('Ada', '1');

            for (const name of ['SEX', 'AGE', 'RELATIONSHIP', 'LITERATE']) {
                assert.equal(currentField(page).name, name);
                page = await engine.setFieldValueAndAdvance(answers[name]);
            }

            // a check box field: several codes in one value
            assert.equal(currentField(page).name, 'LANGUAGES_SPOKEN');
            assert.equal(currentField(page).maxCheckboxSelections, 14);
            page = await engine.setFieldValueAndAdvance('0405');
            page = await engine.setFieldValueAndAdvance('');

            // the application offers only the languages that the person speaks
            assert.equal(currentField(page).name, 'MAIN_LANGUAGE');
            assert.deepEqual(currentField(page).responses.map(response => response.code), ['04', '05']);

            page = await engine.setFieldValueAndAdvance('04');
            assert.equal(fieldPosition(page), 'FIRST_NAME[2]');
        });

        test('runs the application\'s consistency checks', async () => {
            // a household has one head
            const answers = person('Bea', '1');

            while (currentField(page).name !== 'RELATIONSHIP') {
                page = await engine.setFieldValueAndAdvance(answers[currentField(page).name]);
            }

            messages.length = 0;
            page = await engine.setFieldValueAndAdvance('1');
            assert.equal(fieldPosition(page), 'RELATIONSHIP[2]', 'the field is asked again');
            assert.equal(messages.length, 1);

            page = await engine.setFieldValueAndAdvance('2');
            assert.equal(fieldPosition(page), 'LITERATE[2]');
        });

        test('moves back and forward', async () => {
            page = await engine.previousField();
            assert.equal(fieldPosition(page), 'RELATIONSHIP[2]');
            assert.equal(currentField(page).numericValue, 2);

            page = await engine.nextField();
            assert.equal(fieldPosition(page), 'LITERATE[2]');
        });

        test('goes to a field that the user chooses', async () => {
            const household = findNode(engine.getCaseTree(), 'HOUSEHOLD_ID');
            page = await engine.goToField(household.fieldSymbol, 0, 0, 0);
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal(currentField(page).numericValue, 17);

            // and forward again, as far as the data that was entered allows
            const age = findNode(engine.getCaseTree(), 'AGE');
            page = await engine.goToField(age.fieldSymbol, 1, 0, 0);
            assert.equal(fieldPosition(page), 'AGE[1]');

            const literate = occurrences(engine.getCaseTree())[1].children.find(node => node.name === 'LITERATE');
            page = await engine.goToField(literate.fieldSymbol, 2, 0, 0);
            assert.equal(fieldPosition(page), 'LITERATE[2]');
        });

        test('keeps notes on fields', async () => {
            assert.deepEqual(engine.getAllNotes(), []);
            engine.setFieldNote('LITERATE', 'Asked twice');

            const notes = engine.getAllNotes();
            assert.equal(notes.length, 1);
            assert.equal(notes[0].note, 'Asked twice');
            assert.equal(notes[0].isFieldNote, true);
            assert.equal(notes[0].label, 'Literate(2)');
            assert.equal(engine.getCurrentPage().fields[0].note, 'Asked twice');

            await engine.deleteNote(notes[0].index);
            assert.deepEqual(engine.getAllNotes(), []);

            // a note of no text is no note
            engine.setFieldNote('LITERATE', 'Asked again');
            assert.equal(engine.getAllNotes().length, 1);
            engine.setFieldNote('LITERATE', '');
            assert.deepEqual(engine.getAllNotes(), []);
            assert.equal(engine.getCurrentPage().fields[0].note, '');
        });

        test('shows the case as a tree while it is entered', async () => {
            const answers = person('Bea', '2');

            while (fieldPosition(page) !== 'FIRST_NAME[3]') {
                page = await engine.setFieldValueAndAdvance(answers[currentField(page).name]);
            }

            const tree = engine.getCaseTree();
            assert.equal(findNode(tree, 'HOUSEHOLD_ID').value, '17');

            const people = occurrences(tree);
            assert.equal(people.length, 3, 'two people and the occurrence that is being entered');
            assert.equal(people[0].label, 'Ada Lovelace');
            assert.equal(valuesOf(people[0]).RELATIONSHIP, 'Head of Household');
            assert.equal(valuesOf(people[1]).FIRST_NAME.trim(), 'Bea');
        });

        test('ends when the roster is ended, and is saved', async () => {
            assert.equal(await engine.endGroup(), null);
            assert.equal(engine.getCurrentPage(), null);
            await engine.onStop();

            const cases = engine.getSequentialCaseIds();
            assert.equal(cases.length, 1);
            assert.equal(cases[0].label, 'Household #17 | Head: Ada Lovelace');
            assert.equal(cases[0].key, '0017');
            assert.equal(cases[0].isPartial, false);
            assert.equal(cases[0].levelLabel, 'Simple CAPI Level');
            assert.ok(Module.FS.stat(SimpleCapi.data).size > 0, 'the data file is written');
        });
    });

    describe('modifying a case', () => {
        let position;
        let page;

        test('opens the case that was saved', async () => {
            position = engine.getSequentialCaseIds()[0].position;
            assert.equal(await engine.modifyCase(position), true);

            page = engine.getCurrentPage();
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal(currentField(page).numericValue, 17);

            // (the application labels an occurrence when its fields are entered, so a case that was
            // just opened shows the labels of the roster)
            const people = occurrences(engine.getCaseTree());
            assert.deepEqual(people.map(occurrence => occurrence.label), ['Person Roster (1)', 'Person Roster (2)']);
            assert.deepEqual(firstNames(engine.getCaseTree()), ['Ada', 'Bea']);
            assert.deepEqual(valuesOf(people[1]), {
                FIRST_NAME: 'Bea', LAST_NAME: 'Lovelace', SEX: 'Female', AGE: '36', RELATIONSHIP: 'Spouse / Partner',
                LITERATE: 'Yes', LANGUAGES_SPOKEN: 'English, French (Français)', LANGUAGES_SPOKEN_OTHER: '', MAIN_LANGUAGE: 'English',
            });
        });

        test('changes a value and adds a person', async () => {
            const age = occurrences(engine.getCaseTree())[1].children.find(node => node.name === 'AGE');
            page = await engine.goToField(age.fieldSymbol, 2, 0, 0);
            assert.equal(fieldPosition(page), 'AGE[2]');
            page = await engine.setFieldValueAndAdvance('41');

            // through the rest of the second person, keeping what was entered
            while (fieldPosition(page) !== 'FIRST_NAME[3]') {
                const field = currentField(page);
                page = await engine.setFieldValueAndAdvance(field.isNumeric ? String(field.numericValue) : field.alphaValue);
            }

            page = await enterPerson(engine, page, person('Cy', '3', { AGE: '9', SEX: '1' }));
            assert.equal(fieldPosition(page), 'FIRST_NAME[4]');
            assert.equal(await engine.endGroup(), null);
            await engine.onStop();
        });

        test('saved the changes in the same case', async () => {
            const cases = engine.getSequentialCaseIds();
            assert.equal(cases.length, 1);

            assert.equal(await engine.modifyCase(cases[0].position), true);
            const people = occurrences(engine.getCaseTree());
            assert.deepEqual(firstNames(engine.getCaseTree()), ['Ada', 'Bea', 'Cy']);
            assert.equal(valuesOf(people[1]).AGE, '41');
            assert.equal(valuesOf(people[2]).AGE, '9');
        });

        test('deletes an occurrence of a roster', async () => {
            const firstName = occurrences(engine.getCaseTree())[1].children.find(node => node.name === 'FIRST_NAME');
            page = await engine.goToField(firstName.fieldSymbol, 2, 0, 0);
            assert.equal(fieldPosition(page), 'FIRST_NAME[2]');

            page = await engine.deleteOcc();
            assert.ok(page);

            assert.deepEqual(firstNames(engine.getCaseTree()), ['Ada', 'Cy']);
        });

        test('stops without saving when the user asks to', async () => {
            await engine.runUserTriggeredStop();
            await engine.onStop();
            assert.equal(engine.getCurrentPage(), null);

            assert.equal(await engine.modifyCase(position), true);
            assert.deepEqual(firstNames(engine.getCaseTree()), ['Ada', 'Bea', 'Cy'], 'the deletion was not saved');
            await engine.onStop();
        });
    });

    describe('several cases', () => {
        test('are listed in the order in which they were added', async () => {
            await enterHousehold(engine, 5, [person('Dee', '1')]);
            await enterHousehold(engine, 23, [person('Eli', '1'), person('Fay', '2')]);

            const cases = engine.getSequentialCaseIds();
            assert.deepEqual(cases.map(summary => summary.key), ['0017', '0005', '0023']);
            assert.deepEqual(cases.map(summary => summary.label), [
                'Household #17 | Head: Ada Lovelace',
                'Household #5 | Head: Dee Lovelace',
                'Household #23 | Head: Eli Lovelace',
            ]);
        });

        test('cannot have the same key twice', async () => {
            assert.equal(await engine.start(), true);
            messages.length = 0;
            const page = await engine.setFieldValueAndAdvance('17');
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal(messages.length, 1);
            await engine.runUserTriggeredStop();
            await engine.onStop();
        });

        test('a case is deleted', async () => {
            const cases = engine.getSequentialCaseIds();
            assert.equal(await engine.deleteCase(cases[0].position), true);
            assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.key), ['0005', '0023']);
        });
    });

    describe('closing the application', () => {
        test('leaves the data file, and nothing open', async () => {
            await engine.endApplication();
            assert.equal(engine.isApplicationOpen(), false);
            assert.equal(engine.getCurrentPage(), null);
            assert.throws(() => engine.getSequentialCaseIds(), { message: 'No application is open.' });
            assert.ok(Module.FS.stat(SimpleCapi.data).size > 0);
        });

        test('the application opens again with its cases', async () => {
            assert.equal(await engine.initApplication(SimpleCapi.pff), true);
            assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.key), ['0005', '0023']);
        });

        test('a PFF with a key opens that case', async () => {
            await engine.endApplication();
            const pff = Module.createPffWithProperties(SimpleCapi.pff, JSON.stringify({ Key: '0023' }));
            assert.equal(await engine.initApplication(pff), true);
            assert.equal(engine.getStartPffKey(), '0023');

            const startMode = await engine.queryPffStartMode();
            assert.equal(startMode.action, 'modify');
            assert.equal(await engine.modifyCase(startMode.modifyCasePosition), true);
            assert.equal(currentField(engine.getCurrentPage()).numericValue, 23);
            await engine.onStop();
        });
    });
});

// The rest of what a page asks of an application, on the example application, which every engine runs.
describe('what else a page asks of the example application', () => {
    let engine, host;
    const messages = [];
    const where = () => (engine.getCurrentPage() ? fieldPosition(engine.getCurrentPage()) : null);

    before(async () => {
        host = createHost({ ...messageServices(messages), 'paradata.driverManager': () => [] });
        ({ engine } = await openSimpleCapi(host));
    });

    test('how the application shows its cases and its places', () => {
        assert.equal(engine.doNotShowCaseListing(), false);
        assert.equal(engine.getStartKeyString(), '');
        assert.equal(engine.showsRefusalsAutomatically(), true);
        assert.deepEqual(engine.getBaseMapSelection(), { baseMap: 'normal' });
        assert.equal(engine.formatCoordinates(18.5392, -72.3364), '18.539200, -72.336400');

        const { questionNames, ...information } = engine.getCapiDebugInfo();
        assert.deepEqual(information, { useQuestionText: true, questMgrExists: true, numLanguages: 1, currentLanguage: 'EN', numQuestions: 9 });
        assert.equal(questionNames.length, 9);
        assert.ok(questionNames.includes('SIMPLECAPI_DICT.HOUSEHOLD_ID') && questionNames.includes('NAME_BLOCK'));
    });

    test('the events that the page kept for the paradata log are asked for', () => {
        assert.equal(engine.getParadataCachedEvents(), undefined);
        assert.deepEqual(host.callsOf('paradata.driverManager'), [{ message: 'queryCachedEvents' }]);
    });

    test('a case starts at the first level, which is the only one', async () => {
        assert.equal(await engine.startAtLevel(1), false);
        assert.equal(where(), null);

        assert.equal(await engine.startAtLevel(0), true);
        assert.equal(where(), 'HOUSEHOLD_ID[0]');
    });

    test('an application without a persistent field has none to go back to', async () => {
        assert.equal(engine.hasPersistentFields(), false);
        assert.equal(fieldPosition(await engine.previousPersistentField()), 'HOUSEHOLD_ID[0]');
    });

    test('the case tree says what has changed since it was last asked about', async () => {
        const tree = engine.getCaseTree();
        assert.equal(findNode(tree, 'HOUSEHOLD_ID').value, '');
        assert.deepEqual(engine.updateCaseTree(), []);

        await engine.setFieldValueAndAdvance('21');

        // the value of the ID changed (1), and the roster got its first occurrence (2); both are told by
        // the ids of the nodes of the tree that the page has
        const [changed, added] = engine.updateCaseTree();
        assert.deepEqual([changed.type, changed.node.id, changed.node.value], [1, findNode(tree, 'HOUSEHOLD_ID').id, '21']);
        assert.deepEqual([added.type, added.parentId, added.childIndex], [2, findNode(tree, 'PERSON_ROSTER').id, 0]);
        assert.deepEqual(added.node.children.map(child => child.name).slice(0, 3), ['FIRST_NAME', 'LAST_NAME', 'SEX']);

        assert.deepEqual(engine.updateCaseTree(), [], 'nothing has changed since');
    });

    test('an application in one language has no other to change to', async () => {
        await engine.changeLanguage();
        assert.deepEqual(messages.splice(0), ['There is only one language defined.']);
        assert.equal(engine.getCapiDebugInfo().currentLanguage, 'EN');
    });

    test('a field without a hidden code for a refusal has none to show', async () => {
        assert.equal(await engine.showRefusals(), false);
        assert.equal(where(), 'FIRST_NAME[1]');
    });

    test('ending the level goes on to the end of the case, as far as the values allow', async () => {
        // The application is system-controlled: the engine goes through the fields in their order, checks
        // each of them, and stops at the first one whose value is not accepted.
        let page = await engine.setFieldValueAndAdvance('Ada');
        page = await engine.setFieldValueAndAdvance('Lovelace');
        assert.equal(fieldPosition(page), 'SEX[1]');

        for (const end of ['endLevelOcc', 'endLevel', 'advanceToEnd']) {
            assert.equal(fieldPosition(await engine[end]()), 'SEX[1]', end);
            assert.match(messages.splice(0).join(), /Out of range/, end);
        }

        const answers = person('Ada', '1');
        while (where() !== 'FIRST_NAME[2]') await engine.setFieldValueAndAdvance(answers[currentField(engine.getCurrentPage()).name]);
        assert.equal(await engine.endGroup(), null);
        await engine.onStop();

        // from the first field of the case that was saved, the end is the empty occurrence after the last person
        const [saved] = engine.getSequentialCaseIds();

        for (const end of ['endLevelOcc', 'endLevel', 'advanceToEnd']) {
            assert.equal(await engine.modifyCase(saved.position), true);
            assert.equal(fieldPosition(await engine[end]()), 'FIRST_NAME[2]', end);
            assert.deepEqual(messages.splice(0), ['You must enter both a first and last name.'], end);
            assert.equal(await engine.endGroup(), null);
            await engine.onStop();
        }

        assert.deepEqual(engine.getSequentialCaseIds().map(summary => [summary.key, summary.isPartial]), [['0021', false]]);
    });

    test('an application without a synchronization has nothing to send', async () => {
        assert.equal(engine.hasSync(), false);
        assert.equal(await engine.syncApp(), false);
        assert.deepEqual(messages, []);
    });
});

describe('an application whose data file is encrypted', () => {
    const pff = '/csentry/work/Households.pff';
    const dataFile = '/csentry/work/Households.csdbe';

    // An engine of its own with the application, and the data file when one is given. passwords are what the
    // user types, one for each time that the engine asks; after the last one the user cancels.
    async function engineWith(passwords, data = null) {
        const messages = [];
        const host = createHost({ ...messageServices(messages), 'ui.getPassword': () => passwords.shift() ?? null });
        const loaded = await loadEngine(host);
        const { FS } = loaded.Module;

        FS.mkdirTree('/csentry/work');
        FS.writeFile('/csentry/work/Households.pen', FS.readFile(SimpleCapi.pen));
        FS.writeFile(pff, '[Run Information]\r\nVersion=CSPro 8.1\r\nAppType=Entry\r\n\r\n' +
                          '[Files]\r\nApplication=.\\Households.pen\r\nInputData=.\\Households.csdbe\r\n');
        if (data) FS.writeFile(dataFile, data);

        return { ...loaded, messages, features: loaded.Module.getEngineFeatures() };
    }

    let encrypted = null;

    test('asks for a new password, and writes a file that cannot be read without it', async t => {
        const { Module, engine, host, messages, features } = await engineWith(['secret']);

        if (!features.encryptedDataFiles) {
            // an engine without encryption says so, and opens the application with no data file at all
            assert.equal(await engine.initApplication(pff), true);
            assert.match(messages[0], /SQLite encryption is not enabled/);
            assert.match(messages[1], /set to an empty data source/);
            assert.equal(Module.FS.analyzePath(dataFile).exists, false);
            return t.skip('this engine was built from a source without encryption');
        }

        assert.equal(await engine.initApplication(pff), true);
        assert.deepEqual(messages, []);

        const [asked] = host.callsOf('ui.getPassword');
        assert.equal(asked.fileExists, false);
        assert.match(asked.description, /new password for the file Households\.csdbe/);

        await enterHousehold(engine, 7, [person('Ada', '1')]);
        assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.label), ['Household #7 | Head: Ada Lovelace']);
        await engine.endApplication();

        encrypted = Buffer.from(Module.FS.readFile(dataFile));
        assert.notEqual(encrypted.subarray(0, 15).toString('latin1'), 'SQLite format 3', 'the file is not a plain database');
        assert.ok(!encrypted.includes('Lovelace'), 'what was entered cannot be read in the file');
    });

    test('does not open with a wrong password, and says why', async t => {
        if (!encrypted) return t.skip('there is no encrypted file');

        const { engine, host, messages } = await engineWith(['wrong', 'also wrong'], encrypted);
        assert.equal(await engine.initApplication(pff), false);
        assert.equal(engine.isApplicationOpen(), false);

        // asked three times: for each wrong password, and once more, which the user canceled
        const asked = host.callsOf('ui.getPassword');
        assert.equal(asked.length, 3);
        assert.ok(asked.every(args => args.fileExists));
        assert.match(asked[0].description, /password previously used to encrypt the file Households\.csdbe/);
        assert.deepEqual(messages.slice(0, 2), ['The password is invalid', 'The password is invalid']);
        assert.match(messages[2], /No valid password specified for the file Households\.csdbe/);
    });

    test('opens with the password, and has the case that was entered', async t => {
        if (!encrypted) return t.skip('there is no encrypted file');

        const { engine, host, messages } = await engineWith(['wrong', 'secret'], encrypted);
        assert.equal(await engine.initApplication(pff), true);
        assert.equal(host.callsOf('ui.getPassword').length, 2);
        assert.deepEqual(messages, ['The password is invalid']);
        assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.label), ['Household #7 | Head: Ada Lovelace']);
    });
});

// Levels (tests/fixtures/levels) has what the example application does not: two levels, two languages, an
// ID field that is persistent, a code for a refusal, a synchronization of its own, and an operator who
// controls the entry. These tests run in order too.
describe('data entry on an application with two levels', { skip: await levelsProblem() ?? false }, () => {
    let engine, host;
    const messages = [];
    const credentials = new Map();
    const server = cswebServer(Levels.server);
    let language = 'Français'; // the language that the user picks in the dialog

    const field = () => currentField(engine.getCurrentPage());
    const responses = () => field().responses.map(response => `${response.code} ${response.label}`);
    const lastDialog = () => host.callsOf('ui.showHtmlDialog').at(-1);

    before(async () => {
        host = createHost({
            ...messageServices(messages),
            'ui.showHtmlDialog': dialogs({ choice: input => ({ index: input.choices.find(choice => choice.caption === language).index }) }),
            'ui.showProgressDialog': () => true,
            'ui.updateProgressDialog': () => true,
            'ui.hideProgressDialog': () => true,
            'ui.showLoginDialog': () => ({ username: server.username, password: server.password }),
            'credentials.retrieve': ({ attribute }) => credentials.get(attribute) ?? '',
            'credentials.store': ({ attribute, value }) => { credentials.set(attribute, value); return true; },
            'http.request': server.serve,
        });

        ({ engine } = await openLevels(host));
    });

    test('the application describes itself', () => {
        assert.equal(engine.getApplicationDescription(), 'Levels (test application)');
        assert.equal(engine.isSystemControlled(), false);
        assert.equal(engine.containsMultipleLanguages(), true);
        assert.equal(engine.showsRefusalsAutomatically(), false);
        assert.equal(engine.hasSync(), true);
        assert.equal(engine.doNotShowCaseListing(), false);
        // a case starts at the first level only, and that level is the one with a label to show for its cases
        assert.deepEqual(engine.getStartableLevelIndexes(), [0]);
        assert.equal(engine.getLevelLabel(0), 'Household');
        for (const index of [1, 2, -1])
            assert.throws(() => engine.getLevelLabel(index), { message: /The application has no level -?\d+ at which a case starts/ });

        assert.deepEqual(engine.getCapiDebugInfo(), {
            useQuestionText: true,
            questMgrExists: true,
            numLanguages: 2,
            currentLanguage: 'EN',
            numQuestions: 1,
            questionNames: ['LEVELS_DICT.LV_ROOMS'],
        });
    });

    test('a case starts at the first level, which is the only one that a case starts at', async () => {
        assert.equal(await engine.startAtLevel(1), false);
        assert.equal(engine.getCurrentPage(), null);

        assert.equal(await engine.startAtLevel(0), true);
        assert.equal(fieldPosition(engine.getCurrentPage()), 'LV_REGION[0]');
        assert.equal(engine.hasPersistentFields(), true);
    });

    test('a value that is typed is the value of the field, whatever its length', async () => {
        let page = await engine.setFieldValueAndAdvance('3');
        page = await engine.setFieldValueAndAdvance('12');
        assert.equal(fieldPosition(page), 'LV_ADDRESS[0]');

        // a shorter text takes the place of a longer one
        page = await engine.setFieldValueAndAdvance('12 Long Avenue North');
        assert.equal(fieldPosition(page), 'LV_ROOMS[0]');
        page = await engine.previousField();
        assert.equal(currentField(page).alphaValue, '12 Long Avenue North');
        page = await engine.setFieldValueAndAdvance('1 Main Street');
        assert.equal(findNode(engine.getCaseTree(), 'LV_ADDRESS').value, '1 Main Street');

        // one digit in a field of two digits, which has codes to choose from
        page = await engine.setFieldValueAndAdvance('2');
        assert.equal(fieldPosition(page), 'LV_PERSON[0]');
        assert.equal(findNode(engine.getCaseTree(), 'LV_ROOMS').value, 'Two rooms');

        // text that is not a number is not stored in a field of numbers, and the field stays the current one
        page = await engine.previousField();
        page = await engine.setFieldValueAndAdvance('two');
        assert.equal(fieldPosition(page), 'LV_ROOMS[0]');
        assert.equal(currentField(page).numericValue, 2);
        assert.deepEqual(messages, []);
    });

    test('a field of the page is given a value by its name', async () => {
        await engine.previousField();
        assert.equal(field().name, 'LV_ADDRESS');

        engine.setFieldBlank('LV_ADDRESS');
        assert.equal(field().alphaValue.trim(), '');
        engine.setFieldAlphaValue('LV_ADDRESS', '1 Main Street');
        assert.equal(field().alphaValue, '1 Main Street'.padEnd(20));

        await engine.nextField();
        engine.setFieldBlank('LV_ROOMS');
        assert.equal('numericValue' in field(), false);
        assert.equal('selectedResponses' in field(), false);
        engine.setFieldNumericValue('LV_ROOMS', 3);
        assert.equal(field().numericValue, 3);
        assert.deepEqual(field().selectedResponses, [2]);

        // a field that the page does not show has no value to set
        assert.throws(() => engine.setFieldNumericValue('LV_AGE', 36), { message: /The field 'LV_AGE' is not on the page that is being entered/ });
        assert.throws(() => engine.setFieldBlank('NOWHERE'), { message: /is not on the page/ });
    });

    test('the case tree says what has changed since it was last asked about', () => {
        assert.equal(findNode(engine.getCaseTree(), 'LV_ROOMS').value, 'Three rooms or more');

        engine.setFieldNumericValue('LV_ROOMS', 2);
        const changes = engine.updateCaseTree();
        assert.deepEqual(changes.map(change => [change.type, change.node.name, change.node.value]), [[1, 'LV_ROOMS', 'Two rooms']]);
        assert.deepEqual(engine.updateCaseTree(), [], 'nothing has changed since');
    });

    test('a code for a refusal is shown when the user asks for it', async () => {
        assert.deepEqual(responses(), ['1 One room', '2 Two rooms', '3 Three rooms or more']);

        assert.equal(await engine.showRefusals(), true);
        assert.deepEqual(responses(), ['1 One room', '2 Two rooms', '3 Three rooms or more', '99 Refused']);

        assert.equal(await engine.showRefusals(), false, 'no code is hidden any more');
    });

    test('the user changes the language of the labels and of the question text', async () => {
        assert.equal(field().label, 'Number of rooms');
        assert.match(engine.getQuestionText().questionTextHtml, /How many rooms does the household use\?/);

        await engine.changeLanguage();

        assert.equal(lastDialog().name, 'choice');
        assert.equal(lastDialog().inputData.title, 'Select a Language');
        assert.deepEqual(lastDialog().inputData.choices.map(choice => choice.caption), ['English', 'Français']);

        assert.equal(field().label, 'Nombre de pièces');
        assert.equal(responses().at(-1), '99 Refus');
        assert.match(engine.getQuestionText().questionTextHtml, /Combien de pièces le ménage occupe-t-il \?/);
        assert.equal(engine.getCapiDebugInfo().currentLanguage, 'FR');
        assert.equal(engine.getLevelLabel(0), 'Ménage');
        assert.equal(findNode(engine.getCaseTree(), 'LV_ROOMS').value, 'Deux pièces');

        language = 'English';
        await engine.changeLanguage();
        assert.equal(field().label, 'Number of rooms');
    });

    test('the second level has a node for each person, which the user ends', async () => {
        let page = await engine.nextField();
        assert.equal(fieldPosition(page), 'LV_PERSON[0]');

        // a check of the application, which keeps the field current
        page = await engine.setFieldValueAndAdvance('1');
        page = await engine.setFieldValueAndAdvance('');
        assert.equal(lastDialog().inputData.message, 'A person needs a name.');
        assert.equal(fieldPosition(page), 'LV_NAME[0]');

        page = await engine.setFieldValueAndAdvance('Ada');
        page = await engine.setFieldValueAndAdvance('36');

        // after the last field of a person the entry goes on with another person
        assert.equal(fieldPosition(page), 'LV_PERSON[0]');
        assert.equal(findNode(engine.getCaseTree(), 'LV_NAME').value, '');

        page = await engine.setFieldValueAndAdvance('2');
        page = await engine.setFieldValueAndAdvance('Byron');
        assert.equal(fieldPosition(page), 'LV_AGE[0]');

        // ending the person leaves the age without a value, and the entry goes on with another person
        page = await engine.endLevelOcc();
        assert.equal(fieldPosition(page), 'LV_PERSON[0]');
        assert.equal(findNode(engine.getCaseTree(), 'LV_NAME').value, '');

        // ending the level ends the people of the household, and with them the case
        assert.equal(await engine.endLevel(), null);
        await engine.onStop();
        assert.deepEqual(engine.getSequentialCaseIds().map(summary => [summary.key, summary.levelLabel]), [['3012', 'Household']]);
    });

    test('the next case starts after the persistent field, which the user goes back to', async () => {
        assert.equal(await engine.start(), true);
        assert.equal(fieldPosition(engine.getCurrentPage()), 'LV_HOUSEHOLD[0]');

        let page = await engine.previousPersistentField();
        assert.equal(fieldPosition(page), 'LV_REGION[0]');
        assert.equal(currentField(page).numericValue, 3, 'the region of the case before');

        page = await engine.setFieldValueAndAdvance('4');
        page = await engine.setFieldValueAndAdvance('13');
        assert.equal(fieldPosition(page), 'LV_ADDRESS[0]');
    });

    test('a note leads back to the field that it is about', async () => {
        engine.setFieldNote('LV_ADDRESS', 'ask again');
        let page = await engine.setFieldValueAndAdvance('2 Side Road');
        page = await engine.setFieldValueAndAdvance('1');
        assert.equal(fieldPosition(page), 'LV_PERSON[0]');

        const notes = engine.getAllNotes();
        assert.deepEqual(notes.map(note => [note.index, note.isFieldNote, note.label, note.note]), [[0, true, 'Address', 'ask again']]);

        page = await engine.goToNoteField(notes[0].index);
        assert.equal(fieldPosition(page), 'LV_ADDRESS[0]');

        // a place that the list of notes does not have is refused
        for (const index of [1, 7, -1]) {
            assert.match((await rejection(engine.goToNoteField(index))).message, /The note is not in the list of the notes of the case/);
            assert.match((await rejection(engine.deleteNote(index))).message, /The note is not in the list of the notes of the case/);
        }
        assert.equal(fieldPosition(engine.getCurrentPage()), 'LV_ADDRESS[0]');
        assert.equal(engine.getAllNotes().length, 1);

        // the household has no people: the level is ended on the first field of a person
        await engine.nextField();
        page = await engine.nextField();
        assert.equal(fieldPosition(page), 'LV_PERSON[0]');
        assert.equal(await engine.endLevel(), null);
        await engine.onStop();
        assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.key), ['3012', '4013']);
    });

    test('the application sends its cases to its server, with the levels and the notes', async () => {
        assert.equal(await engine.syncApp(), true);

        assert.deepEqual(host.callsOf('ui.showLoginDialog'), [{ server: `${Levels.server}/`, showInvalidError: false }]);
        assert.deepEqual(server.requests.map(request => `${request.method} ${request.pathname}`),
                         ['POST /api/token', 'GET /api/server', `POST /api/dictionaries/${Levels.dictionary}/cases`]);

        const [first, second] = server.cases.get(Levels.dictionary);

        assert.equal(first.caseids, '3012');
        assert.deepEqual(JSON.parse(first['level-1']), {
            id: { LV_REGION: 3, LV_HOUSEHOLD: 12 },
            LV_HOUSE_REC: { LV_ADDRESS: '1 Main Street', LV_ROOMS: 2 },
            'level-2': [
                { id: { LV_PERSON: 1 }, LV_PERSON_REC: { LV_NAME: 'Ada', LV_AGE: 36 } },
                { id: { LV_PERSON: 2 }, LV_PERSON_REC: { LV_NAME: 'Byron' } },
            ],
        });

        assert.equal(second.caseids, '4013');
        assert.deepEqual(JSON.parse(second['level-1']), {
            id: { LV_REGION: 4, LV_HOUSEHOLD: 13 },
            LV_HOUSE_REC: { LV_ADDRESS: '2 Side Road', LV_ROOMS: 1 },
        });
        assert.deepEqual(second.notes.map(note => [note.field.name, note.content, note.operatorId]), [['LV_ADDRESS', 'ask again', 'TESTER']]);

        // a case says which device it comes from, and the request says the same
        assert.equal(first.clock[0].deviceId, server.requests.at(-1).device);
        assert.match(first.clock[0].deviceId, /^[0-9a-f-]{36}$/);
    });

    test('nothing is sent again while nothing has changed, and the user is not asked to log in again', async () => {
        host.calls.length = 0;
        server.requests.length = 0;

        assert.equal(await engine.syncApp(), true);
        assert.equal(host.callsOf('ui.showLoginDialog').length, 0);
        assert.equal(server.cases.get(Levels.dictionary).length, 2);
    });

    test('a server that does not answer as CSWeb does is an error that the user is told about', async () => {
        host.calls.length = 0;
        server.username = 'someone else';
        credentials.clear();

        // the login that the user gives is refused, and the user then gives none
        host.on('ui.showLoginDialog', args => (args.showInvalidError ? null : { username: 'ada', password: 'engine' }));

        assert.equal(await engine.syncApp(), false);
        assert.deepEqual(host.callsOf('ui.showLoginDialog').map(args => args.showInvalidError), [false, true]);
        server.username = 'ada';
    });
});
