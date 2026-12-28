// What the engine does when a page calls it at the wrong time, or with a value that names nothing: it
// answers, or it refuses with a reason, and it goes on working. Any other failure would be a fault: a trap
// of the WebAssembly module leaves the engine in a state that nobody chose.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, describe, test } from 'node:test';
import {
    createHost, currentField, enterHousehold, fieldPosition, findNode, loadEngine, messageServices, openSimpleCapi, person, rejection,
    SimpleCapi,
} from './support/engine.mjs';

// the functions of the engine, as the record of them lists them (api/engine-calls.json)
const record = JSON.parse(readFileSync(new URL('../api/engine-calls.json', import.meta.url), 'utf8'));
const engineFunctions = [...record.CSProEngine.immediate, ...record.CSProEngine.exclusive].sort();

// arguments of the kinds that the functions take, which name nothing that exists
const argumentsThatNameNothing = {
    deleteCase: [987654], deleteNote: [3], editFieldNote: ['NOWHERE'], evalLogic: ['Nowhere()'], formatCoordinates: [91.5, 500],
    getLevelLabel: [4], goToField: [987654, 1, 0, 0], goToNoteField: [3], initApplication: ['/nowhere/None.pff'], insertCase: [987654, 4],
    invokeLogicFunction: ['Nowhere', '{}'], modifyCase: [987654], processAction: ['Nowhere.none', '{}'], runUserbarFunction: [7],
    setFieldAlphaValue: ['NOWHERE', 'x'], setFieldBlank: ['NOWHERE'], setFieldCheckedIndices: ['NOWHERE', [0]], setFieldNote: ['NOWHERE', 'x'],
    setFieldNumericValue: ['NOWHERE', 1], setFieldSelectedIndex: ['NOWHERE', 0], setFieldValue: ['x'], setFieldValueAndAdvance: ['x'],
    setFieldValueByName: ['NOWHERE', 'x'], setOperatorId: ['TESTER'], startAtLevel: [4], viewCase: [987654],
};

// Calls each function and tells what it did: 'gives' a value, or 'refuses' with a reason. Anything else fails the test.
async function callEach(engine, names, afterEach = () => {}) {
    const outcomes = {};

    for (const name of names) {
        try {
            await engine[name](...(argumentsThatNameNothing[name] ?? []));
            outcomes[name] = 'gives';
        } catch (error) {
            assert.equal(error.name, 'CSProEngineError', `${name} failed in a way that is not a refusal: ${error.name}: ${error.message}`);
            assert.ok(error.message.length > 0, `${name} refused without a reason`);
            outcomes[name] = 'refuses';
        }

        afterEach(name);
    }

    return outcomes;
}

const named = (outcomes, outcome) => Object.keys(outcomes).filter(name => outcomes[name] === outcome);

describe('every function of the engine, called at the wrong time', () => {
    const services = messageServices();

    test('without an application: a function refuses, or says that there is nothing', async () => {
        const { engine } = await loadEngine(createHost(services));
        const outcomes = await callEach(engine, engineFunctions.filter(name => name !== 'initApplication'));

        // the functions that have an answer without an application
        assert.deepEqual(named(outcomes, 'gives'), [
            'endApplication', 'evalLogic', 'getCapiDebugInfo', 'getCaseTree', 'getCurrentPage', 'getFormData', 'getParadataCachedEvents',
            'getStopCode', 'invokeLogicFunction', 'isApplicationOpen', 'isSystemControlled', 'onStop', 'processAction',
        ]);
        assert.equal(engine.isApplicationOpen(), false);
        assert.equal(engine.getCurrentPage(), null);
        assert.throws(() => engine.getApplicationDescription(), { name: 'CSProEngineError', message: 'No application is open.' });

        // an application that does not exist is not opened, and the engine then opens one that does
        assert.equal(await engine.initApplication('/nowhere/None.pff'), false);
        assert.equal(await engine.initApplication(SimpleCapi.pff), true);
        assert.equal(await engine.start(), true);
        assert.equal(fieldPosition(engine.getCurrentPage()), 'HOUSEHOLD_ID[0]');
    });

    test('with an application and no case: nothing moves, and no case is started by mistake', async () => {
        const { engine } = await openSimpleCapi(createHost(services));

        // the functions that open or close something on purpose are not part of this
        const names = engineFunctions.filter(name => !['initApplication', 'endApplication', 'start'].includes(name));

        const outcomes = await callEach(engine, names, name => {
            assert.equal(engine.getCurrentPage(), null, `${name} started a case`);
        });

        // what needs a field of a page says so, and the rest answers with nothing
        assert.deepEqual(named(outcomes, 'refuses'), [
            'deleteNote', 'editFieldNote', 'getLevelLabel', 'setFieldAlphaValue', 'setFieldBlank', 'setFieldCheckedIndices', 'setFieldNote',
            'setFieldNumericValue', 'setFieldSelectedIndex',
        ]);

        for (const movement of ['nextField', 'previousField', 'endGroup', 'endLevel', 'endLevelOcc', 'advanceToEnd', 'previousPersistentField']) {
            assert.equal(await engine[movement](), null, movement);
        }

        assert.equal(await engine.goToField(1, 1, 0, 0), null);
        assert.equal(await engine.goToNoteField(0), null);
        assert.equal(await engine.setFieldValueAndAdvance('1'), null);
        assert.equal(engine.setFieldValue('1'), false);
        assert.equal(engine.setFieldValueByName('HOUSEHOLD_ID', '1'), false);
        assert.throws(() => engine.setFieldNumericValue('HOUSEHOLD_ID', 1), { message: 'No field is being entered.' });

        // the tree and the notes are those of a case that is being entered
        assert.equal(engine.getCaseTree(), null);
        assert.deepEqual(engine.updateCaseTree(), []);
        assert.deepEqual(engine.getAllNotes(), []);
        assert.equal(engine.getQuestionText(), null);
        assert.equal(await engine.showRefusals(), false);
        for (const occurrence of ['insertOcc', 'insertOccAfter', 'deleteOcc']) assert.equal(await engine[occurrence](), false, occurrence);
        assert.equal(await engine.partialSave(), false);

        assert.deepEqual(engine.getSequentialCaseIds(), [], 'nothing was saved');
        assert.equal(await engine.start(), true);
        assert.equal(fieldPosition(engine.getCurrentPage()), 'HOUSEHOLD_ID[0]');
    });

    test('while a case is entered: a value that names nothing changes nothing', async () => {
        const { engine } = await openSimpleCapi(createHost(services));
        await engine.start();
        await engine.setFieldValueAndAdvance('31');
        assert.equal(fieldPosition(engine.getCurrentPage()), 'FIRST_NAME[1]');

        // the functions that move in the case or end it are tested where a case is entered (entry.test.mjs)
        const moving = ['initApplication', 'endApplication', 'start', 'startAtLevel', 'insertCase', 'modifyCase', 'onStop', 'runUserTriggeredStop',
                        'endGroup', 'endLevel', 'endLevelOcc', 'advanceToEnd', 'nextField', 'previousField', 'previousPersistentField',
                        'insertOcc', 'insertOccAfter', 'deleteOcc', 'setFieldValueAndAdvance', 'viewCurrentCase', 'changeLanguage'];

        const outcomes = await callEach(engine, engineFunctions.filter(name => !moving.includes(name)), name => {
            assert.equal(fieldPosition(engine.getCurrentPage()), 'FIRST_NAME[1]', `${name} moved`);
        });

        assert.deepEqual(named(outcomes, 'refuses'), [
            'deleteNote', 'editFieldNote', 'getLevelLabel', 'goToField', 'goToNoteField', 'setFieldAlphaValue', 'setFieldBlank',
            'setFieldCheckedIndices', 'setFieldNote', 'setFieldNumericValue', 'setFieldSelectedIndex',
        ]);

        // one of these functions names the field that is being entered, and gave it the text that it was called with
        assert.equal(findNode(engine.getCaseTree(), 'HOUSEHOLD_ID').value, '31');
        assert.deepEqual(engine.getCurrentPage().fields.map(field => field.alphaValue.trim()), ['x', '']);
    });
});

describe('a value that names nothing', () => {
    let Module, engine, host;
    const messages = [];
    const where = () => (engine.getCurrentPage() ? fieldPosition(engine.getCurrentPage()) : null);

    before(async () => {
        host = createHost(messageServices(messages));
        ({ Module, engine } = await openSimpleCapi(host));
        await enterHousehold(engine, '11', [person('Ada', '1'), person('Bea', '2')]);
        await enterHousehold(engine, '12', [person('Cy', '1')]);
        messages.length = 0;
    });

    test('the place of a case that does not exist', async () => {
        const places = engine.getSequentialCaseIds().map(summary => summary.position);

        for (const place of [987654, -1, 0.5, NaN]) {
            assert.equal(places.includes(place), false);
            assert.equal(await engine.modifyCase(place), false, `modifyCase(${place})`);
            assert.equal(await engine.deleteCase(place), false, `deleteCase(${place})`);
            assert.equal(await engine.viewCase(place), undefined, `viewCase(${place})`);
            assert.equal(where(), null);
        }

        assert.deepEqual([...new Set(messages.splice(0))], ['The case could not be found.']);
        assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.key), ['0011', '0012']);

        // a new case can be given any place: the engine does not ask that a case has it
        assert.equal(await engine.insertCase(987654, 0), true);
        assert.equal(where(), 'HOUSEHOLD_ID[0]');
        await engine.onStop();
        assert.deepEqual(engine.getSequentialCaseIds().map(summary => summary.key), ['0011', '0012']);
        assert.deepEqual(messages, []);
    });

    test('a level at which no case starts', async () => {
        const [first] = engine.getSequentialCaseIds();

        for (const level of [1, 4, -1]) {
            assert.equal(await engine.startAtLevel(level), false, `startAtLevel(${level})`);
            assert.equal(await engine.insertCase(first.position, level), false, `insertCase(…, ${level})`);
            assert.throws(() => engine.getLevelLabel(level), { message: `The application has no level ${level} at which a case starts.` });
            assert.equal(where(), null);
        }
    });

    test('a number that is not the number of a field', async () => {
        const [first] = engine.getSequentialCaseIds();
        assert.equal(await engine.modifyCase(first.position), true);
        assert.equal(where(), 'HOUSEHOLD_ID[0]');

        const tree = engine.getCaseTree();
        const firstName = findNode(tree, 'FIRST_NAME').fieldSymbol;
        const roster = findNode(tree, 'PERSON_ROSTER').fieldSymbol;

        // not a symbol of the application at all, and the symbol of something that is not a field
        for (const number of [0, -4, 987654, 2147483647, roster]) {
            assert.equal((await rejection(engine.goToField(number, 1, 0, 0))).message, `No field of a form has the number ${number}.`);
            assert.equal(where(), 'HOUSEHOLD_ID[0]');
        }

        // an occurrence that the roster does not have is not gone to
        assert.equal(fieldPosition(await engine.goToField(firstName, 2, 0, 0)), 'FIRST_NAME[2]');
        for (const occurrence of [500, -3, 2147483647]) {
            assert.equal(fieldPosition(await engine.goToField(firstName, occurrence, 0, 0)), 'FIRST_NAME[2]', `occurrence ${occurrence}`);
        }

        assert.deepEqual(messages, []);
    });

    test('the place of a note that the list of notes does not have', async () => {
        engine.setFieldNote('FIRST_NAME', 'as on the card');
        const [note] = engine.getAllNotes();
        assert.deepEqual([note.index, note.note, note.isFieldNote], [0, 'as on the card', true]);

        const notListed = 'The note is not in the list of the notes of the case.';

        for (const place of [1, 7, -1, 2147483647]) {
            assert.equal((await rejection(engine.goToNoteField(place))).message, notListed);
            assert.equal((await rejection(engine.deleteNote(place))).message, notListed);
        }

        assert.equal(engine.getAllNotes().length, 1);

        // the note leads to its field, and once it is deleted its place leads nowhere
        await engine.goToField(findNode(engine.getCaseTree(), 'HOUSEHOLD_ID').fieldSymbol, 0, 0, 0);
        assert.equal(fieldPosition(await engine.goToNoteField(note.index)), 'FIRST_NAME[2]');

        await engine.deleteNote(note.index);
        assert.deepEqual(engine.getAllNotes(), []);
        assert.equal((await rejection(engine.goToNoteField(note.index))).message, notListed);
        assert.equal((await rejection(engine.deleteNote(note.index))).message, notListed);

        // and when no case is being entered, there is no list
        await engine.onStop();
        assert.equal((await rejection(engine.deleteNote(0))).message, notListed);
        assert.deepEqual(engine.getAllNotes(), []);
    });

    test('a button of the userbar, logic, and an action that do not exist', async () => {
        assert.equal(await engine.start(), true);

        assert.equal(await engine.runUserbarFunction(7), undefined);
        assert.equal(await engine.runUserbarFunction(-1), undefined);

        assert.match(JSON.parse(await engine.invokeLogicFunction('Nowhere', '{}')).error, /Logic\.invoke/);
        assert.match(JSON.parse(await engine.evalLogic('Nowhere()')).error, /Logic\.eval/);
        assert.deepEqual(JSON.parse(await engine.processAction('Nowhere.none', '{}')), { error: "The action name 'Nowhere.none' is invalid" });
        assert.match(JSON.parse(await engine.processAction('UI.alert', 'not JSON')).error, /./);

        assert.equal(where(), 'HOUSEHOLD_ID[0]');
        await engine.onStop();
    });

    test('a map that is not shown, and a request that is not being made', () => {
        host.calls.length = 0;

        // what the page of a map says to the engine, and that the user closed the map
        assert.equal(Module.mapNotifyWebMessage(4000, JSON.stringify({ action: 'documentLoaded' })), undefined);
        assert.equal(Module.mapNotifyWebMessage(4000, 'not a message'), undefined);
        assert.equal(Module.mapNotifyClosed(4000), undefined);

        // the Cancel button of a progress dialog
        assert.equal(Module.cancelProgressDialog(), undefined);

        assert.deepEqual(host.calls, []);
        assert.equal(engine.isApplicationOpen(), true);
    });

    test('applications of a server that was not connected to', async () => {
        const downloader = new Module.DeploymentPackageDownloader();

        assert.deepEqual(await downloader.listPackages(), { result: 0, packages: [] });
        assert.equal(await downloader.installPackage('Nothing', false), 0);
        assert.deepEqual(await downloader.listUpdatablePackages(), { result: 1, packages: [] }, 'no application was installed from a server');

        // disconnecting twice is nothing
        assert.equal(await downloader.disconnect(), undefined);
        assert.equal(await downloader.disconnect(), undefined);
        downloader.delete();
    });
});
