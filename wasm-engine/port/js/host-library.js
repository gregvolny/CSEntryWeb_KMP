// The engine's imports from the page that hosts it. The C++ side is port/src/Host.h.
//
// The host is an object that the page puts on Module.csproHost before it uses the engine (public/wasm/
// csentry-host.js is the one this project ships). Each service is a method named like 'ui.showModalDialog'
// that takes one object and returns a value or a Promise; a host can instead supply call(method, args).
//
// A call from the engine that has to wait for the page (a dialog, a GPS fix, a network request) suspends
// the WebAssembly stack with JavaScript Promise Integration. While it waits, the page may call the engine
// again, for example the Action Invoker from the dialog that is open. Emscripten keeps one C stack in
// linear memory for all of these calls, so they have to finish in the reverse of the order in which they
// started. settle() below holds a call back until the calls that started after it have finished.

addToLibrary({
    $CSHost__deps: ['$UTF8ToString', '$stringToNewUTF8', '$HEAPU8'],
    // init runs when the script loads. wrapCalls runs after the static constructors, which is when
    // embind has registered the functions that the page calls.
    $CSHost__postset: () => {
        addAtPostCtor('CSHost.wrapCalls();');
        return 'CSHost.init();';
    },
    $CSHost: {
        init() {
            CSHost.tasks = [];          // ids of the entry calls in progress, oldest first
            CSHost.waiters = [];        // calls waiting for their turn to resume
            CSHost.nextTaskId = 1;
            CSHost.queue = Promise.resolve();   // the calls that wait for their turn
            CSHost.slot = null;         // the turn in progress: { nested: [the calls that run during it] }
            CSHost.webViewQueues = new Map();   // the last Action Invoker message of each page, by web view ID
            CSHost.calls = [];          // how the page calls each function: { className, kind, names }
            CSHost.blobs = new Map();
            CSHost.nextBlobId = 1;
            CSHost.requests = new Map();    // requests to servers that are in progress, by ID
            CSHost.nextRequestId = 1;
            CSHost.signalWaiters = [];  // calls waiting for something to happen inside the engine
            CSHost.watches = new Map(); // timers of the position watches
        },

        host() {
            return Module['csproHost'] || globalThis['CSProHost'] || null;
        },

        failure(error) {
            const failure = { ok: false, error: String((error && error.message) || error) };
            if (error && error.unsupported) failure.unsupported = true;
            if (error && error.name === 'AbortError') failure.canceled = true;
            return failure;
        },

        // The second argument tells the host whether the engine can wait for a Promise. When it cannot
        // (a page made a synchronous call), a host can still answer with what the browser offers
        // without waiting, such as window.confirm.
        invoke(method, argsJson, canWait) {
            const host = CSHost.host();
            const implementation = host && (typeof host[method] === 'function' ? host[method] : null);
            if (!implementation && !(host && typeof host.call === 'function')) {
                const error = new Error(host ? `The host does not implement '${method}'.`
                                             : `No host is registered, so '${method}' is not available.`);
                error.unsupported = true;
                throw error;
            }
            const args = argsJson ? JSON.parse(argsJson) : {};
            const context = { canWait };
            return implementation ? implementation.call(host, args, context) : host.call(method, args, context);
        },

        enter() {
            const task = CSHost.nextTaskId++;
            CSHost.tasks.push(task);
            return task;
        },

        leave(task) {
            const index = CSHost.tasks.lastIndexOf(task);
            if (index >= 0) CSHost.tasks.splice(index, 1);
            const waiters = CSHost.waiters;
            CSHost.waiters = [];
            waiters.forEach(resolve => resolve());
        },

        isTop(task) {
            return CSHost.tasks.length === 0 || CSHost.tasks[CSHost.tasks.length - 1] === task;
        },

        async waitUntilTop(task) {
            while (!CSHost.isTop(task)) {
                await new Promise(resolve => CSHost.waiters.push(resolve));
            }
        },

        async settle(task, start) {
            let envelope;
            try {
                const value = await start();
                // undefined is given as null, so that the answer always has a value to read
                envelope = { ok: true, value: value === undefined ? null : value };
            } catch (error) {
                envelope = CSHost.failure(error);
            }
            await CSHost.waitUntilTop(task);
            return envelope;
        },

        // ------------------------------------------------------------------------------------------
        // calls from the page
        // ------------------------------------------------------------------------------------------

        start(run) {
            try {
                return Promise.resolve(run());
            } catch (error) {
                return Promise.reject(error);
            }
        },

        // Calls that run application logic are made one at a time, as on the other platforms, where they are
        // queued on the engine's thread. The waiting happens here, before WebAssembly is entered: a call
        // that waited inside WebAssembly for an older one would sit above it on the C stack, and the
        // older one could then never continue.
        //
        // The caller has its result as soon as its own call settles. The next call in the queue starts
        // once the calls that ran during this one (runNested) have settled too.
        runExclusive(run) {
            const turn = CSHost.queue.then(() => {
                const slot = { nested: [] };
                CSHost.slot = slot;
                const main = CSHost.start(run);
                const finished = (async () => {
                    await main.then(() => {}, () => {});
                    // a nested call can start another, so the list is read until it stops growing
                    for (let i = 0; i < slot.nested.length; i++) await slot.nested[i];
                    if (CSHost.slot === slot) CSHost.slot = null;
                })();
                return { main, finished };
            });
            CSHost.queue = turn.then(({ finished }) => finished);
            return turn.then(({ main }) => main);
        },

        // A call that runs at once when it arrives during another call's turn, because that call is likely
        // waiting for it: the Action Invoker of a dialog that logic is showing. With no call in progress
        // it takes a turn like any other.
        runNested(run) {
            const slot = CSHost.slot;
            if (!slot) return CSHost.runExclusive(run);
            const call = CSHost.start(run);
            slot.nested.push(call.then(() => {}, () => {}));
            return call;
        },

        // The asynchronous Action Invoker messages of one page run in the order in which they were sent.
        // The engine refuses a message from a web view that has one in progress.
        runForWebView(webViewId, run) {
            const previous = CSHost.webViewQueues.get(webViewId) || Promise.resolve();
            const call = previous.then(() => CSHost.runNested(run));
            const tail = call.then(() => {}, () => {});
            CSHost.webViewQueues.set(webViewId, tail);
            tail.then(() => {
                if (CSHost.webViewQueues.get(webViewId) === tail) CSHost.webViewQueues.delete(webViewId);
            });
            return call;
        },

        // A function of the engine reports an error by returning it, so that the C stack unwinds in the
        // normal way. The page gets it as an exception, or as a rejected Promise.
        unwrap(result) {
            if (result instanceof Error && result.name === 'CSProEngineError') throw result;
            return result;
        },

        // Replaces each function that the engine registered (csweb_register_calls) with one that does
        // the above. The functions of a class are on its prototype; the others are on Module.
        wrapCalls() {
            const calls = CSHost.calls;
            CSHost.calls = [];
            // what the engine offers, for a page (or a test) that wants to check it: { className, kind, names }
            Module['engineCalls'] = calls;
            for (const { className, kind, names } of calls) {
                const owner = className ? (Module[className] && Module[className].prototype) : Module;
                if (!owner) continue;
                for (const name of names) {
                    const original = owner[name];
                    if (typeof original !== 'function' || original.csproWrapped) continue;
                    const wrapper =
                        kind === 'exclusive' ? function (...args) {
                            return CSHost.runExclusive(() => original.apply(this, args)).then(CSHost.unwrap);
                        } :
                        kind === 'webview' ? function (...args) {
                            return CSHost.runForWebView(args[0], () => original.apply(this, args)).then(CSHost.unwrap);
                        } :
                        function (...args) {
                            return CSHost.unwrap(original.apply(this, args));
                        };
                    wrapper.csproWrapped = true;
                    owner[name] = wrapper;
                }
            }
        },

        putBlob(bytes) {
            const id = CSHost.nextBlobId++;
            CSHost.blobs.set(id, bytes);
            return id;
        },

        // gives the browser a turn: it can paint, and events that are waiting (a click on Cancel) run
        pause(milliseconds) {
            return new Promise(resolve => {
                if (milliseconds > 0 || typeof MessageChannel === 'undefined') {
                    setTimeout(resolve, milliseconds);
                } else {
                    // setTimeout(0) is slowed to 4 ms when calls are nested; a message is not
                    const channel = new MessageChannel();
                    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
                    channel.port2.postMessage(0);
                }
            });
        },

        waitForSignal(milliseconds) {
            return new Promise(resolve => {
                let timer = null;
                const waiter = () => {
                    if (timer !== null) clearTimeout(timer);
                    resolve(true);
                };
                CSHost.signalWaiters.push(waiter);
                if (milliseconds >= 0) {
                    timer = setTimeout(() => {
                        const index = CSHost.signalWaiters.indexOf(waiter);
                        if (index >= 0) CSHost.signalWaiters.splice(index, 1);
                        resolve(false);
                    }, milliseconds);
                }
            });
        },

        signal() {
            const waiters = CSHost.signalWaiters;
            CSHost.signalWaiters = [];
            waiters.forEach(waiter => waiter());
        },

        // Starts a request and answers once the status and headers are known. The body is read afterwards,
        // a piece at a time, so that the engine can report progress and stop a transfer part way.
        async httpRequest(request, body, signal) {
            const host = CSHost.host();
            let response;

            if (host && typeof host['http.request'] === 'function') {
                response = await host['http.request']({ ...request, body, signal }, { canWait: true });
            } else {
                const headers = new Headers();
                for (const header of request.headers) {
                    const colon = header.indexOf(':');
                    if (colon <= 0) continue;
                    try {
                        headers.append(header.substring(0, colon).trim(), header.substring(colon + 1).trim());
                    } catch (error) {
                        // a header that a browser does not let a page set
                    }
                }

                response = await fetch(request.url, {
                    method: request.method,
                    headers,
                    body: body && request.method !== 'GET' ? body : undefined,
                    redirect: request.followRedirects ? 'follow' : 'manual',
                    credentials: 'omit',
                    cache: 'no-store',
                    signal,
                });
            }

            // the answer of fetch, or of a host that returns one
            if (typeof Response !== 'undefined' && response instanceof Response) {
                return {
                    // a redirect that was not followed is hidden from the page; the engine is told that it was one
                    status: response.type === 'opaqueredirect' ? 302 : response.status,
                    headers: Array.from(response.headers, ([name, value]) => `${name}: ${value}`),
                    reader: response.body ? response.body.getReader() : null,
                    bytes: null,
                };
            }

            // the answer of a host that read the body itself: { status, headers, body }
            const content = response.body;
            return {
                status: response.status,
                headers: response.headers || [],
                reader: content && typeof content.getReader === 'function' ? content.getReader() : null,
                bytes: content instanceof Uint8Array ? content
                     : content instanceof ArrayBuffer ? new Uint8Array(content)
                     : typeof content === 'string' ? new TextEncoder().encode(content)
                     : null,
            };
        },
    },

    csweb_task_enter__deps: ['$CSHost'],
    csweb_task_enter: () => CSHost.enter(),

    csweb_task_leave__deps: ['$CSHost'],
    csweb_task_leave: (task) => CSHost.leave(task),

    csweb_task_is_top__deps: ['$CSHost'],
    csweb_task_is_top: (task) => CSHost.isTop(task) ? 1 : 0,

    csweb_task_wait_until_top__deps: ['$CSHost'],
    csweb_task_wait_until_top__async: true,
    csweb_task_wait_until_top: (task) => CSHost.waitUntilTop(task),

    csweb_host_has__deps: ['$CSHost'],
    csweb_host_has: (method) => {
        const host = CSHost.host();
        return host && (typeof host[UTF8ToString(method)] === 'function' || typeof host.call === 'function') ? 1 : 0;
    },

    csweb_host_call__deps: ['$CSHost'],
    csweb_host_call: (method, args) => {
        const name = UTF8ToString(method);
        let envelope;
        try {
            const value = CSHost.invoke(name, UTF8ToString(args), false);
            if (value && typeof value.then === 'function') {
                value.then(() => {}, () => {});
                throw new Error(`The host answered '${name}' with a Promise, but the engine cannot wait for it here.`);
            }
            envelope = { ok: true, value: value === undefined ? null : value };
        } catch (error) {
            envelope = CSHost.failure(error);
        }
        return stringToNewUTF8(JSON.stringify(envelope));
    },

    csweb_host_call_async__deps: ['$CSHost'],
    csweb_host_call_async__async: true,
    csweb_host_call_async: (task, method, args) => {
        // the strings are read now: the memory they are in can change while the call waits
        const name = UTF8ToString(method);
        const argsJson = UTF8ToString(args);
        return CSHost.settle(task, () => CSHost.invoke(name, argsJson, true))
                     .then(envelope => stringToNewUTF8(JSON.stringify(envelope)));
    },

    csweb_register_calls__deps: ['$CSHost'],
    csweb_register_calls: (className, kind, names) => {
        CSHost.calls.push({
            className: UTF8ToString(className),
            kind: UTF8ToString(kind),
            names: UTF8ToString(names).split(' ').filter(name => name.length > 0),
        });
    },

    // ----------------------------------------------------------------------------------------------
    // fsync
    //
    // Emscripten's own fd_sync answers with a Promise when the engine is built with JSPI, so that a file
    // system that saves itself (IDBFS) can do so. Waiting for it suspends the engine, which a call that
    // cannot wait does not survive, and SQLite calls fsync at every commit: a setting saved from a
    // page's synchronous Action Invoker call would end the engine. The engine's files are in memory and
    // the page saves them where it keeps them, so there is nothing to wait for.
    // ----------------------------------------------------------------------------------------------

    fd_sync__deps: ['$SYSCALLS', '$FS'],
    fd_sync__async: false,
    fd_sync: (fd) => {
        try {
            const stream = SYSCALLS.getStreamFromFD(fd);
            const result = stream.stream_ops && stream.stream_ops.fsync ? stream.stream_ops.fsync(stream) : 0;
            return typeof result === 'number' ? result : 0;
        } catch (error) {
            if (!(error && error.name === 'ErrnoError')) throw error;
            return error.errno;
        }
    },

    // ----------------------------------------------------------------------------------------------
    // binary data that the page hands to the engine
    // ----------------------------------------------------------------------------------------------

    csweb_blob_size__deps: ['$CSHost'],
    csweb_blob_size: (id) => {
        const bytes = CSHost.blobs.get(id);
        return bytes ? bytes.length : -1;
    },

    csweb_blob_read__deps: ['$CSHost'],
    csweb_blob_read: (id, destination, offset, length) => {
        const bytes = CSHost.blobs.get(id);
        if (!bytes) return 0;
        const count = Math.max(0, Math.min(length, bytes.length - offset));
        HEAPU8.set(bytes.subarray(offset, offset + count), destination);
        return count;
    },

    csweb_blob_free__deps: ['$CSHost'],
    csweb_blob_free: (id) => { CSHost.blobs.delete(id); },

    // ----------------------------------------------------------------------------------------------
    // HTTP
    // ----------------------------------------------------------------------------------------------

    csweb_http_request__deps: ['$CSHost'],
    csweb_http_request__async: true,
    csweb_http_request: (task, requestJson, bodyPointer, bodyLength) => {
        const request = JSON.parse(UTF8ToString(requestJson));
        const body = bodyLength > 0 ? HEAPU8.slice(bodyPointer, bodyPointer + bodyLength) : null;
        const entry = { controller: new AbortController(), reader: null, bytes: null };
        const requestId = CSHost.nextRequestId++;
        CSHost.requests.set(requestId, entry);

        return CSHost.settle(task, async () => {
            try {
                const response = await CSHost.httpRequest(request, body, entry.controller.signal);
                entry.reader = response.reader;
                entry.bytes = response.bytes;
                return { status: response.status, headers: response.headers, id: requestId };
            } catch (error) {
                CSHost.requests.delete(requestId);
                throw error;
            }
        }).then(envelope => stringToNewUTF8(JSON.stringify(envelope)));
    },

    // gives the next piece of the body as a blob, or 0 at the end of the body
    csweb_http_read__deps: ['$CSHost'],
    csweb_http_read__async: true,
    csweb_http_read: (task, requestId) => {
        return CSHost.settle(task, async () => {
            const entry = CSHost.requests.get(requestId);
            if (!entry) return 0;

            if (entry.bytes) {
                const bytes = entry.bytes;
                entry.bytes = null;
                return bytes.length > 0 ? CSHost.putBlob(bytes) : 0;
            }

            while (entry.reader) {
                const { value, done } = await entry.reader.read();
                if (done) return 0;
                if (value && value.length > 0) return CSHost.putBlob(value);
            }

            return 0;
        }).then(envelope => stringToNewUTF8(JSON.stringify(envelope)));
    },

    csweb_http_close__deps: ['$CSHost'],
    csweb_http_close: (requestId) => {
        const entry = CSHost.requests.get(requestId);
        if (!entry) return;
        CSHost.requests.delete(requestId);
        // the rest of a body that the engine did not read is not downloaded
        if (entry.reader) entry.reader.cancel().catch(() => {});
    },

    csweb_http_cancel_all__deps: ['$CSHost'],
    csweb_http_cancel_all: () => {
        for (const entry of CSHost.requests.values()) entry.controller.abort();
    },

    // ----------------------------------------------------------------------------------------------
    // waiting without the host: a pause, and a signal from another call into the engine
    // ----------------------------------------------------------------------------------------------

    csweb_pause__deps: ['$CSHost'],
    csweb_pause__async: true,
    csweb_pause: (task, milliseconds) =>
        CSHost.settle(task, () => CSHost.pause(milliseconds)).then(() => {}),

    csweb_wait_for_signal__deps: ['$CSHost'],
    csweb_wait_for_signal__async: true,
    csweb_wait_for_signal: (task, milliseconds) =>
        CSHost.settle(task, () => CSHost.waitForSignal(milliseconds)).then(envelope => envelope.value ? 1 : 0),

    csweb_signal__deps: ['$CSHost'],
    csweb_signal: () => CSHost.signal(),

    // ----------------------------------------------------------------------------------------------
    // position watches (Geolocation.watchPosition): a timer here in place of the thread that the
    // other platforms give each watch. Each reading is asked of the host from here and then handed to
    // the engine, so that no call into the engine stays suspended between the readings.
    // ----------------------------------------------------------------------------------------------

    csweb_geolocation_watch_start__deps: ['$CSHost'],
    csweb_geolocation_watch_start: (watchId, intervalMilliseconds, timeoutMilliseconds, desiredAccuracy) => {
        const watch = { timer: null, reading: false };
        const read = async () => {
            if (watch.reading || CSHost.watches.get(watchId) !== watch) return;
            watch.reading = true;
            try {
                // waitTime is in milliseconds, as in every other request for a position
                const answer = await CSHost.invoke('gps.read', JSON.stringify({
                    waitTime: Math.max(1, timeoutMilliseconds),
                    accuracy: desiredAccuracy,
                }), true);
                const report = Module['geolocationWatchReading'];
                if (CSHost.watches.get(watchId) === watch && typeof report === 'function') {
                    report(watchId, JSON.stringify(answer === undefined ? null : answer));
                }
            } catch (error) {
                // a reading that fails is left out: the next one is taken when the interval has passed
            } finally {
                watch.reading = false;
            }
        };
        watch.timer = setInterval(read, Math.max(intervalMilliseconds, 250));
        CSHost.watches.set(watchId, watch);
        setTimeout(read, 0);
    },

    csweb_geolocation_watch_stop__deps: ['$CSHost'],
    csweb_geolocation_watch_stop: (watchId) => {
        const watch = CSHost.watches.get(watchId);
        if (watch) clearInterval(watch.timer);
        CSHost.watches.delete(watchId);
    },
});
