# The engine's JavaScript API

This document lists every function that the CSPro engine offers to the page that runs it. The engine is the
Emscripten module in `public/wasm/` (`csentryKMP.js`, `csentryKMP.wasm`, `csentryKMP.data`), built from the
C++ sources in `wasm-engine/port/` and the CSPro engine source.

The functions are recorded in [`wasm-engine/api/engine-calls.json`](../wasm-engine/api/engine-calls.json),
which `npm run check:engine` compares with the built engine and with the tables below. The record holds 115
functions: 26 of the module, 83 of the class `CSProEngine` and 6 of the class `DeploymentPackageDownloader`.

The other direction, what the engine asks of the page, is in [ENGINE_HOST_API.md](ENGINE_HOST_API.md).

## Loading the engine

A page loads the engine with `public/wasm/csentryKMP-loader.js`:

```html
<script src="csentry-config.js"></script>
<script type="module" src="wasm/csentryKMP-loader.js"></script>
```

The loader creates the page host, loads the module, puts back the files that the browser keeps for the site,
tells the engine where its files are served, and creates one `CSProEngine`. When it is done it sets:

| Name | What it is |
|---|---|
| `window.CSEntry` | `{ Module, engine, host, storage }` |
| `window.CSProModule` | the same `Module` |
| `window.CSEntryReady` | a Promise of the `window.CSEntry` object |
| event `csentryKMPReady` on `window` | carries the same object as its `detail` |
| `window.csentryKMPError` and event `csentryKMPError` | the error, when the engine could not be loaded |

The loader refuses a browser without WebAssembly JavaScript Promise Integration (`WebAssembly.Suspending`):
the engine needs Chrome or Edge 137, Firefox 153, Safari 27, or a later version. In Node the engine needs
version 24 or later.

A page can also load the module itself:

```js
import createModule from './wasm/csentryKMP.js';

const Module = await createModule({ csproHost: host, locateFile: name => new URL(name, import.meta.url).href });
Module.setEnvironment(JSON.stringify({ fileServerBaseUrl: host.fileServerBaseUrl }));
const engine = new Module.CSProEngine();
```

Besides the functions below, the module has `FS` (the Emscripten file system: the engine's files are in
memory, and `csentry-storage.js` copies `/csentry` to and from the browser's storage), `HEAPU8`,
`UTF8ToString`, `stringToUTF8`, `lengthBytesUTF8`, and `engineCalls`, the list that the record is written
from: `[{ className, kind, names }]`.

## How a function is called

Each function is of one of three kinds. The kind decides when the function runs and what it returns.

| Kind | Returns | When it runs |
|---|---|---|
| immediate | the value | At once. It never waits for the page, so it can be called at any time, also while another call is waiting for a dialog. |
| exclusive | a Promise | In turn. These functions run application logic, and logic can stop to ask the user something, so one runs at a time and the next starts when the one before it has settled. |
| webview | a Promise | For the Action Invoker messages of a page. If it arrives while an exclusive call is in progress it runs at once, because that call is probably waiting for it (a dialog that logic shows calls the engine back). Otherwise it takes a turn like an exclusive call. The messages of one page run in the order in which they were sent. |

The engine has one thread. A call that has to wait for the page (a dialog, a GPS reading, a request to a
server) suspends its WebAssembly stack with JavaScript Promise Integration, and the page stays responsive
while it waits.

An error is reported as a `CSProEngineError`: an immediate function throws it, and a function that returns a
Promise rejects with it. Its `message` is the engine's message.

The result of an immediate function that returns an object is a plain JavaScript object. `null` means that
there is nothing to give, for example a page when no case is being entered.

## The module

### Environment and information

| Function | Kind | What it does |
|---|---|---|
| `setEnvironment(environmentJson)` | immediate | Tells the engine where things are, as one JSON object. `fileServerBaseUrl` is the address under which the page serves the engine's files. The folders have defaults and can be set too: `csentryDirectory`, `applicationDirectory`, `tempDirectory`, `assetsDirectory`, `downloadsDirectory`, `internalStorageDirectory`, `externalMemoryCardDirectory`. |
| `getEngineFeatures()` | immediate | Says what this build has, as booleans: `encryptedDataFiles`, `independentLevels`, `geolocation`, `geolocationWatch`, `serialPorts`, `secureStore`, `wifiDirect`, `multicastLock`. An engine built from the public CSPro source lacks what only the CSPro-DS fork has. |
| `getInformationForAbout(versionString)` | immediate | Gives the detailed version of the engine (`true`) or its release date (`false`), as text. |
| `getSystemSettingString(settingName, defaultValue)` | immediate | Gives a CSPro system setting as text, or the default. |
| `getSystemSettingBoolean(settingName, defaultValue)` | immediate | Gives a CSPro system setting as a boolean, or the default. |
| `getRuntimeString(messageNumber, text)` | immediate | Gives a text of the engine in the language that is in use, or the text given when the engine has none for the number. |
| `useHtmlDialogs()` | immediate | Says whether the engine shows its dialogs as HTML pages (the CSPro setting `UseHtmlDialogs`). |
| `parseDimensionText(dimensionText, isWidth)` | immediate | Converts a dimension such as `80%` to pixels of the largest size that the page allows a dialog. |
| `createRegularExpressionFromFileSpec(fileSpec)` | immediate | Converts a file specification with wildcards, such as `*.csdb`, to a regular expression. |
| `getTpkMetadataAsJson(tpkFilePath)` | immediate | Reads the metadata of an offline map file (TPK) as JSON text. |

### The engine's files, as a server would serve them

| Function | Kind | What it does |
|---|---|---|
| `getVirtualFile(url)` | immediate | Gives `{ content, contentType }` for a URL of the engine's file server, or for the part of it after `wlfs/`. `content` is a `Uint8Array`. Gives `null` when there is no such file. The service worker's requests are answered with this. |
| `getVirtualFileContent(url)` | immediate | Gives the content of such a file as text, and empty text when there is no such file. |

### PFF files

| Function | Kind | What it does |
|---|---|---|
| `getPffInfo(pffPath)` | immediate | Reads a PFF and gives what a page needs to list and run it: `description`, `isEntryApplication`, `canRun`, `showInApplicationListing` (0 always, 1 hidden, 2 never), `appFilename`, `inputFilename`, `writeFilename`, `onExitFilename`, `externalFilenames`, `userFilenames`. Gives `null` when the file cannot be read. |
| `createPffWithProperties(pffPath, propertiesJson)` | immediate | Writes a copy of a PFF that has the properties given, as `{ "property": "value" }`, in addition to its own, and gives the path of the copy. |
| `createPffFromDeepLink(pathAndQuery)` | immediate | Finds the PFF that a link names and gives the path of a PFF with the properties of the link. The link is what follows `/pff/` in the links of CSEntry for Android: a path under the CSEntry directory, or a file name, with properties as a query (`Menu.pff?Key=0101&Lock=Modify`). |
| `runNonEntryApplication(pffPath)` | exclusive | Runs a PFF that is not a data entry application to its end: the tools that the engine's `PffExecutor` runs (compare, concatenate, index, pack, paradata concatenate, reformat, sort, view). Then asks the host to run the PFF that it names as `OnExit`, if any. An error is shown to the user with the title "Error Running Tool". |

### The Action Invoker, for the pages that the host shows

A page of the engine (an HTML dialog, question text, a report) calls actions through the engine's own script
`action-invoker.js`. The host passes its messages on with these functions; a page of an application does not
call them itself.

| Function | Kind | What it does |
|---|---|---|
| `actionInvokerCreateWebView(accessTokenOverride)` | immediate | Registers a page and gives the ID of its web view. `accessTokenOverride` is `null`, or an access token that the engine accepts from this page. |
| `actionInvokerReleaseWebView(webViewId)` | immediate | Forgets the page. The actions that it has in progress are canceled. |
| `actionInvokerProcessMessage(webViewId, message, calledByOldCSProObject)` | immediate | Runs a message that the page sent without waiting (a synchronous call) and gives the response as JSON text. An action that would have to wait for the user refuses in such a call. |
| `actionInvokerProcessMessageAsync(webViewId, message, calledByOldCSProObject)` | webview | Runs a message that the page waits for. The host gives the response to the page's script. |
| `oldCSProJavaScriptInterfaceGetAccessToken()` | immediate | Gives the access token for the older `CSPro` JavaScript object of a page. |
| `runActions(actionsJson, abortOnException)` | exclusive | Runs a list of actions in the JSON form that CSCode uses, and gives their results as JSON text. |

### What the page reports to the engine

| Function | Kind | What it does |
|---|---|---|
| `cancelProgressDialog()` | immediate | Tells the engine that the user pressed Cancel on the progress dialog. The requests that the engine is making through the host's `http.request` are given up, and the function that made them gives its result for a canceled request. Does nothing when no request is being made. |
| `mapNotifyClosed(mapId)` | immediate | Tells the engine that the user closed a map: logic that waits on the map goes on. Does nothing for a map that is not shown. |
| `mapNotifyWebMessage(mapId, messageJson)` | immediate | Passes a message of a map page to the engine. `{ "action": "documentLoaded" }` makes the engine send the page what logic put on the map, with `map.postMessage` calls of the host; a message such as `mapClick` tells logic what the user did. A message for a map that is not shown, and text that is not a message, are passed over. |
| `geolocationWatchReading(watchId, answerJson)` | immediate | Gives the reading that the page took for a watch started by the action `Geolocation.watchPosition`: the host's answer to `gps.read`, as JSON. Only in an engine with the feature `geolocationWatch`. |

## CSProEngine

`new Module.CSProEngine()` creates the engine's interface. One application is open at a time.

### The application

| Function | Kind | What it does |
|---|---|---|
| `initApplication(pffPath)` | exclusive | Opens the data entry application of a PFF. Gives `true` when it is open. The engine tells the user why when it could not open it. |
| `endApplication()` | exclusive | Closes the application. |
| `isApplicationOpen()` | immediate | Says whether an application is open. |
| `getApplicationDescription()` | immediate | Gives the description of the application, with the PFF's text evaluated. |
| `isSystemControlled()` | immediate | Says whether the application is system controlled (the path through the case is the engine's). `false` when none is open. |
| `containsMultipleLanguages()` | immediate | Says whether the application has more than one language. |
| `changeLanguage()` | exclusive | Lets the user choose the language. |
| `getAskOpIDFlag()` | immediate | Says whether the application asks for an operator ID. |
| `getOpIDFromPff()` | immediate | Gives the operator ID that the PFF has, or empty text. |
| `setOperatorId(operatorId)` | immediate | Sets the operator ID. |
| `getAddLockFlag()` | immediate | Says whether the PFF locks adding cases. |
| `getModifyLockFlag()` | immediate | Says whether the PFF locks modifying cases. |
| `getDeleteLockFlag()` | immediate | Says whether the PFF locks deleting cases. |
| `getViewLockFlag()` | immediate | Says whether the PFF locks viewing cases. |
| `getCaseListingLockFlag()` | immediate | Says whether the PFF locks the case listing. |
| `doNotShowCaseListing()` | immediate | Says whether the case listing is to be left out. |
| `getShowCaseTreeFlag()` | immediate | Says whether the application shows the case tree. |
| `getAutoAdvanceOnSelectionFlag()` | immediate | Says whether choosing a response moves to the next field. |
| `getDisplayCodesAlongsideLabelsFlag()` | immediate | Says whether codes are shown beside the labels of responses. |
| `hasPersistentFields()` | immediate | Says whether the application has persistent fields. |
| `allowsPartialSave()` | immediate | Says whether a case can be saved before it is complete. |
| `showsRefusalsAutomatically()` | immediate | Says whether refused values are shown without being asked for. |
| `hasSync()` | immediate | Says whether the application has synchronization options. |
| `syncApp()` | exclusive | Synchronizes the application as its options say. Gives `true` when it succeeded. |
| `getStartKeyString()` | immediate | Gives the `Key` of the PFF as it is written, or empty text. |
| `getStartPffKey()` | immediate | Gives the `Key` of the PFF when it is long enough to be the key of a case, and empty text otherwise. |
| `queryPffStartMode()` | exclusive | Says what the PFF asks to do when the application starts: `{ action, modifyCasePosition, levelIndex, errorMessage }`, where `action` is `add`, `modify`, `modifyError`, `startLevelError` or `none`. |

### Cases

A case is named by its position in the data file, which `getSequentialCaseIds` gives. `modifyCase`,
`deleteCase` and `viewCase` tell the user "The case could not be found." for a position that no case has;
`insertCase` does not check the position, and starts a case all the same.

| Function | Kind | What it does |
|---|---|---|
| `getSequentialCaseIds()` | immediate | Lists the cases of the data file: `key`, `caseLabel`, `caseNote`, `isPartial`, `position`, `latitude`, `longitude`, `levelIndex`, `levelLabel` for each. `ids` and `label` are older names of the key and the label. |
| `getStartableLevelIndexes()` | immediate | Gives the levels at which a case can start. A dictionary without independent levels has only level 0. |
| `getLevelLabel(levelIndex)` | immediate | Gives the label of a level at which cases start: one of the numbers that `getStartableLevelIndexes` gives. Throws for any other number. |
| `start()` | exclusive | Starts a new case. Gives `true` when a case is being entered. |
| `startAtLevel(levelIndex)` | exclusive | Starts a new case at a level. Gives `false` for a level at which no case starts. An engine without the feature `independentLevels` accepts level 0 only. |
| `modifyCase(positionInRepository)` | exclusive | Opens a case to modify it. Gives `true` when the case is being entered, and `false` when no case has the position. |
| `insertCase(insertBeforePositionInRepository, levelIndex)` | exclusive | Starts a new case that is stored before the one at the position. Gives `true` when the case is being entered, and `false` for a level at which no case starts. |
| `deleteCase(positionInRepository)` | exclusive | Deletes a case. Gives `true` when it was deleted, and `false` when no case has the position. |
| `viewCase(positionInRepository)` | exclusive | Shows a case of the data file in the questionnaire viewer. |
| `viewCurrentCase()` | exclusive | Shows the case that is being entered in the questionnaire viewer. |
| `onStop()` | exclusive | Ends the entry of the case without a question. |
| `runUserTriggeredStop()` | exclusive | The user asks to stop: the application's `OnStop` function runs, or the engine asks the user what to do with the case. |
| `getStopCode()` | immediate | Gives the code that logic gave to `stop`, or -1 when no application is open. |
| `partialSave()` | exclusive | Saves the case as it is. Gives `true` when it was saved. |

### The page that is being entered

The engine shows one field at a time, or the fields of a block together. A movement gives the page that it
led to, or `null` when no case is being entered any more: the case has ended.

A page is `{ blockName, blockLabel, occurrenceLabel, blockQuestionTextUrl, blockHelpTextUrl, fields, stopCode,
isSystemControlled, currentFieldIndex }`. A field has `name`, `label`, `isReadOnly`, `isMirror`, `isNumeric`,
`symbol`, `indexes` (the occurrence numbers), `note`, `captureType`, `questionTextUrl`, `helpTextUrl`, the
value (`numericValue`, or `alphaValue`), the lengths (`integerPartLength` and `fractionalPartLength`, or
`alphaLength`), and what its capture type needs: `responses` (each with `code`, `label`, `imageUrl`,
`isDiscrete`, `textColor`), `selectedResponses`, `maxCheckboxSelections`, `sliderMinValue`, `sliderMaxValue`,
`sliderStep`, `dateFormat`, `isUpperCase`, `isMultiline`.

A page of this port has the fields that can be entered: the engine never stops on a protected field or on a
mirror field, so `isReadOnly` and `isMirror` are `false` for every field of a page. Their values are in the
case tree. `responses` and `selectedResponses` are there for the capture types that have responses to
choose from: radio buttons, check boxes, drop-down lists, combo boxes and toggle buttons.

| Function | Kind | What it does |
|---|---|---|
| `getCurrentPage()` | immediate | Gives the page that is being entered, or `null`. |
| `nextField()` | exclusive | Moves to the next field. The values of the page's fields are checked on the way. |
| `previousField()` | exclusive | Moves to the previous field. |
| `previousPersistentField()` | exclusive | Moves to the previous persistent field. |
| `goToField(fieldSymbol, index1, index2, index3)` | exclusive | Moves to a field, named by its symbol and occurrence, as a node of the case tree names it. Throws for a number that is not the symbol of a field of a form. |
| `goToNoteField(noteIndex)` | exclusive | Moves to the field of a note, named by the note's index in the list that `getAllNotes` gave last. Throws for an index that the list does not have, and for a note of the case, which has no field. |
| `endGroup()` | exclusive | Ends the group or roster of the current field. |
| `endLevel()` | exclusive | Ends the level. |
| `endLevelOcc()` | exclusive | Ends the occurrence of the level. |
| `advanceToEnd()` | exclusive | Moves to the end of the case. |
| `setFieldValueAndAdvance(value)` | exclusive | Stores text as the value of the current field and moves on, as Enter does in CSEntry for Windows. Text that a numeric field cannot hold (see below) is not stored, and the field stays the current one. |
| `processPossibleRequests()` | exclusive | Carries out what logic that a page ran has asked for, such as a movement asked for from question text. |
| `insertOcc()` | exclusive | Inserts an occurrence before the current one. Gives `true` when it was inserted. |
| `insertOccAfter()` | exclusive | Inserts an occurrence after the current one. Gives `true` when it was inserted. |
| `deleteOcc()` | exclusive | Deletes the current occurrence. Gives `true` when it was deleted. |

### The values of the fields

These functions set what the user entered without moving. The engine checks the values when it moves:
ranges, value sets and the logic of the application. A field is named by its name and has to be on the page
that is being entered. The functions throw a `CSProEngineError` that says why when they cannot do what was
asked; `setFieldValue` and `setFieldValueByName` give `false` instead.

The engine's own functions take it for granted that a value fits its field, so these functions check first:

- **Text for a numeric field** is one number as a person writes it: digits, a sign in front, a decimal
  point, an exponent. Spaces around it are left out, and empty text or text of spaces is a blank field.
  Text that is not one number, such as `12abc`, `1.5.2`, `3,5`, `0x10`, `nan` or `-`, is not stored.
- **A number has to fit the field.** A field of four digits takes 9999 and -999 (the sign takes the place
  of a digit) and refuses 10000. A number with more decimals than the field has is rounded.
- **A numeric field takes a number and a field of text takes text.** `setFieldNumericValue` also refuses
  `NaN` and the infinities.
- **Text for a text box of one line** has a space in the place of each line end. A text box of several
  lines keeps its lines.
- **A response is chosen by its place** in `responses`. A place that the field does not have is refused,
  and so is a response that is a range of values, which a number that is typed chooses. A field takes one
  response, and a check box field no more than `maxCheckboxSelections`. An empty list, or `null`, makes
  the field blank.

| Function | Kind | What it does |
|---|---|---|
| `setFieldValue(value)` | immediate | Sets the value of the current field from text. Empty text is a blank field. Gives `true` when it was set, and `false` when the field cannot hold the text. |
| `setFieldValueByName(fieldName, value)` | immediate | Sets the value of a field of the page from text. Gives `true` when it was set, and `false` when the field cannot hold the text or is not on the page. |
| `setFieldNumericValue(fieldName, value)` | immediate | Sets a number as the value of a numeric field. |
| `setFieldAlphaValue(fieldName, value)` | immediate | Sets text as the value of a field of text. |
| `setFieldBlank(fieldName)` | immediate | Makes the field blank. |
| `setFieldSelectedIndex(fieldName, index)` | immediate | Chooses a response by its place in `responses`. |
| `setFieldCheckedIndices(fieldName, indices)` | immediate | Chooses the responses of a check box field by their places in `responses`, given as a list. |
| `setFieldNote(fieldName, note)` | immediate | Sets the note of the field. Empty text takes the note away. |

### Question text, forms and the case tree

| Function | Kind | What it does |
|---|---|---|
| `getQuestionText()` | immediate | Gives `{ fieldName, questionTextUrl, questionTextHtml }` for the current field: its question text, or that of its block. Gives `null` when no field is being entered. |
| `showRefusals()` | exclusive | Makes the refused value a response that can be chosen, for the current field and the fields that are shown with it, when their value sets hide it. Gives `true` when a hidden refused value was found. |
| `getFormData()` | immediate | Describes the forms of the application: form files, forms, fields, rosters, texts, boxes and colors. Gives `null` when no application is open. |
| `getCapiDebugInfo()` | immediate | Gives facts about the question text of the application, for finding out why none is shown. |
| `getCaseTree()` | immediate | Gives the case that is being entered as a tree of nodes: `id`, `name`, `label`, `value`, `type`, `color`, `fieldSymbol`, `index`, `visible`, `children`. Gives `null` when no case is being entered. Every call builds the tree anew, with new values of `id`. |
| `updateCaseTree()` | immediate | Gives the changes to the tree since it was last asked for: `{ type, parentId, childIndex, node }`, where `type` is 1 for a node that changed, 2 for one that was added and 3 for one that was removed. A node that changed comes without its children and has the `id` that it has in the tree that the page holds; a node that was added comes with its children, and `parentId` and `childIndex` say where it belongs. Gives an empty list when nothing changed or no case is being entered. |

### Notes

A note is named by its `index` in the list that `getAllNotes` gave last. The list changes when a note is
added or deleted, so a page asks for it again before it names a note. Without a case that is being entered,
there are no notes: `getAllNotes` gives an empty list, and `editCaseNote` and `reviewNotes` do nothing.

| Function | Kind | What it does |
|---|---|---|
| `getAllNotes()` | immediate | Lists the notes of the case: `index`, `note`, `operatorId`, `isFieldNote`, `groupSymbolIndex`, `groupLabel`, `label`. |
| `editFieldNote(fieldName)` | exclusive | Shows the note of a field to the user, who can change it. |
| `editCaseNote()` | exclusive | Shows the note of the case to the user, who can change it. |
| `reviewNotes()` | exclusive | Shows all notes of the case. The user can go to the field of one. |
| `deleteNote(noteIndex)` | exclusive | Deletes a note. Throws for an index that the list of `getAllNotes` does not have. |

### The userbar, maps and paradata

| Function | Kind | What it does |
|---|---|---|
| `runUserbarFunction(userbarIndex)` | exclusive | Runs the function of a userbar button. The host event `userbar` gives the buttons. |
| `getMappingOptions()` | immediate | Gives the dictionary items that hold the position of a case: `{ latitudeItem, longitudeItem }`. |
| `getBaseMapSelection()` | immediate | Gives the base map that the PFF chooses. |
| `formatCoordinates(latitude, longitude)` | immediate | Gives coordinates as text, in the way that the application's mapping properties say. |
| `getParadataCachedEvents()` | immediate | Has the engine ask the host for the paradata events that were collected while the engine was not running. |

### Logic and actions, for the page of the application

The result is text: empty JSON (`{}`) for nothing, text and JSON as they are, a number or a boolean as JSON.
An error is given as `{ "error": "..." }` and not as a rejected Promise.

| Function | Kind | What it does |
|---|---|---|
| `invokeLogicFunction(functionName, argumentsJson)` | exclusive | Runs a user-defined function of the application's logic, with arguments by name. |
| `evalLogic(logic)` | exclusive | Runs logic given as text. |
| `processAction(actionName, argumentsJson)` | exclusive | Runs any action by its name, such as `Path.getDirectoryListing`. |

## DeploymentPackageDownloader

`new Module.DeploymentPackageDownloader()` lists and installs the applications that a CSWeb server offers, as
the "Add Application" screen of CSEntry for Android does. The results that are numbers are those of the
engine's `SyncClient::SyncResult`: 1 done, 0 error, -1 canceled.

A list is `{ result, packages }`. A package is `{ name, description, buildTime, installedVersionBuildTime,
serverUrl, deploymentType }`: the times are milliseconds since 1970 in UTC, and `installedVersionBuildTime`
is `null` for a package that is not installed.

The engine asks the host for what it needs: `http.request` for the requests, `ui.showLoginDialog` for the
name and the password of the user, `credentials.store` and `credentials.retrieve` to keep what the server
gave it, so that the user logs in once, and the services of the progress dialog. `Module.cancelProgressDialog()`
gives up the request that is being made, and the function that made it gives -1.

An application is installed in a folder of its own name in the applications folder of the engine, with a
`package.json` that says which version it is. The package that was downloaded is kept in the folder
`Packages` for the next update. When the server has nothing newer than what is installed, nothing is
downloaded.

Before `connectToServer`, `listPackages` gives `{ result: 0, packages: [] }` and `installPackage` gives 0,
after a message to the user. `listUpdatablePackages` and `updatePackage` need no connection: they connect to
the servers that the applications were installed from.

The user interface of this project does not use this class yet: applications are added from files of the
device. See [MISSING_FILES_ANALYSIS.md](MISSING_FILES_ANALYSIS.md).

| Function | Kind | What it does |
|---|---|---|
| `connectToServer(server, applicationName, credentials)` | exclusive | Connects to a server, given as a CSPro connection string: the address of the API of a CSWeb server. With the name of an application and credentials read from a barcode, the credentials are decoded and used. |
| `listPackages()` | exclusive | Lists the packages that the server offers. |
| `listUpdatablePackages()` | exclusive | Lists the installed packages that their servers have a newer version of. |
| `installPackage(packageName, forceFullInstall)` | exclusive | Downloads and installs a package of the server. |
| `updatePackage(packageName, serverUrl)` | exclusive | Updates an installed package from its server. |
| `disconnect()` | exclusive | Disconnects from the server. Does nothing when there is no connection. |

## Keeping this document right

`wasm-engine/scripts/write-engine-calls.mjs` writes the record from a built engine, and
`wasm-engine/scripts/check-api-docs.mjs` fails when a function of the record is missing from the tables above,
when a table names a function that the record does not have, or when a table gives a function the wrong kind.
Both run in `npm run check:engine`.
