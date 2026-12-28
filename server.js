// Development server for CSEntry Web.
//
// CSEntry Web is a static site: the files of public/ with the Kotlin/Wasm bundle (csentry-web.js and
// csentry-web.wasm) next to index.html. Any static file server can serve it, from https or from localhost
// (the pages that the CSPro engine shows need a service worker). This server does that for development,
// straight from the working tree:
//
//   npm start                    public/ and the Kotlin/Wasm bundle (the development build when there is
//                                one, the production build otherwise), on http://localhost:3002
//   node server.js --site        build/site, the assembled site, exactly as it would be deployed
//   PORT=8080 npm start          on another port
//
// It adds two things that the application does not need:
//
//   /api/log, /api/logs          keeps what the page writes to its console in logs/, when the page is
//                                opened with ?serverlog (public/csentry-logger.js, public/logs.html)
//   /api/relay?url=<address>     passes a request on to a server that does not allow requests from web
//                                pages (CORS), for the servers named in CSENTRY_RELAY_ALLOW; the page uses
//                                it when public/csentry-config.js sets host.httpProxy to 'api/relay'
//
// No header is set for cross-origin isolation: the engine runs on one thread and needs none, and such
// headers would keep the engine's map pages from loading their tiles.

import express from 'express';
import fs from 'fs';
import { dirname, join } from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';

const root = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3002;

const app = express();


// ---------------------------------------------------------------------------------------------------
// the log of the page (development aid)
// ---------------------------------------------------------------------------------------------------

const logsDir = join(root, 'logs');
const logFile = () => join(logsDir, `csentry-${new Date().toISOString().split('T')[0]}.log`);

const logLine = entry => JSON.stringify({
    timestamp: entry.timestamp || new Date().toISOString(),
    level: entry.level || 'INFO',
    message: entry.message || '',
    data: entry.data ?? null,
}) + '\n';

function appendLog(text) {
    fs.mkdirSync(logsDir, { recursive: true });
    fs.appendFile(logFile(), text, error => {
        if (error) console.error('[server] The log could not be written:', error.message);
    });
}

app.post('/api/log', express.json({ limit: '1mb' }), (req, res) => {
    appendLog(logLine(req.body ?? {}));
    res.json({ ok: true });
});

app.post('/api/log/batch', express.json({ limit: '5mb' }), (req, res) => {
    const logs = req.body?.logs;
    if (!Array.isArray(logs)) return res.status(400).json({ error: 'logs must be an array' });

    appendLog(logs.map(logLine).join(''));
    res.json({ ok: true, count: logs.length });
});

app.get('/api/logs', (req, res) => {
    if (!fs.existsSync(logFile())) return res.json({ logs: [], count: 0, message: 'No logs for today' });

    const logs = fs.readFileSync(logFile(), 'utf8').split('\n').filter(Boolean).map(line => {
        try {
            return JSON.parse(line);
        } catch {
            return { raw: line };
        }
    });

    const level = typeof req.query.level === 'string' ? req.query.level.toUpperCase() : null;
    const wanted = level ? logs.filter(log => log.level === level) : logs;

    res.json({ logs: wanted, count: wanted.length });
});

app.delete('/api/logs', (req, res) => {
    if (fs.existsSync(logFile())) fs.unlinkSync(logFile());
    res.json({ ok: true, message: 'Logs cleared' });
});


// ---------------------------------------------------------------------------------------------------
// the relay to servers that do not allow requests from web pages
// ---------------------------------------------------------------------------------------------------

// The origins that requests are passed on to: CSENTRY_RELAY_ALLOW=https://csweb.example.org,https://other.example
// Nothing is passed on when it names none, so that the relay cannot be used to reach other servers.
const relayAllowed = new Set((process.env.CSENTRY_RELAY_ALLOW ?? '').split(',').map(entry => {
    try {
        return new URL(entry.trim()).origin;
    } catch {
        return null;
    }
}).filter(Boolean));

// headers that belong to one connection, not to the request or the answer that is passed on
const notPassedOn = new Set(['host', 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
    'transfer-encoding', 'upgrade', 'content-length', 'content-encoding', 'origin', 'referer', 'cookie', 'set-cookie']);

app.all('/api/relay', express.raw({ type: () => true, limit: '200mb' }), async (req, res) => {
    let target;
    try {
        target = new URL(String(req.query.url ?? ''));
    } catch {
        return res.status(400).type('text/plain').send('The relay needs the address to ask as ?url=');
    }

    if (!relayAllowed.has(target.origin)) {
        return res.status(403).type('text/plain').send(`The relay does not pass requests on to ${target.origin}. ` +
            'Name the servers that it may ask in CSENTRY_RELAY_ALLOW.');
    }

    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
        if (!notPassedOn.has(name) && !name.startsWith('sec-') && typeof value === 'string') headers[name] = value;
    }

    try {
        const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && Buffer.isBuffer(req.body) && req.body.length > 0;
        const answer = await fetch(target, { method: req.method, headers, body: hasBody ? req.body : undefined, redirect: 'manual' });

        res.status(answer.status);
        answer.headers.forEach((value, name) => {
            if (!notPassedOn.has(name)) res.setHeader(name, value);
        });

        if (answer.body) Readable.fromWeb(answer.body).pipe(res);
        else res.end();
    } catch (error) {
        res.status(502).type('text/plain').send(`The relay could not reach ${target.origin}: ${error.message}`);
    }
});


// ---------------------------------------------------------------------------------------------------
// the site
// ---------------------------------------------------------------------------------------------------

// a file that changed is not served from the browser's cache; the service worker keeps its own copy
app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-cache');
    next();
});

const folders = [];

if (process.argv.includes('--site')) {
    folders.push(join(root, 'build/site'));
} else {
    folders.push(join(root, 'public'));

    // the Kotlin/Wasm bundle: the development build when there is one, the production build otherwise
    const bundles = [
        join(root, 'build/kotlin-webpack/wasmJs/developmentExecutable'),
        join(root, 'build/dist/wasmJs/productionExecutable'),
    ];
    const bundle = bundles.find(folder => fs.existsSync(join(folder, 'csentry-web.js')));

    if (bundle) folders.push(bundle);
    else console.warn('The Kotlin/Wasm bundle has not been built: run "npm run build:dev" first.');
}

for (const folder of folders) {
    if (!fs.existsSync(folder)) {
        console.error(`${folder} does not exist.` + (process.argv.includes('--site') ? ' Run "npm run build" first.' : ''));
        process.exit(1);
    }

    app.use(express.static(folder));
}

app.listen(PORT, () => {
    console.log(`CSEntry Web: http://localhost:${PORT}`);
    for (const folder of folders) console.log(`  serving ${folder}`);
    if (relayAllowed.size > 0) console.log(`  relaying to ${[...relayAllowed].join(', ')}`);
});
