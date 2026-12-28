# Storage and screens

Two things decide whether a web version of CSEntry can be trusted with field work: that the data survives,
and that the screens behave as an interviewer expects. This report describes how CSEntry Web keeps the
engine's files in the browser, how its screens are built, and what the tests show.

## Where the data is

The CSPro engine reads and writes files, as it does on Android. In a browser its file system is in memory
(Emscripten's `MEMFS`). One folder of it is kept between visits:

| In the engine | Holds |
|---|---|
| `/csentry/applications/` | The applications that the user added, with their data files. |
| `/csentry/` (other files) | What the engine itself remembers: settings, the state of synchronization, the device ID when the browser keeps none. |
| `/Assets/` | The engine's own files, from `csentryKMP.data`. They are not kept, because they come with the engine. |
| everything else, such as `/tmp/` | Not kept. |

`public/wasm/csentry-storage.js` copies `/csentry` from and to the browser's storage for the site, the Origin
Private File System (OPFS), in the folder `csentry`:

1. **When the page loads**, every file of the storage is copied into the engine's file system, with its
   date. The engine starts after that.
2. **When the page calls `save()`**, the files that changed are written to the storage, and the files that
   were removed are removed there. A file counts as changed when its size or its date differs from the
   copy.
3. **The page saves** after each piece of work that writes: a case that is saved or deleted, a partial save,
   a synchronization, the end of an application, a tool that ran, an application that was added or removed.
   It also saves when the page is hidden, which is the last moment that a browser gives before it may close
   the page.

Between two saves the data is in memory only. A page that is killed while a case is open loses what was typed
since the last save, as CSEntry on Android does when it is killed.

### One tab writes

Two tabs of the same site would each have a copy in memory, and the one that saved last would undo what the
other saved. The storage therefore takes a lock (`navigator.locks`) for as long as the page lives. A second
tab does not get it: it works in memory only, and the list of applications shows a notice that says so.

### When the browser keeps nothing

A browser in private mode, or one without OPFS, gives no storage. The application then works until the page
is closed, and the same notice says that nothing is kept.

The settings screen has a button that asks the browser not to clear the site's data when the device runs
short of space (`navigator.storage.persist()`). Browsers decide this themselves, and some ask the user.

### Getting files in and out

| What | How |
|---|---|
| Add an application | "Add Application" takes files or a whole folder of the device, and copies them under `/csentry/applications/`. It asks before it replaces an application that is there. |
| Get a data file out | The settings screen lists the files of the page. Each can be downloaded. |
| Remove an application, or everything | The settings screen deletes a file or a folder, and can clear all that the page keeps. |
| Synchronize | The engine's own synchronization, with a server that the browser may ask: see [ENGINE_HOST_API.md](ENGINE_HOST_API.md). |

### Secrets

Logins for servers and the secrets of the `SecureStore` actions are not in OPFS. The host keeps them in
IndexedDB, encrypted with a key that the browser holds and that the page cannot read out.

## The screens

The screens are named as CSEntry for Android names its activities, and each is one Kotlin class in
`src/wasmJsMain/kotlin/gov/census/cspro/ui/`:

| Screen | Class | Shows |
|---|---|---|
| Applications | `ApplicationsListActivity` | The applications that were added. A PFF that says `ShowInApplicationListing=Never` is left out. |
| Cases | `CaseListActivity` | The cases of an application, with search and sort, and the menu to add, modify, insert, view and delete. |
| Entry | `EntryActivity` | The form of the current page, the question text, the case tree, the userbar and the menu of a case. |
| A tool | `NonEntryApplicationActivity` | A PFF that is not data entry, while it runs. |
| Settings | `SettingsActivity` | Settings, the files of the page, what the browser keeps, and the version. |

The comparison with each Android screen is in
[ANDROID_TO_KMP_PORTING_REPORT.md](ANDROID_TO_KMP_PORTING_REPORT.md).

### One page, and the Back button

The site is one page. `ActivityRouter` shows one screen at a time and keeps the way back, as Android's stack
of activities does.

The browser's Back button is the Back button of the screen:

- A dialog that is open is dismissed first.
- The entry form asks to stop the case, as its close button does. It does not leave an open case.
- The case list closes its application and returns to the list of applications.
- On the list of applications, Back leaves the page.

To make this possible, every screen but the first is shown on a second entry of the browser's history. Back
then leads to the first entry of this page, where the router decides what it means, and not away from the
site.

A page that is loaded again always starts with the list of applications. A case that was open is not open
any more; what was saved is there.

### The fields

`FieldInputs.kt` has an input for each capture type of CSPro: text box (text and numbers), radio buttons,
check boxes, drop down, combo box, toggle button, slider, date, and barcode (a text box with a button that
scans). A photo, signature or audio field shows that logic captures it. A field that cannot be changed is
shown and not edited. A page shows all fields of its block together when the application asks for that, with
one current field.

The values go to the engine when the user moves on, and the engine's logic decides what happens: see
[WASM_KMP_ENGINE_INTERFACE_VERIFICATION.md](WASM_KMP_ENGINE_INTERFACE_VERIFICATION.md).

### The case tree

The case tree (`NavigationFragment.kt`) shows the case as its levels, groups, occurrences and fields, each
field with its value. A click on a field asks the engine to go there. The group that holds the current field
is open; the user opens and closes the others. The search box keeps the rows whose text or value has the
text that was typed, with the groups above them.

The tree has the two options of CSEntry for Android. They are in the menu of the tree's header; Android
shows them after a long press on a row.

| Option | What it does | At the start |
|---|---|---|
| Show Names / Show Labels | The items are shown by their names, or by their labels. | Labels |
| Show Skipped Fields / Hide Skipped Fields | A field that the application's logic skipped is shown, or left out. Only a system controlled application offers this. An operator controlled application always shows these fields, as on Android. | Left out |

The browser keeps both choices for the site (`localStorage`), so they hold for the next case and after the
page is loaded again.

The header of the tree stays in place and the tree scrolls under it, so that the current field is in view.

### Dialogs

There are three kinds, and they look alike:

| Kind | Drawn by | Examples |
|---|---|---|
| The engine's HTML dialogs | CSPro's own pages, in a frame | `errmsg`, `accept`, `prompt`, a list to select from, the note editor, the review of notes, the choice of a file |
| The host's dialogs | `public/wasm/csentry-host.js` | The same requests for an application that turned HTML dialogs off; the sign-in to a server; GPS, camera, barcode, sound; the choice of files of the device |
| The screens' dialogs | the host's dialog, called from Kotlin (`DialogHelper.kt`) | "Delete this case?", errors of the application |

### Colors and sizes

The colors come from CSS variables in `public/styles.css`. The accent is CSPro's green (`#488840`). The
host's dialogs use `--cs-accent` and five variables derived from it, so a deployment changes the color in one
place.

The layout has one breakpoint, at 768 pixels. Below it the case tree lies over the form when it is opened;
above it the tree sits beside the form.

## What the tests show

The application tests (`tests/app/application.test.mjs`) run the site in Chrome with the real engine. Ten
tests, all passing:

| Test | Shows |
|---|---|
| A household of the example is entered, saved, and still there when the page is opened again | The data survives a reload: OPFS is read back. |
| The Back button closes dialogs and screens, and does not leave an open case | The rules of Back above. |
| Cases are inserted, sorted, modified through the case tree, viewed and deleted | The case list and the case tree. |
| An application is added from files of the device, and asks before its files are replaced | Import into the storage. |
| A tool that is not data entry runs to its end, shows its results, and runs the PFF that it names | Tools, their listing in a viewer, and that the output file survives a reload. |
| Every kind of field takes its value as CSEntry does, and gives it back when the case is modified | The inputs. |
| The case tree shows labels or names, leaves out the fields that were skipped until they are asked for, and scrolls under its header | The two options of the case tree, that the browser keeps them, and the layout of the tree. |
| Notes, occurrences, the controls of the form and partial save work from the menu of a case | The menu of a case. |
| A sign-in with a service comes back to the page with the code that the service gave | The sign-in window (`oauth2-callback.html`). |
| The settings show the files of the page, delete them, and clear everything | The files of the page. |

Not covered by a test: a second tab (the lock), a browser without OPFS, and the answer of a browser to the
request to keep the data. These paths were read, not run.
