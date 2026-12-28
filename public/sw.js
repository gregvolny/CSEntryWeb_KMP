// The service worker of CSEntry. It does two things.
//
// 1. It answers the requests of the pages that the CSPro engine shows (HTML dialogs, question text, reports,
//    maps). The engine runs in the page, not on a server, so the files of those pages exist only there: a
//    request for <scope>engine/<instance>/wlfs/... is passed to the page that runs that engine (wasm/
//    csentry-host.js), which answers with the content. A page of the engine also asks for the engine's own
//    scripts and styles by paths from the root of the site (/action-invoker.js, /external/...), which are
//    answered in the same way.
//
// 2. It keeps a copy of what the application is made of, so that the application starts without a network.
//    The network is asked first and the copy is used when it does not answer.

const CACHE = 'csentry-app-v2';
const scope = new URL(self.registration.scope);
const enginePattern = new RegExp(`^${scope.pathname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}engine/([^/]+)/(.*)$`);

// how long the page that runs the engine has to answer a request for a file
const ANSWER_TIMEOUT = 15000;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => event.waitUntil((async () => {
    for (const name of await caches.keys()) {
        if (name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
})()));

self.addEventListener('message', event => {
    // a page that this worker does not control yet (the first visit, or a forced reload) asks to be taken
    if (event.data?.type === 'csentry-claim') event.waitUntil(self.clients.claim());
});


// ---------------------------------------------------------------------------------------------------
// the engine's files
// ---------------------------------------------------------------------------------------------------

// { instance, rest } for a path under <scope>engine/<instance>/
function engineOf(address) {
    try {
        const url = new URL(address);
        const match = url.origin === scope.origin ? enginePattern.exec(url.pathname) : null;
        return match ? { instance: match[1], rest: match[2] } : null;
    } catch (error) {
        return null;
    }
}

const hosts = new Map(); // the page that runs each engine, by instance

function ask(client, message) {
    return new Promise(resolve => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve(null), ANSWER_TIMEOUT);
        channel.port1.onmessage = event => {
            clearTimeout(timer);
            resolve(event.data ?? null);
        };
        client.postMessage(message, [channel.port2]);
    });
}

// Asks the page that runs the engine for a file. Each page answers for its own engine only, so with the
// application open in several tabs a frame gets the files of the engine in its own tab.
async function askEngine(instance, kind, path) {
    const message = { type: 'csentry-file', instance, kind, path };

    const known = hosts.get(instance);
    const client = known ? await self.clients.get(known) : null;

    if (client) {
        const answer = await ask(client, message);
        if (answer?.mine) return answer;
        hosts.delete(instance);
    }

    const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
        .filter(candidate => !engineOf(candidate.url));

    return new Promise(resolve => {
        let waiting = windows.length;
        if (waiting === 0) resolve(null);

        for (const candidate of windows) {
            ask(candidate, message).then(answer => {
                if (answer?.mine) {
                    hosts.set(instance, candidate.id);
                    resolve(answer);
                } else if (--waiting === 0) {
                    resolve(null);
                }
            });
        }
    });
}

function fileResponse(answer) {
    return new Response(answer.body, {
        status: 200,
        headers: {
            'Content-Type': answer.contentType || 'application/octet-stream',
            'Content-Length': String(answer.body.byteLength),
            // the engine makes these files as they are asked for
            'Cache-Control': 'no-store',
        },
    });
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });

// A page of the engine that makes a synchronous request waits for the answer and can do nothing else, so
// the page that runs the engine, which shares its thread, cannot be asked for a file. The host answers
// such requests for the engine's files itself and marks the others (csentry-host.js).
const isSynchronous = request => request.headers.has('x-csentry-synchronous');

async function engineFile(engine, search, request) {
    // only the engine's file server is under engine/<instance>/
    if (!engine.rest.startsWith('wlfs/') || isSynchronous(request)) return notFound();

    const answer = await askEngine(engine.instance, 'engine', engine.rest.substring('wlfs/'.length) + search);
    return answer?.found ? fileResponse(answer) : notFound();
}


// ---------------------------------------------------------------------------------------------------
// the application's own files
// ---------------------------------------------------------------------------------------------------

const sameContent = (a, b) => {
    const tag = a.headers.get('etag');
    const modified = a.headers.get('last-modified');
    return (tag !== null || modified !== null) && tag === b.headers.get('etag') && modified === b.headers.get('last-modified');
};

async function keep(request, response) {
    if (!response.ok || response.type !== 'basic') return;
    if (/\bno-store\b/i.test(response.headers.get('cache-control') ?? '')) return;
    if (request.headers.has('range') || new URL(request.url).pathname.startsWith(`${scope.pathname}api/`)) return;

    const cache = await caches.open(CACHE);
    const kept = await cache.match(request);

    // the large files (the engine) are written again only when they have changed
    if (!kept || !sameContent(kept, response)) await cache.put(request, response.clone());
}

async function appFile(event) {
    const { request } = event;

    // A path from the root of the site that a page of the engine asks for is a file of the engine, if the
    // engine has it. The page is known by the client that asks, or by the referrer when a frame goes to it.
    const client = event.clientId ? await self.clients.get(event.clientId) : null;
    const engine = (client && engineOf(client.url)) || (request.referrer ? engineOf(request.referrer) : null);

    if (engine && !isSynchronous(request)) {
        const url = new URL(request.url);
        const answer = await askEngine(engine.instance, 'root', url.pathname + url.search);
        if (answer?.found) return fileResponse(answer);
    }

    try {
        const response = await fetch(request);
        event.waitUntil(keep(request, response).catch(() => {}));
        return response;
    } catch (error) {
        const kept = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
        if (kept) return kept;

        if (request.mode === 'navigate') {
            const page = (await caches.match(new URL('index.html', scope).href)) ?? (await caches.match(scope.href));
            if (page) return page;
        }

        throw error;
    }
}

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);

    // what a page asks of another site (map tiles, a server) is not this worker's
    if (url.origin !== scope.origin) return;

    const engine = engineOf(request.url);

    if (engine) {
        event.respondWith(engineFile(engine, url.search, request));
    } else if (request.method === 'GET') {
        event.respondWith(appFile(event));
    }
});
