// A browser for the tests that need one: Chrome or Edge, started without a window and driven through the
// DevTools protocol, with nothing to install. The tests that use it are skipped where no browser is found.
//
// CSENTRY_BROWSER names the program to use. CSENTRY_BROWSER_WINDOW=1 shows the window.

import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.data': 'application/octet-stream',
    '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

export function findBrowser() {
    const candidates = [
        process.env.CSENTRY_BROWSER,
        process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
    ];

    return candidates.find(candidate => candidate && existsSync(candidate)) ?? null;
}


// ---------------------------------------------------------------------------------------------------
// a server for the files of the page
// ---------------------------------------------------------------------------------------------------

// roots: folders that are searched in order for each path. routes: { '/path': file or (request, response) => {} }.
export function serveFiles(roots, routes = {}) {
    const server = http.createServer((request, response) => {
        const { pathname } = new URL(request.url, 'http://localhost');
        const route = routes[pathname];

        if (typeof route === 'function') return route(request, response);

        const relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
        const candidates = route ? [route] : roots.map(root => path.join(root, relative));
        const file = relative.includes('..') ? null : candidates.find(candidate => existsSync(candidate) && statSync(candidate).isFile());

        if (!file) {
            response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
            return;
        }

        response.writeHead(200, {
            'Content-Type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
            'Content-Length': statSync(file).size,
            'Cache-Control': 'no-store',
        });
        createReadStream(file).pipe(response);
    });

    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => {
            resolve({
                origin: `http://localhost:${server.address().port}`,
                close: () => new Promise(done => { server.closeAllConnections(); server.close(done); }),
            });
        });
    });
}


// ---------------------------------------------------------------------------------------------------
// the browser
// ---------------------------------------------------------------------------------------------------

class Connection {
    constructor(socket) {
        this.socket = socket;
        this.nextId = 1;
        this.pending = new Map();
        this.listeners = new Set();

        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);

            if (message.id !== undefined) {
                const waiting = this.pending.get(message.id);
                this.pending.delete(message.id);
                if (message.error) waiting?.reject(new Error(`${waiting.method}: ${message.error.message}`));
                else waiting?.resolve(message.result);
            } else {
                for (const listener of this.listeners) listener(message);
            }
        });

        // a browser that ended answers nothing any more: what was asked of it fails, and does not wait forever
        socket.addEventListener('close', () => {
            this.closed = true;
            for (const waiting of this.pending.values()) waiting.reject(new Error(`${waiting.method}: the browser ended.`));
            this.pending.clear();
        });
    }

    send(method, params = {}, sessionId = undefined) {
        if (this.closed) return Promise.reject(new Error(`${method}: the browser ended.`));

        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject, method });
            this.socket.send(JSON.stringify({ id, method, params, sessionId }));
        });
    }
}

class Page {
    constructor(connection, sessionId, targetId) {
        this.connection = connection;
        this.sessionId = sessionId;
        this.targetId = targetId;
        this.console = [];   // what the page and its frames wrote to the console, and their errors

        connection.listeners.add(message => {
            if (message.sessionId !== sessionId) return;

            if (message.method === 'Runtime.consoleAPICalled') {
                const text = message.params.args.map(argument => argument.value ?? argument.description ?? '').join(' ');
                this.console.push(`${message.params.type}: ${text}`);
            } else if (message.method === 'Runtime.exceptionThrown') {
                const details = message.params.exceptionDetails;
                this.console.push(`exception: ${details.exception?.description ?? details.text}`);
            } else if (message.method === 'Log.entryAdded') {
                this.console.push(`${message.params.entry.level}: ${message.params.entry.text} ${message.params.entry.url ?? ''}`);
            }
        });
    }

    send(method, params) {
        return this.connection.send(method, params, this.sessionId);
    }

    async goto(url) {
        const loaded = new Promise(resolve => {
            const listener = message => {
                if (message.sessionId === this.sessionId && message.method === 'Page.loadEventFired') {
                    this.connection.listeners.delete(listener);
                    resolve();
                }
            };
            this.connection.listeners.add(listener);
        });

        const result = await this.send('Page.navigate', { url });
        if (result.errorText) throw new Error(`${url}: ${result.errorText}`);
        await loaded;
    }

    // Runs a function in the page and gives what it returns (or what its Promise resolves with), which has
    // to be something that JSON can carry. The arguments are passed in the same way.
    async evaluate(pageFunction, ...args) {
        const expression = typeof pageFunction === 'string' ? pageFunction
                                                            : `(${pageFunction})(...${JSON.stringify(args)})`;

        const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
            expression, awaitPromise: true, returnByValue: true, userGesture: true,
        });

        if (exceptionDetails) {
            throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.exception?.value ?? exceptionDetails.text);
        }

        return result.value;
    }

    // Waits until the function gives something other than false, null or undefined in the page, and gives that.
    async waitFor(pageFunction, { timeout = 15000, args = [], what = null } = {}) {
        const end = Date.now() + timeout;

        for (;;) {
            const value = await this.evaluate(pageFunction, ...args);
            if (value !== false && value !== null && value !== undefined) return value;

            if (Date.now() > end) {
                throw new Error(`The page did not get to: ${what ?? pageFunction}\n${this.console.slice(-15).join('\n')}`);
            }

            await new Promise(resolve => setTimeout(resolve, 50));
        }
    }

    close() {
        return this.connection.send('Target.closeTarget', { targetId: this.targetId });
    }
}

export async function launchBrowser() {
    const executable = findBrowser();
    if (!executable) throw new Error('No browser was found (set CSENTRY_BROWSER to Chrome or Edge).');

    const profile = mkdtempSync(path.join(tmpdir(), 'csentry-browser-'));

    const child = spawn(executable, [
        `--user-data-dir=${profile}`,
        '--remote-debugging-port=0',
        ...(process.env.CSENTRY_BROWSER_WINDOW ? [] : ['--headless=new']),
        '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
        '--disable-component-update', '--disable-sync', '--mute-audio', '--window-size=1280,900',
        // a camera and a microphone that need no person and no permission
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
        'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    // the browser says where it listens
    const address = await new Promise((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error(`The browser did not start:\n${output}`)), 30000);

        child.stderr.on('data', chunk => {
            output += chunk;
            const match = /DevTools listening on (ws:\/\/\S+)/.exec(output);
            if (match) {
                clearTimeout(timer);
                resolve(match[1]);
            }
        });
        child.once('exit', code => { clearTimeout(timer); reject(new Error(`The browser ended (${code}):\n${output}`)); });
    });

    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', () => reject(new Error('The browser did not accept the connection.')), { once: true });
    });

    const connection = new Connection(socket);

    return {
        // origin: the site that the page may use the position, the clipboard and the camera of
        async newPage({ origin = null, position = null } = {}) {
            const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' });
            const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
            const page = new Page(connection, sessionId, targetId);

            await page.send('Page.enable');
            await page.send('Runtime.enable');
            await page.send('Log.enable');

            if (origin) {
                await connection.send('Browser.grantPermissions', {
                    origin,
                    permissions: ['geolocation', 'clipboardReadWrite', 'clipboardSanitizedWrite', 'audioCapture', 'videoCapture'],
                });
            }

            if (position) await page.send('Emulation.setGeolocationOverride', position);

            return page;
        },

        async close() {
            let hasEnded = child.exitCode !== null;
            const ended = hasEnded ? Promise.resolve() : new Promise(resolve => child.once('exit', () => { hasEnded = true; resolve(); }));

            // waits for the first of the promises, for the given time at most
            const first = async (promises, milliseconds) => {
                let timer;
                try {
                    await Promise.race([...promises, new Promise(resolve => { timer = setTimeout(resolve, milliseconds); })]);
                } finally {
                    clearTimeout(timer);
                }
            };

            // The browser is asked to end. It may end before its answer arrives, so the answer is not waited
            // for by itself; and a browser that does not end by itself is ended.
            await first([connection.send('Browser.close').catch(() => {}), ended], 5000);
            await first([ended], 5000);

            if (!hasEnded) {
                child.kill();
                await first([ended], 3000);
            }

            socket.close();

            // the browser lets go of its files a moment after it ends
            for (let attempt = 0; attempt < 5; attempt++) {
                try {
                    rmSync(profile, { recursive: true, force: true });
                    break;
                } catch (error) {
                    await new Promise(resolve => setTimeout(resolve, 300));
                }
            }
        },
    };
}
