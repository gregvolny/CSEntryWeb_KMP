package gov.census.cspro.ui

import gov.census.cspro.data.CaseSummary
import gov.census.cspro.data.PffStartModeParameter
import gov.census.cspro.engine.CSProEngineService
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
 * The cases of a data entry application: the screen opens the application, lists the cases of its data file
 * and starts the entry of a new case or of one of the list. This is the counterpart of the Android CSEntry's
 * CaseListActivity and CasesFragment, and follows their rules:
 *
 *  - the operator ID is asked for when the application wants one and the PFF gives none (the engine asks
 *    itself when it shows its dialogs as pages);
 *  - a PFF that names what to do (StartMode, Key) goes straight to the entry screen;
 *  - a case listing that is locked is not shown;
 *  - the locks of the PFF (add, modify, delete, view) take away what they lock;
 *  - coming back from the entry screen, a stop(1) in logic closes the application.
 *
 * The application stays open while this screen and the entry screen take turns, and is closed when the
 * user goes back to the applications.
 */
class CaseListActivity : BaseActivity() {

    private enum class Filter { All, Complete, Partial }

    private val scope = MainScope()
    private val engine = CSProEngineService.getInstance()

    private var pffPath = ""
    private var cases: List<CaseSummary> = emptyList()
    private var startableLevels: List<Pair<Int, String>> = emptyList()
    private var searchText = ""
    private var filter = Filter.All

    private var titleElement: HTMLElement? = null
    private var casesElement: HTMLElement? = null
    private var content: HTMLElement? = null
    private var addButton: HTMLElement? = null
    private var syncButton: HTMLElement? = null
    private var filterButtons: Map<Filter, HTMLElement> = emptyMap()

    /** The cases are shown and can be worked with. */
    private var ready = false

    /** The engine is doing something that this screen asked for. */
    private var busy = false

    private var leaving = false

    override fun onCreate() {
        super.onCreate()

        pffPath = getStringExtra(EntryActivity.EXTRA_FILENAME) ?: ""
        setContentView("case_list_activity")
    }

    override fun setContentView(layoutId: String) {
        val app = document.getElementById("app") as? HTMLElement ?: return

        val title = span("toolbar-title", "CSEntry")
        val list = div("cases-list") {
            id = "cases-list"
            add(div("app-loading") { add(div("loading-spinner"), span(text = "Opening the application...")) })
        }

        val sync = iconButton("toolbar-action-btn", Icons.SYNC, "Synchronize") { synchronize() }.apply {
            id = "btn-sync"
            setVisible(false)
        }

        val add = button("btn btn-fab", "+", "New Case") { addCase() }.apply {
            id = "btn-add-case"
            setVisible(false)
        }

        val filters = Filter.entries.associateWith { which ->
            button("btn btn-filter", which.name) { showFilter(which) }.apply { id = "filter-${which.name.lowercase()}" }
        }

        val body = div("activity-content") {
            add(
                div("case-list-toolbar") {
                    add(
                        div("search-bar") {
                            add(textInput("search") {
                                id = "search-cases"
                                placeholder = "Search cases..."
                                setAttribute("aria-label", "Search cases")
                                on("input") {
                                    searchText = value.trim()
                                    renderCases()
                                }
                            })
                        },
                        div("filter-buttons") { filters.values.forEach { add(it) } },
                    )
                },
                list,
                add,
            )
        }

        app.clear()
        app.add(
            div("activity case-list-activity") {
                add(
                    div("toolbar") {
                        add(
                            iconButton("toolbar-back-btn", Icons.BACK, "Back") { close() }.apply { id = "btn-back" },
                            title,
                            div("toolbar-menu") { add(sync, menuButton("Options", ::menuItems)) },
                        )
                    },
                    body,
                )
            },
        )

        titleElement = title
        casesElement = list
        content = body
        addButton = add
        syncButton = sync
        filterButtons = filters
        showFilter(filter)

        scope.launch {
            try {
                open()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[CaseListActivity] The application could not be opened: ${e.describeForLog()}")
                fail(e.message ?: "The application could not be opened.")
            }
        }
    }

    // ------------------------------------------------------------------------------------------------
    // opening and closing the application
    // ------------------------------------------------------------------------------------------------

    private suspend fun open() {
        if (!engine.initialize()) {
            fail(engine.lastError ?: "The CSPro engine could not be loaded.")
            return
        }

        val returningFromEntry = entryLaunchedFor == pffPath && engine.isApplicationOpen() && engine.applicationPath == pffPath
        val entryWasStartedByPff = entryStartedByPff

        entryLaunchedFor = null
        entryStartedByPff = false

        if (returningFromEntry) {
            setTitle(engine.getApplicationDescription())

            // stop(1) in logic closes the application; so does a case that the PFF named, when the PFF
            // says that there is no list to come back to
            if (engine.getStopCode() == 1 || (entryWasStartedByPff && engine.doNotShowCaseListing())) {
                closeApplication()
            } else {
                showCases()
            }

            return
        }

        // an application that another screen left open
        if (engine.isApplicationOpen()) engine.endApplication()

        if (!engine.openApplication(pffPath)) {
            fail("There was an error and CSEntry could not open ${pffPath.substringAfterLast('/')}.")
            return
        }

        setTitle(engine.getApplicationDescription())

        if (!engine.useHtmlDialogs() && engine.getAskOpIDFlag() && !askOperatorId()) {
            closeApplication()
            return
        }

        // the PFF can say what case to work with
        if (engine.queryPffStartMode().action != PffStartModeParameter.NO_ACTION) {
            launchEntry(mode = null, startedByPff = true)
            return
        }

        if (engine.getCaseListingLockFlag()) {
            DialogHelper.showAlertAsync(
                "Application Startup Error",
                "With the case listing locked, you must specify what case to work with in the PFF file's StartMode or Key attribute.",
            )
            closeApplication()
            return
        }

        showCases()
    }

    // Asks for the operator ID when the PFF gives none. False when the user gave none either.
    private suspend fun askOperatorId(): Boolean {
        var operatorId = engine.getOpIDFromPff()

        while (operatorId.isBlank()) {
            operatorId = DialogHelper.prompt("Operator ID", description = "Enter Your Operator ID") ?: return false

            if (operatorId.isBlank()) DialogHelper.showAlertAsync("Operator ID", "You cannot enter a blank operator ID.")
        }

        engine.setOperatorId(operatorId)
        return true
    }

    private suspend fun fail(message: String) {
        if (leaving) return

        DialogHelper.showAlertAsync("Application Startup Error", message)
        closeApplication()
    }

    /** Closes the application, and runs the one that its logic asked for (execpff) or shows the applications. */
    private suspend fun closeApplication() {
        if (leaving) return

        leaving = true
        ready = false
        content?.setInert(true)

        attempt("The application could not be closed") { engine.endApplication() }

        ApplicationLauncher.afterApplicationEnded()
    }

    private fun close() {
        if (leaving || busy) return
        scope.launch { closeApplication() }
    }

    // ------------------------------------------------------------------------------------------------
    // the list
    // ------------------------------------------------------------------------------------------------

    private fun showCases() {
        ready = true
        startableLevels = engine.getStartableLevelIndexes().map { it to engine.getLevelLabel(it) }

        addButton?.setVisible(!engine.getAddLockFlag())
        syncButton?.setVisible(engine.hasSync())

        loadCases()
    }

    private fun loadCases() {
        cases = runCatching { engine.getSequentialCaseIds() }
            .onFailure { println("[CaseListActivity] The cases could not be read: ${it.describeForLog()}") }
            .getOrDefault(emptyList())

        val description = engine.getApplicationDescription().ifEmpty { "CSEntry" }
        setTitle(if (cases.size == 1) "$description - 1 Case" else "$description - ${cases.size} Cases")

        renderCases()
    }

    private fun displayText(case: CaseSummary): String = case.getTrimmedKeyForDisplay(showCaseLabels).ifEmpty { "(blank)" }

    private fun visibleCases(): List<CaseSummary> {
        var shown = when (filter) {
            Filter.All -> cases
            Filter.Complete -> cases.filter { !it.partialSave }
            Filter.Partial -> cases.filter { it.partialSave }
        }

        if (searchText.isNotEmpty()) {
            shown = shown.filter { displayText(it).contains(searchText, ignoreCase = true) || it.caseNote.contains(searchText, ignoreCase = true) }
        }

        if (sortAlphabetically) shown = shown.sortedBy { displayText(it).lowercase() }

        return shown
    }

    private fun renderCases() {
        val list = casesElement ?: return
        if (!ready) return

        list.clear()

        val shown = visibleCases()

        if (shown.isEmpty()) {
            list.add(div("no-apps-message") {
                textContent = when {
                    cases.isEmpty() && engine.getAddLockFlag() -> "The data file has no cases."
                    cases.isEmpty() -> "The data file has no cases. Use the + button to add one."
                    else -> "No case matches."
                }
            })
            return
        }

        // the level of a case is shown when cases can be of more than one level
        val showLevels = startableLevels.size > 1 || cases.any { it.levelIndex != 0 }
        val canView = !engine.getViewLockFlag()
        val canInsert = !engine.getAddLockFlag()
        val canDelete = !engine.getDeleteLockFlag()

        for (case in shown) {
            val name = displayText(case)

            val card = div("case-card") {
                add(
                    // a case that was saved unfinished has a red mark, as on Android
                    div(if (case.partialSave) "case-status-indicator status-partial" else "case-status-indicator status-complete"),
                    div("case-info") {
                        add(heading(3, name, "case-label"))
                        if (case.partialSave) add(span("badge badge-partial", "Partial"))
                        if (showLevels && case.levelLabel.isNotEmpty()) add(span("badge", case.levelLabel))
                        if (case.caseNote.isNotBlank()) add(div("case-note") { textContent = case.caseNote })
                    },
                    div("case-actions-menu") {
                        if (canView) add(caseButton(Icons.VIEW, "View \"$name\"") { viewCase(case) })
                        if (canInsert) add(caseButton(Icons.ADD, "Insert a case before \"$name\"") { insertCase(case) })
                        if (canDelete) add(caseButton(Icons.DELETE, "Delete \"$name\"", "action-danger") { deleteCase(case) })
                    },
                )
            }

            card.actsAsButton()
            card.setAttribute("aria-label", "Modify \"$name\"")
            card.onClick { modifyCase(case) }

            list.add(card)
        }
    }

    private fun caseButton(icon: String, title: String, extraClass: String = "", action: () -> Unit): HTMLElement =
        iconButton(if (extraClass.isEmpty()) "btn-case-action" else "btn-case-action $extraClass", icon, title, size = 20) { event ->
            // the card itself opens the case
            event.stopPropagation()
            action()
        }.apply {
            // Enter on the button is not Enter on the card
            onKeyDown { it.stopPropagation() }
        }

    private fun showFilter(which: Filter) {
        filter = which

        for ((key, button) in filterButtons) {
            if (key == which) button.classList.add("active") else button.classList.remove("active")
        }

        renderCases()
    }

    private fun menuItems(): List<MenuItem> {
        if (!ready) return emptyList()

        val items = mutableListOf<MenuItem>()

        items += MenuItem(if (sortAlphabetically) "\u2713 Sort Alphabetically" else "Sort Alphabetically") {
            sortAlphabetically = !sortAlphabetically
            renderCases()
        }

        items += MenuItem(if (showCaseLabels) "\u2713 Show Case Labels" else "Show Case Labels") {
            showCaseLabels = !showCaseLabels
            renderCases()
        }

        if (engine.hasSync()) {
            items += MenuItem.DIVIDER
            items += MenuItem("Synchronize") { synchronize() }
        }

        if (CSProEngineService.getSystemSettingBoolean("CSEntry.Menu.Help", true)) {
            items += MenuItem.DIVIDER
            items += MenuItem("Help") {
                window.open(CSProEngineService.getSystemSettingString("CSEntry.Setting.HelpUrl", HELP_URL), "_blank", "noopener")
            }
        }

        return items
    }

    // ------------------------------------------------------------------------------------------------
    // what is done with a case
    // ------------------------------------------------------------------------------------------------

    // Has the engine do something, with the screen out of use meanwhile, and reports what goes wrong.
    private fun work(action: suspend () -> Unit) {
        if (!ready || busy || leaving) return

        busy = true
        content?.setInert(true)

        scope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[CaseListActivity] The engine reported an error: ${e.describeForLog()}")
                DialogHelper.showAlertAsync("CSEntry", e.message ?: "The engine reported an error.")
            } finally {
                busy = false
                if (!leaving) content?.setInert(false)
            }
        }
    }

    // The level of a new case: asked for when cases can start at more than one level. Null when the user chose none.
    private suspend fun chooseLevel(preferredLevelIndex: Int?): Int? {
        if (startableLevels.size <= 1) return startableLevels.firstOrNull()?.first ?: 0

        // the level that is expected comes first
        val ordered = startableLevels.sortedBy { if (it.first == preferredLevelIndex) 0 else 1 }
        val chosen = DialogHelper.choose("Level of the new case", ordered.map { it.second.ifEmpty { "Level ${it.first + 1}" } })

        return ordered.getOrNull(chosen)?.first
    }

    private fun addCase() = work {
        if (engine.getAddLockFlag()) return@work

        val levelIndex = chooseLevel(lastAddedLevelIndex) ?: return@work
        lastAddedLevelIndex = levelIndex

        launchEntry(EntryActivity.MODE_ADD, levelIndex = levelIndex)
    }

    private fun insertCase(case: CaseSummary) = work {
        val levelIndex = chooseLevel(case.levelIndex) ?: return@work
        lastAddedLevelIndex = levelIndex

        launchEntry(EntryActivity.MODE_INSERT, case.positionInRepository, levelIndex)
    }

    private fun modifyCase(case: CaseSummary) = work {
        if (engine.getModifyLockFlag()) {
            DialogHelper.showAlertAsync("CSEntry", "You do not have permission to modify cases.")
        } else {
            launchEntry(EntryActivity.MODE_MODIFY, case.positionInRepository)
        }
    }

    /** Shows the case as a questionnaire that cannot be changed; the engine shows it in its own window. */
    private fun viewCase(case: CaseSummary) = work {
        engine.viewCase(case.positionInRepository)
    }

    private fun deleteCase(case: CaseSummary) = work {
        val name = displayText(case)

        if (!DialogHelper.showYesNoAsync("Delete", "Are you sure that you want to delete \"$name?\"")) return@work

        if (engine.deleteCase(case.positionInRepository)) {
            loadCases()
            DialogHelper.showAlertAsync("Delete", "\"$name\" was successfully deleted.")
        } else {
            DialogHelper.showAlertAsync("Delete", "There was an error deleting \"$name.\"")
        }
    }

    private fun synchronize() = work {
        if (engine.syncApp()) {
            loadCases()
            DialogHelper.showAlertAsync("Synchronize", "Synchronization successful")
        }
    }

    private fun launchEntry(mode: String?, position: Double? = null, levelIndex: Int = 0, startedByPff: Boolean = false) {
        leaving = true
        entryLaunchedFor = pffPath
        entryStartedByPff = startedByPff

        ActivityRouter.navigateTo("EntryActivity", buildMap {
            put(EntryActivity.EXTRA_FILENAME, pffPath)
            put(EntryActivity.EXTRA_LEVEL_INDEX, levelIndex)
            if (mode != null) put(EntryActivity.EXTRA_START_MODE, mode)
            if (position != null) put(EntryActivity.EXTRA_CASE_POSITION, position)
        })
    }

    // ------------------------------------------------------------------------------------------------
    // the activity
    // ------------------------------------------------------------------------------------------------

    /** The Back button of the browser closes the application, as the arrow of the toolbar does. */
    override fun onBackPressed(): Boolean {
        // the screen leaves by itself when the engine has closed the application
        close()
        return false
    }

    override fun onDestroy() {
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

    override fun finish() = close()

    companion object {
        private const val HELP_URL = "https://www.census.gov/data/software/cspro/documentation/android-user-guide.html"

        // What has to outlast this screen: it is built anew each time the entry screen gives way to it.

        /** The PFF of the application whose entry screen was opened from here. */
        private var entryLaunchedFor: String? = null

        /** The entry screen was opened because the PFF names the case to work with, not from the list. */
        private var entryStartedByPff = false

        // how the user likes the list
        private var sortAlphabetically = false
        private var showCaseLabels = true
        private var lastAddedLevelIndex: Int? = null
    }
}
