// What the tests of the application need to drive it in a browser: the site, served from this computer;
// a browser with one page; and the steps that the tests share.
//
// There are two builds of the site: build/site, assembled by "npm run build", and public/ with the
// development bundle of "npm run build:dev". The tests use the one that was built last, so that they test
// what was just built, and the name of the suite says which. CSENTRY_SITE chooses: the folder of an
// assembled site, or the word "development".
//
// The functions that are marked "in the page" are not called here: they are passed to page.evaluate(),
// which runs their text in the page.

import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { findBrowser, launchBrowser, serveFiles } from '../../../wasm-engine/tests/support/browser.mjs';
import { callsFile, callsOf, noteCalls, pageScript } from '../../../wasm-engine/tests/support/calls.mjs';

export const ROOT = path.resolve(import.meta.dirname, '../../..');
export const FIXTURES = path.join(ROOT, 'wasm-engine/tests/fixtures');

const BUNDLE = 'csentry-web.js';

export const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const DEVELOPMENT = path.join(ROOT, 'build/kotlin-webpack/wasmJs/developmentExecutable');

// when the Kotlin/Wasm bundle of a folder was written: 0 when the folder does not hold a site
function builtAt(folder, withPage) {
    try {
        if (withPage && !existsSync(path.join(folder, 'index.html'))) return 0;
        return Math.max(statSync(path.join(folder, BUNDLE)).mtimeMs, statSync(path.join(folder, 'csentry-web.wasm')).mtimeMs);
    } catch {
        return 0;
    }
}

/** The site that the tests use, { name, roots }, or null when the application was not built. */
export function site() {
    const development = { name: 'public/ with the development bundle', roots: [path.join(ROOT, 'public'), DEVELOPMENT], builtAt: builtAt(DEVELOPMENT, false) };
    const chosen = process.env.CSENTRY_SITE;

    if (chosen === 'development') return development.builtAt ? development : null;

    if (chosen) {
        const folder = path.resolve(chosen);
        return builtAt(folder, true) ? { name: path.relative(ROOT, folder).replaceAll('\\', '/') || '.', roots: [folder] } : null;
    }

    const assembled = { name: 'build/site', roots: [path.join(ROOT, 'build/site')], builtAt: builtAt(path.join(ROOT, 'build/site'), true) };
    const latest = assembled.builtAt >= development.builtAt ? assembled : development;

    return latest.builtAt ? latest : null;
}

/** The folders that hold the site, or null when the application was not built. */
export const siteRoots = () => site()?.roots ?? null;

/** Why the tests cannot run here, or null when they can. */
export function whyNotHere() {
    if (!findBrowser()) return 'no browser was found (set CSENTRY_BROWSER to Chrome or Edge)';
    if (!site()) {
        return process.env.CSENTRY_SITE ? `CSENTRY_SITE=${process.env.CSENTRY_SITE} does not name a site that was built`
                                        : 'the application is not built (run "npm run build" or "npm run build:dev")';
    }
    return null;
}

/**
 * Serves the site at an address of its own and opens it in a browser of its own, so that every test has
 * storage that no other test writes to. routes adds addresses that the server answers itself:
 * { '/path': (request, response) => {} }.
 */
export async function openApplication({ routes = {} } = {}) {
    const server = await serveFiles(siteRoots(), routes);
    const browser = await launchBrowser();
    const page = await browser.newPage({ origin: server.origin });

    // A dialog of the browser itself (the question before a page is left, an alert) would hold every later
    // step. It is answered at once, in the way that keeps the page, and noted for the error of the test.
    page.connection.listeners.add(message => {
        if (message.sessionId === page.sessionId && message.method === 'Page.javascriptDialogOpening') {
            page.browserDialogs.push(`${message.params.type}: ${message.params.message}`);
            page.console.push(`dialog of the browser (${message.params.type}): ${message.params.message}`);
            page.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
        }
    });
    page.browserDialogs = [];

    // CSENTRY_TEST_TRACE=1 writes every step that a test asks of the page, to find the one that does not end
    if (process.env.CSENTRY_TEST_TRACE) {
        const send = page.send.bind(page);
        const started = Date.now();
        let step = 0;

        page.send = async (method, params) => {
            const number = ++step;
            const text = method === 'Runtime.evaluate' ? String(params.expression).replace(/\s+/g, ' ').slice(0, 110) : '';
            if (method !== 'Runtime.evaluate' || !page.lastTraced || page.lastTraced !== text) console.error(`[trace ${server.origin.slice(-5)} +${Date.now() - started}] ${number} ${method} ${text}`);
            page.lastTraced = text;
            try {
                return await send(method, params);
            } catch (error) {
                console.error(`[trace ${server.origin.slice(-5)} +${Date.now() - started}] ${number} failed: ${error.message}`);
                throw error;
            }
        };
    }

    // CSENTRY_TEST_CALLS=<file> notes which functions of the engine the page calls (support/calls.mjs)
    if (callsFile) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: pageScript });

    await page.goto(`${server.origin}/`);

    return {
        server, browser, page,
        async close() {
            noteCalls(callsOf(page.console));
            await browser.close();
            await server.close();
        },
    };
}

/** Runs a test with the application; when it fails, the error says where the application was. */
export async function withApplication(body, options = {}) {
    const application = await openApplication(options);

    try {
        await body(application);
    } catch (error) {
        const { page } = application;
        const place = await page.evaluate(where).catch(() => null);
        const dialog = await page.evaluate(hostPanel).catch(() => null) ?? await page.evaluate(frameDialog).catch(() => null);
        error.message += `\n  where: ${JSON.stringify(place)}\n  dialog: ${JSON.stringify(dialog)}\n  console:\n    ${page.console.slice(-12).join('\n    ')}`;
        throw error;
    } finally {
        await application.close();
    }
}


// ---------------------------------------------------------------------------------------------------
// in the page: what is shown
// ---------------------------------------------------------------------------------------------------

/** In the page: the screen, the field that the engine is on, and the dialog that is open. */
export const where = () => {
    const engine = window.CSEntry?.engine;
    let position = null;

    try {
        const page = engine?.getCurrentPage?.();
        if (page) {
            const field = page.fields[page.currentFieldIndex ?? 0];
            position = `${field.name}[${field.indexes[0]}]`;
        }
    } catch (error) {
        position = `error: ${error.message}`;
    }

    const panel = document.querySelector('.cs-panel');

    return {
        screen: document.querySelector('.entry-activity') ? 'entry'
              : document.querySelector('.case-list-activity') ? 'cases'
              : document.querySelector('.settings-activity') ? 'settings'
              : document.querySelector('.no-apps-message, .app-list-item') ? 'applications' : 'other',
        position,
        labels: [...document.querySelectorAll('#questionnaire-fragment .field-container')].map(block => block.querySelector('.question-label')?.innerText),
        dialog: panel ? panel.innerText.replace(/\s+/g, ' ').slice(0, 240) : (document.querySelector('.cs-layer iframe') ? 'a dialog of the engine' : null),
        hash: location.hash,
    };
};

/** In the page: the history entry that the page is on, and what is open. */
export const historyState = () => ({
    length: history.length,
    kind: history.state?.csentry ?? null,
    hash: location.hash,
    screen: document.querySelector('.entry-activity') ? 'entry'
          : document.querySelector('.case-list-activity') ? 'cases'
          : document.querySelector('.settings-activity') ? 'settings' : 'applications',
    layers: document.querySelectorAll('.cs-layer').length,
    warns: !!window.onbeforeunload,
});

/** In the page: the engine's page, as the fields and values that it holds. */
export const enginePage = () => {
    const page = window.CSEntry.engine.getCurrentPage();
    return page ? page.fields.map(field => `${field.name}[${field.indexes[0]}]=${String(field.alphaValue ?? field.numericValue ?? '').trimEnd()}`) : null;
};

/** In the page: the dialog that the page's own host shows. */
export const hostPanel = () => {
    const panel = document.querySelector('.cs-panel');
    return panel ? {
        text: panel.innerText.replace(/\s+/g, ' ').trim().slice(0, 300),
        choices: [...panel.querySelectorAll('.cs-choice')].map(choice => choice.innerText.trim()),
        buttons: [...panel.querySelectorAll('.cs-button')].map(button => button.innerText.trim()),
    } : null;
};

/** In the page: the dialog of the engine that is shown in a frame. */
export const frameDialog = () => {
    const frame = document.querySelector('.cs-layer iframe');
    if (!frame) return null;

    const content = frame.contentDocument;
    if (!content || !content.body) return { loading: true };

    const box = content.querySelector('#mContainer, .my-dialog')?.getBoundingClientRect();

    return {
        url: frame.contentWindow.location.pathname.split('/').slice(-2).join('/'),
        text: content.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 300),
        frame: [frame.offsetWidth, frame.offsetHeight],
        content: box ? [Math.round(box.width), Math.round(box.height)] : null,
        focusInFrame: document.activeElement === frame,
    };
};

/** In the page: the text of the page that the host shows in a viewer with the given title, once it has text. */
export const viewerText = title => {
    const panel = document.querySelector('.cs-frame-panel');
    if (panel?.getAttribute('aria-label') !== title) return null;

    return panel.querySelector('iframe')?.contentDocument?.body?.innerText || null;
};

/** In the page: the cases that the case list shows. */
export const caseList = () => document.querySelector('.case-list-activity') ? {
    title: document.querySelector('.toolbar-title')?.innerText,
    cases: [...document.querySelectorAll('#cases-list .case-card')].map(card => card.innerText.replace(/\s+/g, ' ').trim()),
} : null;

/** In the page: the rows of the case tree, indented, with "<" on the fields that are entered now. */
export const treeRows = () => [...document.querySelectorAll('#navigation-fragment .tree-node')].map(row =>
    `${'  '.repeat(Number(row.getAttribute('aria-level')) - 1)}${row.querySelector('.node-label')?.innerText}` +
    `${row.querySelector('.node-value') ? '=' + row.querySelector('.node-value').innerText : ''}${row.classList.contains('current-node') ? ' <' : ''}`);

/** In the page: what the first field of the form shows as its value. */
export const shownValue = () => {
    const block = document.querySelector('#questionnaire-fragment .field-container');

    if (block.querySelector('.value-set')) return [...block.querySelectorAll('.value-row')].filter(row => row.querySelector('.checked')).map(row => row.querySelector('.value-label').innerText);
    if (block.querySelector('.date-parts')) return [...block.querySelectorAll('.date-part-box input')].map(input => input.value);
    if (block.querySelector('.toggle-switch')) return block.querySelector('.toggle-switch').getAttribute('aria-checked');
    if (block.querySelector('input[type=range]')) return [block.querySelector('input[type=range]').value, block.querySelector('.slider-value').innerText];

    return block.querySelector('input, textarea, select').value;
};

/** In the page: the element that has the keyboard. */
export const focused = () => {
    const element = document.activeElement;
    return element ? `${element.tagName.toLowerCase()}${element.classList.length ? '.' + [...element.classList].join('.') : ''}` : null;
};

/** In the page: the lines of the menu of the screen. */
export const menuItems = () => {
    const opener = document.querySelector('.toolbar-menu-btn');
    opener.click();
    const items = [...document.querySelectorAll('.dropdown-menu:not(.hidden) .dropdown-item')].map(item => item.innerText.trim());
    opener.click();
    return items;
};

/** In the page: the lines of the menu of the case tree. */
export const treeOptions = () => {
    const opener = document.querySelector('#navigation-fragment .dropdown-menu-container > button');
    opener.click();
    const items = [...document.querySelectorAll('#navigation-fragment .dropdown-menu:not(.hidden) .dropdown-item')].map(item => item.innerText.trim());
    opener.click();
    return items;
};


// ---------------------------------------------------------------------------------------------------
// in the page: what a person does
// ---------------------------------------------------------------------------------------------------

/** In the page: types a text into the box of the field at the given place of the form. */
export const typeInto = (index, text) => {
    const block = document.querySelectorAll('#questionnaire-fragment .field-container')[index];
    const box = block?.querySelector('input:not([type=checkbox]):not([type=radio]), textarea');
    if (!box) return false;

    const prototype = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    box.focus();
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(box, text);
    box.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
};

/** Presses the keys of a text, one after the other, as a person does: the browser types where the cursor is. */
export async function pressKeys(page, text) {
    for (const key of text) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key, unmodifiedText: key });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
    }
}

/** Presses a key that types nothing, such as Home. */
export async function pressKey(page, key, windowsVirtualKeyCode) {
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
}

/** In the page: how many characters the box of the first field lets a person type. */
export const typingLimit = () => document.querySelector('#questionnaire-fragment .field-container input').maxLength;

/** In the page: presses Enter in the box of the first field. */
export const pressEnter = () => {
    const box = document.querySelector('#questionnaire-fragment .field-container input, #questionnaire-fragment .field-container textarea');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
};

/** In the page: clicks a response of the field at the given place, named by its label or its position. */
export const chooseResponse = (index, wanted) => {
    const block = document.querySelectorAll('#questionnaire-fragment .field-container')[index];
    const rows = [...(block?.querySelectorAll('.value-row') ?? [])];
    const row = typeof wanted === 'number' ? rows[wanted] : rows.find(candidate => candidate.querySelector('.value-label')?.innerText.trim() === wanted);
    if (!row) return false;

    row.click();
    return true;
};

/** In the page: clicks the first element that the selector finds. */
export const click = selector => {
    const element = document.querySelector(selector);
    if (!element) return false;

    element.click();
    return true;
};

/** In the page: chooses a line of the menu of the screen. */
export const clickMenu = text => {
    const opener = document.querySelector('.toolbar-menu-btn');
    if (!opener) return false;

    opener.click();
    const item = [...document.querySelectorAll('.dropdown-menu:not(.hidden) .dropdown-item')].find(candidate => candidate.innerText.trim() === text);

    if (!item) {
        opener.click();
        return false;
    }

    item.click();
    return true;
};

/** In the page: chooses a line of the menu of the case tree, by its text. */
export const clickTreeOption = text => {
    const opener = document.querySelector('#navigation-fragment .dropdown-menu-container > button');
    if (!opener) return false;

    opener.click();
    const item = [...document.querySelectorAll('#navigation-fragment .dropdown-menu:not(.hidden) .dropdown-item')].find(candidate => candidate.innerText.trim() === text);

    if (!item) {
        opener.click();
        return false;
    }

    item.click();
    return true;
};

/** In the page: presses a button or a choice of the host's dialog. */
export const pressPanel = text => {
    const button = [...document.querySelectorAll('.cs-panel .cs-button, .cs-panel .cs-choice')].find(candidate => candidate.innerText.trim() === text);
    if (!button) return false;

    button.click();
    return true;
};

/** In the page: presses a button of the engine's dialog (the first one when no text is given). */
export const clickFrameButton = text => {
    const content = document.querySelector('.cs-layer iframe')?.contentDocument;
    const buttons = [...(content?.querySelectorAll('button, input[type=button], .btn') ?? [])];
    const button = text === null ? buttons[0] : buttons.find(candidate => (candidate.innerText || candidate.value || '').trim() === text);
    if (!button) return false;

    button.click();
    return true;
};

/** In the page: chooses a line of the engine's choice dialog and confirms it. */
export const chooseInDialog = text => {
    const content = document.querySelector('.cs-layer iframe')?.contentDocument;
    const line = [...(content?.querySelectorAll('a.list-group-item') ?? [])].find(candidate => candidate.innerText.trim() === text);
    if (!line) return false;

    line.click();

    if (document.querySelector('.cs-layer iframe')?.contentDocument === content) {
        const ok = content.getElementById('okButton');
        if (ok && !ok.disabled) ok.click();
    }

    return true;
};

/** In the page: clicks the link in the question text of the example's roster, which ends the roster. */
export const clickQuestionTextLink = () => {
    const link = document.querySelector('#questionnaire-fragment iframe')?.contentDocument?.querySelector('a');
    if (!link) return false;

    link.click();
    return true;
};

/** In the page: the form can be used, and its question text was loaded, with its scripts, and has a link. */
export const questionTextLinkReady = () => {
    const content = document.querySelector('#questionnaire-fragment iframe')?.contentDocument;
    return !document.querySelector('#questionnaire-root.busy') && content?.readyState === 'complete' && !!content.querySelector('a');
};

/** In the page: clicks the row of the case tree with the given label (of the given kind, when one is given). */
export const clickTreeNode = (label, kind = '') => {
    const row = [...document.querySelectorAll('#navigation-fragment .tree-node')]
        .find(candidate => candidate.querySelector('.node-label')?.innerText.trim() === label && (!kind || candidate.classList.contains(kind)));
    if (!row) return false;

    row.click();
    return true;
};

/** In the page: presses the button of a case in the list whose title starts with the given text. */
export const clickCardButton = (card, start) => {
    const button = [...document.querySelectorAll('#cases-list .case-card')][card]?.querySelector(`button[title^="${start}"]`);
    if (!button) return false;

    button.click();
    return true;
};

/** In the page: writes into the boxes of a date that is entered in parts. */
export const setDateParts = values => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

    [...document.querySelectorAll('.field-container .date-part-box input')].forEach((box, index) => {
        box.focus();
        set.call(box, values[index]);
        box.dispatchEvent(new InputEvent('input', { bubbles: true }));
        box.dispatchEvent(new Event('change', { bubbles: true }));
    });
};

/** In the page: moves the slider of the first field. */
export const setSlider = value => {
    const slider = document.querySelector('.field-container input[type=range]');
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
};


// ---------------------------------------------------------------------------------------------------
// the steps that the tests share
// ---------------------------------------------------------------------------------------------------

const position = async page => (await page.evaluate(where)).position;

/** Waits until the engine is on another field, a dialog is open, or the entry screen was left. */
export function moved(page, from, timeout = 15000) {
    return page.waitFor(`(() => { const w = (${where})(); return (w.position !== ${JSON.stringify(from)} || w.dialog || w.screen !== 'entry') ? w : null; })()`,
                        { timeout, what: `a move from ${from}` });
}

/** Presses Next and waits for what it leads to. */
export async function next(page) {
    const from = await position(page);
    await page.evaluate(click, '#btn-next-field');
    return moved(page, from);
}

export const waitForApplications = page =>
    page.waitFor(() => !!document.querySelector('.no-apps-message, .app-list-item'), { timeout: 60000, what: 'the list of applications' });

export const waitForCaseList = page =>
    page.waitFor(() => !!document.querySelector('.case-list-activity #btn-add-case') && !document.querySelector('.case-list-activity .app-loading') && !document.querySelector('.cs-layer'),
                 { timeout: 30000, what: 'the case list' });

export const waitForEntry = page =>
    page.waitFor(() => !!document.querySelector('.entry-activity .field-container'), { timeout: 30000, what: 'the entry form' });

export const waitForEngineDialog = (page, what = 'a dialog of the engine') =>
    page.waitFor(() => { const content = document.querySelector('.cs-layer iframe')?.contentDocument; return !!content && !!content.querySelector('#mContainer, .my-dialog, button, a.list-group-item'); },
                 { timeout: 20000, what });

export const waitForNoDialog = page =>
    page.waitFor(() => !document.querySelector('.cs-layer'), { timeout: 20000, what: 'the dialog to close' });

export const waitForHostDialog = (page, what = 'a dialog of the page') =>
    page.waitFor(() => !!document.querySelector('.cs-panel'), { timeout: 20000, what });

/** Reads the message that the engine shows, closes it, and gives its text. */
export async function readEngineMessage(page) {
    await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.querySelector('button'), { timeout: 20000, what: 'a message of the engine' });
    await sleep(150);

    const dialog = await page.evaluate(frameDialog);
    await page.evaluate(clickFrameButton, 'OK');
    await waitForNoDialog(page);
    await sleep(100);

    return dialog.text.replace(/ OK$/, '');
}

/** Adds the example application that comes with CSEntry, when the list is empty. */
export async function addExample(page) {
    await waitForApplications(page);

    if (!await page.evaluate(() => !!document.querySelector('.app-list-item'))) {
        await page.evaluate(() => [...document.querySelectorAll('.no-apps-message button')].find(button => /example/i.test(button.innerText)).click());
        await page.waitFor(() => !!document.querySelector('.app-list-item'), { what: 'the example in the list' });
    }
}

/** Opens the application of the list whose name holds the given text: its case list is shown. */
export async function openListed(page, name) {
    await page.evaluate(text => [...document.querySelectorAll('.app-list-item')].find(item => item.innerText.includes(text)).click(), name);
    await waitForCaseList(page);
}

export async function openExample(page) {
    await addExample(page);
    await openListed(page, 'Simple CAPI');
}

/** From the case list: a new case, on its first field. */
export async function addCase(page) {
    await page.evaluate(click, '#btn-add-case');
    await waitForEntry(page);
    await sleep(200);
}

/**
 * Presses the Back button of the browser and waits for what it leads to, which a function for the page tells.
 * A test does not press Back again before that: the browser would go two entries back, out of the page.
 */
export async function pressBack(page, arrived, what = 'what Back leads to') {
    await page.evaluate(() => history.back());
    await page.waitFor(arrived, { timeout: 30000, what });
    await sleep(100);
}

/** In the page: the list of applications is shown, on the history entry that the page was opened with. */
export const onApplications = () => history.state?.csentry === 'base' && !document.querySelector('.case-list-activity, .entry-activity, .settings-activity') &&
                                    !!document.querySelector('.app-list-item, .no-apps-message');

/** In the page: no dialog is open, and the screen is on the history entry above the first one. */
export const noDialogOnTop = () => !document.querySelector('.cs-layer') && history.state?.csentry === 'top';

/** In the page: the question that Back asks in a case is open. */
export const stopQuestionOnTop = () => !!document.querySelector('.cs-panel .cs-choice') && history.state?.csentry === 'top';

/** From the case list to the list of applications, with the Back button of the browser. */
export const backToApplications = page => pressBack(page, onApplications, 'the list of applications');

/** Enters one person of the example's roster; the engine has to be on a first name. */
export async function enterPerson(page, { first, last, age = '36', sex = 0, relationship = 0, literate = 0, languages = [3, 4], main = 0 }) {
    let at = await page.evaluate(where);
    if (!/^FIRST_NAME/.test(at.position ?? '')) throw new Error(`The engine is not on a first name: ${JSON.stringify(at)}`);

    await page.evaluate(typeInto, 0, first);
    await page.evaluate(typeInto, 1, last);
    at = await next(page);

    const answers = { SEX: sex, RELATIONSHIP: relationship, LITERATE: literate, MAIN_LANGUAGE: main };

    for (let i = 0; i < 12 && at.screen === 'entry' && !at.dialog && !/^FIRST_NAME/.test(at.position); i++) {
        const before = at.position;
        const name = before.replace(/\[.*/, '');

        if (name === 'AGE') {
            await page.evaluate(typeInto, 0, age);
            await page.evaluate(click, '#btn-next-field');
        } else if (name === 'LANGUAGES_SPOKEN') {
            for (const language of languages) await page.evaluate(chooseResponse, 0, language);
            await page.evaluate(click, '#btn-next-field');
        } else if (name in answers) {
            await page.evaluate(chooseResponse, 0, answers[name]);
            await sleep(250);
            if (await position(page) === before) await page.evaluate(click, '#btn-next-field');
        } else {
            throw new Error(`The test has no answer for ${before}.`);
        }

        at = await moved(page, before);
    }

    return at;
}

/**
 * Clicks the link of the question text. A person cannot click it before the page of the question text is
 * there. A test can, and the script that the link calls would not be loaded yet: so it waits for the page.
 */
export async function pressQuestionTextLink(page) {
    await page.waitFor(questionTextLinkReady, { what: 'the question text with its link' });
    await page.evaluate(clickQuestionTextLink);
}

/** Ends the example's roster through the link of its question text and the engine's dialog. */
export async function endInterview(page) {
    await pressQuestionTextLink(page);

    await page.waitFor(() => !!document.querySelector('.cs-layer iframe')?.contentDocument?.querySelector('a.list-group-item'), { what: 'the choice dialog' });
    await sleep(350);
    await page.evaluate(chooseInDialog, 'End Interview');
    await waitForCaseList(page);
}

/** From the entry form on the household's number: a whole household; back on the case list. */
export async function fillHousehold(page, id, people) {
    await page.evaluate(typeInto, 0, String(id));
    await page.evaluate(click, '#btn-next-field');
    await page.waitFor(`/^FIRST_NAME/.test((${where})().position ?? '')`, { what: 'the roster' });

    for (const person of people) await enterPerson(page, person);

    await endInterview(page);
}

/** Answers the file chooser of the browser with files of this computer, from now on. */
export async function giveFiles(page, files) {
    if (!page.filesToGive) {
        await page.send('Page.setInterceptFileChooserDialog', { enabled: true });

        page.connection.listeners.add(message => {
            if (message.sessionId === page.sessionId && message.method === 'Page.fileChooserOpened') {
                page.send('DOM.setFileInputFiles', { files: page.filesToGive, backendNodeId: message.params.backendNodeId }).catch(() => {});
            }
        });
    }

    page.filesToGive = files.map(file => path.resolve(file));
}

/** Chooses "Files of this device" in the Add Application dialog; giveFiles says which files. */
export async function chooseFilesOfDevice(page) {
    await page.evaluate(clickMenu, 'Add Application');
    await page.waitFor(() => !!document.querySelector('#add-app-modal .add-app-options'), { what: 'the Add Application dialog' });
    await page.evaluate(() => [...document.querySelectorAll('#add-app-modal .add-app-options > *')].find(option => /Files of this device/.test(option.innerText)).click());
}

/** Adds an application from files of this computer and waits for it in the list. */
export async function addApplicationFiles(page, files, listed) {
    await waitForApplications(page);
    await giveFiles(page, files);
    await chooseFilesOfDevice(page);
    await page.waitFor(`!document.getElementById('add-app-modal') && [...document.querySelectorAll('.app-list-item')].some(item => item.innerText.includes(${JSON.stringify(listed)}))`,
                       { timeout: 20000, what: `${listed} in the list` });
}

export const fieldTypesFiles = () => ['FieldTypes.pen', 'FieldTypes.pff'].map(name => path.join(FIXTURES, 'field-types', name));
