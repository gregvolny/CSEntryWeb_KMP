# How the port is verified

This document says which checks the project has, how to run them, what they cover, what they do not cover,
and what they showed when the engine was updated to CSPro 8.1.6 (December 2026).

## The checks in one view

| Command | What is tested | Where it runs | Tests |
|---|---|---|---|
| `npm run test:engine` | The engine, through the functions that the page calls | Node | 231 in 7 files |
| `npm run test:app` | The whole application, used as a person uses it | Chrome, without a window | 10 |
| `npm test` | The Kotlin code that needs no engine | Chrome, without a window | 94 in 17 classes |
| `npm run check:engine` | The records of what the engine has, and the documents written from them | Node | 5 checks |

What each needs:

- `npm run test:engine` and `npm run check:engine` need the built engine. They use the one that
  `node wasm-engine/scripts/build-engine.mjs` writes to `wasm-engine/dist/`, and when none was built, the
  one that the site ships in `public/wasm/`. A clone of the repository can run them as it is. They load the
  engine in Node, which needs Node.js 26 or later.
- `npm run test:app` needs the site: `npm run build` or `npm run build:dev`.
- `npm test` needs only the sources, which Gradle compiles.

## The engine through its API

```sh
npm run test:engine
node --test wasm-engine/tests/fields.test.mjs      # one file
```

Each test file loads the engine in Node and gives it a stand-in for the page: an object with the services
that the engine asks for (dialogs, the position, requests to servers), which notes every call. The tests
then call the engine as the page does, and look at what the engine answers, at what it asked of the page,
and at the files that it wrote. `wasm-engine/tests/support/engine.mjs` holds the stand-in, a stand-in for a
CSWeb server, and helpers that enter cases.

| File | What it tests | Tests |
|---|---|---|
| `module.test.mjs` | How functions are called (at once, in turn, from a page). The engine without an application. PFF files and the folders. Applications that a server offers: logging in, listing, installing, updating, canceling. That the built engine holds no path of the computer that built it. | 41 |
| `entry.test.mjs` | A case from start to finish on the example application: adding, modifying, several cases, closing. What else a page asks of an application. An encrypted data file. An application with two levels, two languages, a persistent field and its own synchronization. | 51 |
| `fields.test.mjs` | The values that a page gives the fields: what each kind of field takes, and what is refused with a reason. | 13 |
| `dialogs.test.mjs` | The HTML dialogs of the engine, calls that are made while the engine waits for the user, the order in which waiting calls go on, and the access tokens of pages. | 20 |
| `actions.test.mjs` | Every action of the Action Invoker: each is called, and the ones that work in a browser are checked by what they do. | 40 |
| `logic.test.mjs` | Logic that a page runs, and what logic asks of the user and of the device: dialogs, facts about the system, the position, the camera, sound, other programs, maps, times, a CSWeb server. | 56 |
| `misuse.test.mjs` | Every function of `CSProEngine` called without an application, without a case, and during a case with arguments that name nothing; and places, levels, field numbers and notes that do not exist. A function has to give a value or refuse with a message. | 10 |

### The applications of the tests

| Application | Where | What it is for |
|---|---|---|
| Simple CAPI | in the engine (`/Assets/examples/`) | CSPro's example: a household with a roster of persons. |
| Web Checks | `tests/fixtures/web-checks/` | One logic function for each thing that logic can ask of the device or of the user. Compiled twice: with HTML dialogs and with the dialogs of the page. |
| Levels | `tests/fixtures/levels/` | Two levels, two languages, a persistent ID, a value set with a code for a refusal, and settings for a synchronization. |
| Field Types | `tests/fixtures/field-types/` | One field of each capture type. The tests of the application in a browser use it too. |
| Join | `tests/fixtures/tools/` | A PFF that runs a tool and not data entry. |

The fixtures hold the sources of each application and the `.pen` file that CSPro compiled.

### Two builds of the engine

The engine can be built from the public source of CSPro or from the CSPro-DS fork
([wasm-engine/README.md](../wasm-engine/README.md)). All tests run on a build from the fork. On a build from
the public source:

- the tests that need Web Checks, Levels or Field Types are skipped, because the engine runs only
  applications that the CSPro of its own source compiled, and the fixtures were compiled by the fork's;
- the tests of what only the fork has (encrypted data files, 123 of the 208 actions) are skipped;
- everything else runs on the example application, which both run.

`CSENTRY_ENGINE_DIST=<folder>` names the engine to test, when it is in another folder.

### Is every function tested?

The record `wasm-engine/api/engine-calls.json` lists the 115 functions that the engine gives a page. To see
which of them the tests call:

```sh
CSENTRY_TEST_CALLS=calls.txt npm run test:engine
node wasm-engine/scripts/list-untested-calls.mjs calls.txt
```

With the variable set, every function of the engine is wrapped, and each test process adds the functions
that it called to the file. At this update the tests call 115 of the 115 functions on the build from the
fork. On the build from the public source they call 114: the one that is left, `geolocationWatchReading`,
is not in that build.

Calling a function is not the same as testing all that it does. What the tests of the engine do not reach:

- **Protected and mirror fields on a page.** The engine never stops on one, so a page of this port has
  none, and the checks that refuse to change one cannot be reached by a test.
- **Real servers and real devices.** The CSWeb server, the position, the camera, the microphone and the
  barcode reader are stand-ins that answer as the real ones do. Dropbox, Google Drive and FTP are not
  tested.
- **The 26 actions that refuse in a browser** (R, relational databases, WebAssembly modules) are tested for
  their refusal only.

## The application in a browser

```sh
npm run test:app
```

`tests/app/application.test.mjs` serves the site, starts Chrome or Edge without a window, and uses the
application through the DevTools protocol: it clicks, types and reads what is on the screen. Every test
opens the site at an address of its own, so that it starts with empty storage. Nothing has to be installed
besides a browser. The tests are skipped when no browser is found or the site is not built.

| Test | What it shows |
|---|---|
| A household of the example is entered, saved, and still there when the page is opened again | The whole path: the list of applications, the cases, the form, the engine's dialogs, and the storage. |
| The Back button of the browser closes dialogs and screens, and does not leave an open case | The Back button behaves as on a telephone. |
| Cases are inserted, sorted, modified through the case tree, viewed and deleted | The case list and the case tree. |
| An application is added from files of the device, and asks before its files are replaced | Adding applications. |
| A tool that is not data entry runs to its end, shows its results, and runs the PFF that it names | PFF files that are not data entry. |
| Every kind of field takes its value as CSEntry does, and gives it back when the case is modified | Each input of the form, with the keys of a keyboard where the difference matters. |
| The case tree shows labels or names, leaves out the fields that were skipped until they are asked for, and scrolls under its header | The options of the case tree. |
| Notes, occurrences, the controls of the form and partial save work from the menu of a case | The menu of a case. |
| A sign-in with a service comes back to the page with the code that the service gave | The window in which a user signs in to a service. |
| The settings show the files of the page, delete them, and clear everything | The settings screen. |

The tests use the site that was built last: `build/site/`, or `public/` with the development bundle.
`CSENTRY_SITE=development` or `CSENTRY_SITE=<folder>` chooses one.

What these tests do not reach: browsers other than Chrome and Edge, a second tab of the site, a browser
without the storage that the site needs, and a telephone.

## The Kotlin code

```sh
npm test            # gradlew wasmJsBrowserTest
```

Gradle compiles the tests to WebAssembly and Karma runs them in Chrome without a window. They test the code
that needs no engine: the description of a PFF, the models of a page and of the case tree, date formats,
numbers as text, the rule of what a box for a number takes, the case tree and its options, errors of
JavaScript. Set `CHROME_BIN` when Karma does not find Chrome, and `JAVA_HOME` when Gradle does not find a
JDK.

## The records and the documents

```sh
npm run check:engine
```

| Check | What it compares |
|---|---|
| `write-engine-calls.mjs --check` | `api/engine-calls.json` with the functions of the built engine. |
| `write-host-methods.mjs --check` | `api/host-methods.json` with the services that the sources of the port ask for. |
| `check-android-interface.mjs` | `api/android-interface.json`: every function of CSEntry for Android has its place in the web engine. |
| `write-actions.mjs --check` | `api/actions.json` with the actions of the built engine. |
| `check-api-docs.mjs` | The tables of [ENGINE_API.md](ENGINE_API.md), [ENGINE_HOST_API.md](ENGINE_HOST_API.md) and the reports with the records. |

## Variables

| Variable | Read by | What it does |
|---|---|---|
| `CSENTRY_ENGINE_DIST` | the tests and the checks of the engine | The folder of the engine to use. The default is `wasm-engine/dist/` when an engine was built there, and `public/wasm/` otherwise. |
| `CSENTRY_WEB_CHECKS` | the tests of the engine | A folder with `WebChecks.pen`, `WebChecksNative.pen`, `Levels.pen` and `FieldTypes.pen` compiled by the CSPro of the engine's source, for an engine that does not run the ones of the fixtures. |
| `CSENTRY_TEST_CALLS` | all tests | A file in which the tests note the functions of the engine that they call. |
| `CSENTRY_SITE` | the tests of the application | `development`, or the folder of a built site. |
| `CSENTRY_BROWSER` | the tests of the application | The Chrome or Edge to use. `CHROME_PATH` is read too. |
| `CSENTRY_BROWSER_WINDOW` | the tests of the application | `1` shows the window of the browser. |
| `CSENTRY_TEST_TRACE` | the tests of the application | `1` writes every step that a test asks of the page. |
| `CHROME_BIN` | Karma (`npm test`) | The Chrome to use. |
| `JAVA_HOME` | Gradle | The JDK to use. |
| `EMSDK` | `build-engine.mjs` | The folder of the Emscripten SDK. |
| `SOURCE_DATE_EPOCH` | `build-engine.mjs`, for the compiler | The time that an engine built from the CSPro-DS fork holds as the time of its build, in seconds since 1970. Without it, that is the time of the computer. |
| `PORT` | `server.js` | The port of the development server. The default is 3002. |
| `CSENTRY_RELAY_ALLOW` | `server.js` | The servers that the relay of the development server may pass requests on to. |

## Results at this update

These are the results of the last run of every check, on Windows 11 with Node 26.13, Chrome 159 and a JDK 21.

| Check | Result |
|---|---|
| Tests of the engine, build from the fork | 231 tests: 231 passed |
| Tests of the engine, build from the public source | 146 passed, 11 skipped, none failed; 74 more are in the groups that are skipped as a whole |
| Functions of the engine that the tests call | 115 of 115 on the fork build, 114 of 115 on the public build |
| Tests of the application, `public/` with the development bundle | 10 tests: 10 passed |
| Tests of the application, `build/site/` | 10 tests: 10 passed |
| Kotlin tests | 94 tests: 94 passed |
| `npm run check:engine` | 5 checks: 5 passed |
| Two builds of each source, from two checkouts in two folders | The three files of the engine are the same byte for byte. The fork needs the same `SOURCE_DATE_EPOCH` for that. |
| The tests of the engine with Node.js 24.19 | They do not run: that Node.js has no JSPI unless it is started with a flag. They stop with a message that says so, and the project asks for Node.js 26. |

The engine itself is checked against its source in
[wasm-engine/SOURCE_VERIFICATION_REPORT.md](../wasm-engine/SOURCE_VERIFICATION_REPORT.md).

## What the tests found

Writing a test for each function of the engine found faults, which are mended. Each has a test now.

| What was wrong | Where it was | The test that shows it |
|---|---|---|
| A time that a server gives in UTC was read as a time of the browser's time zone, so the version of an installed application did not match the server's. | CSPro's replacement for `_mkgmtime`, which a browser cannot use (`utc-time.patch`) | `module.test.mjs`, applications that a server offers. Without the patch, 5 of its tests fail. |
| A number with one digit more than its field has was stored as its first digits: 1234 in a field of three digits became 1. | CSPro's formatting of numbers outside Windows (`number-format.patch`), and the setters of the port | `fields.test.mjs` |
| A person could type such a number, and the screen did not notice that the engine had refused it. | The box for a number, in Kotlin | `application.test.mjs`, every kind of field; `FieldInputsTest` |
| Text such as `12abc` was read as the number 12. | The reading of typed numbers, in the port | `fields.test.mjs` |
| A typed value that was shorter than its field was not stored as typed. | `entry-forms.patch` | `entry.test.mjs`, two levels |
| A number given to a field of text stopped the engine. | The setters of the port | `fields.test.mjs`, `misuse.test.mjs` |
| The responses of a field that has none were asked for, which read memory that is not there. | The port | `fields.test.mjs` |
| The responses of a check box field were not checked: text was taken for a list, more responses than the field has room for were cut, and a response that is a range blanked the field. | The setters of the port | `fields.test.mjs` |
| The number of a field that no form has reached the engine's table of symbols unchecked. | `goToField`, in the port | `misuse.test.mjs` |
| The place of a note that the list of notes does not have was used unchecked. | `entry-forms.patch` | `misuse.test.mjs` |
| The case tree and the notes were given, and changed, when no case was being entered. | The port | `misuse.test.mjs` |
| A negative level started a case, and the label of a level at which no case starts failed with a message that said nothing. | The port | `misuse.test.mjs` |
| The rows of the case tree could not be scrolled into view under its header. | The style sheet | `application.test.mjs`, the case tree |
| The built engine held folders of the computer that built it: the full path of the build folder, as the name of its data file, and the full paths of 19 source files. Two builds in two folders were not the same. | The build of the engine (`CMakeLists.txt`) | `module.test.mjs`, the engine module. Found by building twice and comparing the files. |

## What CSPro does that the port leaves alone

The tests also met behaviour of CSPro's own code that is the same on every platform. The port does not
change it:

- `timestamp()` with a text that has a zone, such as `2026-11-02T14:00:00+05:30`, reads the time as UTC and
  does not apply the zone. A text that ends in `Z` is read rightly.
- A dialog cannot be shown in a call that a page makes without waiting. The engine shows a message with the
  browser's own `alert` then, and the page can make the call with `Async`.
