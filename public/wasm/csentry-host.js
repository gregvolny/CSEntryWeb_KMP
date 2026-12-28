// The host of the CSPro engine in a browser: what the page does for the engine.
//
// The engine asks for each service by name ('ui.showMessage', 'gps.read') with one object of arguments and a
// second argument that says whether it can wait for a Promise ({ canWait }). The names are recorded in
// wasm-engine/api/host-methods.json and described in docs/ENGINE_HOST_API.md. A service that this file does
// not define is one that a browser cannot provide; the engine is told so and does what it does on a device
// that lacks the feature. servicesNotProvided, at the end of this file, lists them with the reason.
//
// The pages that the engine shows (its HTML dialogs, question text, reports, maps) are loaded in frames
// from <the page's folder>/engine/<instance>/wlfs/..., which the service worker (sw.js) answers by asking
// this file for the content, and this file asks the engine. The instance is a name that this page makes
// up for its engine, so that the application can be open in several tabs. Such a page talks to the engine with the engine's own
// action-invoker.js: every HTML page served this way gets a short script that connects its window to the
// engine before its own scripts run (see connectPage).
//
// Nothing here depends on the user interface that the page has. A page takes part through the events that
// the host dispatches ('refresh', 'userbar', 'property', 'execpff') and the functions under host.dialogs
// and host.pages.

const STYLE_ID = 'csentry-host-style';

// The colors of what the host shows can be set by the page, with these custom properties of CSS (on :root):
// --cs-accent, --cs-accent-dark, --cs-accent-focus, --cs-accent-soft, --cs-accent-soft-border and
// --cs-accent-selected. Without them the host has its own.

const STYLE = `
.cs-layer { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
            background: rgba(15, 23, 42, .45); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
            color: #1f2937; }
.cs-panel { background: #fff; border-radius: 10px; box-shadow: 0 18px 50px rgba(0, 0, 0, .35); display: flex;
            flex-direction: column; overflow: hidden; min-width: min(92vw, 300px); max-width: min(92vw, 640px);
            max-height: 88vh; }
.cs-panel.cs-wide { max-width: min(94vw, 960px); }
.cs-title { padding: 11px 16px; font-weight: 600; background: var(--cs-accent, #1f4e8c); color: #fff; display: flex; gap: 12px;
            align-items: center; }
.cs-title > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cs-body { padding: 16px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.cs-buttons { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; padding: 10px 16px 14px; }
.cs-button { font: inherit; padding: 7px 16px; border-radius: 6px; border: 1px solid #c3c9d4; background: #f5f6f8;
             color: #1f2937; cursor: pointer; min-width: 76px; }
.cs-button:hover { background: #e9ecf1; }
.cs-button:focus-visible, .cs-choice:focus-visible, .cs-input:focus-visible { outline: 2px solid var(--cs-accent-focus, #2f6fca); outline-offset: 1px; }
.cs-button.cs-primary { background: var(--cs-accent, #1f4e8c); border-color: var(--cs-accent, #1f4e8c); color: #fff; }
.cs-button.cs-primary:hover { background: var(--cs-accent-dark, #193f72); }
.cs-button:disabled { opacity: .5; cursor: default; }
.cs-close { font: inherit; font-size: 18px; line-height: 1; background: none; border: 0; color: inherit; cursor: pointer;
            padding: 2px 6px; border-radius: 4px; }
.cs-close:hover { background: rgba(255, 255, 255, .2); }
.cs-choices { display: flex; flex-direction: column; gap: 6px; white-space: normal; }
.cs-choice { font: inherit; text-align: start; padding: 9px 12px; border-radius: 6px; border: 1px solid #d5dae3;
             background: #fff; color: inherit; cursor: pointer; }
.cs-choice:hover { background: var(--cs-accent-soft, #eef3fb); border-color: var(--cs-accent-soft-border, #9db8e0); }
.cs-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; white-space: normal; }
.cs-field > span { font-size: 12px; color: #4b5563; }
.cs-input { font: inherit; padding: 7px 9px; border-radius: 6px; border: 1px solid #b8c0cc; width: 100%;
            box-sizing: border-box; background: #fff; color: inherit; }
textarea.cs-input { min-height: 120px; resize: vertical; }
.cs-error { color: #b42318; margin-bottom: 10px; white-space: normal; }
.cs-table-wrap { overflow: auto; max-height: 60vh; white-space: normal; border: 1px solid #d5dae3; border-radius: 6px; }
.cs-table { border-collapse: collapse; width: 100%; }
.cs-table th { position: sticky; top: 0; background: #eef1f6; text-align: start; padding: 7px 10px;
               border-bottom: 1px solid #d5dae3; font-weight: 600; }
.cs-table td { padding: 7px 10px; border-bottom: 1px solid #eceff4; }
.cs-table tbody tr { cursor: pointer; }
.cs-table tbody tr:hover { background: var(--cs-accent-soft, #f3f6fb); }
.cs-table tbody tr.cs-selected { background: var(--cs-accent-selected, #d9e6fa); }
.cs-progress { height: 8px; border-radius: 4px; background: #e3e7ee; overflow: hidden; margin-top: 12px; }
.cs-progress > div { height: 100%; width: 0; background: var(--cs-accent, #1f4e8c); transition: width .15s linear; }
.cs-progress.cs-unknown > div { width: 35%; animation: cs-slide 1.2s ease-in-out infinite; }
@keyframes cs-slide { 0% { margin-left: -35%; } 100% { margin-left: 100%; } }
.cs-frame-panel { background: #fff; border-radius: 10px; box-shadow: 0 18px 50px rgba(0, 0, 0, .35); overflow: hidden;
                  display: flex; flex-direction: column; max-width: 96vw; max-height: 94vh; }
.cs-frame-panel.cs-pending { opacity: 0; }
.cs-frame { border: 0; display: block; background: #fff; flex: 1 1 auto; min-height: 0; }
.cs-full .cs-frame-panel { width: 100vw; height: 100vh; max-width: none; max-height: none; border-radius: 0; }
.cs-media { max-width: 100%; max-height: 50vh; background: #111; border-radius: 6px; display: block; margin: 0 auto 10px; }
.cs-signature { border: 1px solid #b8c0cc; border-radius: 6px; touch-action: none; background: #fff; max-width: 100%;
                display: block; cursor: crosshair; }
.cs-note { font-size: 12px; color: #4b5563; white-space: normal; margin-top: 8px; }
`;

// what the engine is told when the page cannot provide a service at all
const unsupported = message => Object.assign(new Error(message), { unsupported: true });

// a button that checks what was typed returns this to leave its dialog open
const KEEP_OPEN = Symbol('keep open');

const CONTENT_TYPES = {
    html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
    json: 'application/json', map: 'application/json', txt: 'text/plain', csv: 'text/csv', xml: 'application/xml',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp',
    webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
    eot: 'application/vnd.ms-fontobject', pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4',
    wav: 'audio/wav', ogg: 'audio/ogg', webm: 'video/webm', pbf: 'application/x-protobuf', wasm: 'application/wasm',
    geojson: 'application/geo+json',
};

const contentTypeOf = path => CONTENT_TYPES[path.substring(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

// The script that every HTML page of the engine starts with: it finds the page that hosts the engine and has
// it connect this window. It runs before the page's own scripts, which is when they look for the engine.
const PAGE_BOOTSTRAP =
    '<script>(function(){try{var w=window,h=null;while(!h&&w!==w.parent){w=w.parent;h=w.CSEntryPageHost||null;}' +
    'if(!h&&window.opener){h=window.opener.CSEntryPageHost||null;}if(h){h.connect(window);}}' +
    'catch(e){console.warn("CSEntry: this page has no engine to talk to.",e);}})();</script>';

function element(tag, properties = {}, ...children) {
    const node = document.createElement(tag);

    for (const [name, value] of Object.entries(properties)) {
        if (value === undefined || value === null) continue;
        if (name === 'style') Object.assign(node.style, value);
        else if (name.startsWith('on')) node.addEventListener(name.substring(2), value);
        else if (name in node) node[name] = value;
        else node.setAttribute(name, value);
    }

    node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
    return node;
}

const bytesToBase64 = bytes => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
};

const base64ToBytes = text => Uint8Array.from(atob(text), character => character.charCodeAt(0));

const randomId = () => (crypto.randomUUID ? crypto.randomUUID()
                                           : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''));


// ---------------------------------------------------------------------------------------------------
// what the page keeps for the engine: credentials and secrets
//
// The values are encrypted with a key that the browser keeps and does not give out (a non-extractable
// AES-GCM key in IndexedDB), so that they are not readable in the browser's files. A script that runs in
// this page can still ask for them, as it can for anything that the page keeps. They are read into memory
// when the page starts, because the engine asks for some of them in calls that cannot wait.
// ---------------------------------------------------------------------------------------------------

class SecretStore {
    constructor(databaseName) {
        this.databaseName = databaseName;
        this.database = null;
        this.key = null;
        this.values = new Map();
        this.available = false;
        this.pending = Promise.resolve();
    }

    request(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    store(name, mode = 'readonly') {
        return this.database.transaction(name, mode).objectStore(name);
    }

    async open() {
        try {
            if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return false;

            const opening = indexedDB.open(this.databaseName, 1);
            opening.onupgradeneeded = () => {
                opening.result.createObjectStore('keys');
                opening.result.createObjectStore('values');
            };
            this.database = await this.request(opening);

            this.key = await this.request(this.store('keys').get('main'));

            if (!this.key) {
                this.key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
                await this.request(this.store('keys', 'readwrite').put(this.key, 'main'));
            }

            const names = await this.request(this.store('values').getAllKeys());
            const entries = await this.request(this.store('values').getAll());

            for (let i = 0; i < names.length; i++) {
                try {
                    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entries[i].iv }, this.key, entries[i].data);
                    this.values.set(names[i], new TextDecoder().decode(plain));
                } catch (error) {
                    // a value written with a key that is gone cannot be read; it is left out
                }
            }

            this.available = true;
        } catch (error) {
            console.warn('CSEntry: credentials are kept only until the page is closed.', error);
        }

        return this.available;
    }

    get(name) {
        return this.values.get(name);
    }

    // the value is there to read at once; writing it where the browser keeps it follows
    set(name, value) {
        this.values.set(name, value);
        return this.write(async () => {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, new TextEncoder().encode(value));
            await this.request(this.store('values', 'readwrite').put({ iv, data }, name));
        });
    }

    delete(name) {
        const existed = this.values.delete(name);
        this.write(() => this.request(this.store('values', 'readwrite').delete(name)));
        return existed;
    }

    // the names of the values whose names start as given
    names(prefix) {
        return Array.from(this.values.keys()).filter(name => name.startsWith(prefix));
    }

    write(work) {
        if (!this.available) return Promise.resolve();
        this.pending = this.pending.then(work).catch(error => console.warn('CSEntry: a value could not be saved.', error));
        return this.pending;
    }
}


// ---------------------------------------------------------------------------------------------------
// the host
// ---------------------------------------------------------------------------------------------------

export function createCSEntryHost(options = {}) {
    const settings = {
        // the folder of the page, which sw.js is in; the engine's files are served under
        // <baseUrl>engine/<instance>/wlfs/
        baseUrl: new URL('./', document.baseURI).href,
        instance: randomId().replace(/-/g, '').substring(0, 12),
        serviceWorkerUrl: null,
        // where the engine keeps its HTML (dialogs, action-invoker.js, the libraries that its pages load)
        htmlDirectory: '/Assets/html',
        storagePrefix: 'csentry',
        username: null,
        // a function that gives the URL to ask in place of a server's URL, for servers that do not allow
        // requests from web pages (CORS); or the URL of such a relay, which gets the address as ?url=
        httpProxy: null,
        ...options,
    };

    // what the engine is given as the address of its file server (setEnvironment's fileServerBaseUrl)
    const fileServerBaseUrl = `${settings.baseUrl}engine/${settings.instance}/`;

    const host = new EventTarget();
    const secrets = new SecretStore(`${settings.storagePrefix}-host`);
    const properties = new Map();
    let Module = null;

    const emit = (type, detail) => host.dispatchEvent(new CustomEvent(type, { detail }));

    // an event that the engine causes while it runs is given to the page once the engine has finished
    const emitLater = (type, detail) => setTimeout(() => emit(type, detail), 0);

    const remembered = name => {
        try {
            return localStorage.getItem(`${settings.storagePrefix}.${name}`);
        } catch (error) {
            return null;
        }
    };

    const remember = (name, value) => {
        try {
            localStorage.setItem(`${settings.storagePrefix}.${name}`, value);
        } catch (error) {
            // a browser that keeps nothing for the page
        }
    };


    // -----------------------------------------------------------------------------------------------
    // dialogs that the page draws
    // -----------------------------------------------------------------------------------------------

    let layersOpened = 0;

    // the dialogs that are open, the one on top last
    const openLayers = [];

    function openLayer(className = '') {
        if (!document.getElementById(STYLE_ID)) document.head.append(element('style', { id: STYLE_ID, textContent: STYLE }));

        const previousFocus = document.activeElement;
        const backdrop = element('div', { className: `cs-layer ${className}` });
        backdrop.style.zIndex = String(2147480000 + (++layersOpened));
        document.body.append(backdrop);

        const layer = {
            backdrop,
            // what Escape and the Back button of the browser do to the dialog; null for one that has to stay
            dismiss: null,
            close() {
                const index = openLayers.indexOf(layer);
                if (index >= 0) openLayers.splice(index, 1);
                backdrop.remove();
                if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
            },
        };

        openLayers.push(layer);
        return layer;
    }

    // Dismisses the dialog on top, as Escape does. True when a dialog was open, also one that has to stay:
    // the page uses this for the Back button of the browser, which belongs to the dialog while one is open.
    function dismissTopLayer() {
        const layer = openLayers.at(-1);
        if (!layer) return false;
        layer.dismiss?.();
        return true;
    }

    // buttons: [{ label, value, primary, cancel }]; value can be a function that reads what was typed.
    // Enter presses the primary button. Escape presses the one marked cancel, or the only button of a message.
    // With dismissValue, the title has a mark to close the dialog, which gives that value, as Escape does.
    function showDialog({ title, content, buttons, wide = false, focus = null, onOpen = null, dismissValue = undefined }) {
        return new Promise(resolve => {
            const layer = openLayer();
            const close = value => { layer.close(); resolve(value); };
            const dismissible = dismissValue !== undefined;
            let primary = null;
            let cancel = null;

            const buttonRow = element('div', { className: 'cs-buttons' }, buttons.map(button => {
                const node = element('button', {
                    type: 'button',
                    className: `cs-button${button.primary ? ' cs-primary' : ''}`,
                    textContent: button.label,
                    onclick: () => {
                        const value = typeof button.value === 'function' ? button.value() : button.value;
                        if (value !== KEEP_OPEN) close(value);
                    },
                });
                if (button.primary) primary ??= node;
                if (button.cancel) cancel ??= node;
                return node;
            }));

            const dismiss = dismissible ? () => close(dismissValue)
                          : cancel ? () => cancel.click()
                          : buttons.length === 1 ? () => buttonRow.firstElementChild.click()
                          : null;

            const panel = element('div', { className: `cs-panel${wide ? ' cs-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'CSEntry' },
                title || dismissible
                    ? element('div', { className: 'cs-title' }, element('span', { textContent: title ?? '' }),
                              dismissible ? element('button', { type: 'button', className: 'cs-close', textContent: '×', 'aria-label': 'Close', onclick: dismiss }) : null)
                    : null,
                element('div', { className: 'cs-body' }, content),
                buttons.length > 0 ? buttonRow : null);

            layer.dismiss = dismiss;

            panel.addEventListener('keydown', event => {
                if (event.key === 'Escape' && dismiss) {
                    event.preventDefault();
                    dismiss();
                } else if (event.key === 'Enter' && primary && !(event.target instanceof HTMLTextAreaElement) &&
                           !(event.target instanceof HTMLButtonElement)) {
                    event.preventDefault();
                    primary.click();
                }
            });

            layer.backdrop.append(panel);
            onOpen?.({ close, panel, primary });
            (focus ?? primary ?? buttonRow.querySelector('button'))?.focus();
        });
    }

    // gives the number of the button that was pressed, from zero
    function askMessage(title, message, labels, { defaultIndex = 0, cancelIndex = -1 } = {}) {
        return showDialog({
            title,
            content: message,
            buttons: labels.map((label, index) => ({ label, value: index, primary: index === defaultIndex, cancel: index === cancelIndex })),
        });
    }

    // gives the number of the choice, from zero, or -1 when nothing was chosen
    function askChoice(title, labels) {
        let choose = null;
        const list = element('div', { className: 'cs-choices' }, labels.map((label, index) =>
            element('button', { type: 'button', className: 'cs-choice', textContent: label, onclick: () => choose(index) })));

        // the choices are the buttons; the mark in the title closes the dialog without a choice
        return showDialog({
            title,
            content: list,
            buttons: [],
            dismissValue: -1,
            focus: list.firstElementChild,
            onOpen: ({ close }) => { choose = close; },
        });
    }

    // rows of texts to look at or to choose from; gives the numbers of the rows chosen, from zero, or null
    function askTable({ title, columns, rows, colors = null, multiple = false, mustChoose = false }) {
        const selected = new Set();
        let accept = null;

        const body = element('tbody', {}, rows.map((row, index) => {
            const line = element('tr', { tabIndex: 0 }, row.map(text => element('td', { textContent: text })));
            if (colors?.[index]) line.style.color = colors[index];

            const toggle = () => {
                if (!multiple) {
                    selected.clear();
                    body.querySelectorAll('.cs-selected').forEach(other => other.classList.remove('cs-selected'));
                }
                if (selected.has(index)) selected.delete(index); else selected.add(index);
                line.classList.toggle('cs-selected', selected.has(index));
            };

            line.addEventListener('click', toggle);
            line.addEventListener('dblclick', () => { if (!multiple) { selected.clear(); selected.add(index); accept(); } });
            line.addEventListener('keydown', event => {
                if (event.key === ' ') { event.preventDefault(); toggle(); }
                else if (event.key === 'ArrowDown') { event.preventDefault(); line.nextElementSibling?.focus(); }
                else if (event.key === 'ArrowUp') { event.preventDefault(); line.previousElementSibling?.focus(); }
                else if (event.key === 'Enter' && !multiple) { selected.clear(); selected.add(index); }
            });
            return line;
        }));

        const table = element('table', { className: 'cs-table' },
            columns?.some(text => text) ? element('thead', {}, element('tr', {}, columns.map(text => element('th', { textContent: text })))) : null,
            body);

        const result = () => (selected.size === 0 && mustChoose ? KEEP_OPEN : [...selected].sort((a, b) => a - b));

        return showDialog({
            title,
            wide: true,
            content: element('div', { className: 'cs-table-wrap' }, table),
            buttons: [{ label: 'OK', value: result, primary: true }, { label: 'Cancel', value: null, cancel: true }],
            focus: body.firstElementChild,
            onOpen: ({ primary }) => { accept = () => primary.click(); },
        });
    }

    // gives the text that was typed, or null when the dialog was canceled
    function askText({ title, description = '', initialValue = '', numeric = false, password = false, upperCase = false,
                       multiline = false, confirm = false, label = '' }) {
        const input = multiline ? element('textarea', { className: 'cs-input', value: initialValue })
                                : element('input', { className: 'cs-input', value: initialValue, type: password ? 'password' : 'text',
                                                     inputMode: numeric ? 'decimal' : 'text', autocomplete: 'off' });
        const second = confirm ? element('input', { className: 'cs-input', type: 'password', autocomplete: 'off' }) : null;
        const error = element('div', { className: 'cs-error', hidden: true });

        if (upperCase) input.style.textTransform = 'uppercase';

        const read = () => {
            const text = upperCase ? input.value.toUpperCase() : input.value;

            if (numeric && text.trim() !== '' && !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text.trim())) {
                error.textContent = 'Enter a number.';
                error.hidden = false;
                return KEEP_OPEN;
            }

            if (second && second.value !== input.value) {
                error.textContent = 'The two entries are not the same.';
                error.hidden = false;
                return KEEP_OPEN;
            }

            return text;
        };

        return showDialog({
            title,
            content: [
                description ? element('div', { style: { marginBottom: '10px' }, textContent: description }) : null,
                error,
                element('label', { className: 'cs-field' }, label ? element('span', { textContent: label }) : null, input),
                second ? element('label', { className: 'cs-field' }, element('span', { textContent: 'Enter it again' }), second) : null,
            ],
            buttons: [{ label: 'OK', value: read, primary: true }, { label: 'Cancel', value: null, cancel: true }],
            focus: input,
        });
    }

    // what the browser can ask without the page continuing: for calls of the engine that cannot wait
    const browserAsk = (title, message, labels) => {
        const text = title ? `${title}\n\n${message}` : message;

        if (labels.length <= 1) {
            window.alert(text);
            return 0;
        }

        if (labels.length === 2) return window.confirm(`${text}\n\nOK: ${labels[0]}\nCancel: ${labels[1]}`) ? 0 : 1;

        const answer = window.prompt(`${text}\n\n${labels.map((label, index) => `${index + 1}: ${label}`).join('\n')}`, '1');
        const number = Number.parseInt(answer ?? '', 10);
        return number >= 1 && number <= labels.length ? number - 1 : -1;
    };


    // -----------------------------------------------------------------------------------------------
    // the engine's files, for the pages that it shows
    // -----------------------------------------------------------------------------------------------

    const bootstrapBytes = new TextEncoder().encode(PAGE_BOOTSTRAP);

    function withBootstrap(content) {
        // the place is found in the bytes, so that a page in any encoding is passed on as it is
        const start = new TextDecoder('latin1').decode(content.subarray(0, Math.min(content.length, 8192)));
        const tag = /<head[^>]*>/i.exec(start) ?? /<html[^>]*>/i.exec(start) ?? /<!doctype[^>]*>/i.exec(start);
        const hasMark = content[0] === 0xEF && content[1] === 0xBB && content[2] === 0xBF;
        const index = tag ? tag.index + tag[0].length : (hasMark ? 3 : 0);

        const result = new Uint8Array(content.length + bootstrapBytes.length);
        result.set(content.subarray(0, index));
        result.set(bootstrapBytes, index);
        result.set(content.subarray(index), index + bootstrapBytes.length);
        return result;
    }

    // What the service worker is given for a URL that a frame asked for. kind 'engine' is a URL of the
    // engine's file server (the part after wlfs/); kind 'root' is a path from the root of the site that a
    // page of the engine asked for, which is a file of the engine's HTML directory if there is one.
    function readEngineFile(kind, path) {
        if (!Module) return null;

        let content;
        let contentType;

        if (kind === 'engine') {
            const file = Module.getVirtualFile(path);
            if (!file) return null;
            ({ content, contentType } = file);
        } else {
            const decoded = decodeURIComponent(path.split(/[?#]/)[0]);
            if (decoded.split('/').includes('..')) return null;

            const filePath = `${settings.htmlDirectory}/${decoded.replace(/^\/+/, '')}`;
            const found = Module.FS.analyzePath(filePath);
            if (!found.exists || Module.FS.isDir(found.object.mode)) return null;

            content = Module.FS.readFile(filePath);
            contentType = contentTypeOf(filePath);
        }

        if (/^text\/html\b/i.test(contentType)) content = withBootstrap(content);

        return { content, contentType };
    }

    // The file of the engine that an address of this site leads to for a page of the engine, or null.
    function readEngineFileAt(address) {
        const fileServerPath = `${new URL(fileServerBaseUrl).pathname}wlfs/`;

        return address.pathname.startsWith(fileServerPath)
            ? readEngineFile('engine', address.pathname.substring(fileServerPath.length) + address.search)
            : readEngineFile('root', address.pathname + address.search);
    }

    // A synchronous request (XMLHttpRequest with async false; jQuery makes one for each script of markup
    // that it inserts, as the questionnaire view does with its templates) stops the page until it is
    // answered. For a file of the engine the answer would have to come from this very page, by way of the
    // service worker, so it cannot come. Such a request is answered here instead: the file is read and the
    // request is led to a copy of it. A request for anything else is marked, so that the service worker
    // does not ask this page.
    function answerSynchronousRequests(pageWindow) {
        const prototype = pageWindow.XMLHttpRequest?.prototype;
        if (!prototype) return;

        const open = prototype.open;

        prototype.open = function (method, url, ...rest) {
            // the third argument is "async", which is true when it is left out
            if (rest.length === 0 || rest[0] || !/^get$/i.test(String(method))) return open.call(this, method, url, ...rest);

            let file = null;
            let sameSite = false;

            try {
                const address = new URL(String(url), pageWindow.document.baseURI);
                sameSite = address.origin === window.location.origin;
                if (sameSite) file = readEngineFileAt(address);
            } catch (error) {
                console.warn(`CSEntry: ${url} could not be read.`, error);
            }

            if (file) {
                const copy = URL.createObjectURL(new Blob([file.content], { type: file.contentType }));
                this.addEventListener('loadend', () => URL.revokeObjectURL(copy), { once: true });
                return open.call(this, method, copy, ...rest);
            }

            const result = open.call(this, method, url, ...rest);
            if (sameSite) this.setRequestHeader('X-CSEntry-Synchronous', '1');
            return result;
        };
    }

    let pagesAvailable = false;

    async function startServiceWorker() {
        if (!('serviceWorker' in navigator)) return false;

        navigator.serviceWorker.addEventListener('message', event => {
            const request = event.data;
            const port = event.ports[0];
            if (request?.type !== 'csentry-file' || !port) return;

            // the engine of another tab
            if (request.instance !== settings.instance) {
                port.postMessage({ mine: false });
                return;
            }

            let file = null;
            try {
                file = readEngineFile(request.kind, request.path);
            } catch (error) {
                console.warn(`CSEntry: ${request.path} could not be read.`, error);
            }

            if (!file) {
                port.postMessage({ mine: true, found: false });
            } else {
                // the bytes are a copy, which is handed over without another one
                const body = file.content.buffer.slice(file.content.byteOffset, file.content.byteOffset + file.content.byteLength);
                port.postMessage({ mine: true, found: true, contentType: file.contentType, body }, [body]);
            }
        });

        try {
            const url = settings.serviceWorkerUrl ?? new URL('sw.js', settings.baseUrl).href;
            const registration = await navigator.serviceWorker.register(url);
            await navigator.serviceWorker.ready;

            // on the first visit, and after a forced reload, the page is not yet the worker's
            if (!navigator.serviceWorker.controller) {
                await new Promise(resolve => {
                    const timer = setTimeout(resolve, 5000);
                    navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
                    (registration.active ?? registration.waiting ?? registration.installing)?.postMessage({ type: 'csentry-claim' });
                });
            }

            return navigator.serviceWorker.controller !== null;
        } catch (error) {
            console.warn('CSEntry: the pages of the engine cannot be shown without the service worker.', error);
            return false;
        }
    }


    // -----------------------------------------------------------------------------------------------
    // the pages that the engine shows, and their way to the engine
    //
    // A view is a frame that the engine knows as a web view. The engine's page script (action-invoker.js)
    // finds the engine as it does in the Android app: through an object named AndroidActionInvoker with
    // run(message), which answers at once, and runAsync(message), whose answer is passed to the script
    // later. Pages written for older versions use an object named CSPro, which is provided as well.
    // -----------------------------------------------------------------------------------------------

    const views = new Map();        // by the ID that the engine gave
    const frames = new WeakMap();   // by frame
    const invokers = new WeakMap(); // the page script's class, by window

    function createView(frame, { accessToken = null, kind = 'page' } = {}) {
        releaseDetachedViews();

        const view = {
            id: Module.actionInvokerCreateWebView(accessToken ?? null),
            frame,
            kind,
            window: null,
            displayOptions: null,
            onClose: null,              // result => true when the view closes itself
            onDisplayOptions: null,
            refreshAfterMessage: false,
            programControlExecuted: false,
            mapId: null,
            outbox: [],                 // messages for a page that has not loaded yet
            deliver: null,
        };

        views.set(view.id, view);
        if (frame) frames.set(frame, view);
        return view;
    }

    function releaseView(view) {
        if (!views.delete(view.id)) return;
        if (view.frame && frames.get(view.frame) === view) frames.delete(view.frame);
        try {
            Module.actionInvokerReleaseWebView(view.id);
        } catch (error) {
            console.warn('CSEntry: a web view could not be released.', error);
        }
    }

    // the views of frames that the page has removed
    function releaseDetachedViews() {
        for (const view of [...views.values()]) {
            if (view.kind === 'inline' && view.frame && !view.frame.isConnected) releaseView(view);
        }
    }

    function afterMessage(view) {
        if (!view.programControlExecuted) return;
        view.programControlExecuted = false;
        // logic moved to another field, or changed what the page shows
        emitLater('refresh', { contents: 'all', processRequests: true, webViewId: view.id });
    }

    function runMessage(view, message, calledByOldObject = false) {
        // the page gets to hand what is typed in its fields to the engine before logic reads them
        if (view.kind === 'inline') host.beforePageMessage?.(view.id);

        try {
            return Module.actionInvokerProcessMessage(view.id, message, calledByOldObject) ?? '';
        } finally {
            afterMessage(view);
        }
    }

    function runMessageAsync(view, pageWindow, message, calledByOldObject = false) {
        if (view.kind === 'inline') host.beforePageMessage?.(view.id);

        return Module.actionInvokerProcessMessageAsync(view.id, message, calledByOldObject)
            .finally(() => afterMessage(view));
    }

    // passes the answer to an asynchronous call to the page's script
    function respond(pageWindow, requestId, response) {
        try {
            let invoker = invokers.get(pageWindow);

            if (!invoker) {
                // the class is declared by the page's script, which makes it a name of that page and not
                // a property of its window
                invoker = pageWindow.eval('typeof CSProActionInvoker === "undefined" ? null : CSProActionInvoker');
                if (invoker) invokers.set(pageWindow, invoker);
            }

            invoker?.$Impl.processAsyncResponse(requestId, response);
        } catch (error) {
            // the page was closed, or went elsewhere, before the answer came
        }
    }

    // the object named CSPro that pages written for CSPro 7 use, on top of the Action Invoker
    function createOldCSProObject(view, pageWindow) {
        let lastAsyncResult = null;

        const message = (action, args) => JSON.stringify({
            action: 11276, // execute
            accessToken: Module.oldCSProJavaScriptInterfaceGetAccessToken(),
            arguments: args === undefined ? { action } : { action, arguments: args },
        });

        const valueOf = response => {
            try {
                const parsed = JSON.parse(response);
                return parsed.type === 'exception' ? null : (parsed.value ?? null);
            } catch (error) {
                return null;
            }
        };

        const run = (action, args) => {
            try {
                return valueOf(runMessage(view, message(action, args), true));
            } catch (error) {
                return null;
            }
        };

        const runAsync = (action, args, callback) => {
            runMessageAsync(view, pageWindow, message(action, args), true).then(answer => {
                lastAsyncResult = answer?.response ? valueOf(answer.response) : null;
                if (callback) pageWindow.eval(String(callback));
            }, () => { lastAsyncResult = null; });
        };

        const parse = text => (text === undefined || text === null || text === 'undefined' ? undefined : JSON.parse(text));
        const invokeArguments = (name, args) => ({ function: name, ...(parse(args) === undefined ? {} : { arguments: parse(args) }) });

        const dimension = name => {
            const result = run('UI.getMaxDisplayDimensions');
            try {
                return JSON.parse(result)[name];
            } catch (error) {
                return name === 'width' ? window.innerWidth : window.innerHeight;
            }
        };

        return {
            getMaxDisplayWidth: () => dimension('width'),
            getMaxDisplayHeight: () => dimension('height'),
            getInputData: () => run('UI.getInputData') ?? '',
            setDisplayOptions: text => { run('UI.setDisplayOptions', JSON.parse(text)); },
            returnData: text => { run('UI.close', { result: text }); },
            getAsyncResult: () => lastAsyncResult,
            do: action => (action === 'close' ? run('UI.close') : null),
            runLogic: logic => run('Logic.eval', { logic }),
            runLogicAsync: (logic, callback) => runAsync('Logic.eval', { logic }, callback),
            invoke: (name, args) => run('Logic.invoke', invokeArguments(name, args)),
            invokeAsync: (name, args, callback) => runAsync('Logic.invoke', invokeArguments(name, args), callback),
        };
    }

    // A link of a page in a frame replaces what the frame shows. Followed in the usual way, it would add
    // an entry to the history of the browser, and the Back button would then go back in a frame (often one
    // that is gone) where the page expects it to be its own. The dialogs of CSPro have such links: every
    // line of a choice is a link to "#".
    function keepLinksOutOfHistory(pageWindow) {
        if (pageWindow.parent === pageWindow) return;

        // on the window, so that the page's own handlers have run and may have dealt with the click
        pageWindow.addEventListener('click', event => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

            const link = event.target instanceof pageWindow.Element ? event.target.closest('a[href]') : null;
            if (!link || link.hasAttribute('download')) return;

            const target = link.getAttribute('target');
            if (target && target.toLowerCase() !== '_self') return;

            const address = link.getAttribute('href').trim();

            if (address === '' || address === '#') {
                event.preventDefault();
            } else if (/^https?:$/.test(link.protocol)) {
                event.preventDefault();
                pageWindow.location.replace(link.href);
            }
        });
    }

    // Called by the script at the start of every page of the engine, before the page's own scripts.
    function connectPage(pageWindow) {
        if (!Module) return;

        keepLinksOutOfHistory(pageWindow);
        answerSynchronousRequests(pageWindow);

        const frame = pageWindow.frameElement;
        let view = frame ? frames.get(frame) : null;

        // a page that this host did not put in a frame (a frame inside a page of the engine, or a page
        // that was opened as a window): a web view of its own, which the engine treats as an unknown page
        if (!view) {
            view = createView(frame, { kind: 'inline' });
        }

        view.window = pageWindow;

        pageWindow.AndroidActionInvoker = {
            run: message => runMessage(view, String(message)),
            runAsync: message => {
                runMessageAsync(view, pageWindow, String(message)).then(
                    answer => { if (answer && answer.requestId !== null) respond(pageWindow, answer.requestId, answer.response); },
                    error => console.warn('CSEntry: an Action Invoker call could not be run.', error));
            },
        };

        if (typeof pageWindow.CSPro === 'undefined') pageWindow.CSPro = createOldCSProObject(view, pageWindow);

        if (view.mapId !== null) connectMapPage(view, pageWindow);
    }

    // Loads a page of the engine in a frame that belongs to the page (question text, in the entry form).
    // Returns the ID of the web view. fitHeight keeps the frame as tall as the page that it shows.
    function showInFrame(frame, url, { accessToken = null, fitHeight = false } = {}) {
        let view = frames.get(frame);

        if (!view || !views.has(view.id)) {
            view = createView(frame, { accessToken, kind: 'inline' });
        }

        if (fitHeight && !frame.csentryFitsHeight) {
            frame.csentryFitsHeight = true;
            frame.addEventListener('load', () => {
                try {
                    const page = frame.contentDocument;
                    const root = page.documentElement;

                    // The height of what the page holds, not of the frame: the root element of a page
                    // is as tall as its content, while its scrollHeight is never less than the frame's.
                    const fit = () => {
                        const height = Math.ceil(root.getBoundingClientRect().height);
                        if (height > 0 && frame.style.height !== `${height}px`) frame.style.height = `${height}px`;
                    };

                    fit();
                    new (frame.contentWindow.ResizeObserver ?? ResizeObserver)(fit).observe(root);
                } catch (error) {
                    // a page from another site keeps the height that the frame has
                }
            });
        }

        frame.src = url;
        return view.id;
    }

    function releaseFrame(frame) {
        const view = frames.get(frame);
        if (view) releaseView(view);
    }

    const requirePages = () => {
        if (!pagesAvailable) throw unsupported('The pages of the engine cannot be shown: this page has no service worker (it needs https or localhost).');
    };

    const viewOf = args => views.get(args.webViewId) ?? null;

    // a frame in the middle of the page, as large as the page in it asks to be
    function openFramePanel({ title = null, closable = false, fullScreen = false, onCloseButton = null }) {
        const layer = openLayer(fullScreen ? 'cs-full' : '');
        const frame = element('iframe', { className: 'cs-frame', title: title ?? 'CSEntry', allow: 'camera; microphone; geolocation; clipboard-read; clipboard-write' });
        const titleText = element('span', { textContent: title ?? '' });
        const header = title !== null || closable
            ? element('div', { className: 'cs-title' }, titleText,
                      closable ? element('button', { type: 'button', className: 'cs-close', textContent: '×', 'aria-label': 'Close', onclick: () => onCloseButton?.() }) : null)
            : null;
        const panel = element('div', { className: 'cs-frame-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'CSEntry' }, header, frame);

        layer.backdrop.append(panel);
        layer.dismiss = onCloseButton ? () => onCloseButton() : null;

        // the keys are the page's (Escape, Enter, the arrows) as soon as it is there
        frame.addEventListener('load', () => { if (frame.isConnected && openLayers.at(-1) === layer) frame.focus(); });

        const setSize = (width, height) => {
            if (fullScreen) return;
            const headerHeight = header ? header.offsetHeight : 0;
            frame.style.width = `${Math.max(120, Math.min(width, window.innerWidth * 0.96))}px`;
            frame.style.height = `${Math.max(80, Math.min(height, window.innerHeight * 0.94 - headerHeight))}px`;
        };

        const setTitle = text => {
            titleText.textContent = text;
            frame.title = text;
            panel.setAttribute('aria-label', text || 'CSEntry');
        };

        return { layer, frame, panel, setSize, setTitle };
    }

    const maxDialogSize = () => ({ width: Math.floor(window.innerWidth * 0.94), height: Math.floor(window.innerHeight * 0.9) });

    function showHtmlDialog(args) {
        return new Promise(resolve => {
            // a dialog of an application has a way out even if its page shows none
            const shown = openFramePanel({ closable: !args.engineDialog, title: args.engineDialog ? null : '', onCloseButton: () => finish(null) });
            const view = createView(shown.frame, { accessToken: args.accessToken, kind: 'dialog' });
            let finished = false;

            const finish = result => {
                if (finished) return;
                finished = true;
                clearTimeout(reveal);
                resolve(result ?? null);
                // the page's own call is still running when it closes the dialog
                setTimeout(() => { shown.layer.close(); releaseView(view); }, 0);
            };

            const applyOptions = options => {
                view.displayOptions = { ...(view.displayOptions ?? {}), ...options };
                const { width, height, borderColor } = view.displayOptions;
                const largest = maxDialogSize();
                shown.setSize(Number(width) > 0 ? Number(width) : Math.min(640, largest.width),
                              Number(height) > 0 ? Number(height) : Math.min(480, largest.height));
                if (borderColor) shown.panel.style.outline = `1px solid ${borderColor}`;
                shown.panel.classList.remove('cs-pending');
            };

            // the dialog measures what it shows and then says how large it wants to be; until then it is
            // given room to do so and is not seen
            shown.panel.classList.add('cs-pending');
            shown.setSize(maxDialogSize().width, maxDialogSize().height);
            const reveal = setTimeout(() => applyOptions({}), 1500);

            view.onDisplayOptions = options => { clearTimeout(reveal); applyOptions(options); };
            view.onClose = result => { finish(result); return true; };
            if (args.displayOptions) view.onDisplayOptions(args.displayOptions);

            shown.frame.src = args.url;
        });
    }

    function showViewer({ url, title, accessToken = null, displayOptions = null, showCloseButton = true }) {
        return new Promise(resolve => {
            const shown = openFramePanel({ title: title || '', closable: showCloseButton !== false, onCloseButton: () => finish() });
            const view = createView(shown.frame, { accessToken, kind: 'view' });
            let finished = false;

            const finish = () => {
                if (finished) return;
                finished = true;
                resolve(true);
                setTimeout(() => { shown.layer.close(); releaseView(view); }, 0);
            };

            const applyOptions = options => {
                view.displayOptions = { ...(view.displayOptions ?? {}), ...options };
                const largest = { width: window.innerWidth * 0.92, height: window.innerHeight * 0.86 };
                shown.setSize(Number(view.displayOptions.width) > 0 ? Number(view.displayOptions.width) : largest.width,
                              Number(view.displayOptions.height) > 0 ? Number(view.displayOptions.height) : largest.height);
            };

            view.onDisplayOptions = applyOptions;
            view.onClose = () => { finish(); return true; };
            applyOptions(displayOptions ?? {});

            shown.frame.src = url;
        });
    }


    // -----------------------------------------------------------------------------------------------
    // maps
    //
    // The engine draws a map with a page of its own (html/mapping), which talks to its host as it does in
    // the Windows and Android programs: with messages, not with the Action Invoker.
    // -----------------------------------------------------------------------------------------------

    const maps = new Map(); // by the ID that the engine gave

    function connectMapPage(view, pageWindow) {
        const listeners = new Set();
        const toEngine = message => {
            const text = typeof message === 'string' ? message : JSON.stringify(message);
            // as on the other platforms, the message arrives after the page's own call has returned
            setTimeout(() => { if (maps.has(view.mapId)) Module.mapNotifyWebMessage(view.mapId, text); }, 0);
        };

        const transport = {
            postMessage: toEngine,
            addEventListener: (type, listener) => { if (type === 'message') listeners.add(listener); },
            removeEventListener: (type, listener) => { listeners.delete(listener); },
        };

        // The page takes a browser that has window.chrome for the Windows program and looks for its web
        // view there; in any other browser it takes itself for the Android program.
        try {
            if (pageWindow.chrome && !pageWindow.chrome.webview) pageWindow.chrome.webview = transport;
        } catch (error) {
            // a browser that does not let the object be extended has no window.chrome that the page would use
        }

        pageWindow.AndroidHtmlMap = { postMessage: text => toEngine(String(text)) };

        view.deliver = text => {
            if (listeners.size > 0) {
                for (const listener of [...listeners]) listener({ data: text });
            } else {
                pageWindow.dispatchEvent(new pageWindow.MessageEvent('message', { data: text }));
            }
        };

        // what the engine sent before the page was there
        const waiting = view.outbox;
        view.outbox = [];
        pageWindow.addEventListener('load', () => waiting.forEach(text => view.deliver(text)));
    }

    function closeMap(map, notifyEngine) {
        if (!maps.delete(map.mapId)) return;
        if (map.watch !== null) navigator.geolocation.clearWatch(map.watch);
        map.shown.layer.close();
        releaseView(map.view);
        if (notifyEngine) Module.mapNotifyClosed(map.mapId);
    }


    // -----------------------------------------------------------------------------------------------
    // position
    // -----------------------------------------------------------------------------------------------

    const gps = { watch: null, last: null, waiting: new Set() };

    const hasGeolocation = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

    // the reading as the engine takes it; the time is that of the reading on the device's clock, as HHMMSS
    function toReading(position) {
        const { coords } = position;
        const time = new Date(position.timestamp);

        return {
            latitude: coords.latitude,
            longitude: coords.longitude,
            ...(coords.altitude === null || coords.altitude === undefined ? {} : { altitude: coords.altitude }),
            accuracy: coords.accuracy,
            readTime: time.getHours() * 10000 + time.getMinutes() * 100 + time.getSeconds(),
        };
    }

    function startGps() {
        if (gps.watch !== null || !hasGeolocation()) return gps.watch !== null;

        gps.watch = navigator.geolocation.watchPosition(
            position => {
                gps.last = { position, reading: toReading(position) };
                for (const listener of [...gps.waiting]) listener(gps.last);
            },
            () => { /* no position this time: the next reading may succeed */ },
            { enableHighAccuracy: true, maximumAge: 0 });

        return true;
    }

    function stopGps() {
        if (gps.watch !== null) navigator.geolocation.clearWatch(gps.watch);
        gps.watch = null;
    }

    // Waits for a reading taken from now on that is as accurate as asked for (accuracy 0 takes any), and at
    // the end of the wait gives the best one that came. stop is a Promise that ends the wait early.
    function readPosition(waitTime, accuracy, stop = null) {
        return new Promise(resolve => {
            const wasWatching = gps.watch !== null;
            if (!startGps()) return resolve(null);

            const started = Date.now();
            let best = null;

            const finish = result => {
                clearTimeout(timer);
                gps.waiting.delete(listener);
                if (!wasWatching) stopGps();
                resolve(result);
            };

            const listener = ({ position, reading }) => {
                if (position.timestamp < started - 1000) return;
                if (!best || reading.accuracy <= best.accuracy) best = reading;
                if (!(accuracy > 0) || reading.accuracy <= accuracy) finish(best);
            };

            const timer = setTimeout(() => finish(best), Math.max(1, waitTime));
            gps.waiting.add(listener);
            stop?.then(() => finish('cancel'));
        });
    }


    // -----------------------------------------------------------------------------------------------
    // camera, microphone and files of the user
    // -----------------------------------------------------------------------------------------------

    function writeEngineFile(path, bytes) {
        const directory = path.substring(0, path.lastIndexOf('/'));
        if (directory) Module.FS.mkdirTree(directory);
        Module.FS.writeFile(path, bytes);
    }

    const blobBytes = async blob => new Uint8Array(await blob.arrayBuffer());

    const stopStream = stream => stream?.getTracks().forEach(track => track.stop());

    // lets the user choose files; the choice needs a press of a button, which the dialog provides
    function chooseFiles({ title, accept = '', multiple = false, capture = null }) {
        const input = element('input', { type: 'file', accept, multiple, className: 'cs-input' });
        if (capture) input.setAttribute('capture', capture);

        return showDialog({
            title,
            content: input,
            buttons: [
                { label: 'OK', primary: true, value: () => (input.files.length > 0 ? [...input.files] : KEEP_OPEN) },
                { label: 'Cancel', value: null, cancel: true },
            ],
            focus: input,
        });
    }

    async function takePhoto(message) {
        let stream = null;
        try {
            stream = await navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        } catch (error) {
            // no camera, or no permission to use it: a picture can still be chosen
        }

        if (!stream) {
            const files = await chooseFiles({ title: message || 'Take a photo', accept: 'image/*', capture: 'environment' });
            return files ? { bytes: await blobBytes(files[0]), extension: files[0].type === 'image/png' ? '.png' : '.jpg' } : null;
        }

        const video = element('video', { className: 'cs-media', autoplay: true, playsInline: true, muted: true, srcObject: stream });

        try {
            const taken = await showDialog({
                title: message || 'Take a photo',
                content: video,
                buttons: [
                    { label: 'Take photo', primary: true, value: () => (video.videoWidth > 0 ? true : KEEP_OPEN) },
                    { label: 'Cancel', value: false, cancel: true },
                ],
            });

            if (!taken) return null;

            const canvas = element('canvas', { width: video.videoWidth, height: video.videoHeight });
            canvas.getContext('2d').drawImage(video, 0, 0);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
            return blob ? { bytes: await blobBytes(blob), extension: '.jpg' } : null;
        } finally {
            stopStream(stream);
        }
    }

    async function captureSignature(message) {
        const canvas = element('canvas', { className: 'cs-signature', width: 600, height: 240 });
        const context = canvas.getContext('2d');
        let drawing = false;
        let signed = false;

        const clear = () => {
            context.fillStyle = '#fff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            signed = false;
        };

        const point = event => {
            const box = canvas.getBoundingClientRect();
            return [(event.clientX - box.left) * canvas.width / box.width, (event.clientY - box.top) * canvas.height / box.height];
        };

        clear();
        context.lineWidth = 2.5;
        context.lineCap = 'round';
        context.strokeStyle = '#111';

        canvas.addEventListener('pointerdown', event => {
            drawing = true;
            signed = true;
            canvas.setPointerCapture(event.pointerId);
            context.beginPath();
            context.moveTo(...point(event));
        });
        canvas.addEventListener('pointermove', event => {
            if (!drawing) return;
            context.lineTo(...point(event));
            context.stroke();
        });
        canvas.addEventListener('pointerup', () => { drawing = false; });

        const accepted = await showDialog({
            title: message || 'Signature',
            content: canvas,
            buttons: [
                { label: 'Clear', value: () => { clear(); return KEEP_OPEN; } },
                { label: 'Save', primary: true, value: () => (signed ? true : KEEP_OPEN) },
                { label: 'Cancel', value: false, cancel: true },
            ],
        });

        if (!accepted) return null;

        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        return blob ? { bytes: await blobBytes(blob), extension: '.png' } : null;
    }

    // CSPro keeps recordings as MPEG-4 audio (.m4a), which not every browser can record
    const recordingType = () => ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'].find(type =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) ?? null;

    const recording = { recorder: null, stream: null, chunks: [], path: null, timer: null, stopped: null };

    async function startRecording(path, seconds, samplingRate) {
        const type = recordingType();
        if (!type) throw new Error('This browser cannot record sound in the MPEG-4 format that CSPro uses.');
        if (recording.recorder) await stopRecording();

        const stream = await navigator.mediaDevices.getUserMedia({ audio: samplingRate ? { sampleRate: samplingRate } : true });
        const recorder = new MediaRecorder(stream, { mimeType: type });

        Object.assign(recording, { recorder, stream, chunks: [], path, timer: null });
        recorder.addEventListener('dataavailable', event => { if (event.data.size > 0) recording.chunks.push(event.data); });
        recording.stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
        recorder.start();

        if (seconds > 0) recording.timer = setTimeout(() => { stopRecording().catch(() => {}); }, seconds * 1000);
        return true;
    }

    async function stopRecording() {
        const { recorder, stream, path, timer, stopped } = recording;
        if (!recorder) return false;

        clearTimeout(timer);
        Object.assign(recording, { recorder: null, stream: null, path: null, timer: null });

        if (recorder.state !== 'inactive') recorder.stop();
        await stopped;
        stopStream(stream);

        if (recording.chunks.length === 0) return false;
        writeEngineFile(path, await blobBytes(new Blob(recording.chunks, { type: recorder.mimeType })));
        recording.chunks = [];
        return true;
    }

    const audioBlobUrl = path => URL.createObjectURL(new Blob([Module.FS.readFile(path)], { type: contentTypeOf(path).replace('video/mp4', 'audio/mp4') }));


    // -----------------------------------------------------------------------------------------------
    // serial ports (the Web Serial API, in the browsers that have it)
    // -----------------------------------------------------------------------------------------------

    const serialPorts = new Map(); // by handle: { port, reader, writer, leftover }
    let nextSerialHandle = 1;

    const requireSerial = () => {
        if (!('serial' in navigator)) throw unsupported('This browser has no access to serial ports.');
    };

    const describePort = (port, index) => {
        const info = port.getInfo?.() ?? {};
        return {
            port: `serial:${index}`,
            description: info.usbVendorId !== undefined ? `USB ${info.usbVendorId.toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0).toString(16).padStart(4, '0')}`
                                                         : 'Serial port',
            ...(info.usbVendorId !== undefined ? { usbVendorId: info.usbVendorId, usbProductId: info.usbProductId } : {}),
        };
    };


    // -----------------------------------------------------------------------------------------------
    // progress
    // -----------------------------------------------------------------------------------------------

    const progress = { layer: null, message: null, bar: null };

    function showProgress(message) {
        hideProgress();

        progress.layer = openLayer();
        progress.message = element('div', { textContent: message });
        progress.bar = element('div', { className: 'cs-progress cs-unknown' }, element('div'));

        progress.layer.backdrop.append(element('div', { className: 'cs-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': message || 'Progress' },
            element('div', { className: 'cs-body' }, progress.message, progress.bar),
            element('div', { className: 'cs-buttons' },
                element('button', { type: 'button', className: 'cs-button', textContent: 'Cancel', onclick: () => Module.cancelProgressDialog() }))));
    }

    function hideProgress() {
        progress.layer?.close();
        progress.layer = null;
    }


    // -----------------------------------------------------------------------------------------------
    // the device
    // -----------------------------------------------------------------------------------------------

    function deviceId() {
        let id = remembered('deviceId');
        if (!id) {
            id = randomId();
            remember('deviceId', id);
        }
        return remembered('deviceId') ?? '';   // empty when the browser keeps nothing: the engine then keeps an ID in its files
    }

    function browserVersion() {
        const brands = navigator.userAgentData?.brands?.filter(({ brand }) => !/not.?a.?brand/i.test(brand)) ?? [];
        const brand = brands.find(({ brand }) => !/chromium/i.test(brand)) ?? brands[0];
        const platform = navigator.userAgentData?.platform;

        if (brand) return `${brand.brand} ${brand.version}${platform ? ` (${platform})` : ''}`;

        const agent = navigator.userAgent;
        const known = /(Firefox|Edg|OPR|Chrome|Version)\/([\d.]+)/.exec(agent);
        if (!known) return agent;

        const name = { Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[known[1]] ?? known[1];
        return `${name} ${known[2]}`;
    }

    let battery = null;
    navigator.getBattery?.().then(manager => { battery = manager; }, () => {});


    // ===============================================================================================
    // the services
    // ===============================================================================================

    const services = {

        // ----- messages and questions ---------------------------------------------------------------

        async 'ui.showModalDialog'({ title, message, type }, { canWait }) {
            const labels = type === 'yesNo' ? ['Yes', 'No'] : type === 'okCancel' ? ['OK', 'Cancel'] : ['OK'];
            const names = type === 'yesNo' ? ['yes', 'no'] : ['ok', 'cancel'];
            const index = await askMessage(title, message, labels, { cancelIndex: type === 'okCancel' ? 1 : -1 });
            return names[index];
        },

        async 'ui.showMessage'({ title, message, buttons }) {
            return (await askMessage(title, message, buttons.length > 0 ? buttons : ['OK'])) + 1;
        },

        async 'ui.showChoiceDialog'({ title, choices }) {
            return (await askChoice(title, choices)) + 1;
        },

        async 'ui.showShowDialog'({ heading, columns, rows, rowTextColors }) {
            const chosen = await askTable({ title: heading, columns, rows, colors: rowTextColors });
            return chosen && chosen.length > 0 ? chosen[0] + 1 : 0;
        },

        async 'ui.showSelcaseDialog'({ heading, multiple, columns, rows }) {
            const chosen = await askTable({ title: heading, columns, rows, multiple });
            if (multiple) return { indexes: (chosen ?? []).map(index => index + 1) };
            return chosen && chosen.length > 0 ? chosen[0] + 1 : 0;
        },

        'ui.editNote': ({ note, title }) => askText({ title: title || 'Note', initialValue: note, multiline: true }),

        'ui.prompt': ({ title, initialValue, numeric, password, upperCase, multiline }) =>
            askText({ title, initialValue, numeric, password, upperCase, multiline }),

        'ui.getPassword': ({ title, description, fileExists }) =>
            askText({ title: title || 'Password', description, password: true, confirm: !fileExists }),

        async 'ui.showLoginDialog'({ server, showInvalidError }) {
            const username = element('input', { className: 'cs-input', type: 'text', autocomplete: 'username' });
            const password = element('input', { className: 'cs-input', type: 'password', autocomplete: 'current-password' });

            return showDialog({
                title: 'Sign in',
                content: [
                    element('div', { style: { marginBottom: '10px' }, textContent: server }),
                    showInvalidError ? element('div', { className: 'cs-error', textContent: 'The user name or the password is not right.' }) : null,
                    element('label', { className: 'cs-field' }, element('span', { textContent: 'User name' }), username),
                    element('label', { className: 'cs-field' }, element('span', { textContent: 'Password' }), password),
                ],
                buttons: [
                    { label: 'Sign in', primary: true, value: () => (username.value ? { username: username.value, password: password.value } : KEEP_OPEN) },
                    { label: 'Cancel', value: null, cancel: true },
                ],
                focus: username,
            });
        },

        // ----- progress ------------------------------------------------------------------------------

        'ui.showProgressDialog'({ message }) {
            showProgress(message);
            return true;
        },

        'ui.updateProgressDialog'({ percent, message }) {
            if (!progress.layer) return false;
            if (typeof message === 'string') progress.message.textContent = message;
            if (percent >= 0) {
                progress.bar.classList.remove('cs-unknown');
                progress.bar.firstElementChild.style.width = `${Math.min(percent, 100)}%`;
            }
            return true;
        },

        'ui.hideProgressDialog'() {
            hideProgress();
            return true;
        },

        // ----- the entry form --------------------------------------------------------------------------

        'ui.refreshPage'({ contents }) {
            emitLater('refresh', { contents, processRequests: false });
            return true;
        },

        'userbar.update'(userbar) {
            host.userbar = userbar;
            emitLater('userbar', userbar);
            return true;
        },

        // ----- pages of the engine ---------------------------------------------------------------------

        'ui.showHtmlDialog'(args) {
            requirePages();
            return showHtmlDialog(args);
        },

        async 'ui.view'(args) {
            if (args.type === 'html') {
                // a page of another site is not the engine's to frame
                if (!args.url.startsWith(settings.baseUrl)) {
                    window.open(args.url, '_blank', 'noopener');
                    return true;
                }
                requirePages();
                return showViewer(args);
            }

            // a file: shown by the browser when it can show the type, and otherwise given to the user
            if (pagesAvailable) return showViewer({ url: args.url, title: args.title });

            const url = URL.createObjectURL(new Blob([Module.FS.readFile(args.path)], { type: contentTypeOf(args.path) }));
            window.open(url, '_blank', 'noopener');
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            return true;
        },

        'webview.getDisplayOptions': args => viewOf(args)?.displayOptions ?? null,

        'webview.setDisplayOptions'(args) {
            const view = viewOf(args);
            if (!view) return null;
            if (view.onDisplayOptions) view.onDisplayOptions(args.displayOptions ?? {});
            else view.displayOptions = { ...(view.displayOptions ?? {}), ...(args.displayOptions ?? {}) };
            return true;
        },

        'webview.close'(args) {
            const view = viewOf(args);
            return view?.onClose ? view.onClose(args.result ?? null) : null;
        },

        'webview.engineProgramControlExecuted'(args) {
            const view = viewOf(args);
            // only the form has a field to move to
            if (!view || view.kind !== 'inline') return false;
            view.programControlExecuted = true;
            return true;
        },

        'webview.postMessage'(args) {
            const view = viewOf(args);
            if (!view?.window) return false;
            view.window.postMessage(args.message, args.targetOrigin ?? '*');
            return true;
        },

        'webview.log'({ message }) {
            console.log(message);
            return true;
        },

        'webview.setOptions'(args) {
            const view = viewOf(args);
            if (!view?.frame) return null;
            // what a page of the same site may use is decided by the browser, which asks the user
            const features = { camera: 'camera', geolocation: 'geolocation', microphone: 'microphone' };
            view.frame.allow = (args.permissions ?? []).map(name => features[name]).filter(Boolean).join('; ');
            return true;
        },

        // ----- maps ------------------------------------------------------------------------------------

        'map.show'({ mapId, url }) {
            requirePages();
            if (maps.has(mapId)) return true;

            const map = { mapId, watch: null, shown: null, view: null };
            map.shown = openFramePanel({ title: '', closable: true, fullScreen: true, onCloseButton: () => closeMap(map, true) });
            map.view = createView(map.shown.frame, { kind: 'map' });
            map.view.mapId = mapId;
            maps.set(mapId, map);

            map.shown.frame.src = url;
            return true;
        },

        'map.hide'({ mapId }) {
            const map = maps.get(mapId);
            if (map) closeMap(map, false);
            return true;
        },

        'map.setTitle'({ mapId, title }) {
            maps.get(mapId)?.shown.setTitle(title);
            return true;
        },

        'map.postMessage'({ mapId, message }) {
            const map = maps.get(mapId);
            if (!map) return false;
            // as on the other platforms, the page gets the message after the engine's call has returned
            if (map.view.deliver) setTimeout(() => map.view.deliver?.(message), 0);
            else map.view.outbox.push(message);
            return true;
        },

        'map.showCurrentLocation'({ mapId }) {
            const map = maps.get(mapId);
            if (!map || !hasGeolocation()) return false;

            if (map.watch === null) {
                map.watch = navigator.geolocation.watchPosition(
                    ({ coords }) => services['map.postMessage']({
                        mapId,
                        message: JSON.stringify({ action: 'updateCurrentLocation', latitude: coords.latitude, longitude: coords.longitude }),
                    }),
                    () => {},
                    { enableHighAccuracy: true });
            }
            return true;
        },

        'map.hideCurrentLocation'({ mapId }) {
            const map = maps.get(mapId);
            if (map && map.watch !== null) navigator.geolocation.clearWatch(map.watch);
            if (map) map.watch = null;
            return true;
        },

        // a picture of the map can be taken only of a map that is drawn on a canvas that can be read
        async 'map.saveSnapshot'({ mapId, path }) {
            const canvas = maps.get(mapId)?.view.window?.document.querySelector('canvas');
            if (!canvas) return false;

            try {
                const blob = await new Promise(resolve => canvas.toBlob(resolve, /\.jpe?g$/i.test(path) ? 'image/jpeg' : 'image/png'));
                if (!blob) return false;
                writeEngineFile(path, await blobBytes(blob));
                return true;
            } catch (error) {
                return false;
            }
        },

        // ----- position --------------------------------------------------------------------------------

        'gps.open': () => startGps(),

        'gps.close'() {
            stopGps();
            return true;
        },

        'gps.readLast': () => gps.last?.reading ?? null,

        async 'gps.read'({ waitTime, accuracy, dialogText }, { canWait }) {
            if (!canWait) return gps.last?.reading ?? null;
            if (!dialogText) return readPosition(waitTime, accuracy);

            // with a message, the user sees that a position is being read and can stop the wait
            let closeDialog = null;
            const stopped = new Promise(resolve => {
                showDialog({
                    content: dialogText,
                    buttons: [{ label: 'Cancel', value: true, cancel: true }],
                    onOpen: ({ close }) => { closeDialog = close; },
                }).then(byUser => { if (byUser) resolve(); });
            });

            const reading = await readPosition(waitTime, accuracy, stopped);
            closeDialog(false);
            return reading;
        },

        // interactive: the position where the device is, read until the user accepts it. select: a position
        // that the user gives; this host has no map to choose it on, so the coordinates are typed.
        async 'gps.readInteractive'({ mode, message }) {
            const latitude = element('input', { className: 'cs-input', inputMode: 'decimal' });
            const longitude = element('input', { className: 'cs-input', inputMode: 'decimal' });
            const status = element('div', { className: 'cs-note', textContent: hasGeolocation() ? 'Reading the position…' : 'This browser gives no position.' });
            let current = null;
            let edited = mode !== 'interactive' ? false : null;

            const listener = ({ reading }) => {
                current = reading;
                status.textContent = `Accuracy: ${Math.round(reading.accuracy)} m`;
                if (!edited) {
                    latitude.value = reading.latitude.toFixed(7);
                    longitude.value = reading.longitude.toFixed(7);
                }
            };

            for (const input of [latitude, longitude]) {
                input.readOnly = mode === 'interactive';
                input.addEventListener('input', () => { edited = true; });
            }

            const wasWatching = gps.watch !== null;
            startGps();
            gps.waiting.add(listener);
            if (gps.last) listener(gps.last);

            const accept = () => {
                const values = [Number(latitude.value), Number(longitude.value)];
                if (latitude.value.trim() === '' || longitude.value.trim() === '' || values.some(Number.isNaN) ||
                    Math.abs(values[0]) > 90 || Math.abs(values[1]) > 180) return KEEP_OPEN;

                // a position that was typed has no accuracy; one that was read keeps what the device reported
                return edited ? { latitude: values[0], longitude: values[1] } : current;
            };

            try {
                const reading = await showDialog({
                    title: message || (mode === 'interactive' ? 'Position' : 'Choose a position'),
                    content: [
                        element('label', { className: 'cs-field' }, element('span', { textContent: 'Latitude' }), latitude),
                        element('label', { className: 'cs-field' }, element('span', { textContent: 'Longitude' }), longitude),
                        status,
                    ],
                    buttons: [{ label: 'OK', primary: true, value: accept }, { label: 'Cancel', value: 'cancel', cancel: true }],
                });
                return reading;
            } finally {
                gps.waiting.delete(listener);
                if (!wasWatching) stopGps();
            }
        },

        // ----- camera, barcodes and sound ----------------------------------------------------------------

        async 'ui.captureImage'({ action, overlayMessage, suggestedPath }) {
            const image = action === 'takePhoto' ? await takePhoto(overlayMessage) : await captureSignature(overlayMessage);
            if (!image) return null;

            const path = suggestedPath + image.extension;
            writeEngineFile(path, image.bytes);
            return path;
        },

        async 'ui.barcodeRead'({ message }) {
            const typed = element('input', { className: 'cs-input', type: 'text', autocomplete: 'off' });
            const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector() : null;
            let stream = null;
            let video = null;
            let timer = null;
            let found = null;

            if (detector) {
                try {
                    stream = await navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
                    video = element('video', { className: 'cs-media', autoplay: true, playsInline: true, muted: true, srcObject: stream });
                } catch (error) {
                    // no camera: the barcode can be typed
                }
            }

            try {
                return await showDialog({
                    title: message || 'Barcode',
                    content: [
                        video,
                        element('label', { className: 'cs-field' },
                            element('span', { textContent: video ? 'Show the barcode to the camera, or type it' : 'Type the barcode' }), typed),
                    ],
                    buttons: [
                        { label: 'OK', primary: true, value: () => (typed.value ? typed.value : KEEP_OPEN) },
                        { label: 'Cancel', value: null, cancel: true },
                    ],
                    focus: typed,
                    onOpen: ({ close }) => {
                        if (!video) return;
                        timer = setInterval(async () => {
                            if (found !== null || video.readyState < 2) return;
                            try {
                                const [barcode] = await detector.detect(video);
                                if (barcode && found === null) {
                                    found = barcode.rawValue;
                                    close(found);
                                }
                            } catch (error) {
                                // a frame that could not be read
                            }
                        }, 250);
                    },
                });
            } finally {
                clearInterval(timer);
                stopStream(stream);
            }
        },

        async 'audio.play'({ path, message }, { canWait }) {
            const url = audioBlobUrl(path);
            const audio = element('audio', { src: url, controls: true, autoplay: true, style: { width: '100%' } });

            try {
                await showDialog({
                    title: message || 'Audio',
                    content: audio,
                    buttons: [{ label: 'Close', value: true, primary: true, cancel: true }],
                });
                return true;
            } finally {
                audio.pause();
                URL.revokeObjectURL(url);
            }
        },

        'audio.startRecording': ({ path, seconds, samplingRate }) => startRecording(path, seconds, samplingRate),

        'audio.stopRecording': () => stopRecording(),

        async 'audio.recordInteractive'({ path, message, samplingRate }) {
            if (!recordingType()) throw new Error('This browser cannot record sound in the MPEG-4 format that CSPro uses.');

            const status = element('div', { textContent: 'Press Record to start.' });
            let started = 0;
            let timer = null;
            let recorded = false;

            const toggle = () => {
                if (recording.recorder) {
                    clearInterval(timer);
                    stopRecording().then(saved => {
                        recorded = saved;
                        status.textContent = saved ? 'Recorded. Save it, or record again.' : 'Nothing was recorded.';
                    });
                } else {
                    startRecording(path, 0, samplingRate).then(() => {
                        started = Date.now();
                        timer = setInterval(() => { status.textContent = `Recording… ${Math.floor((Date.now() - started) / 1000)} s`; }, 250);
                    }, error => { status.textContent = String(error.message ?? error); });
                }
                return KEEP_OPEN;
            };

            const saved = await showDialog({
                title: message || 'Record audio',
                content: status,
                buttons: [
                    { label: 'Record / Stop', value: toggle },
                    { label: 'Save', primary: true, value: () => (recorded && !recording.recorder ? true : KEEP_OPEN) },
                    { label: 'Cancel', value: false, cancel: true },
                ],
            });

            clearInterval(timer);
            if (recording.recorder) await stopRecording();
            return saved;
        },

        // ----- the clipboard -----------------------------------------------------------------------------

        async 'clipboard.getText'(args, { canWait }) {
            if (!canWait || !navigator.clipboard?.readText) throw unsupported('The clipboard cannot be read here.');
            return navigator.clipboard.readText();
        },

        'clipboard.putText'({ text }, { canWait }) {
            if (canWait && navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true);

            // without waiting: the way that works while the user's press of a key or button is being handled
            const area = element('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
            document.body.append(area);
            area.select();
            const copied = document.execCommand('copy');
            area.remove();
            if (!copied) throw unsupported('The clipboard cannot be written here.');
            return true;
        },

        // ----- serial ports ------------------------------------------------------------------------------

        async 'serial.listPorts'() {
            requireSerial();
            return (await navigator.serial.getPorts()).map(describePort);
        },

        async 'serial.open'({ port: name, baudRate, dataBits, parity, stopBits }) {
            requireSerial();

            // a port that the user has allowed before, by its place in the list; any other name asks the user
            const allowed = await navigator.serial.getPorts();
            const index = /^serial:(\d+)$/.exec(name ?? '')?.[1];
            const port = index !== undefined && allowed[Number(index)] ? allowed[Number(index)] : await navigator.serial.requestPort();

            await port.open({ baudRate, dataBits, parity, stopBits });

            const handle = nextSerialHandle++;
            serialPorts.set(handle, { port, reader: port.readable.getReader(), writer: port.writable.getWriter(), leftover: new Uint8Array(0), reading: null });
            return handle;
        },

        async 'serial.write'({ handle, data }) {
            const open = serialPorts.get(handle);
            if (!open) throw new Error('The serial port is not open.');
            const bytes = base64ToBytes(data);
            await open.writer.write(bytes);
            return bytes.length;
        },

        async 'serial.read'({ handle, maxBytes, timeout }) {
            const open = serialPorts.get(handle);
            if (!open) throw new Error('The serial port is not open.');

            if (open.leftover.length === 0) {
                // a read that the timeout left unfinished is the one that the next call waits for
                open.reading ??= open.reader.read();
                const result = await Promise.race([open.reading, new Promise(resolve => setTimeout(() => resolve(null), Math.max(0, timeout)))]);
                if (result === null) return null;
                open.reading = null;
                if (result.done || !result.value) return null;
                open.leftover = result.value;
            }

            const bytes = open.leftover.subarray(0, maxBytes);
            open.leftover = open.leftover.subarray(bytes.length);
            return bytes.length > 0 ? bytesToBase64(bytes) : null;
        },

        async 'serial.close'({ handle }) {
            const open = serialPorts.get(handle);
            if (!open) return false;
            serialPorts.delete(handle);

            try {
                await open.reader.cancel();
                open.reader.releaseLock();
                open.writer.releaseLock();
                await open.port.close();
            } catch (error) {
                // the port went away
            }
            return true;
        },

        // ----- the device --------------------------------------------------------------------------------

        'device.getInfo'() {
            const largest = maxDialogSize();
            return {
                deviceId: deviceId(),
                username: settings.username ?? remembered('username') ?? '',
                osVersion: browserVersion(),
                maxDisplayWidth: largest.width,
                maxDisplayHeight: largest.height,
                localeLanguage: navigator.language ?? '',
                screenWidth: screen.width,
                screenHeight: screen.height,
                ...(navigator.deviceMemory ? { memoryRam: `${navigator.deviceMemory} GB` } : {}),
                ...(navigator.hardwareConcurrency ? { deviceProcessor: `${navigator.hardwareConcurrency} cores` } : {}),
                ...(navigator.userAgentData?.platform ? { deviceProduct: navigator.userAgentData.platform } : {}),
            };
        },

        'device.getState': () => ({
            gpsEnabled: hasGeolocation(),
            wifiEnabled: navigator.onLine,
            ...(battery ? { batteryLevel: Math.round(battery.level * 100), batteryCharging: battery.charging } : {}),
            screenOrientationPortrait: window.innerHeight >= window.innerWidth,
        }),

        'device.isNetworkConnected': () => navigator.onLine,

        // ----- other programs ------------------------------------------------------------------------------

        // a browser runs no programs; what it can do with a command is open an address
        'system.exec'({ command }) {
            if (!/^(https?|mailto|tel|sms|geo):/i.test(command.trim())) return false;
            window.open(command.trim(), '_blank', 'noopener');
            return true;
        },

        // the application that is to run next; the page runs it when the one that is running has ended
        'system.execPff'({ path }) {
            if (typeof host.onExecPff !== 'function') return false;
            return host.onExecPff(path) !== false;
        },

        'system.getProperty': ({ name }) => properties.get(name.toUpperCase()) ?? null,

        'system.setProperty'({ name, value }) {
            properties.set(name.toUpperCase(), value);
            emitLater('property', { name, value });
            return true;
        },

        async 'system.selectDocument'({ mimeTypes, multiple }) {
            const files = await chooseFiles({ title: 'Choose a document', accept: mimeTypes.join(','), multiple });
            if (!files) return null;

            const documents = [];
            for (const file of files) {
                const path = `/tmp/documents/${randomId()}/${file.name}`;
                writeEngineFile(path, await blobBytes(file));
                documents.push({ path, name: file.name });
            }
            return documents;
        },

        // ----- credentials and secrets ---------------------------------------------------------------------

        'credentials.store'({ attribute, value }) {
            secrets.set(`credential:${attribute}`, value);
            return true;
        },

        'credentials.retrieve': ({ attribute }) => secrets.get(`credential:${attribute}`) ?? '',

        // the secrets are protected by a key that the browser keeps, not by hardware
        'secureStore.getBackend': () => (secrets.available ? 'software' : ''),

        'secureStore.store'({ alias, value }) {
            if (!secrets.available) return false;
            secrets.set(`secret:${alias}`, value);
            return true;
        },

        'secureStore.retrieve': ({ alias }) => secrets.get(`secret:${alias}`) ?? null,

        'secureStore.delete': ({ alias }) => secrets.delete(`secret:${alias}`),

        // ----- servers -------------------------------------------------------------------------------------

        'http.request'({ method, url, headers, followRedirects, body, signal }) {
            const requestHeaders = new Headers();

            for (const header of headers ?? []) {
                const colon = header.indexOf(':');
                if (colon <= 0) continue;
                try {
                    requestHeaders.append(header.substring(0, colon).trim(), header.substring(colon + 1).trim());
                } catch (error) {
                    // a header that a browser does not let a page set
                }
            }

            const address = typeof settings.httpProxy === 'function' ? settings.httpProxy(url)
                          : settings.httpProxy ? `${settings.httpProxy}${settings.httpProxy.includes('?') ? '&' : '?'}url=${encodeURIComponent(url)}`
                          : url;

            return fetch(address, {
                method,
                headers: requestHeaders,
                body: body && method !== 'GET' && method !== 'HEAD' ? body : undefined,
                redirect: followRedirects ? 'follow' : 'manual',
                credentials: 'omit',
                cache: 'no-store',
                signal,
            });
        },

        // The user signs in to the service in a window of its own, which comes back to oauth2-callback.html
        // with a code; the engine exchanges the code for a token.
        async 'oauth2.authorize'({ clientName, clientId, authorizationEndpoint, parameters }) {
            const redirectUri = new URL('oauth2-callback.html', settings.baseUrl).href;
            const state = randomId();
            const address = new URL(authorizationEndpoint);

            address.searchParams.set('response_type', 'code');
            address.searchParams.set('client_id', clientId);
            address.searchParams.set('redirect_uri', redirectUri);
            address.searchParams.set('state', state);
            for (const [name, value] of Object.entries(parameters ?? {})) address.searchParams.set(name, value);

            const channel = new BroadcastChannel('csentry-oauth2');
            const popup = window.open(address, 'csentry-oauth2', 'popup,width=520,height=700');
            let closeDialog = null;

            try {
                if (!popup) throw new Error('The browser did not open the window to sign in. Allow pop-ups for this page and try again.');

                const answered = new Promise(resolve => {
                    channel.onmessage = event => { if (event.data?.state === state) resolve(event.data); };
                });

                const waiting = showDialog({
                    title: clientName,
                    content: `Sign in to ${clientName} in the window that opened.`,
                    buttons: [{ label: 'Cancel', value: null, cancel: true }],
                    onOpen: ({ close }) => { closeDialog = close; },
                });

                const answer = await Promise.race([answered, waiting]);
                if (!answer) return null;
                if (answer.code) return { authorizationCode: answer.code, redirectUri };
                return { error: answer.errorDescription || answer.error || 'no code was returned' };
            } finally {
                closeDialog?.(null);
                channel.close();
                try { popup?.close(); } catch (error) { /* a window that the browser no longer lets the page reach */ }
            }
        },
    };

    // A dialog needs the engine to wait for the user. In a call that cannot wait (a page's synchronous
    // Action Invoker call), a message is shown with what the browser has for that, and anything else is
    // reported as not available.
    const needsWaiting = new Set([
        'ui.showChoiceDialog', 'ui.showShowDialog', 'ui.showSelcaseDialog', 'ui.editNote', 'ui.prompt', 'ui.getPassword',
        'ui.showLoginDialog', 'ui.showHtmlDialog', 'ui.view', 'ui.captureImage', 'ui.barcodeRead', 'gps.readInteractive',
        'audio.play', 'audio.startRecording', 'audio.stopRecording', 'audio.recordInteractive', 'map.saveSnapshot',
        'serial.listPorts', 'serial.open', 'serial.write', 'serial.read', 'serial.close', 'system.selectDocument',
        'oauth2.authorize',
    ]);

    const withoutWaiting = {
        'ui.showModalDialog': ({ title, message, type }) => {
            const labels = type === 'yesNo' ? ['Yes', 'No'] : type === 'okCancel' ? ['OK', 'Cancel'] : ['OK'];
            const names = type === 'yesNo' ? ['yes', 'no'] : ['ok', 'cancel'];
            return names[browserAsk(title, message, labels)];
        },
        'ui.showMessage': ({ title, message, buttons }) => browserAsk(title, message, buttons) + 1,
    };

    for (const [name, service] of Object.entries(services)) {
        host[name] = (args, context) => {
            if (!context.canWait) {
                if (withoutWaiting[name]) return withoutWaiting[name](args, context);
                if (needsWaiting.has(name)) throw unsupported(`'${name}' needs a call that can wait for the user.`);
            }
            return service(args, context);
        };
    }

    // ===============================================================================================
    // what the page uses
    // ===============================================================================================

    Object.assign(host, {
        baseUrl: settings.baseUrl,
        fileServerBaseUrl,
        userbar: null,

        // set by the page: called before a page of the entry form (question text) has the engine run
        // something, so that the engine sees what is typed in the fields
        beforePageMessage: null,

        // set by the page: called with the path of the PFF that logic asks to run next (execpff)
        onExecPff: null,

        // the names of the services that this host provides
        get services() { return Object.keys(services); },

        attach(engineModule) {
            Module = engineModule;
        },

        // dialogs for the page's own questions, drawn as the engine's are
        dialogs: {
            alert: (message, title = '') => askMessage(title, message, ['OK']).then(() => undefined),
            confirm: (message, title = '', yes = 'Yes', no = 'No') => askMessage(title, message, [yes, no], { cancelIndex: 1 }).then(index => index === 0),
            choose: (title, labels) => askChoice(title, labels),
            prompt: (title, initialValue = '', options = {}) => askText({ title, initialValue, ...options }),
            chooseFiles,

            // for the Back button of the browser: dismisses the dialog on top; true when a dialog was open
            dismissTop: dismissTopLayer,
            get open() { return openLayers.length > 0; },
        },

        // what the engine was given to keep for signing in to servers (the Settings screen clears it)
        credentials: {
            count: () => secrets.names('credential:').length,
            clear() {
                const names = secrets.names('credential:');
                names.forEach(name => secrets.delete(name));
                return names.length;
            },
        },

        pages: {
            get available() { return pagesAvailable; },
            showInFrame,
            releaseFrame,
            readFile: readEngineFile,
        },
    });

    // the pages of the engine look for this to find their way to it
    window.CSEntryPageHost = { connect: connectPage };

    host.ready = Promise.all([
        startServiceWorker().then(available => { pagesAvailable = available; }),
        secrets.open(),
    ]).then(() => host);

    return host;
}

// The services of wasm-engine/api/host-methods.json that a browser cannot provide, with the reason.
export const servicesNotProvided = {
    'device.getMediaFilePaths': 'a page cannot list the pictures, music and videos of the device',
    'geometry.tracePolygon': 'drawing a polygon on a map of the device is not available; the map page of the engine draws geometry itself',
    'geometry.walkPolygon': 'recording a walked polygon in the background is not available to a page',
    'paradata.driverManager': 'a page collects no positions in the background',
    'system.createShortcut': 'a page cannot add a shortcut to the home screen or desktop',
    'system.execApp': 'a page cannot start another program',
};
