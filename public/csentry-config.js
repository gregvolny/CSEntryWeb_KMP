// The settings of this installation of CSEntry. The page reads them before it loads the CSPro engine
// (wasm/csentryKMP-loader.js); what is not set here has its default.
//
// host.httpProxy
//     The servers that CSPro synchronizes with (CSWeb, Dropbox, a server of your own) are asked by the
//     browser, so they have to allow requests from the address of this site (CORS). For a server that
//     does not, name a relay that the server of this site provides: its URL, which is given the address
//     to ask as ?url=, or a function that gives the address to ask in place of the server's.
//     The development server (server.js) has such a relay at api/relay, for the servers that are named
//     in CSENTRY_RELAY_ALLOW when it is started.
//
// host.username
//     The name that logic gets from getusername(). A browser does not tell a page who uses it.
//
// storage.folder, host.storagePrefix
//     The folder, in what the browser keeps for this site, that holds the applications and their data,
//     and the name under which the saved credentials are kept. Two installations on the same origin
//     (https://example.org/a/ and https://example.org/b/) need different names for both.

window.CSEntryOptions = {
    host: {
        // httpProxy: 'api/relay',
        // username: 'interviewer',
        // storagePrefix: 'csentry',
    },
    storage: {
        // folder: 'csentry',
    },
};
