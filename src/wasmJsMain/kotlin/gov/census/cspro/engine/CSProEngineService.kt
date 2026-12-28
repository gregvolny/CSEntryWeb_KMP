package gov.census.cspro.engine

import gov.census.cspro.data.CDEField
import gov.census.cspro.data.CaptureType
import gov.census.cspro.data.CaseSummary
import gov.census.cspro.data.CaseTreeNode
import gov.census.cspro.data.CaseTreeUpdate
import gov.census.cspro.data.EntryPage
import gov.census.cspro.data.FieldNote
import gov.census.cspro.data.PffStartModeParameter
import gov.census.cspro.data.ValueSetEntry
import gov.census.cspro.data.formatFieldNumber
import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.platform.EngineException
import gov.census.cspro.platform.EngineTarget
import gov.census.cspro.platform.asArrayOrEmpty
import gov.census.cspro.platform.asBoolean
import gov.census.cspro.platform.asInt
import gov.census.cspro.platform.asObjectOrNull
import gov.census.cspro.platform.asStringOrNull
import gov.census.cspro.platform.boolean
import gov.census.cspro.platform.double
import gov.census.cspro.platform.doubleOrNull
import gov.census.cspro.platform.int
import gov.census.cspro.platform.objects
import gov.census.cspro.platform.string
import gov.census.cspro.platform.stringOrNull
import gov.census.cspro.storage.EngineFiles
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * What the screens hear from the engine while an application is open.
 */
interface EngineEventListener {
    /**
     * The engine changed what the entry form shows: logic that a page of the form ran (question text),
     * or a note. With [processRequests] the engine has a movement waiting that it carries out when it is
     * asked to ([CSProEngineService.processPossibleRequests]).
     */
    fun onRefreshPage(processRequests: Boolean) {}

    /** The buttons that the application shows changed ([CSProEngineService.getUserbar]). */
    fun onUserbarChanged() {}
}

/** A button that logic added with the userbar function. */
data class UserbarItem(val index: Int, val id: Int, val text: String, val hasFunction: Boolean)

data class Userbar(val shown: Boolean, val items: List<UserbarItem>) {
    companion object {
        val NONE = Userbar(shown = false, items = emptyList())
    }
}

/**
 * The CSPro engine, for the screens of the application.
 *
 * The engine is the C++ CSPro runtime compiled to WebAssembly (public/wasm/csentryKMP.js); it is loaded by
 * public/wasm/csentryKMP-loader.js and reached through [CSEntryRuntime]. This class is the counterpart of
 * the Android CSEntry's EngineInterface: one function for each thing that a screen asks of the engine, with
 * the names of wasm-engine/api/engine-calls.json.
 *
 * A function that is declared with suspend may wait for the user (the engine shows its own dialogs through
 * the page host), for a position or for a server; the others answer at once. A function throws
 * [EngineException] when the engine reports an error, for example "No application is open."; the functions
 * that only ask whether something is so answer false in that case.
 *
 * What the engine writes (cases, notes, settings) is in memory until it is copied to the browser's storage.
 * The functions that end a piece of work do that copy: [stopCase], [partialSave], [deleteCase], [syncApp],
 * [endApplication] and [runNonEntryApplication].
 */
class CSProEngineService private constructor() {

    private var initialized = false
    private val listeners = mutableListOf<EngineEventListener>()

    /** The PFF of the application that is open. */
    var applicationPath: String? = null
        private set

    /** Why [initialize] failed. */
    var lastError: String? = null
        private set

    /**
     * Called before a page of the entry form (question text) has the engine run something. The entry
     * screen sets it to hand what is typed in the fields to the engine; it must not wait.
     */
    var beforePageMessage: (() -> Unit)? = null

    private var pendingPff: String? = null

    companion object {
        private var instance: CSProEngineService? = null

        fun getInstance(): CSProEngineService = instance ?: CSProEngineService().also { instance = it }

        /** True once the engine is loaded. */
        fun isAvailable(): Boolean = CSEntryRuntime.isReady

        /** The version of the engine, for example "8.1.6 (32-bit)"; empty until the engine is loaded. */
        fun getVersionDetailedString(): String = aboutInformation(versionString = true)

        /** When the engine was built. */
        fun getReleaseDateString(): String = aboutInformation(versionString = false)

        private fun aboutInformation(versionString: Boolean): String =
            runCatching { CSEntryRuntime.callNow(EngineTarget.Module, "getInformationForAbout", versionString).asStringOrNull() }
                .getOrNull() ?: ""

        /** A setting of the engine (CSPro's system settings), or the default. */
        fun getSystemSettingString(settingName: String, defaultValue: String): String =
            runCatching { CSEntryRuntime.callNow(EngineTarget.Module, "getSystemSettingString", settingName, defaultValue).asStringOrNull() }
                .getOrNull() ?: defaultValue

        fun getSystemSettingBoolean(settingName: String, defaultValue: Boolean): Boolean =
            runCatching { CSEntryRuntime.callNow(EngineTarget.Module, "getSystemSettingBoolean", settingName, defaultValue).asBoolean(defaultValue) }
                .getOrDefault(defaultValue)

        /** The text of a runtime message in the language of the application, or [text] when there is none. */
        fun getRuntimeString(messageNumber: Int, text: String): String =
            runCatching { CSEntryRuntime.callNow(EngineTarget.Module, "getRuntimeString", messageNumber, text).asStringOrNull() }
                .getOrNull() ?: text

        /**
         * A regular expression for a file specification with wildcards ("*.pen"). This one is computed by
         * the page, so it can be used before the engine is loaded; the engine has its own
         * (createRegularExpressionFromFileSpec in engine-calls.json), which also knows CSPro's lists of
         * specifications.
         */
        fun createRegularExpressionFromFileSpec(fileSpec: String): String =
            fileSpec
                .replace(".", "\\.")
                .replace("*", ".*")
                .replace("?", ".") + "$"
    }

    // ------------------------------------------------------------------------------------------------
    // starting
    // ------------------------------------------------------------------------------------------------

    /**
     * Waits for the engine to be loaded and connects this service to the page host. Answers false, with the
     * reason in [lastError], when the engine cannot be used in this browser.
     */
    suspend fun initialize(): Boolean {
        if (initialized) return true

        return try {
            CSEntryRuntime.awaitReady()
            connectHost()
            initialized = true
            true
        } catch (e: EngineException) {
            lastError = e.message
            false
        }
    }

    fun isInitialized(): Boolean = initialized

    private fun connectHost() {
        CSEntryRuntime.onHostEvent("refresh") { detail ->
            val processRequests = detail.asObjectOrNull()?.boolean("processRequests") ?: false
            listeners.toList().forEach { it.onRefreshPage(processRequests) }
        }

        CSEntryRuntime.onHostEvent("userbar") {
            listeners.toList().forEach { it.onUserbarChanged() }
        }

        CSEntryRuntime.setBeforePageMessage { beforePageMessage?.invoke() }

        // execpff: the application that logic asks for runs when the one that is running has ended
        CSEntryRuntime.setExecPffHandler { path ->
            pendingPff = path
            true
        }
    }

    fun addListener(listener: EngineEventListener) {
        if (listener !in listeners) listeners.add(listener)
    }

    fun removeListener(listener: EngineEventListener) {
        listeners.remove(listener)
    }

    private suspend fun engine(method: String, vararg arguments: Any?): JsonElement =
        CSEntryRuntime.call(EngineTarget.Engine, method, *arguments)

    private fun engineNow(method: String, vararg arguments: Any?): JsonElement =
        CSEntryRuntime.callNow(EngineTarget.Engine, method, *arguments)

    // a question about the application that is open; false when none is
    private fun flag(method: String): Boolean = runCatching { engineNow(method).asBoolean() }.getOrDefault(false)

    // ------------------------------------------------------------------------------------------------
    // applications
    // ------------------------------------------------------------------------------------------------

    /**
     * Opens a data entry application. Answers false when it cannot be opened; the engine has then told the
     * user why (an application that was compiled by another version of CSPro, a missing dictionary).
     */
    suspend fun openApplication(pffPath: String): Boolean {
        val opened = engine("initApplication", pffPath).asBoolean()
        applicationPath = if (opened) pffPath else null
        return opened
    }

    /** Closes the application and keeps what it wrote. */
    suspend fun endApplication() {
        try {
            if (isApplicationOpen()) engine("endApplication")
        } finally {
            applicationPath = null
            saveFiles()
        }
    }

    /**
     * Runs an application that has no form (batch edit, export, and the other tools that the engine
     * includes) and keeps what it wrote. Answers whether it ran.
     */
    suspend fun runNonEntryApplication(pffPath: String): Boolean {
        try {
            return CSEntryRuntime.call(EngineTarget.Module, "runNonEntryApplication", pffPath).asBoolean(true)
        } finally {
            saveFiles()
        }
    }

    /** The PFF that logic asked to run next (execpff), once. */
    fun takePendingPff(): String? = pendingPff.also { pendingPff = null }

    fun isApplicationOpen(): Boolean = flag("isApplicationOpen")

    fun getApplicationDescription(): String =
        runCatching { engineNow("getApplicationDescription").asStringOrNull() }.getOrNull() ?: ""

    /** True when the engine shows its dialogs as HTML pages; it then also asks for the operator ID itself. */
    fun useHtmlDialogs(): Boolean =
        runCatching { CSEntryRuntime.callNow(EngineTarget.Module, "useHtmlDialogs").asBoolean(true) }.getOrDefault(true)

    fun isSystemControlled(): Boolean = flag("isSystemControlled")
    fun containsMultipleLanguages(): Boolean = flag("containsMultipleLanguages")
    fun getAskOpIDFlag(): Boolean = flag("getAskOpIDFlag")
    fun getAddLockFlag(): Boolean = flag("getAddLockFlag")
    fun getModifyLockFlag(): Boolean = flag("getModifyLockFlag")
    fun getDeleteLockFlag(): Boolean = flag("getDeleteLockFlag")
    fun getViewLockFlag(): Boolean = flag("getViewLockFlag")
    fun getCaseListingLockFlag(): Boolean = flag("getCaseListingLockFlag")
    fun doNotShowCaseListing(): Boolean = flag("doNotShowCaseListing")
    fun getShowCaseTreeFlag(): Boolean = flag("getShowCaseTreeFlag")
    fun getAutoAdvanceOnSelectionFlag(): Boolean = flag("getAutoAdvanceOnSelectionFlag")
    fun getDisplayCodesAlongsideLabelsFlag(): Boolean = flag("getDisplayCodesAlongsideLabelsFlag")
    fun allowsPartialSave(): Boolean = flag("allowsPartialSave")
    fun showsRefusalsAutomatically(): Boolean = flag("showsRefusalsAutomatically")
    fun hasPersistentFields(): Boolean = flag("hasPersistentFields")
    fun hasSync(): Boolean = flag("hasSync")

    /** The operator ID that the PFF gives; empty when it gives none. */
    fun getOpIDFromPff(): String = runCatching { engineNow("getOpIDFromPff").asStringOrNull() }.getOrNull() ?: ""

    fun setOperatorId(operatorId: String) {
        engineNow("setOperatorId", operatorId)
    }

    /** The key of the case that the PFF says to start with; empty when it names none. */
    fun getStartCaseKey(): String {
        val startKey = runCatching { engineNow("getStartKeyString").asStringOrNull() }.getOrNull() ?: ""
        return startKey.ifEmpty { runCatching { engineNow("getStartPffKey").asStringOrNull() }.getOrNull() ?: "" }
    }

    /** What the PFF says to do when the application starts. */
    suspend fun queryPffStartMode(): PffStartModeParameter {
        val mode = engine("queryPffStartMode").asObjectOrNull()
            ?: return PffStartModeParameter(PffStartModeParameter.NO_ACTION)

        return PffStartModeParameter(
            action = when (mode.string("action")) {
                "add" -> PffStartModeParameter.ADD_NEW_CASE
                "modify" -> PffStartModeParameter.MODIFY_CASE
                "modifyError" -> PffStartModeParameter.MODIFY_ERROR
                "startLevelError" -> PffStartModeParameter.START_LEVEL_ERROR
                else -> PffStartModeParameter.NO_ACTION
            },
            modifyCasePosition = mode.double("modifyCasePosition"),
            levelIndex = mode.int("levelIndex"),
            errorMessage = mode.string("errorMessage"),
        )
    }

    /** Synchronizes the application as its logic or its synchronization settings say. Keeps what arrived. */
    suspend fun syncApp(): Boolean {
        try {
            return engine("syncApp").asBoolean()
        } finally {
            saveFiles()
        }
    }

    /** Lets the user choose the language of the application. */
    suspend fun changeLanguage() {
        engine("changeLanguage")
    }

    // ------------------------------------------------------------------------------------------------
    // cases
    // ------------------------------------------------------------------------------------------------

    /** The cases of the data file, in the order of the file. */
    fun getSequentialCaseIds(): List<CaseSummary> =
        engineNow("getSequentialCaseIds").asArrayOrEmpty().mapNotNull { entry ->
            val case = entry as? JsonObject ?: return@mapNotNull null
            val key = case.string("key")
            val note = case.string("caseNote")

            CaseSummary(
                label = case.string("caseLabel").ifEmpty { key },
                questionnaireId = key,
                caseIds = listOf(key),
                partialSave = case.boolean("isPartial"),
                hasNotes = note.isNotBlank(),
                positionInRepository = case.double("position", -1.0),
                caseNote = note,
                latitude = case.doubleOrNull("latitude"),
                longitude = case.doubleOrNull("longitude"),
                levelIndex = case.int("levelIndex"),
                levelLabel = case.string("levelLabel"),
            )
        }

    /** The levels at which a case can start; an ordinary dictionary has only the first, 0. */
    fun getStartableLevelIndexes(): List<Int> =
        runCatching { engineNow("getStartableLevelIndexes").asArrayOrEmpty().map { it.asInt() } }.getOrDefault(listOf(0))

    fun getLevelLabel(levelIndex: Int): String =
        runCatching { engineNow("getLevelLabel", levelIndex).asStringOrNull() }.getOrNull() ?: ""

    /** Starts a new case. */
    suspend fun start(levelIndex: Int = 0): Boolean =
        (if (levelIndex == 0) engine("start") else engine("startAtLevel", levelIndex)).asBoolean()

    suspend fun modifyCase(positionInRepository: Double): Boolean = engine("modifyCase", positionInRepository).asBoolean()

    /** Starts a new case that is stored before the case at the position. */
    suspend fun insertCase(insertBeforePositionInRepository: Double, levelIndex: Int = 0): Boolean =
        engine("insertCase", insertBeforePositionInRepository, levelIndex).asBoolean()

    suspend fun deleteCase(positionInRepository: Double): Boolean {
        try {
            return engine("deleteCase", positionInRepository).asBoolean()
        } finally {
            saveFiles()
        }
    }

    /** Shows a case as a questionnaire that cannot be changed. */
    suspend fun viewCase(positionInRepository: Double) {
        engine("viewCase", positionInRepository)
    }

    /** Shows the case that is being entered as a questionnaire. */
    suspend fun viewCurrentCase() {
        engine("viewCurrentCase")
    }

    /**
     * Ends the case that is being entered: the engine writes it if it is complete, and the data file is
     * kept. The entry screen calls this when a movement led to no page.
     */
    suspend fun stopCase() {
        try {
            engine("onStop")
        } finally {
            saveFiles()
        }
    }

    /**
     * The user asks to stop entering the case. The engine runs the application's OnStop function, or asks
     * what to do with a case that was changed (save it partially, discard the changes, go on). When there
     * is no page afterwards the case has ended ([stopCase]); otherwise entry goes on.
     */
    suspend fun runUserTriggeredStop(): EntryPage? {
        engine("runUserTriggeredStop")
        return getCurrentPage()
    }

    /** What stop() in logic was given: 1 asks for the application to be closed. -1 when none is open. */
    fun getStopCode(): Int = runCatching { engineNow("getStopCode").asInt(-1) }.getOrDefault(-1)

    /** Saves the case as it is, unfinished. */
    suspend fun partialSave(): Boolean {
        try {
            return engine("partialSave").asBoolean()
        } finally {
            saveFiles()
        }
    }

    // ------------------------------------------------------------------------------------------------
    // the page that is being entered
    // ------------------------------------------------------------------------------------------------

    /** The fields that are shown together, with the one that the engine is on; null when no case is being entered. */
    fun getCurrentPage(): EntryPage? = parsePage(engineNow("getCurrentPage"))

    /** Lets the engine carry out what logic asked for while a page of the form ran it (a movement, a stop). */
    suspend fun processPossibleRequests(): EntryPage? {
        engine("processPossibleRequests")
        return getCurrentPage()
    }

    // Each movement gives the page that it led to, or null when the case has ended.

    suspend fun nextField(): EntryPage? = parsePage(engine("nextField"))
    suspend fun previousField(): EntryPage? = parsePage(engine("previousField"))
    suspend fun previousPersistentField(): EntryPage? = parsePage(engine("previousPersistentField"))
    suspend fun endGroup(): EntryPage? = parsePage(engine("endGroup"))
    suspend fun endLevel(): EntryPage? = parsePage(engine("endLevel"))
    suspend fun endLevelOcc(): EntryPage? = parsePage(engine("endLevelOcc"))
    suspend fun advanceToEnd(): EntryPage? = parsePage(engine("advanceToEnd"))

    suspend fun goToField(fieldSymbol: Int, index1: Int, index2: Int, index3: Int): EntryPage? =
        parsePage(engine("goToField", fieldSymbol, index1, index2, index3))

    suspend fun goToNoteField(noteIndex: Int): EntryPage? = parsePage(engine("goToNoteField", noteIndex))

    /**
     * Stores the text as the value of the field that the engine is on and moves to the next field, as
     * Enter does in the Windows CSEntry. On a block of fields that are shown together this moves one field
     * at a time; [nextField] leaves the block.
     */
    suspend fun setFieldValueAndAdvance(value: String): EntryPage? = parsePage(engine("setFieldValueAndAdvance", value))

    suspend fun insertOcc(): Boolean = engine("insertOcc").asBoolean()
    suspend fun insertOccAfter(): Boolean = engine("insertOccAfter").asBoolean()
    suspend fun deleteOcc(): Boolean = engine("deleteOcc").asBoolean()

    /** Shows the values that were refused; false when there are none to show. */
    suspend fun showRefusals(): Boolean = engine("showRefusals").asBoolean()

    // The values of the fields on the page. They are stored at once; the engine checks them when it moves.

    /** The value as text, as it is typed: nothing is a blank field. False when the text cannot be stored. */
    fun setFieldValueByName(fieldName: String, value: String): Boolean =
        runCatching { engineNow("setFieldValueByName", fieldName, value).asBoolean() }.getOrDefault(false)

    /** Chooses one of the responses of the field, by its place in the list. */
    fun setFieldSelectedIndex(fieldName: String, index: Int): Boolean =
        runCatching { engineNow("setFieldSelectedIndex", fieldName, index) }.isSuccess

    /** Chooses the responses of a check box field, by their places in the list. */
    fun setFieldCheckedIndices(fieldName: String, indices: List<Int>): Boolean =
        runCatching { engineNow("setFieldCheckedIndices", fieldName, indices) }.isSuccess

    fun setFieldBlank(fieldName: String): Boolean = runCatching { engineNow("setFieldBlank", fieldName) }.isSuccess

    // ------------------------------------------------------------------------------------------------
    // notes
    // ------------------------------------------------------------------------------------------------

    /** Shows the note of a field of the page to the user, who can change it. */
    suspend fun editFieldNote(fieldName: String) {
        engine("editFieldNote", fieldName)
    }

    suspend fun editCaseNote() {
        engine("editCaseNote")
    }

    /** Shows the notes of the case; the user can go to the field of one, which gives another page. */
    suspend fun reviewNotes(): EntryPage? {
        engine("reviewNotes")
        return getCurrentPage()
    }

    fun getAllNotes(): List<FieldNote> =
        engineNow("getAllNotes").asArrayOrEmpty().mapNotNull { entry ->
            val note = entry as? JsonObject ?: return@mapNotNull null
            FieldNote(
                index = note.int("index").toLong(),
                note = note.string("note"),
                operatorId = note.string("operatorId"),
                isFieldNote = note.boolean("isFieldNote"),
                groupSymbolIndex = note.int("groupSymbolIndex"),
                groupLabel = note.string("groupLabel"),
                label = note.string("label"),
            )
        }

    suspend fun deleteNote(noteIndex: Int) {
        engine("deleteNote", noteIndex)
    }

    // ------------------------------------------------------------------------------------------------
    // the case tree and the userbar
    // ------------------------------------------------------------------------------------------------

    /** The case that is being entered as a tree of levels, groups, occurrences and fields. */
    fun getCaseTree(): CaseTreeNode? = runCatching { engineNow("getCaseTree") }.getOrNull().asObjectOrNull()?.let(::parseCaseTreeNode)

    /** What changed in the tree since it was last asked for. */
    fun updateCaseTree(): List<CaseTreeUpdate> =
        runCatching { engineNow("updateCaseTree") }.getOrNull().asArrayOrEmpty().mapNotNull { entry ->
            val update = entry as? JsonObject ?: return@mapNotNull null
            CaseTreeUpdate(
                type = update.int("type"),
                node = update["node"].asObjectOrNull()?.let(::parseCaseTreeNode),
                parentNodeId = update.int("parentId"),
                childIndex = update.int("childIndex"),
            )
        }

    /** The buttons that logic added (the userbar function). */
    fun getUserbar(): Userbar {
        val userbar = CSEntryRuntime.userbar ?: return Userbar.NONE

        return Userbar(
            shown = userbar.boolean("shown"),
            items = userbar.objects("items").map { item ->
                UserbarItem(
                    index = item.int("index"),
                    id = item.int("id"),
                    text = item.string("text"),
                    hasFunction = item.boolean("hasFunction"),
                )
            },
        )
    }

    /** Runs what a button of the userbar does. It may move to another field. */
    suspend fun runUserbarFunction(index: Int): EntryPage? {
        engine("runUserbarFunction", index)
        return getCurrentPage()
    }

    // ------------------------------------------------------------------------------------------------
    // logic and the Action Invoker
    // ------------------------------------------------------------------------------------------------

    /** Runs CSPro logic in the application that is open and gives its result as the engine writes it. */
    suspend fun evalLogic(logic: String): String = engine("evalLogic", logic).toResultText()

    /** Calls a user-defined function of the application. [argumentsJson] is a JSON object of its arguments. */
    suspend fun invokeLogicFunction(functionName: String, argumentsJson: String = "{}"): String =
        engine("invokeLogicFunction", functionName, argumentsJson).toResultText()

    /** Runs an action of the Action Invoker, for example "UI.alert". [argumentsJson] is a JSON object. */
    suspend fun processAction(actionName: String, argumentsJson: String = "{}"): String =
        engine("processAction", actionName, argumentsJson).toResultText()

    private fun JsonElement.toResultText(): String = asStringOrNull() ?: toString()

    // ------------------------------------------------------------------------------------------------
    // files
    // ------------------------------------------------------------------------------------------------

    /** Copies what the engine wrote to the browser's storage. A failure is reported in the console. */
    suspend fun saveFiles() {
        runCatching { EngineFiles.save() }.onFailure { println("[CSProEngineService] The data could not be kept: ${it.message}") }
    }

    // ------------------------------------------------------------------------------------------------
    // what the engine gives, as the models of the screens
    // ------------------------------------------------------------------------------------------------

    private fun parsePage(element: JsonElement?): EntryPage? {
        val page = element.asObjectOrNull() ?: return null

        return EntryPage(
            blockName = page.string("blockName"),
            blockLabel = page.string("blockLabel"),
            occurrenceLabel = page.string("occurrenceLabel"),
            questionTextUrl = page.stringOrNull("blockQuestionTextUrl"),
            helpTextUrl = page.stringOrNull("blockHelpTextUrl"),
            currentFieldIndex = page.int("currentFieldIndex"),
            fields = page.objects("fields").map(::parseField),
        )
    }

    private fun parseField(field: JsonObject): CDEField {
        val isNumeric = field.boolean("isNumeric")
        val numericValue = field.doubleOrNull("numericValue")
        val alphaValue = field.stringOrNull("alphaValue")
        val captureTypeInt = field.int("captureType")
        val selectedResponses = field["selectedResponses"].asArrayOrEmpty().map { it.asInt() }
        val indexes = field["indexes"].asArrayOrEmpty().map { it.asInt() }

        val value = if (isNumeric) formatFieldNumber(numericValue, field.int("fractionalPartLength")) else alphaValue?.trimEnd() ?: ""

        val responses = field.objects("responses").map { response ->
            ValueSetEntry(
                code = response.string("code"),
                label = response.string("label"),
                // an address that the page can load the image from; the engine serves its files
                imagePath = response.stringOrNull("imageUrl"),
                textColor = response.int("textColor", 0xFF000000.toInt()),
                // a response that stands for a range of values cannot be chosen, only typed
                isSelectable = response.boolean("isDiscrete", true),
            )
        }

        return CDEField(
            name = field.string("name"),
            label = field.string("label"),
            value = value,
            dataType = if (isNumeric) "numeric" else "alpha",
            captureType = CaptureType.fromInt(captureTypeInt),
            captureTypeInt = captureTypeInt,
            valueSet = responses,
            displayValue = value,
            integerPartLength = field.int("integerPartLength"),
            fractionalPartLength = field.int("fractionalPartLength"),
            alphaLength = field.int("alphaLength"),
            length = if (isNumeric) field.int("integerPartLength") + field.int("fractionalPartLength") else field.int("alphaLength"),
            decimalPlaces = field.int("fractionalPartLength"),
            isNumeric = isNumeric,
            isAlpha = !isNumeric,
            isProtected = field.boolean("isReadOnly"),
            isReadOnly = field.boolean("isReadOnly"),
            isUpperCase = field.boolean("isUpperCase"),
            isMultiline = field.boolean("isMultiline"),
            isMirror = field.boolean("isMirror"),
            note = field.string("note"),
            questionTextUrl = field.stringOrNull("questionTextUrl"),
            helpTextUrl = field.stringOrNull("helpTextUrl"),
            maxCheckboxSelections = field.int("maxCheckboxSelections", Int.MAX_VALUE),
            sliderMin = field.double("sliderMinValue", 0.0),
            sliderMax = field.double("sliderMaxValue", 100.0),
            sliderStep = field.double("sliderStep", 1.0),
            dateFormat = field.stringOrNull("dateFormat"),
            captureDateFormat = field.string("dateFormat"),
            fieldNumber = field.int("fieldNumber"),
            occurrenceNumber = field.int("occurrenceNumber", 1),
            numericValue = numericValue,
            alphaValue = alphaValue,
            selectedIndex = selectedResponses.firstOrNull() ?: -1,
            checkedIndices = selectedResponses.toIntArray(),
            symbol = field.int("symbol"),
            indexes = if (indexes.size == 3) indexes else listOf(0, 0, 0),
        )
    }

    private fun parseCaseTreeNode(node: JsonObject): CaseTreeNode {
        val index = node["index"].asArrayOrEmpty().map { it.asInt() }

        return CaseTreeNode(
            id = node.int("id"),
            name = node.string("name"),
            label = node.string("label"),
            value = node.string("value"),
            type = node.int("type"),
            color = node.int("color"),
            fieldSymbol = node.int("fieldSymbol"),
            fieldIndex = intArrayOf(index.getOrElse(0) { 0 }, index.getOrElse(1) { 0 }, index.getOrElse(2) { 0 }),
            visible = node.boolean("visible", true),
            children = node.objects("children").map(::parseCaseTreeNode).toMutableList(),
        )
    }
}
