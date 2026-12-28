// The values that a page gives the fields of a form: what each kind of field takes, and what is refused
// with a reason. The engine's own functions take it for granted that a value fits the field (the forms of
// the Windows and Android versions give them nothing else), so the checks are made before they are called.
// The tests of each part run in order and each continues where the one before it stopped.

import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import {
    createHost, currentField, fieldPosition, fieldTypesProblem, findNode, messageServices, openFieldTypes, openSimpleCapi,
} from './support/engine.mjs';

const refusal = message => ({ name: 'CSProEngineError', message });

describe('values for the fields of the example application', () => {
    let engine;
    const messages = [];
    const field = () => currentField(engine.getCurrentPage());
    const treeValue = name => findNode(engine.getCaseTree(), name).value;

    before(async () => {
        ({ engine } = await openSimpleCapi(createHost(messageServices(messages))));
        assert.equal(await engine.start(), true);
        assert.equal(fieldPosition(engine.getCurrentPage()), 'HOUSEHOLD_ID[0]');
    });

    test('a text that is not one number is not the value of a numeric field', async () => {
        for (const text of ['12abc', 'nan', 'inf', '0x10', '1.5.2', '3,5', '-']) {
            const page = await engine.setFieldValueAndAdvance(text);
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]', `${text} keeps the field`);
            assert.equal('numericValue' in currentField(page), false, `${text} is not stored`);

            assert.equal(engine.setFieldValue(text), false, text);
            assert.equal(engine.setFieldValueByName('HOUSEHOLD_ID', text), false, text);
        }

        assert.deepEqual(messages, [], 'the engine checked no value, because it was given none');
    });

    test('a number is read as it is usually written', () => {
        for (const [text, value] of [[' 21 ', 21], ['+7', 7], ['0042', 42], ['1e2', 100]]) {
            assert.equal(engine.setFieldValue(text), true, text);
            assert.equal(field().numericValue, value, text);
        }

        assert.equal(engine.setFieldValue(''), true);
        assert.equal('numericValue' in field(), false, 'no text is a blank field');

        engine.setFieldValue('5');
        assert.equal(engine.setFieldValue('   '), true);
        assert.equal('numericValue' in field(), false, 'and so is a text of spaces');
    });

    test('a number that the field has no room for is not cut down to its first digits', async () => {
        // the field has four digits
        assert.equal(field().integerPartLength, 4);

        for (const number of [12345, 10000, -1000]) {
            assert.throws(() => engine.setFieldNumericValue('HOUSEHOLD_ID', number), refusal("The field 'HOUSEHOLD_ID' has no room for the number that was given."));
            assert.equal(engine.setFieldValue(String(number)), false, String(number));

            const page = await engine.setFieldValueAndAdvance(String(number));
            assert.equal(fieldPosition(page), 'HOUSEHOLD_ID[0]');
            assert.equal('numericValue' in currentField(page), false);
        }

        // the largest number that fits, and a negative number, whose sign takes the place of a digit
        engine.setFieldNumericValue('HOUSEHOLD_ID', 9999);
        assert.equal(field().numericValue, 9999);
        engine.setFieldNumericValue('HOUSEHOLD_ID', -999);
        assert.equal(field().numericValue, -999);
    });

    test('a numeric field takes a number and a field of text takes a text', async () => {
        engine.setFieldNumericValue('HOUSEHOLD_ID', 21);
        assert.throws(() => engine.setFieldAlphaValue('HOUSEHOLD_ID', '22'), refusal("The field 'HOUSEHOLD_ID' takes a number, not a text."));

        for (const value of [NaN, Infinity, -Infinity]) {
            assert.throws(() => engine.setFieldNumericValue('HOUSEHOLD_ID', value),
                          refusal("The value that was given for the field 'HOUSEHOLD_ID' is not a number."));
        }

        // a text box has no responses to choose from
        assert.throws(() => engine.setFieldSelectedIndex('HOUSEHOLD_ID', 0), refusal("The field 'HOUSEHOLD_ID' has no response 0."));
        assert.throws(() => engine.setFieldCheckedIndices('HOUSEHOLD_ID', [0]), refusal("The field 'HOUSEHOLD_ID' has no response 0."));
        assert.equal(field().numericValue, 21, 'the value that was accepted is kept');

        // the block of the names: two fields of text on one page
        const page = await engine.nextField();
        assert.deepEqual(page.fields.map(pageField => pageField.name), ['FIRST_NAME', 'LAST_NAME']);
        assert.equal(treeValue('HOUSEHOLD_ID'), '21');

        assert.throws(() => engine.setFieldNumericValue('FIRST_NAME', 5), refusal("The field 'FIRST_NAME' takes a text, not a number."));

        engine.setFieldAlphaValue('LAST_NAME', 'Lovelace');
        engine.setFieldAlphaValue('FIRST_NAME', 'Ada');
        assert.deepEqual(engine.getCurrentPage().fields.map(pageField => pageField.alphaValue), ['Ada'.padEnd(25), 'Lovelace'.padEnd(25)]);

        engine.setFieldBlank('LAST_NAME');
        assert.equal(engine.getCurrentPage().fields[1].alphaValue.trim(), '');

        // a field of another page
        assert.throws(() => engine.setFieldNumericValue('AGE', 36), refusal("The field 'AGE' is not on the page that is being entered."));
        assert.throws(() => engine.setFieldBlank('NOWHERE'), refusal("The field 'NOWHERE' is not on the page that is being entered."));
    });

    test('a text box of one line has spaces in the place of line ends', async () => {
        engine.setFieldAlphaValue('LAST_NAME', 'Love\r\nlace');
        assert.equal(engine.getCurrentPage().fields[1].alphaValue.trim(), 'Love lace');

        assert.equal(engine.setFieldValueByName('LAST_NAME', 'King\nNoel'), true);
        assert.equal(engine.getCurrentPage().fields[1].alphaValue.trim(), 'King Noel');

        let page = await engine.setFieldValueAndAdvance('Ada');
        assert.equal(fieldPosition(page), 'LAST_NAME[1]');
        page = await engine.setFieldValueAndAdvance('Love\nlace');
        assert.equal(fieldPosition(page), 'SEX[1]');
        assert.equal(treeValue('LAST_NAME'), 'Love lace');
    });

    test('a response is chosen by its place among the responses of the field', () => {
        assert.deepEqual(field().responses.map(response => response.label), ['Male', 'Female']);

        engine.setFieldSelectedIndex('SEX', 1);
        assert.equal(field().numericValue, 2);
        assert.deepEqual(field().selectedResponses, [1]);

        for (const index of [2, -1, 99]) {
            assert.throws(() => engine.setFieldSelectedIndex('SEX', index), refusal(`The field 'SEX' has no response ${index}.`));
        }

        // radio buttons take one response
        assert.throws(() => engine.setFieldCheckedIndices('SEX', [0, 1]), refusal("The field 'SEX' takes no more than 1 of its responses."));
        assert.throws(() => engine.setFieldCheckedIndices('SEX', 'x'), refusal("The responses of the field 'SEX' are given as a list of their places."));
        assert.equal(field().numericValue, 2);

        engine.setFieldCheckedIndices('SEX', [0]);
        assert.equal(field().numericValue, 1);

        engine.setFieldCheckedIndices('SEX', []);
        assert.equal('numericValue' in field(), false, 'no response is a blank field');
        assert.equal('selectedResponses' in field(), false);

        engine.setFieldSelectedIndex('SEX', 1);
    });

    test('a range of values is shown with the responses, and its value is typed', async () => {
        const page = await engine.nextField();
        assert.equal(fieldPosition(page), 'AGE[1]');
        assert.deepEqual(field().responses.map(response => [response.code, response.isDiscrete]), [['0 - 115', false], ['-99', true]]);

        assert.throws(() => engine.setFieldSelectedIndex('AGE', 0),
                      refusal("The response 0 of the field 'AGE' is a range of values, which cannot be chosen."));
        assert.throws(() => engine.setFieldCheckedIndices('AGE', [0]),
                      refusal("The response 0 of the field 'AGE' is a range of values, which cannot be chosen."));

        engine.setFieldSelectedIndex('AGE', 1);
        assert.equal(field().numericValue, -99);

        engine.setFieldNumericValue('AGE', 36);
        assert.equal(field().numericValue, 36);
    });

    test('check boxes take as many responses as the field has room for', async () => {
        let page = await engine.nextField();
        assert.equal(fieldPosition(page), 'RELATIONSHIP[1]');
        page = await engine.setFieldValueAndAdvance('1');
        page = await engine.setFieldValueAndAdvance('1');
        assert.equal(fieldPosition(page), 'LANGUAGES_SPOKEN[1]');

        const { responses, maxCheckboxSelections } = field();
        assert.ok(maxCheckboxSelections > 1 && responses.length > maxCheckboxSelections, 'the field has more responses than room');

        // French, English, and French again: the responses are kept once, in their order
        engine.setFieldCheckedIndices('LANGUAGES_SPOKEN', [4, 3, 4]);
        assert.equal(field().alphaValue.trim(), '0405');
        assert.deepEqual(field().selectedResponses, [3, 4]);

        const tooMany = responses.slice(0, maxCheckboxSelections + 1).map((response, index) => index);
        assert.throws(() => engine.setFieldCheckedIndices('LANGUAGES_SPOKEN', tooMany),
                      refusal(`The field 'LANGUAGES_SPOKEN' takes no more than ${maxCheckboxSelections} of its responses.`));
        assert.throws(() => engine.setFieldCheckedIndices('LANGUAGES_SPOKEN', [responses.length]),
                      refusal(`The field 'LANGUAGES_SPOKEN' has no response ${responses.length}.`));
        assert.throws(() => engine.setFieldNumericValue('LANGUAGES_SPOKEN', 4), refusal("The field 'LANGUAGES_SPOKEN' takes a text, not a number."));
        assert.equal(field().alphaValue.trim(), '0405', 'what was refused changed nothing');

        engine.setFieldCheckedIndices('LANGUAGES_SPOKEN', null);
        assert.equal(field().alphaValue.trim(), '');

        engine.setFieldSelectedIndex('LANGUAGES_SPOKEN', 3);
        assert.equal(field().alphaValue.trim(), '04');
        assert.deepEqual(messages, []);
    });
});

// One field of each kind that a form can have, in the application of the tests (tests/fixtures/field-types).
describe('values for a field of each kind', { skip: await fieldTypesProblem() ?? false }, () => {
    let engine;
    const messages = [];
    const field = () => currentField(engine.getCurrentPage());
    const next = async () => fieldPosition(await engine.nextField());
    const leaves = node => (node.children?.length ? node.children.flatMap(leaves) : [[node.name, node.value]]);

    before(async () => {
        ({ engine } = await openFieldTypes(createHost(messageServices(messages))));
        assert.equal(await engine.start(), true);
    });

    test('text boxes: of one line, of capital letters, of several lines', async () => {
        engine.setFieldNumericValue('FT_ID', 7);
        assert.equal(await next(), 'FT_TEXT[0]');

        engine.setFieldAlphaValue('FT_TEXT', 'hello');
        assert.equal(field().alphaValue, 'hello'.padEnd(20));
        assert.equal(await next(), 'FT_UPPER[0]');

        // the engine keeps the text of the field in capital letters, whatever way it is given
        assert.equal(field().isUpperCase, true);
        engine.setFieldAlphaValue('FT_UPPER', 'abc');
        assert.equal(field().alphaValue.trim(), 'ABC');
        assert.equal(engine.setFieldValue('def'), true);
        assert.equal(field().alphaValue.trim(), 'DEF');
        assert.equal(fieldPosition(await engine.setFieldValueAndAdvance('ghi')), 'FT_MULTILINE[0]');
        assert.equal(findNode(engine.getCaseTree(), 'FT_UPPER').value, 'GHI');

        // the lines of a text box of several lines end as the engine ends lines
        assert.equal(field().isMultiline, true);
        engine.setFieldAlphaValue('FT_MULTILINE', 'line one\r\nline two');
        assert.equal(field().alphaValue.trimEnd(), 'line one\nline two');
        assert.equal(fieldPosition(await engine.setFieldValueAndAdvance('first\r\nsecond')), 'FT_NUMBER[0]');
        assert.equal(findNode(engine.getCaseTree(), 'FT_MULTILINE').value, 'first\nsecond');
    });

    test('numbers: checked by the application, with decimals, and given by logic to a protected field', async () => {
        // a check of the application's logic, and the range of the value set
        engine.setFieldNumericValue('FT_NUMBER', 13);
        assert.equal(await next(), 'FT_NUMBER[0]');
        assert.deepEqual(messages.splice(0), ['13 is not a number for this field.']);

        engine.setFieldNumericValue('FT_NUMBER', 200);
        assert.equal(await next(), 'FT_NUMBER[0]');
        assert.match(messages.splice(0).join(), /Out of range/);

        // three digits: a number with four is refused, and is not kept as its first digit
        assert.throws(() => engine.setFieldNumericValue('FT_NUMBER', 1234), refusal("The field 'FT_NUMBER' has no room for the number that was given."));
        assert.equal(fieldPosition(await engine.setFieldValueAndAdvance('1000')), 'FT_NUMBER[0]');
        assert.equal(field().numericValue, 200, 'the value is the last one that was stored');
        assert.deepEqual(messages, []);

        // a number with decimals is rounded to the digits that the field has
        engine.setFieldNumericValue('FT_NUMBER', 20.7);
        assert.equal(field().numericValue, 21);

        // the protected field is passed over, and has the value that logic gave it
        assert.equal(await next(), 'FT_DECIMAL[0]');
        assert.equal(findNode(engine.getCaseTree(), 'FT_DOUBLE').value, '42');
        assert.throws(() => engine.setFieldNumericValue('FT_DOUBLE', 5), refusal("The field 'FT_DOUBLE' is not on the page that is being entered."));

        assert.deepEqual([field().integerPartLength, field().fractionalPartLength], [4, 2]);
        engine.setFieldNumericValue('FT_DECIMAL', 1.239);
        assert.equal(field().numericValue, 1.24);
        assert.throws(() => engine.setFieldNumericValue('FT_DECIMAL', 99999.5), refusal("The field 'FT_DECIMAL' has no room for the number that was given."));
        assert.throws(() => engine.setFieldNumericValue('FT_DECIMAL', -9999.99), refusal("The field 'FT_DECIMAL' has no room for the number that was given."));
        engine.setFieldNumericValue('FT_DECIMAL', -999.99);
        assert.equal(field().numericValue, -999.99);

        assert.equal(engine.setFieldValue('12.50'), true);
        assert.equal(field().numericValue, 12.5);
        assert.equal(await next(), 'FT_RADIO[0]');
    });

    test('responses: radio buttons, check boxes, a drop-down list, a combo box, a toggle button', async () => {
        engine.setFieldSelectedIndex('FT_RADIO', 0);
        assert.equal(field().numericValue, 1);
        assert.equal(await next(), 'FT_CHECK[0]');

        // three letters for four responses
        assert.equal(field().maxCheckboxSelections, 3);
        assert.throws(() => engine.setFieldCheckedIndices('FT_CHECK', [0, 1, 2, 3]), refusal("The field 'FT_CHECK' takes no more than 3 of its responses."));
        engine.setFieldCheckedIndices('FT_CHECK', [2, 0]);
        assert.equal(field().alphaValue, 'RP ');
        assert.deepEqual(field().selectedResponses, [0, 2]);
        assert.equal(await next(), 'FT_DROP_DOWN[0]');

        assert.deepEqual(field().responses.map(response => response.label), ['North', 'East', 'South', 'West']);
        engine.setFieldSelectedIndex('FT_DROP_DOWN', 2);
        assert.equal(field().numericValue, 3);
        assert.equal(await next(), 'FT_COMBO[0]');

        // a combo box: a response is chosen, and a value of the range is typed
        assert.deepEqual(field().responses.map(response => response.isDiscrete), [true, true, true, false]);
        assert.throws(() => engine.setFieldSelectedIndex('FT_COMBO', 3),
                      refusal("The response 3 of the field 'FT_COMBO' is a range of values, which cannot be chosen."));
        engine.setFieldSelectedIndex('FT_COMBO', 2);
        assert.equal(field().numericValue, 2);
        engine.setFieldNumericValue('FT_COMBO', 15);
        assert.equal(field().numericValue, 15);
        assert.equal(await next(), 'FT_DATE[0]');
    });

    test('dates, a slider, a toggle button and a barcode', async () => {
        assert.equal(field().dateFormat, 'yyyyMMdd');
        engine.setFieldNumericValue('FT_DATE', 20261227);
        assert.equal(await next(), 'FT_MONTH[0]');

        assert.equal(field().dateFormat, 'MMyyyy');
        assert.equal(engine.setFieldValue('052024'), true);
        assert.equal(field().numericValue, 52024);
        assert.equal(await next(), 'FT_SLIDER[0]');

        // a slider has a range, and no responses to choose from
        assert.deepEqual([field().sliderMinValue, field().sliderMaxValue, field().sliderStep], [0, 100, 1]);
        assert.equal('responses' in field(), false);
        assert.throws(() => engine.setFieldSelectedIndex('FT_SLIDER', 0), refusal("The field 'FT_SLIDER' has no response 0."));
        engine.setFieldNumericValue('FT_SLIDER', 40);
        assert.equal(await next(), 'FT_TOGGLE[0]');

        // a toggle button is on with its one response, and off as a blank field
        assert.deepEqual(field().responses.map(response => response.label), ['Has a telephone']);
        engine.setFieldSelectedIndex('FT_TOGGLE', 0);
        assert.equal(field().numericValue, 1);
        engine.setFieldBlank('FT_TOGGLE');
        assert.equal('numericValue' in field(), false);
        engine.setFieldCheckedIndices('FT_TOGGLE', [0]);
        assert.equal(field().numericValue, 1);
        assert.equal(await next(), 'FT_BARCODE[0]');

        engine.setFieldAlphaValue('FT_BARCODE', '4006381333931');
        assert.equal(await next(), 'FT_LAST[0]');
        engine.setFieldAlphaValue('FT_LAST', 'end');
        assert.equal(await engine.nextField(), null, 'the case ends after its last field');
        await engine.onStop();
        assert.deepEqual(messages, []);
    });

    test('the case was saved with the values that the fields were given', async () => {
        const [saved] = engine.getSequentialCaseIds();
        assert.equal(saved.key, '007');
        assert.equal(saved.isPartial, false);

        assert.equal(await engine.modifyCase(saved.position), true);
        assert.deepEqual(Object.fromEntries(leaves(engine.getCaseTree())), {
            FT_ID: '7', FT_TEXT: 'hello', FT_UPPER: 'GHI', FT_MULTILINE: 'first\nsecond', FT_NUMBER: '21', FT_DOUBLE: '42', FT_DECIMAL: '12.5',
            FT_RADIO: 'Yes', FT_CHECK: 'Radio, Telephone', FT_DROP_DOWN: 'South', FT_COMBO: '15', FT_DATE: '20261227', FT_MONTH: '52024',
            FT_SLIDER: '40', FT_TOGGLE: 'Has a telephone', FT_BARCODE: '4006381333931', FT_LAST: 'end',
        });
        await engine.onStop();
    });
});
