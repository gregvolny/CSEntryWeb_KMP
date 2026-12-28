# Where the engine comes from

The site ships a built engine: the three files `csentryKMP.js`, `csentryKMP.wasm` and `csentryKMP.data` in
`public/wasm/`. This document says what those files are built from, what is changed in CSPro's sources and
what is taken out of them, and how you can check each of these statements yourself.

It describes the engine of December 2026: CSPro 8.1.6, built with Emscripten 7.0.5.

## What the engine is built from

| Part | Where it comes from | What fixes it |
|---|---|---|
| CSPro's sources | One of the two repositories below | The commit in `wasm-engine/engine-source.json` |
| The changes to CSPro's sources | `wasm-engine/patches/`: nine patches that change 13 files, with 413 lines added and 18 removed | This repository |
| The browser as a platform of CSPro | `wasm-engine/port/`: C++ sources and one JavaScript library | This repository |
| The libraries that CSPro uses, already built for WebAssembly | A release of [csprousers/cspro-libraries-third-party](https://github.com/csprousers/cspro-libraries-third-party) | The address and the SHA-256 of the download in `engine-source.json` |
| The files that the engine carries in `csentryKMP.data` | CSPro's messages and HTML dialogs, from its sources, and the example application in `wasm-engine/assets/` | The commit, and this repository |
| The compiler | Emscripten | The version in `engine-source.json`. The build warns when another version is used. |

`engine-source.json` names two sources of CSPro. Both are CSPro 8.1.6.

| Name | Repository | Commit |
|---|---|---|
| `cspro` | <https://github.com/csprousers/cspro>, branch `dev`. Public. | `7700719600806945c9efacca90df58422f93aa3a` |
| `cspro-ds` | The CSPro-DS fork, branch `dev`. Private. | `06d643aae17551bb22fc0c37e5eb40c3218413a8` |

**The engine in `public/wasm/` is built from `cspro-ds`.** Without access to the fork you cannot build that
same engine. You can build the engine from the public source, which has fewer features
([README.md](README.md)), and compare it with the checksums that this document gives for it.

## What is fetched

`scripts/fetch-engine.mjs` makes a Git checkout of the commit in `wasm-engine/.engine/`. Of the commit it
takes only what the engine is built from: `cspro/engine/`, the `cspro/z*/` libraries without `zScintilla` and
`zWasm`, `cspro/html/`, `cspro/WASM/`, `cspro/StandardIncludes/`, the message files `cspro/CSProRuntime.*.mgf`,
four headers of the desktop applications that engine sources include, `third_party/` and `LICENSE.md`. Git is
told not to change line endings (`core.autocrlf` is `false`, and CSPro's repositories set none in their
attributes), so the files are those of the commit on every computer.

The script then takes out the credentials, applies the patches and unpacks the libraries, as the next
sections say. It writes what it did to `.engine/.csentry-engine.json`: the source, the commit, the checksum
of the libraries and of each patch. When that file matches, a second run does nothing.

## What is taken out: credentials

CSPro compiles in the keys with which it signs in to services, and the fork compiles in defaults for a cloud
service. Everyone who opens the site downloads the engine, so none of these may be in it.

| File | What the script does |
|---|---|
| `cspro/zToolsO/ApiKeys.h` | Every `client_id` and `client_secret` becomes `api_key_goes_here`, the placeholder that the public source has. |
| `cspro/zUtilO/SecureStoreDefaults.h` (in the fork only) | `DSCloudUsername` and `DSCloudPassword` become empty. |

The script then searches the whole checkout for each value that it removed, and stops when it finds one in
any file. It searches for the values of 8 characters or more. A shorter value can be an ordinary word that
the sources hold for other reasons, so finding it would say nothing.

No patch names these two files, so no patch can bring a value back.

What follows for the site: signing in to Dropbox or Google Drive with CSPro's own keys does not work. To
build an engine with keys of your own, put your `ApiKeys.h` in `wasm-engine/local/`, which Git does not keep.
The script then uses it and warns that the build must not be published.

**Checked at this update.** The three files of the engine in `public/wasm/`, the three files of an engine
built from the public source, and every file that the update adds to this repository or changes in it were
searched for each removed value of 8 characters or more, written as UTF-8, as UTF-16 and as UTF-32. None was
found.

## What is changed: the patches

| Patch | Files that it changes | Applies to |
|---|---|---|
| `application-interface.patch` | `zToolsO/ApplicationInterfaceCreator.h` | both sources |
| `entry-forms.patch` | `engine/Entifaz.cpp`, `zEntryO/CoreEntryEngineInterface.cpp`, `zEntryO/CoreEntryEngineInterface.h`, `zEntryO/CoreEntryPage.cpp` | both sources |
| `number-format.patch` | `zToolsO/Varfuncs.cpp` | both sources |
| `os-version.patch` | `zToolsO/Tools.cpp` | both sources |
| `sqlite-without-encryption.patch` | `zSql/Encryption.h` | both sources |
| `utc-time.patch` | `zToolsO/DateTime.cpp` | both sources |
| `geolocation-watch.patch` | `zAction/Geolocation.cpp`, `zAction/Geolocation.h` | `cspro-ds` |
| `message-bus.patch` | `zAction/MessageBus.cpp` | `cspro-ds` |
| `sockets.patch` | `zNetwork/Socket.cpp` | `cspro-ds` |

[README.md](README.md) says what each patch does. A patch whose files the source does not have is left out,
which is the case of the last three on the public source. Any other patch has to apply, or the script stops.

After a fetch, `git diff --name-only` in the checkout lists exactly the changed files: 9 for the public
source, and 15 for the fork, which are the 13 files of the patches and the two files of the credentials.

**Checked at this update.** Each source was fetched a second time into an empty folder, and the result was
compared with the checkout that the engine had been built from. For both sources the commit was the same,
the list of changed files was the same, and the changes (`git diff`) were the same byte for byte.

## The same engine wherever it is built

The three files do not depend on the folder in which the engine is built, and a build can be made again
with the same result. Three things stood in the way, and the build deals with each:

- **The names of source files.** CSPro's synchronization code writes the name of its source file and of its
  function to its log, and the compiler puts those names into the engine with their full path. The build
  tells it to write them from the top of each tree (`-ffile-prefix-map` in `CMakeLists.txt`), so the engine
  holds `cspro/zSyncO/SyncRunner.cpp` and no folder before it.
- **The name of the data file.** Emscripten writes the path that it is given for its output into
  `csentryKMP.js`, as the name of the data file. The engine is therefore linked in the build folder under
  its bare name, and `scripts/build-engine.mjs` copies the three files to `wasm-engine/dist/`.
- **The date of the build.** The CSPro-DS fork writes the date and the time of its compilation into the
  engine: in the fork, the release date that the About box shows is the date of the build
  (`cspro/zUtilO/Versioning.cpp`). Two builds of the fork therefore differ, unless both are given the same
  time. The compiler takes the date and the time from the variable `SOURCE_DATE_EPOCH` when it is set
  (seconds since 1970, written in UTC), and `build-engine.mjs` has that file compiled again when the value
  changes. Without the variable, the release date is the day of the build, as in the fork's other builds.
  The public source has a release date that is written in it, and its builds need no time.

The copy of `csentryKMP.js` ends its lines with a line feed alone, whatever the computer. `build-engine.mjs`
searches the three files for the folders of the build and for the home folder of the user, and stops when
it finds one. The test "holds no path of the computer that built it" in `tests/module.test.mjs` checks the
same of the engine that is tested, without knowing where it was built.

**Checked at this update.** Each source was fetched twice and built twice, in two folders with different
paths, on the same computer with Windows. For the public source, the three files of the two builds are the
same byte for byte. For the fork, the two builds were first made at different times: `csentryKMP.js` and
`csentryKMP.data` were the same, and `csentryKMP.wasm` was not. With `SOURCE_DATE_EPOCH=1798413083` given to
both builds, the three files are the same byte for byte. The engine in `public/wasm/` is that build: the
compiler wrote `Dec 27 2026` and `23:11:23` into it.

The libraries that CSPro publishes already built are used as they are. They hold names of files of the
computer that built them at CSPro (under `C:/code/cspro-libraries-third-party`), and so does the engine.

## The files

The engine in `public/wasm/`, built from `cspro-ds`:

| File | Bytes | SHA-256 |
|---|---|---|
| `csentryKMP.js` | 164,493 | `077601d2ab0ee7b3c41d42b1cf800b817b86fdeab95d15b8c2c9d70f645ea70b` |
| `csentryKMP.wasm` | 11,904,665 | `2ba5497a962acacb4b24641cd6bc57440b166b6022490d62c902621d102124e5` |
| `csentryKMP.data` | 6,498,158 | `82a71271d102b6b0665d84bb7a898cd787e46727e59945bb9b10db56b7b2f819` |

An engine built from `cspro`, the public source:

| File | Bytes | SHA-256 |
|---|---|---|
| `csentryKMP.js` | 135,424 | `052a1699ee29d4a8025eb56a80c74057693b7f29e80e479fc0835fe8e0818ffc` |
| `csentryKMP.wasm` | 10,697,099 | `153fdbbe494aa9ef16458bf641ad47e9e12d1fecda4b1b23b1f0088eb18ff5e8` |
| `csentryKMP.data` | 5,113,888 | `c650228029393637b4bc30426d1207a96437861b07dfbf963746603f6659bb21` |

`csentryKMP.wasm` and `csentryKMP.data` are kept with Git LFS, whose pointer files hold the same SHA-256:
`git lfs ls-files --long public/wasm` shows them.

## How to check it yourself

1. **The source.** Fetch it into a folder of its own, and look at what the script changed:

   ```sh
   node wasm-engine/scripts/fetch-engine.mjs --into ../engine-check                      # the public source
   node wasm-engine/scripts/fetch-engine.mjs --source cspro-ds --into ../engine-check    # or the fork
   git -C ../engine-check rev-parse HEAD      # the commit of engine-source.json
   git -C ../engine-check diff --name-only    # the files of the patches, and of the credentials
   git -C ../engine-check diff                # every changed line
   ```

2. **The build.** Build from that folder and compare the checksums with the tables above. For the fork,
   give the build the time of the engine in `public/wasm/`:

   ```sh
   node wasm-engine/scripts/build-engine.mjs --engine ../engine-check                                    # the public source
   SOURCE_DATE_EPOCH=1798413083 node wasm-engine/scripts/build-engine.mjs --engine ../engine-check       # the fork
   sha256sum wasm-engine/dist/csentryKMP.*
   ```

   On Windows, set the variable with `set SOURCE_DATE_EPOCH=1798413083` (or `$env:SOURCE_DATE_EPOCH = '1798413083'`
   in PowerShell) before the command, and use `certutil -hashfile <file> SHA256` where there is no
   `sha256sum`.

3. **The engine that the site ships.** `sha256sum public/wasm/csentryKMP.*`

4. **What the engine has.** `npm run check:engine` compares the functions and the actions of the built
   engine with the records in `wasm-engine/api/`, and `npm run test:engine` tests it.

## What was not checked

- **A build on Linux or macOS.** The two builds that were compared were made on the same computer, with
  Windows. Inside the engine, the name of a header file is written with the separator of the computer that
  compiles (`cspro/zSyncO\SyncExceptionRethrower.h` on Windows), so an engine built on another system is
  expected to differ in those bytes.
- **Other versions of the tools.** The builds used Emscripten 7.0.5, CMake 4.2.0 and Ninja 1.13.2. Another
  version of Emscripten gives another engine. The Node.js that Emscripten runs on makes no difference here:
  the engine was linked with Node.js 24.19 and with Node.js 26.13, and the files were the same.
- **The libraries.** They were not built again from their sources.
