# SQLite and dialogs

Two parts of the earlier port were replaced by the engine's own: the database, and the dialogs. This report
says what changed and how each works now.

## SQLite

### Before and now

The earlier port loaded SQLite a second time, in the page, as a separate WebAssembly module
(`public/sqlite3/` with `public/sqlite-settings-store.js`), and kept the application's settings in it.

The CSPro engine has SQLite compiled in, as it does on Windows and Android. It uses it for its data files
(`.csdb`), its settings, the state of synchronization and paradata. The page now leaves all of that to the
engine: the screens read CSPro's settings from the engine, and the engine keeps what logic saves. The page's
own copy of SQLite is no longer loaded. Its files are still in `public/` and can be removed.

| What | Where it is kept | Who writes it |
|---|---|---|
| Cases | the data file that the PFF names, usually a `.csdb` beside the application | the engine |
| Settings of the engine and of logic (`savesetting`, the `Settings` actions) | `/csentry/.settings/CommonStore.db` | the engine |
| Databases that a page or logic opens (the `Sqlite` actions) | the path that is given | the engine |
| Logins for servers, secrets | IndexedDB of the browser, encrypted | the host |

Everything under `/csentry` is copied to the browser's storage for the site: see
[OPFS_AND_UI_COMPLIANCE_VERIFICATION.md](OPFS_AND_UI_COMPLIANCE_VERIFICATION.md).

### How SQLite writes in a browser

The engine's file system is in memory, so SQLite writes to memory, and the whole file is copied to the
browser's storage when the page saves. A commit of SQLite is therefore fast, and it is not yet on disk: the
data is safe after the save that follows a case, not after each field.

The engine runs on one thread and the storage has one writer, so no two connections from different tabs
write the same database.

### Encrypted data files

CSPro can keep a data file encrypted (`.csdbe`). Whether the engine can do it depends on the source that it
was built from. `Module.getEngineFeatures().encryptedDataFiles` says which:

| Engine built from | SQLite | `.csdbe` |
|---|---|---|
| the CSPro-DS fork (the engine that this project ships) | SQLite3 Multiple Ciphers | Works. |
| the public CSPro source | plain SQLite | Cannot be opened. The engine says "SQLite encryption is not enabled in this CSPro build" and opens the application with an empty data source. |

With the shipped engine, an application whose PFF names a `.csdbe` file behaves as on the other platforms:

1. For a file that does not exist yet, the engine asks for a new password (the service `ui.getPassword`), and
   the host shows a box in which the password is typed twice.
2. The file that is written cannot be read without the password. The test looks for the text that was
   entered in the bytes of the file and does not find it.
3. For a file that exists, the engine asks for its password. After a wrong one it says "The password is
   invalid" and asks again. When the user cancels, the application does not open.
4. With the right password the application opens and has the cases.

The engine remembers the password of a file for as long as the page is open, as CSEntry does for its session.

One patch concerns SQLite (`wasm-engine/patches/sqlite-without-encryption.patch`). CSPro's code passed every
database through the function that sets a key, and that function failed in an engine without encryption even
when there was no key. With the patch, a database without a key opens as it is, so an engine built from the
public source can open its ordinary files.

A page can also give a database a key itself, with the actions `Sqlite.open` (with `encryptionKey`) and
`Sqlite.rekey`. In an engine without encryption, `rekey` fails with "encryption is not enabled".

### Tests

| Test | In |
|---|---|
| Cases are written, listed, modified and deleted in a `.csdb` | `wasm-engine/tests/entry.test.mjs` |
| An encrypted data file: a new password, a wrong one, the right one | `wasm-engine/tests/entry.test.mjs` |
| A setting is kept, of any type | `wasm-engine/tests/actions.test.mjs` |
| SQL runs on a database that a page opens; a database gets a key | `wasm-engine/tests/actions.test.mjs` |
| `savesetting` and `loadsetting` of logic | `wasm-engine/tests/logic.test.mjs` |
| The data is there after the page is loaded again | `tests/app/application.test.mjs` |

## Dialogs

### Before and now

The earlier port drew its own versions of CSPro's dialogs in Kotlin. CSPro already has these dialogs as HTML
pages, and CSEntry for Android shows those pages in a web view. CSEntry Web now does the same: it shows the
engine's own pages in a frame.

### Three kinds

| Kind | Drawn by | When |
|---|---|---|
| The engine's HTML dialogs | CSPro's pages from `/Assets/html/dialogs/`, in a frame | `errmsg`, `accept`, `prompt`, a list to select from, the note editor, the review of notes, the choice of a file. This is the default. |
| The host's dialogs | `public/wasm/csentry-host.js` | The same requests when the application turned HTML dialogs off (`Module.useHtmlDialogs()` is false), and what CSPro has no page for: the sign-in to a server, the password of an encrypted file, GPS, camera, barcode, sound, progress. |
| The browser's own `alert` and `confirm` | the browser | A message in a call that cannot wait: a synchronous call of the Action Invoker from a page. |

The screens of the application have dialogs too ("Delete this case?"). They call the host's dialog
(`DialogHelper.kt`), so they look like the others.

### How an HTML dialog runs

1. Logic calls `errmsg(...) select(...)`. The engine asks the page for `ui.showHtmlDialog` with the URL of
   the dialog and its input data, and waits.
2. The host puts a frame over the window and loads the URL. The service worker gets the file from the engine.
3. The dialog's script reads its input with the Action Invoker (`CS.UI.getInputData()`), and may call other
   actions while it is open. The engine answers these calls while its first call still waits.
4. The dialog closes itself with `CS.UI.closeDialog({ result })`. The host removes the frame and gives the
   result to the engine, which continues the logic.

The browser's Back button closes a dialog that is open, as the Back button of a phone does.

### What an application can change

- An application can bring its own dialogs: a folder of HTML files named in the PFF (`HtmlDialogs=`). The
  engine then serves its dialogs from that folder.
- Logic can show any page of its own as a dialog (`htmldialog`), with display options for its size.
- The colors of the host's dialogs come from the CSS variable `--cs-accent`.

### Tests

| Test | In |
|---|---|
| Each dialog that logic can ask for, with the engine's HTML dialogs and with the host's | `wasm-engine/tests/logic.test.mjs` |
| A dialog that calls the Action Invoker while the engine waits; access tokens; display options | `wasm-engine/tests/dialogs.test.mjs` |
| A message of a field keeps the field current | `wasm-engine/tests/logic.test.mjs` |
| The real dialogs in Chrome, and Back | `tests/app/application.test.mjs` |
