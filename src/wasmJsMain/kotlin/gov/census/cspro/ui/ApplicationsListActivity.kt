package gov.census.cspro.ui

import gov.census.cspro.bridge.CNPifFile
import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.storage.EngineFiles
import gov.census.cspro.storage.ImportResult
import gov.census.cspro.util.attempt
import gov.census.cspro.util.describeForLog
import kotlinx.browser.document
import kotlinx.browser.localStorage
import kotlinx.browser.window
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.w3c.dom.HTMLElement

/** What the user chose on the Settings screen and in the case tree, kept by the browser for this site. */
internal object Preferences {

    private const val SHOW_HIDDEN_APPLICATIONS = "csentry.showHiddenApplications"
    private const val CASE_TREE_SHOWS_NAMES = "csentry.caseTree.showsNames"
    private const val CASE_TREE_SHOWS_SKIPPED_FIELDS = "csentry.caseTree.showsSkippedFields"

    // a browser can refuse to keep anything (a policy, private browsing): the choice then lasts as long as the page
    private val unsaved = mutableMapOf<String, String>()

    /** Lists the applications whose PFF says ShowInApplicationListing=Hidden. */
    var showHiddenApplications: Boolean
        get() = read(SHOW_HIDDEN_APPLICATIONS) == "true"
        set(value) = write(SHOW_HIDDEN_APPLICATIONS, value.toString())

    /** The case tree shows the labels of its items; when false, their names. */
    var caseTreeShowsLabels: Boolean
        get() = read(CASE_TREE_SHOWS_NAMES) != "true"
        set(value) = write(CASE_TREE_SHOWS_NAMES, (!value).toString())

    /** The case tree of a system controlled application also shows the fields that were skipped. */
    var caseTreeShowsSkippedFields: Boolean
        get() = read(CASE_TREE_SHOWS_SKIPPED_FIELDS) == "true"
        set(value) = write(CASE_TREE_SHOWS_SKIPPED_FIELDS, value.toString())

    private fun read(key: String): String? = unsaved[key] ?: runCatching { localStorage.getItem(key) }.getOrNull()

    private fun write(key: String, value: String) {
        if (runCatching { localStorage.setItem(key, value) }.isFailure) unsaved[key] = value
    }
}

/**
 * The applications that the browser keeps for this site: the first screen. This is the counterpart of the
 * Android CSEntry's ApplicationsListActivity and ApplicationsFragment, and follows their rules:
 *
 *  - every PFF under the engine's directory is listed by its description, unless the PFF says otherwise
 *    (ShowInApplicationListing);
 *  - a data entry application opens with its cases, any other kind runs to its end;
 *  - CSPro's system settings can take lines out of the menu, and can have a single application start by
 *    itself.
 *
 * Where the Android CSEntry reads applications from the device's storage, this screen has the user choose
 * the folder or the files of an application, which are copied to what the browser keeps for the site.
 */
class ApplicationsListActivity : BaseActivity() {

    private class Application(val pffPath: String, val description: String)

    private val scope = MainScope()
    private val engine = CSProEngineService.getInstance()

    private var content: HTMLElement? = null
    private var listElement: HTMLElement? = null
    private var noticeElement: HTMLElement? = null
    private var addDialog: HTMLElement? = null
    private var progressStatus: HTMLElement? = null
    private var progressBar: HTMLElement? = null
    private var progressText: HTMLElement? = null

    /** The engine is loaded and the applications are listed. */
    private var ready = false

    /** Files are being added. */
    private var busy = false

    override fun onCreate() {
        super.onCreate()
        setContentView("applications_list_activity")
    }

    override fun setContentView(layoutId: String) {
        val app = document.getElementById("app") as? HTMLElement ?: return

        setTitle("CSEntry")

        val list = (document.createElement("ul") as HTMLElement).styled("applications-list-view").apply {
            id = "apps-list"
            add(listLine("app-loading") { add(div("loading-spinner"), span(text = "Loading applications...")) })
        }

        val notice = div("storage-notice") {
            setAttribute("role", "status")
            setVisible(false)
        }

        val body = div("activity-content") {
            add(div("applications-container") { add(notice, heading(1, "Entry Applications", "applications-title"), list) })
        }

        app.clear()
        app.add(
            div("activity applications-list-activity") {
                add(
                    div("toolbar") {
                        add(span("toolbar-title", "CSEntry"), div("toolbar-menu") { add(menuButton("Options", ::menuItems)) })
                    },
                    body,
                )
            },
        )

        content = body
        listElement = list
        noticeElement = notice

        scope.launch {
            try {
                start()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[ApplicationsListActivity] The applications could not be listed: ${e.describeForLog()}")
                showFailure(e.message ?: "The applications could not be listed.")
            }
        }
    }

    private suspend fun start() {
        if (!engine.initialize()) {
            showFailure(engine.lastError ?: "The CSPro engine could not be loaded.")
            return
        }

        // an application that was left without being closed
        if (engine.isApplicationOpen()) attempt("The open application could not be closed") { engine.endApplication() }

        // an application that logic asked to run next (execpff)
        engine.takePendingPff()?.let { if (ApplicationLauncher.launch(it)) return }

        ready = true
        showStorageNotice()

        val applications = showApplications()

        // as on Android: a setting has a single application start by itself, once
        if (!singleApplicationLaunched) {
            singleApplicationLaunched = true

            if (applications.size == 1 && CSProEngineService.getSystemSettingBoolean(SETTING_LAUNCH_SINGLE_APPLICATION, false)) {
                ApplicationLauncher.launch(applications.first().pffPath)
            }
        }
    }

    // ------------------------------------------------------------------------------------------------
    // the list
    // ------------------------------------------------------------------------------------------------

    private fun listLine(className: String = "", build: HTMLElement.() -> Unit): HTMLElement =
        (document.createElement("li") as HTMLElement).styled(className).apply(build)

    private fun findApplications(): List<Application> {
        val showHidden = Preferences.showHiddenApplications

        return EngineFiles.find(EngineFiles.ROOT, ".pff")
            .mapNotNull { path ->
                val pff = CNPifFile.load(path)

                if (pff.isValid && pff.shouldShowInApplicationListing(showHidden)) Application(path, pff.description.trim()) else null
            }
            .sortedBy { it.description.lowercase() }
    }

    private fun showApplications(): List<Application> {
        val list = listElement ?: return emptyList()
        val applications = findApplications()

        list.clear()

        if (applications.isEmpty()) {
            list.add(listLine("no-apps-message") {
                add(
                    paragraph("There are no applications on your device."),
                    if (canAddApplications()) paragraph("Choose \"Add Application\" from the menu to add one.") else null,
                )

                if (canAddApplications() && EngineFiles.exists(EngineFiles.EXAMPLE_PFF)) {
                    add(button("btn btn-secondary", "Add the example application") { addExample() })
                }
            })

            return applications
        }

        for (application in applications) {
            list.add(listLine {
                add(button("app-list-item", application.description) { launch(application) })
            })
        }

        return applications
    }

    private fun launch(application: Application) {
        if (!ready || busy) return
        ApplicationLauncher.launch(application.pffPath)
    }

    // Says so when what is done here will not be there on the next visit.
    private fun showStorageNotice() {
        val notice = noticeElement ?: return
        val storage = CSEntryRuntime.storageState

        notice.textContent = when {
            !storage.available ->
                "This browser keeps no files for this page: the applications and the data that they collect last until the page is closed."

            !storage.exclusive ->
                "CSEntry is open in another tab, which keeps the files. What is done in this tab is not kept: " +
                    "close the other tab and load this page again."

            else -> ""
        }

        notice.setVisible(!storage.keepsData)
    }

    private fun showFailure(message: String) {
        val list = listElement ?: return

        list.clear()
        list.add(listLine("error-state") {
            add(
                heading(2, "CSEntry cannot run"),
                paragraph(message, "error-message"),
                button("btn btn-primary", "Try again") { window.location.reload() },
            )
        })
    }

    // ------------------------------------------------------------------------------------------------
    // the menu
    // ------------------------------------------------------------------------------------------------

    private fun canAddApplications(): Boolean = CSProEngineService.getSystemSettingBoolean(MENU_ADD_APPLICATION, true)

    private fun menuItems(): List<MenuItem> {
        val items = mutableListOf<MenuItem>()

        items += MenuItem("About CSEntry") { DialogHelper.showAbout() }

        if (CSProEngineService.getSystemSettingBoolean(MENU_HELP, true)) {
            items += MenuItem("Help") {
                window.open(CSProEngineService.getSystemSettingString(SETTING_HELP_URL, DEFAULT_HELP_URL), "_blank", "noopener")
            }
        }

        if (ready && canAddApplications()) {
            items += MenuItem.DIVIDER
            items += MenuItem("Add Application") { showAddDialog() }
        }

        if (CSProEngineService.getSystemSettingBoolean(MENU_SETTINGS, true)) {
            items += MenuItem.DIVIDER
            items += MenuItem("Settings") { if (!busy) startActivity(ActivityRouter.SETTINGS, null) }
        }

        return items
    }

    // ------------------------------------------------------------------------------------------------
    // adding an application
    // ------------------------------------------------------------------------------------------------

    private fun addOption(iconPath: String, title: String, description: String, action: () -> Unit): HTMLElement =
        button("add-app-option", "") { action() }.apply {
            add(
                icon("option-icon", iconPath, size = 48),
                div("option-text") { add(heading(3, title), paragraph(description)) },
            )
        }

    private fun showAddDialog() {
        if (!ready || busy || addDialog != null) return

        val bar = div("progress-bar") { id = "upload-progress-bar" }
        val text = paragraph("").apply { id = "upload-progress-text" }

        val status = div("upload-status") {
            id = "upload-status"
            setAttribute("role", "status")
            setVisible(false)
            add(div("progress-container") { add(bar) }, text)
        }

        val options = div("add-app-options") {
            add(
                addOption(
                    Icons.FOLDER, "A folder of this device",
                    "Choose the folder of a CSPro application: its .pff and .pen files, with its data and the other files that it uses.",
                ) { addFromDevice(folder = true) },
                addOption(
                    Icons.FILE, "Files of this device",
                    "Choose the files of an application together: the .pff and .pen files, and any other file that it uses.",
                ) { addFromDevice(folder = false) },
            )

            if (EngineFiles.exists(EngineFiles.EXAMPLE_PFF)) {
                add(addOption(Icons.ADD, "The example application", "Simple CAPI, a short questionnaire that comes with CSEntry.") { addExample() })
            }
        }

        val dialog = div("modal-overlay") {
            id = "add-app-modal"
            add(
                div("modal-dialog add-app-modal") {
                    setAttribute("role", "dialog")
                    setAttribute("aria-modal", "true")
                    setAttribute("aria-label", "Add Application")
                    add(
                        div("modal-header") {
                            add(heading(2, "Add Application"), iconButton("modal-close-btn", Icons.CLOSE, "Close") { closeAddDialog() })
                        },
                        div("modal-body") {
                            add(
                                paragraph(
                                    "CSEntry runs applications that CSPro has published: a .pen file with its .pff file. " +
                                        "They are copied to what this browser keeps for the page.",
                                    "modal-instruction",
                                ),
                                options,
                                status,
                            )
                        },
                    )
                },
            )

            // a click beside the dialog closes it
            onClick { event -> if (event.isOn(this)) closeAddDialog() }
            onKeyDown { event -> if (event.key == "Escape") closeAddDialog() }
        }

        progressStatus = status
        progressBar = bar
        progressText = text
        addDialog = dialog

        (document.querySelector(".applications-list-activity") as? HTMLElement)?.add(dialog)
        (options.firstElementChild as? HTMLElement)?.focus()
    }

    private fun closeAddDialog() {
        if (busy) return

        addDialog?.remove()
        addDialog = null
        progressStatus = null
        progressBar = null
        progressText = null
    }

    private fun showProgress(text: String, done: Int = 0, total: Int = 0) {
        progressStatus?.setVisible(true)
        progressBar?.style?.width = if (total > 0) "${done * 100 / total}%" else "0%"
        progressText?.textContent = text
    }

    // Does what adds files, with the screen out of use meanwhile, and lists the applications again.
    private fun adding(action: suspend () -> Unit) {
        if (!ready || busy) return

        busy = true
        content?.setInert(true)
        (addDialog?.querySelector(".add-app-options") as? HTMLElement)?.setInert(true)

        scope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[ApplicationsListActivity] The files could not be added: ${e.describeForLog()}")
                DialogHelper.showAlertAsync("Add Application", e.message ?: "The files could not be added.")
            } finally {
                busy = false
                content?.setInert(false)
                closeAddDialog()
                showApplications()
            }
        }
    }

    private fun addFromDevice(folder: Boolean) = adding {
        val files = EngineFiles.pickFiles(folder) ?: return@adding
        val chosen = EngineFiles.describe(files)

        if (chosen.isEmpty()) return@adding

        // a folder keeps its name; files that were chosen one by one get a folder named after their PFF
        val folderName = if (folder) {
            chosen.first().path.substringBefore('/')
        } else {
            (chosen.firstOrNull { it.name.endsWith(".pff", ignoreCase = true) } ?: chosen.first()).name.substringBeforeLast('.')
        }

        val applicationFolder = "${EngineFiles.APPLICATIONS}/$folderName"

        if (EngineFiles.exists(applicationFolder)) {
            val replace = DialogHelper.showYesNoAsync(
                "Add Application",
                "\"$folderName\" was added before. Replace its files with the ones that you chose? " +
                    "Its other files, such as the data that it collected, stay as they are.",
            )

            if (!replace) return@adding
        }

        showProgress("Adding ${chosen.size} file(s)...")

        val result = EngineFiles.importFiles(files, if (folder) EngineFiles.APPLICATIONS else applicationFolder) { done, total ->
            showProgress("$done of $total file(s)", done, total)
        }

        report(folderName, result)
    }

    private fun addExample() = adding {
        val destination = "${EngineFiles.APPLICATIONS}/Simple CAPI"

        if (EngineFiles.copyFolder(EngineFiles.EXAMPLE_PFF.substringBeforeLast('/'), destination) <= 0) {
            DialogHelper.showAlertAsync("Add Application", "The example application could not be added.")
        }
    }

    // Tells what was added, and what has to be known about it before it is run.
    private suspend fun report(folderName: String, result: ImportResult) {
        val lines = mutableListOf<String>()

        lines += when {
            result.written.isEmpty() -> "No file was added."
            result.pffFiles.isEmpty() -> "${result.written.size} file(s) were added to \"$folderName\"."
            else -> "${result.written.size} file(s) were added to \"$folderName\", with ${result.pffFiles.size} application(s)."
        }

        if (result.written.isNotEmpty()) {
            val has = { extension: String -> result.written.any { it.endsWith(extension, ignoreCase = true) } }

            if (result.pffFiles.isEmpty()) {
                lines += "None of the files is a .pff file, which is what describes an application: no application was added to the list."
            } else if (!has(".pen") && (has(".ent") || has(".bch"))) {
                lines += "The files hold an application as CSPro's designer saves it. CSEntry runs the published form: " +
                    "use \"Publish Entry Application\" in CSPro 8.1 and add the .pen file that it writes."
            }
        }

        if (result.failed.isNotEmpty()) {
            lines += "${result.failed.size} file(s) could not be added:\n" + result.failed.take(MAX_FAILURES_SHOWN).joinToString("\n")
        }

        if (!CSEntryRuntime.storageState.keepsData) {
            lines += "The files last until this page is closed, because the browser does not keep them for this tab."
        }

        // an application that was added and is on the list needs no further word
        if (lines.size > 1 || result.pffFiles.isEmpty()) {
            DialogHelper.showAlertAsync("Add Application", lines.joinToString("\n\n"))
        }
    }

    // ------------------------------------------------------------------------------------------------
    // the activity
    // ------------------------------------------------------------------------------------------------

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    override fun setTitle(title: String) {
        document.title = title
    }

    override fun startActivity(activityClass: String, extras: Map<String, Any>?) {
        ActivityRouter.navigateTo(activityClass, extras)
    }

    /** The first screen has none before it. */
    override fun finish() {}

    companion object {
        // CSPro's system settings that the Android CSEntry reads for this screen
        private const val SETTING_LAUNCH_SINGLE_APPLICATION = "CSEntry.Setting.LaunchSingleApplicationAutomatically"
        private const val MENU_ADD_APPLICATION = "CSEntry.Menu.AddApplication"
        private const val MENU_SETTINGS = "CSEntry.Menu.Settings"
        private const val MENU_HELP = "CSEntry.Menu.Help"
        private const val SETTING_HELP_URL = "CSEntry.Setting.HelpUrl"

        private const val DEFAULT_HELP_URL = "https://www.census.gov/data/software/cspro/documentation/android-user-guide.html"

        private const val MAX_FAILURES_SHOWN = 10

        /** A single application starts by itself only when the page starts, not each time the list comes back. */
        private var singleApplicationLaunched = false
    }
}
