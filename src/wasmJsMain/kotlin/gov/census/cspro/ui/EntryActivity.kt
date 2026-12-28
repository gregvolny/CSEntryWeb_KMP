package gov.census.cspro.ui

import gov.census.cspro.data.CDEField
import gov.census.cspro.data.CaseTreeNode
import gov.census.cspro.data.EntryPage
import gov.census.cspro.data.PffStartModeParameter
import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.engine.EngineEventListener
import gov.census.cspro.util.attempt
import gov.census.cspro.util.describeForLog
import kotlinx.browser.document
import kotlinx.browser.window
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.w3c.dom.HTMLElement

/**
 * The entry screen: one case is entered here, from the first field that the engine gives to the end of the
 * case. This is the counterpart of the Android CSEntry's EntryActivity.
 *
 * The engine decides everything about the path through the case. The screen shows the page that the engine
 * is on and, for each thing that the user asks for, hands over what is typed in the fields
 * ([QuestionnaireFragment.applyFieldValues]) and asks the engine for it: the next field, the previous one,
 * a field of the case tree, a note, a partial save, a stop. The engine answers with the page that it led
 * to; no page means that the case has ended, and the screen gives way to the case list.
 *
 * The engine asks its own questions on the way (error messages, the choices of logic, the question what to
 * do with a case that is closed unfinished) through the page host, so this screen has no dialogs for those.
 */
class EntryActivity : BaseActivity(), EngineEventListener {

    private val scope = MainScope()
    private val engine = CSProEngineService.getInstance()

    private var container: HTMLElement? = null
    private var titleElement: HTMLElement? = null
    private var sidebar: HTMLElement? = null
    private var footer: HTMLElement? = null
    private var userbarStrip: HTMLElement? = null
    private var noteButton: HTMLElement? = null
    private var treeButton: HTMLElement? = null
    private var questionnaire: QuestionnaireFragment? = null
    private var navigation: NavigationFragment? = null

    private var pffPath = ""
    private var startMode: String? = null
    private var casePosition = Double.NaN
    private var levelIndex = 0

    /** A case is being entered. */
    private var started = false

    /** The engine is doing something that this screen asked for; nothing else is asked meanwhile. */
    private var busy = false

    /** The engine asked for the page to be shown again while it was busy: whether it has a movement waiting. */
    private var refreshWaiting: Boolean? = null

    /** The screen is being left. */
    private var leaving = false

    private var navigationControlsShown = true
    private var caseTreeShown = true

    // ------------------------------------------------------------------------------------------------
    // the screen
    // ------------------------------------------------------------------------------------------------

    override fun onCreate() {
        super.onCreate()

        pffPath = getStringExtra(EXTRA_FILENAME) ?: ""
        startMode = getStringExtra(EXTRA_START_MODE)
        casePosition = getDoubleExtra(EXTRA_CASE_POSITION, Double.NaN)
        levelIndex = getDoubleExtra(EXTRA_LEVEL_INDEX, 0.0).toInt()

        setContentView("entry_activity")
    }

    override fun setContentView(layoutId: String) {
        val app = document.getElementById("app") as? HTMLElement ?: return
        container = app

        val title = span("toolbar-title", "CSEntry") { id = "entry-title" }
        val strip = div("userbar") { setVisible(false) }
        val tree = (document.createElement("aside") as HTMLElement).styled("navigation-sidebar").apply {
            id = "navigation-sidebar"
            add(div { id = "navigation-fragment" })
        }
        val note = iconButton("toolbar-action-btn", Icons.NOTE, "Edit Field Note") { editFieldNote(null) }
        val treeToggle = iconButton("toolbar-nav-btn", Icons.MENU, "Case tree") { toggleCaseTree() }

        val bottom = (document.createElement("footer") as HTMLElement).styled("entry-footer").apply {
            add(
                button("btn btn-secondary btn-nav", "\u2190 Previous") { previousField() }.apply { id = "btn-prev-field" },
                button("btn btn-primary btn-nav", "Next \u2192") { nextField() }.apply { id = "btn-next-field" },
            )
        }

        app.clear()
        app.add(
            div("activity entry-activity") {
                add(
                    div("toolbar") {
                        add(
                            treeToggle,
                            title,
                            div("toolbar-menu") {
                                add(
                                    note,
                                    iconButton("toolbar-action-btn", Icons.SAVE, "Partial Save") { partialSave() }.apply { id = "btn-save" },
                                    menuButton("Options", ::menuItems),
                                    iconButton("toolbar-action-btn", Icons.CLOSE, "Close") { requestStop() }.apply { id = "btn-close" },
                                )
                            },
                        )
                    },
                    strip,
                    div("activity-content entry-content") {
                        add(
                            tree,
                            (document.createElement("main") as HTMLElement).styled("questionnaire-area").apply {
                                id = "questionnaire-fragment"
                            },
                        )
                    },
                    bottom,
                )
            },
        )

        titleElement = title
        userbarStrip = strip
        sidebar = tree
        footer = bottom
        noteButton = note
        treeButton = treeToggle

        questionnaire = QuestionnaireFragment().apply {
            activity = this@EntryActivity
            onAttach()
            onCreateView()
            onViewCreated()
            onAdvanceRequested = { nextField() }
            onEditNoteRequested = { field -> editFieldNote(field) }
        }

        navigation = NavigationFragment().apply {
            activity = this@EntryActivity
            onAttach()
            onCreateView()
            onViewCreated()
            onFieldChosen = { node -> goToField(node) }
            onCloseRequested = { showCaseTree(false) }
        }

        questionnaire?.showMessage("Opening the case...")

        scope.launch {
            try {
                begin()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[EntryActivity] The case could not be started: ${e.describeForLog()}")
                fail(e.message ?: "The case could not be started.")
            }
        }
    }

    // ------------------------------------------------------------------------------------------------
    // starting and ending the case
    // ------------------------------------------------------------------------------------------------

    private suspend fun begin() {
        // nothing else is asked of the engine while the case starts
        setBusy(true)

        if (!engine.initialize()) {
            fail(engine.lastError ?: "The CSPro engine could not be loaded.")
            return
        }

        // the case list opened the application; it is opened here when this screen is reached another way
        if (!engine.isApplicationOpen() || engine.applicationPath != pffPath) {
            if (engine.isApplicationOpen()) engine.endApplication()

            if (!engine.openApplication(pffPath)) {
                fail("There was an error and CSEntry could not open ${pffPath.substringAfterLast('/')}.")
                return
            }
        }

        setTitle(engine.getApplicationDescription().ifEmpty { "CSEntry" })

        engine.addListener(this)
        engine.beforePageMessage = { questionnaire?.applyFieldValues() }

        val error = startCase()

        if (error != null) {
            fail(error.ifEmpty { "There was an error and CSEntry could not open ${engine.getApplicationDescription()}." })
            return
        }

        started = true
        warnBeforeLeavingPage(true)
        applyApplicationOptions()
        complete(currentPageOrNull())
    }

    /**
     * Starts the case as the case list asked, or as the PFF says when the case list named no case: the
     * rules of the Android CSEntry. Gives null when a case is being entered, or what to tell the user;
     * an empty text when the engine has not said why it did not start.
     */
    private suspend fun startCase(): String? {
        var mode = startMode
        var position = casePosition
        var level = levelIndex

        // "Add" without a position is the case list's New Case
        if (position.isNaN() && mode != MODE_ADD) {
            val pffStartMode = engine.queryPffStartMode()

            when (pffStartMode.action) {
                PffStartModeParameter.ADD_NEW_CASE -> {
                    mode = MODE_ADD
                    level = pffStartMode.levelIndex
                }

                PffStartModeParameter.MODIFY_CASE -> {
                    mode = MODE_MODIFY
                    position = pffStartMode.modifyCasePosition
                }

                PffStartModeParameter.MODIFY_ERROR ->
                    return "The case specified for modifying, ${engine.getStartCaseKey()}, was not located in the data file."

                PffStartModeParameter.START_LEVEL_ERROR -> return pffStartMode.errorMessage.ifEmpty { START_MODE_MISSING }

                else -> return START_MODE_MISSING
            }
        }

        val caseStarted = when (mode) {
            // an add that names a case opens that case
            MODE_ADD -> if (position.isNaN()) engine.start(level) else engine.modifyCase(position)
            MODE_INSERT -> engine.insertCase(position, level)
            MODE_MODIFY -> engine.modifyCase(position)
            else -> return START_MODE_MISSING
        }

        return if (caseStarted) null else ""
    }

    // what the application says about the screen
    private fun applyApplicationOptions() {
        navigation?.systemControlled = engine.isSystemControlled()

        // a setting can fix whether the Previous and Next buttons are shown
        when (CSProEngineService.getSystemSettingString(SETTING_SHOW_NAVIGATION_CONTROLS, "").lowercase()) {
            "no", "false", "0" -> showNavigationControls(false)
            else -> showNavigationControls(true)
        }

        val treeAllowed = engine.getShowCaseTreeFlag()
        treeButton?.setVisible(treeAllowed)
        showCaseTree(treeAllowed && window.innerWidth >= WIDTH_WITH_CASE_TREE)
    }

    /** Tells the user why the case could not be entered and goes back. */
    private suspend fun fail(message: String) {
        if (leaving) return

        DialogHelper.showAlertAsync("Application Startup Error", message)
        leave()
    }

    /**
     * The end of the case: the engine writes the case if it is complete and the data file is kept. The case
     * list decides what comes next.
     */
    private suspend fun endCase() {
        if (leaving) return

        leaving = true
        started = false
        setBusy(true)

        attempt("The case could not be closed") { engine.stopCase() }

        leave()
    }

    private fun leave() {
        leaving = true
        started = false
        warnBeforeLeavingPage(false)
        finish()
    }

    // ------------------------------------------------------------------------------------------------
    // what the engine is asked for
    // ------------------------------------------------------------------------------------------------

    /**
     * Hands the entries of the page to the engine, has it do something, and shows the page that it is on
     * afterwards. Nothing happens while the engine is busy with an earlier request.
     *
     * With [entriesMustBeValues], an entry that cannot be a value at all (an unfinished number) stops the
     * request and is pointed out; otherwise such an entry is left out.
     *
     * With [keepsThePage], the request does not move (a note, a save): when the engine is still on the
     * fields that are shown, only their notes are shown again, and the form is not built anew.
     *
     * The action gives the page that the engine is on afterwards; no page means that the case has ended.
     */
    private fun perform(entriesMustBeValues: Boolean = false, keepsThePage: Boolean = false, action: suspend () -> EntryPage?) {
        if (!started || busy || leaving) return

        val refused = questionnaire?.applyFieldValues()

        if (refused != null && entriesMustBeValues) {
            questionnaire?.focusField(refused)
            DialogHelper.showAlert(refused.label, "What is entered here is not a value that the field can hold.")
            return
        }

        setBusy(true)

        scope.launch {
            val page = try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[EntryActivity] The engine reported an error: ${e.describeForLog()}")
                DialogHelper.showAlertAsync("CSEntry", e.message ?: "The engine reported an error.")
                currentPageOrNull()
            }

            complete(page, keepsThePage)
        }
    }

    // shows where the engine is after a request, with what it was asked meanwhile carried out first
    private suspend fun complete(page: EntryPage?, keepsThePage: Boolean = false) {
        var shown = page
        var keep = keepsThePage

        while (true) {
            val movementWaiting = refreshWaiting ?: break
            refreshWaiting = null

            if (movementWaiting) {
                processRequests()
                keep = false
            }

            shown = currentPageOrNull()
        }

        if (keep && shown != null && showsSameFields(shown)) {
            questionnaire?.updateNotes(shown)
            updateNoteButton()
        } else {
            showPage(shown)
        }

        if (!leaving) setBusy(false)
    }

    private fun currentPageOrNull(): EntryPage? = runCatching { engine.getCurrentPage() }.getOrNull()

    // Has the engine carry out what logic asked for from a page of the form; an error is told like any other.
    private suspend fun processRequests() {
        try {
            engine.processPossibleRequests()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            println("[EntryActivity] The engine reported an error: ${e.describeForLog()}")
            DialogHelper.showAlertAsync("CSEntry", e.message ?: "The engine reported an error.")
        }
    }

    private suspend fun showPage(page: EntryPage?) {
        if (page == null) {
            // the end of the case was reached
            endCase()
            return
        }

        questionnaire?.displayPage(page)
        updateCaseTree()
        updateUserbar()
        updateNoteButton()
    }

    private fun nextField() = perform(entriesMustBeValues = true) { engine.nextField() }

    private fun previousField() = perform { engine.previousField() }

    private fun goToField(node: CaseTreeNode) {
        if (window.innerWidth < WIDTH_WITH_CASE_TREE) showCaseTree(false)

        perform { engine.goToField(node.fieldSymbol, node.fieldIndex[0], node.fieldIndex[1], node.fieldIndex[2]) }
    }

    /**
     * The user asks to leave the case. The engine runs the application's OnStop function, or asks what to
     * do with the case (save it as it is, discard the changes, go on entering); entry goes on when a page
     * is left afterwards.
     */
    private fun requestStop() {
        if (leaving) return

        if (!started) {
            if (!busy) leave()
            return
        }

        perform { engine.runUserTriggeredStop() }
    }

    private fun partialSave() = perform(keepsThePage = true) {
        if (!engine.allowsPartialSave()) {
            DialogHelper.showAlertAsync("Partial Save", "This application does not allow a case to be saved before it is complete.")
        } else if (!engine.partialSave()) {
            DialogHelper.showAlertAsync("Partial Save", "The case could not be saved.")
        }

        currentPageOrNull()
    }

    private fun editFieldNote(field: CDEField?) = perform(keepsThePage = true) {
        val target = field ?: questionnaire?.activeField

        // a field that shows the value of another one has no note of its own
        if (target != null && !target.isMirror) engine.editFieldNote(target.name)

        currentPageOrNull()
    }

    private fun occurrence(what: String, change: suspend () -> Boolean) = perform {
        if (!change()) DialogHelper.showAlertAsync(what, "This cannot be done at this place of the case.")
        currentPageOrNull()
    }

    // ------------------------------------------------------------------------------------------------
    // the menu
    // ------------------------------------------------------------------------------------------------

    // The lines that the Android CSEntry shows, under the same conditions.
    private fun menuItems(): List<MenuItem> {
        if (!started) return emptyList()

        val setting = { name: String -> CSProEngineService.getSystemSettingBoolean(name, true) }
        val operatorControlled = !engine.isSystemControlled()
        val items = mutableListOf<MenuItem>()

        if (engine.containsMultipleLanguages()) {
            items += MenuItem("Change Language") { perform { engine.changeLanguage(); currentPageOrNull() } }
        }

        if (engine.allowsPartialSave()) items += MenuItem("Partial Save") { partialSave() }

        items += MenuItem.DIVIDER
        items += MenuItem("Edit Field Note") { editFieldNote(null) }
        items += MenuItem("Edit Case Note") { perform(keepsThePage = true) { engine.editCaseNote(); currentPageOrNull() } }
        if (setting(MENU_REVIEW_ALL_NOTES)) items += MenuItem("Review Notes") { perform { engine.reviewNotes() } }

        items += MenuItem.DIVIDER

        if (!engine.showsRefusalsAutomatically() && setting(MENU_SHOW_REFUSALS)) {
            items += MenuItem("Show Refusal Options") {
                perform {
                    if (!engine.showRefusals()) {
                        DialogHelper.showAlertAsync("Refusal Options", "There are no refusal options to show for the current question")
                    }
                    currentPageOrNull()
                }
            }
        }

        if (operatorControlled) {
            items += MenuItem("End Group") { perform(entriesMustBeValues = true) { engine.endGroup() } }
            items += MenuItem("End Level") { perform(entriesMustBeValues = true) { engine.endLevel() } }
        } else if (setting(MENU_ADVANCE_TO_END)) {
            items += MenuItem("Advance to End") { perform(entriesMustBeValues = true) { engine.advanceToEnd() } }
        }

        if (engine.hasPersistentFields()) items += MenuItem("Previous Persistent") { perform { engine.previousPersistentField() } }

        items += MenuItem.DIVIDER

        if (setting(MENU_ADD_INSERT_OCCURRENCE)) {
            items += MenuItem("Insert Occurrence") { occurrence("Insert Occurrence") { engine.insertOcc() } }
            items += MenuItem("Add Occurrence After") { occurrence("Add Occurrence") { engine.insertOccAfter() } }
        }

        if (setting(MENU_DELETE_OCCURRENCE)) {
            items += MenuItem("Delete Occurrence") { occurrence("Delete Occurrence") { engine.deleteOcc() } }
        }

        items += MenuItem.DIVIDER

        if (CSProEngineService.getSystemSettingString(SETTING_SHOW_NAVIGATION_CONTROLS, "").isEmpty()) {
            items += MenuItem(if (navigationControlsShown) "Hide Navigation Controls" else "Show Navigation Controls") {
                showNavigationControls(!navigationControlsShown)
            }
        }

        if (engine.getShowCaseTreeFlag() && setting(MENU_SHOW_CASE_TREE)) {
            items += MenuItem(if (caseTreeShown) "Hide Case Tree" else "Show Case Tree") { toggleCaseTree() }
        }

        items += MenuItem.DIVIDER
        items += MenuItem("View Questionnaire") { perform(keepsThePage = true) { engine.viewCurrentCase(); currentPageOrNull() } }

        if (setting(MENU_HELP)) {
            items += MenuItem("Help") {
                window.open(CSProEngineService.getSystemSettingString(SETTING_HELP_URL, DEFAULT_HELP_URL), "_blank", "noopener")
            }
        }

        return items
    }

    private fun showNavigationControls(show: Boolean) {
        navigationControlsShown = show
        footer?.setVisible(show)
    }

    private fun toggleCaseTree() = showCaseTree(!caseTreeShown)

    private fun showCaseTree(show: Boolean) {
        caseTreeShown = show

        sidebar?.let {
            // the sidebar is part of the screen when it is wide, and lies over the form when it is narrow
            if (show) {
                it.classList.remove("collapsed")
                it.classList.add("open")
            } else {
                it.classList.add("collapsed")
                it.classList.remove("open")
            }
        }

        if (show) updateCaseTree()
    }

    // ------------------------------------------------------------------------------------------------
    // what follows the page
    // ------------------------------------------------------------------------------------------------

    private fun updateCaseTree() {
        if (!caseTreeShown || !started) return
        navigation?.showCaseTree(engine.getCaseTree())
    }

    // The buttons that logic added with the userbar function, in a strip under the toolbar.
    private fun updateUserbar() {
        val strip = userbarStrip ?: return
        val userbar = engine.getUserbar()

        strip.clear()

        for (item in userbar.items) {
            strip.add(button("btn btn-secondary userbar-button", item.text) {
                perform { engine.runUserbarFunction(item.index) }
            }.apply { disabled = !item.hasFunction })
        }

        strip.setVisible(started && userbar.shown && userbar.items.isNotEmpty())
    }

    // the note button is filled when a field of the page has a note
    private fun updateNoteButton() {
        val hasNote = questionnaire?.currentPage?.fields?.any { it.note.isNotEmpty() } == true
        noteButton?.let { if (hasNote) it.classList.add("has-note") else it.classList.remove("has-note") }
    }

    private fun showsSameFields(page: EntryPage): Boolean {
        val shown = questionnaire?.currentPage ?: return false
        return shown.blockName == page.blockName && shown.fields.map { it.name to it.indexes } == page.fields.map { it.name to it.indexes }
    }

    private fun setBusy(isBusy: Boolean) {
        busy = isBusy
        questionnaire?.setEnabled(!isBusy)
        navigation?.setEnabled(!isBusy)
        footer?.setInert(isBusy)
        userbarStrip?.setInert(isBusy)
    }

    // ------------------------------------------------------------------------------------------------
    // what the engine tells
    // ------------------------------------------------------------------------------------------------

    /**
     * The engine changed what the form shows. With [processRequests], logic that a page of the form ran
     * (a button in the question text) asked for a movement, which the engine now carries out.
     */
    override fun onRefreshPage(processRequests: Boolean) {
        if (!started || leaving) return

        if (busy) {
            // it is looked at when the request that is running completes
            refreshWaiting = (refreshWaiting ?: false) || processRequests
            return
        }

        if (processRequests) {
            setBusy(true)

            scope.launch {
                processRequests()
                complete(currentPageOrNull())
            }
        } else {
            val page = currentPageOrNull() ?: return

            if (showsSameFields(page)) {
                // a note changed: what is typed in the fields stays
                questionnaire?.updateNotes(page)
                updateNoteButton()
            } else {
                questionnaire?.displayPage(page)
                updateCaseTree()
                updateNoteButton()
            }
        }
    }

    override fun onUserbarChanged() {
        if (started && !leaving) updateUserbar()
    }

    // ------------------------------------------------------------------------------------------------
    // the activity
    // ------------------------------------------------------------------------------------------------

    /** The Back button of the browser asks to leave the case, as the Close button does. */
    override fun onBackPressed(): Boolean {
        // the screen leaves by itself when the engine has closed the case
        if (!leaving) requestStop()
        return false
    }

    override fun onDestroy() {
        warnBeforeLeavingPage(false)
        engine.removeListener(this)
        engine.beforePageMessage = null

        questionnaire?.let {
            it.onPause()
            it.onDestroyView()
            it.onDetach()
        }

        navigation?.let {
            it.onPause()
            it.onDestroyView()
            it.onDetach()
        }

        questionnaire = null
        navigation = null
        scope.cancel()

        super.onDestroy()
    }

    override fun setTitle(title: String) {
        document.title = title
        titleElement?.textContent = title
    }

    override fun startActivity(activityClass: String, extras: Map<String, Any>?) {
        ActivityRouter.navigateTo(activityClass, extras)
    }

    /** Goes back to the case list, which looks at how the case ended. */
    override fun finish() {
        leaving = true
        ActivityRouter.goBack()
    }

    companion object {
        const val EXTRA_FILENAME = "filename"
        const val EXTRA_START_MODE = "startMode"
        const val EXTRA_CASE_POSITION = "casePosition"
        const val EXTRA_LEVEL_INDEX = "levelIndex"

        const val MODE_ADD = "Add"
        const val MODE_INSERT = "Insert"
        const val MODE_MODIFY = "Modify"

        // CSPro's system settings that the Android CSEntry reads for this screen
        private const val MENU_SHOW_REFUSALS = "CSEntry.Menu.ShowRefusals"
        private const val MENU_REVIEW_ALL_NOTES = "CSEntry.Menu.ReviewAllNotes"
        private const val MENU_ADVANCE_TO_END = "CSEntry.Menu.AdvanceToEnd"
        private const val MENU_SHOW_CASE_TREE = "CSEntry.Menu.ShowCaseTree"
        private const val MENU_ADD_INSERT_OCCURRENCE = "CSEntry.Menu.AddInsertOccurrence"
        private const val MENU_DELETE_OCCURRENCE = "CSEntry.Menu.DeleteOccurrence"
        private const val MENU_HELP = "CSEntry.Menu.Help"
        private const val SETTING_SHOW_NAVIGATION_CONTROLS = "CSEntry.Setting.ShowNavigationControls"
        private const val SETTING_HELP_URL = "CSEntry.Setting.HelpUrl"

        private const val DEFAULT_HELP_URL = "https://www.census.gov/data/software/cspro/documentation/android-user-guide.html"

        private const val START_MODE_MISSING =
            "The PFF file does not say how to start: it needs a StartMode, or the case list has to name the case."

        // on a narrower screen the case tree lies over the form, and starts closed
        private const val WIDTH_WITH_CASE_TREE = 900
    }
}
