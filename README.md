# CSEntry Web

CSEntry Web runs [CSPro](https://www.census.gov/data/software/cspro.html) data entry applications in a
browser. It is two programs in one page:

- **the CSPro engine**, the same C++ code that CSEntry for Windows and Android run, compiled to WebAssembly
  with Emscripten;
- **the screens**, written in Kotlin (Kotlin Multiplatform, `wasmJs` target) after the screens of CSEntry for
  Android.

The site is a set of static files. There is no server part: the applications and the data that they collect
are kept by the browser, in the storage of the site (the origin private file system).

| Part | Version |
|---|---|
| CSPro engine | 8.1.6 |
| Emscripten | 7.0.5 |
| Kotlin | 2.5.0 |
| Gradle | 9.8.1 |

## What it does

- **Runs published applications.** An application is the `.pen` file that CSPro's "Publish Entry
  Application" writes, with its `.pff` file. It is added from a folder or from files of the device. The
  example application of CSPro, Simple CAPI, comes with the engine.
- **Lists the cases** of an application: add, modify, insert, view and delete a case.
- **Enters a case** as CSEntry does: the engine decides the path, checks the values and runs the logic of the
  application. Every capture type has its input: text box, radio buttons, check boxes, drop-down list, combo
  box, date, slider, toggle button and barcode. There are question text, the case tree, notes, the userbar,
  partial save, languages and levels.
- **Shows the dialogs of the engine and of logic**, and runs the pages of an application that use the Action
  Invoker.
- **Gives logic what a browser has**: the position, the camera, barcodes, sound, maps, and requests to
  servers such as CSWeb.
- **Runs the tools that the engine can run from a PFF** besides data entry: comparing, concatenating,
  indexing, packing, reformatting, sorting and viewing data files.
- **Works without a network** once it was loaded. A service worker keeps the files of the site.

## What it does not do

- There is no screen yet that installs applications from a server. The engine has the functions, and they
  are tested against a stand-in server.
- A browser has no Bluetooth between devices, no FTP and no sockets, so the synchronization that needs them
  is not there. The actions of R, of relational databases and of WebAssembly modules say that they are not
  available.
- A request to a server is made by the browser. The server has to allow requests from the address of the
  site, or the site has to use a relay. Dropbox and Google Drive need keys of your own.
- An application has to be published by the CSPro whose source the engine was built from, in the same
  version. The engine says so when it is given another one.
- Only one tab of the site saves. A second tab works in memory and says so.

[docs/ANDROID_TO_KMP_PORTING_REPORT.md](docs/ANDROID_TO_KMP_PORTING_REPORT.md) compares the web version with
CSEntry for Android, function by function.

## What you need

| To | You need |
|---|---|
| use the site | Chrome or Edge 137, Firefox 153, Safari 27, or a later version. The site has to be served from `https` or from `localhost`. |
| build the screens | A JDK that Gradle 9 runs on (17 or later; 21 is used here), and Chrome for the tests. Gradle is downloaded by its wrapper, and the Node.js 26 that the build runs webpack and Karma on is downloaded by the Kotlin plugin. |
| run the server and the tests | Node.js 26 or later. |
| get the built engine | Git LFS. The engine in `public/wasm/` is kept with it. |
| build the engine yourself | Emscripten 7.0.5, CMake 3.22 or later, Ninja and Git. |

## Getting started

```sh
git lfs install
git clone https://github.com/gregvolny/CSEntryWeb_KMP.git
cd CSEntryWeb_KMP
npm install --omit=dev     # the development server needs Express
npm run build              # builds the site in build/site
npm run start:site         # serves it on http://localhost:3002
```

Open the address, choose "Add the example application", and enter a case.

On Windows, clone into a folder with a short path, or run `git config --global core.longpaths true` first.
The repository still holds old build files whose paths have up to 185 characters.

The npm scripts call `gradlew` as Windows does. On Linux and macOS, run the Gradle tasks yourself:
`./gradlew assembleSite`, then `node server.js --site`.

While you work on the screens, `npm run dev` builds the development bundle and serves it together with
`public/`. `PORT=8080 npm start` uses another port.

## How it is built

Three things are built, each by its own tool:

| What | From | With | Into |
|---|---|---|---|
| The engine | CSPro's C++ sources, which a script fetches, and `wasm-engine/port/` | Emscripten and CMake | `public/wasm/csentryKMP.js`, `.wasm`, `.data` |
| The screens | `src/` | Gradle and the Kotlin plugin | `csentry-web.js` and `csentry-web.wasm` in `build/` |
| The site | `public/` and the screens | the Gradle task `assembleSite` | `build/site/` |

The built engine is in the repository, so the site can be built without Emscripten.

```
the page (public/index.html)
 ├─ wasm/csentryKMP-loader.js   loads the engine, the storage and the host
 │   ├─ csentryKMP.js + .wasm   the CSPro engine
 │   ├─ csentry-storage.js      keeps the engine's files in the browser
 │   └─ csentry-host.js         what the page does for the engine: dialogs, frames, GPS, camera, servers
 ├─ csentry-web.js + .wasm      the screens (Kotlin)
 └─ sw.js                       the service worker: the engine's pages, and the site without a network
```

The screens call the engine through one object, `window.CSEntry`. The engine calls the page through the
services of the host. Both sides are described function by function in
[docs/ENGINE_API.md](docs/ENGINE_API.md) and [docs/ENGINE_HOST_API.md](docs/ENGINE_HOST_API.md).

## The engine

The CSPro sources are not in this repository. `wasm-engine/engine-source.json` names two sources and the
commit of each, and `wasm-engine/scripts/fetch-engine.mjs` checks one of them out, takes out the credentials
that are compiled into CSPro, and applies the nine patches of `wasm-engine/patches/`.

| Source | What it is | The engine built from it |
|---|---|---|
| `cspro` (the default) | The public repository of CSPro, [csprousers/cspro](https://github.com/csprousers/cspro), branch `dev` | 85 actions of the Action Invoker, data files without encryption |
| `cspro-ds` | The CSPro-DS fork, which is private | 208 actions, encrypted data files, levels that start cases, and the other features that `Module.getEngineFeatures()` names |

The engine in `public/wasm/` is built from `cspro-ds`. To build the engine from the public source:

```sh
npm run fetch:engine       # CSPro's sources, into wasm-engine/.engine
npm run build:engine       # builds the engine and copies it to public/wasm
```

[wasm-engine/README.md](wasm-engine/README.md) describes the build, and
[wasm-engine/SOURCE_VERIFICATION_REPORT.md](wasm-engine/SOURCE_VERIFICATION_REPORT.md) says what the engine
is built from and how that is checked.

## Tests

| Command | What it tests | Tests |
|---|---|---|
| `npm run test:engine` | The engine through its JavaScript API, in Node: cases from start to finish, the values of every kind of field, the dialogs, every action, the logic that depends on the device, applications of a server, and every function called at the wrong time. | 231 |
| `npm run test:app` | The whole application in Chrome, used as a person uses it. | 10 |
| `npm test` | The Kotlin code that can be tested without the engine, in Chrome. | 94 |
| `npm run check:engine` | The records of the engine's functions, services and actions, and the documents that are written from them. | 5 checks |

The tests of the engine call each of the 115 functions that the engine gives a page. They and the checks
use the engine in `wasm-engine/dist/` if you built one, and the one in `public/wasm/` otherwise, so they run
in a clone as it is.
[docs/PORTING_VERIFICATION_REPORT.md](docs/PORTING_VERIFICATION_REPORT.md) says how to run the tests, what
they need and what they found.

## Where things are

```
public/          the site: static files, with the built engine in public/wasm/
src/             the screens, in Kotlin
wasm-engine/     how the engine is built for the browser, and its tests
tests/app/       tests of the whole application in a browser
docs/            the technical documentation
```

[docs/FILE_ORGANIZATION.md](docs/FILE_ORGANIZATION.md) is the map of the repository, and
[docs/README.md](docs/README.md) lists the documents.

## License

See [LICENSE](LICENSE). CSPro is the work of the U.S. Census Bureau; its sources and the libraries that it
uses have their own terms, which come with them when they are fetched.
