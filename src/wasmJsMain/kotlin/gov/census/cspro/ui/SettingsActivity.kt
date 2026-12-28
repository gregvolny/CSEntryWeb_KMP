package gov.census.cspro.ui

import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.platform.EngineTarget
import gov.census.cspro.platform.asInt
import gov.census.cspro.storage.EngineFile
import gov.census.cspro.storage.EngineFiles
import gov.census.cspro.util.describeForLog
import kotlinx.browser.document
import kotlinx.browser.window
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.w3c.dom.HTMLButtonElement
import org.w3c.dom.HTMLElement
import org.w3c.dom.HTMLInputElement

/**
 * The settings of CSEntry itself. This is the counterpart of the Android CSEntry's SettingsActivity, which
 * has the hidden applications shown and clears the saved credentials, with what a browser adds to that: the
 * files that the browser keeps for the page can be looked at, taken out as downloads, and removed.
 */
class SettingsActivity : BaseActivity() {

    private val scope = MainScope()

    private var content: HTMLElement? = null
    private var busy = false

    // the file browser
    private var browser: HTMLElement? = null
    private var browserPath = EngineFiles.ROOT
    private var browserFiles: List<EngineFile> = emptyList()
    private val selectedPaths = mutableSetOf<String>()
    private var breadcrumb: HTMLElement? = null
    private var fileList: HTMLElement? = null
    private var statusBar: HTMLElement? = null
    private var upButton: HTMLButtonElement? = null
    private var downloadButton: HTMLButtonElement? = null
    private var deleteButton: HTMLButtonElement? = null

    override fun onCreate() {
        super.onCreate()
        setContentView("settings_activity")
    }

    override fun setContentView(layoutId: String) {
        val app = document.getElementById("app") as? HTMLElement ?: return

        setTitle("Settings")

        val body = div("activity-content") { add(div("settings-container") { buildSections(this) }) }

        app.clear()
        app.add(
            div("activity settings-activity") {
                add(
                    div("toolbar") {
                        add(
                            iconButton("toolbar-back-btn", Icons.BACK, "Back") { finish() }.apply { id = "btn-back" },
                            span("toolbar-title", "Settings"),
                        )
                    },
                    body,
                )
            },
        )

        content = body
    }

    // ------------------------------------------------------------------------------------------------
    // the settings
    // ------------------------------------------------------------------------------------------------

    private fun section(title: String, vararg items: HTMLElement?): HTMLElement =
        div("settings-section") {
            add(heading(2, title, "section-title"))
            items.forEach { add(it) }
        }

    private fun itemText(title: String, subtitle: String): HTMLElement =
        div("settings-item-content") { add(span("settings-item-title", title), span("settings-item-subtitle", subtitle)) }

    private fun item(title: String, subtitle: String): HTMLElement = div("settings-item") { add(itemText(title, subtitle)) }

    private fun clickableItem(id: String, title: String, subtitle: String, danger: Boolean = false, action: () -> Unit): HTMLElement =
        button(if (danger) "settings-item settings-item-clickable settings-item-danger" else "settings-item settings-item-clickable", "") {
            action()
        }.apply {
            this.id = id
            add(itemText(title, subtitle))
        }

    private fun switchItem(id: String, title: String, subtitle: String, isOn: Boolean, changed: (Boolean) -> Unit): HTMLElement =
        (document.createElement("label") as HTMLElement).styled("settings-item").apply {
            add(
                itemText(title, subtitle),
                span("switch") {
                    add(
                        textInput("checkbox") {
                            this.id = id
                            checked = isOn
                            on("change") { changed(checked) }
                        },
                        span("switch-track"),
                    )
                },
            )
        }

    private fun buildSections(container: HTMLElement) {
        val storage = CSEntryRuntime.storageState
        val engineLoaded = CSEntryRuntime.isReady

        val general = if (CSProEngineService.getSystemSettingBoolean(MENU_SHOW_HIDDEN_APPLICATIONS, true)) {
            section(
                "General",
                switchItem(
                    "setting-show-hidden", "Show Hidden Applications",
                    "List the applications whose PFF file says ShowInApplicationListing=Hidden",
                    Preferences.showHiddenApplications,
                ) { Preferences.showHiddenApplications = it },
            )
        } else {
            null
        }

        val credentials = section(
            "Synchronization",
            clickableItem(
                "btn-clear-credentials", "Clear Credentials",
                "Forget the user names and passwords that were saved for servers",
            ) { clearCredentials() },
        )

        val files = section(
            "Storage",
            item(
                "Files of this page",
                when {
                    !engineLoaded -> "The CSPro engine is not loaded."
                    !storage.available -> "This browser keeps no files for this page: they last until the page is closed."
                    !storage.exclusive -> "CSEntry is open in another tab, which keeps the files. What is done in this tab is not kept."
                    else -> "The browser keeps the applications and their data for this site, on this device."
                },
            ),
            clickableItem("btn-opfs-browser", "Browse Files", "Look at the applications and data files, download them, or delete them") {
                showBrowser()
            },
            clickableItem(
                "btn-persist", "Protect the Files",
                "Ask the browser not to clear the files of this site when the device runs short of space",
            ) { protectFiles() },
            clickableItem(
                "btn-clear-all", "Clear All Data",
                "Remove all applications, their data and the settings of CSEntry from this browser", danger = true,
            ) { clearAllData() },
        )

        val version = CSProEngineService.getVersionDetailedString()
        val released = CSProEngineService.getReleaseDateString()

        val about = section(
            "About",
            item(
                "Version",
                when {
                    version.isEmpty() -> "CSEntry Web"
                    released.isEmpty() -> "CSEntry Web, CSPro engine $version"
                    else -> "CSEntry Web, CSPro engine $version, built $released"
                },
            ),
        )

        container.add(general, credentials, files, about)
    }

    // Does something that takes time, with the screen out of use meanwhile, and reports what goes wrong.
    private fun work(title: String, action: suspend () -> Unit) {
        if (busy) return

        busy = true
        content?.setInert(true)
        browser?.setInert(true)

        scope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[SettingsActivity] $title failed: ${e.describeForLog()}")
                DialogHelper.showAlertAsync(title, e.message ?: "This could not be done.")
            } finally {
                busy = false
                content?.setInert(false)
                browser?.setInert(false)
            }
        }
    }

    // As on Android: says how many there are and asks before they are forgotten.
    private fun clearCredentials() = work("Clear Credentials") {
        val count = CSEntryRuntime.call(EngineTarget.Credentials, "count").asInt()

        if (count == 0) {
            DialogHelper.showAlertAsync("Clear Credentials", CSProEngineService.getRuntimeString(94331, "There are no saved credentials"))
            return@work
        }

        val question = CSProEngineService.getRuntimeString(94332, "Are you sure that you want to delete %d credential(s)?")
            .replace("%d", count.toString())

        if (DialogHelper.showYesNoAsync("Clear Credentials", question)) {
            CSEntryRuntime.call(EngineTarget.Credentials, "clear")
        }
    }

    private fun protectFiles() = work("Protect the Files") {
        val message = when {
            !CSEntryRuntime.storageState.available -> "This browser keeps no files for this page."
            EngineFiles.persist() -> "The browser will keep the files of this site until you remove them."
            else ->
                "The browser did not agree. It may do so once the site is used more often, is added to the bookmarks, " +
                    "or is installed as an application."
        }

        DialogHelper.showAlertAsync("Protect the Files", message)
    }

    private fun clearAllData() = work("Clear All Data") {
        val sure = DialogHelper.showYesNoAsync(
            "Clear All Data",
            "This removes every application, all the data that they collected, and the settings of CSEntry from this browser. " +
                "Data that was not synchronized or downloaded is lost.\n\nRemove everything?",
        )

        if (!sure) return@work

        CSProEngineService.getInstance().let { if (it.isApplicationOpen()) it.endApplication() }

        EngineFiles.clear()

        DialogHelper.showAlertAsync("Clear All Data", "Everything was removed. CSEntry starts again now.")

        // the engine starts again with nothing kept
        window.location.reload()
    }

    // ------------------------------------------------------------------------------------------------
    // the files that the browser keeps
    // ------------------------------------------------------------------------------------------------

    private fun toolButton(className: String, iconPath: String, text: String, title: String, action: () -> Unit): HTMLButtonElement =
        button(className, "", title) { action() }.apply { add(icon("", iconPath, size = 20), span(text = text)) }

    private fun showBrowser() {
        if (busy || browser != null) return

        if (!CSEntryRuntime.isReady) {
            DialogHelper.showAlert("Browse Files", "The CSPro engine is not loaded.")
            return
        }

        val path = div("opfs-breadcrumb") { id = "opfs-breadcrumb" }
        val list = div("opfs-file-list") { id = "opfs-file-list" }
        val status = div("opfs-status-bar") {
            id = "opfs-status-bar"
            setAttribute("role", "status")
        }

        val up = toolButton("opfs-tool-btn", Icons.BACK, "Up", "Go to the folder that this one is in") { showFolder(browserPath.substringBeforeLast('/')) }
        val download = toolButton("opfs-tool-btn", Icons.SAVE, "Download", "Download the selected files") { downloadSelected() }
        val delete = toolButton("opfs-tool-btn opfs-tool-btn-danger", Icons.DELETE, "Delete", "Delete what is selected") { deleteSelected() }

        val dialog = div("modal-overlay") {
            id = "opfs-browser-modal"
            add(
                div("modal-dialog opfs-browser-modal") {
                    setAttribute("role", "dialog")
                    setAttribute("aria-modal", "true")
                    setAttribute("aria-label", "Files")
                    add(
                        div("modal-header") {
                            add(heading(2, "Files"), iconButton("modal-close-btn", Icons.CLOSE, "Close") { closeBrowser() })
                        },
                        div("modal-body") {
                            add(
                                path,
                                div("opfs-toolbar") {
                                    add(
                                        up,
                                        toolButton("opfs-tool-btn", Icons.SYNC, "Refresh", "Read the folder again") { showFolder(browserPath) },
                                        div("opfs-toolbar-spacer"),
                                        download,
                                        delete,
                                    )
                                },
                                list,
                                status,
                            )
                        },
                    )
                },
            )

            onClick { event -> if (event.isOn(this)) closeBrowser() }
            onKeyDown { event -> if (event.key == "Escape") closeBrowser() }
        }

        breadcrumb = path
        fileList = list
        statusBar = status
        upButton = up
        downloadButton = download
        deleteButton = delete
        browser = dialog

        (document.querySelector(".settings-activity") as? HTMLElement)?.add(dialog)

        showFolder(EngineFiles.ROOT)
        up.focus()
    }

    private fun closeBrowser() {
        if (busy) return

        browser?.remove()
        browser = null
        breadcrumb = null
        fileList = null
        statusBar = null
        upButton = null
        downloadButton = null
        deleteButton = null
    }

    private fun showFolder(path: String) {
        // nothing above the directory that the browser keeps is shown
        browserPath = if (path == EngineFiles.ROOT || path.startsWith(EngineFiles.ROOT + "/")) path else EngineFiles.ROOT
        if (!EngineFiles.isDirectory(browserPath)) browserPath = EngineFiles.ROOT

        browserFiles = EngineFiles.list(browserPath).sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() }))
        selectedPaths.clear()

        showBreadcrumb()
        showFiles()
        updateTools()
    }

    private fun showBreadcrumb() {
        val bar = breadcrumb ?: return
        bar.clear()

        var path = EngineFiles.ROOT
        bar.add(button("breadcrumb-item breadcrumb-root", "Files of this page") { showFolder(EngineFiles.ROOT) })

        for (name in browserPath.removePrefix(EngineFiles.ROOT).split('/').filter { it.isNotEmpty() }) {
            path = "$path/$name"
            val target = path
            bar.add(span("breadcrumb-separator", "/"), button("breadcrumb-item", name) { showFolder(target) })
        }
    }

    private fun showFiles() {
        val list = fileList ?: return
        list.clear()

        if (browserFiles.isEmpty()) {
            list.add(div("opfs-empty") { textContent = "This folder is empty" })
            return
        }

        for (file in browserFiles) {
            val box = textInput("checkbox", "opfs-file-checkbox") {
                setAttribute("aria-label", "Select ${file.name}")
            }

            val row = div("opfs-file-item") {
                add(
                    box,
                    icon(if (file.isDirectory) "opfs-file-icon folder" else "opfs-file-icon file", if (file.isDirectory) Icons.FOLDER else Icons.FILE, size = 24),
                    if (file.isDirectory) {
                        button("opfs-file-name folder-name", file.name, "Open ${file.name}") { event ->
                            event.stopPropagation()
                            showFolder(file.path)
                        }
                    } else {
                        span("opfs-file-name", file.name)
                    },
                    span("opfs-file-size", if (file.isDirectory) "" else formatFileSize(file.size)),
                )
            }

            box.onClick { event ->
                event.stopPropagation()
                select(file, row, box.checked)
            }

            // a click on the line selects it
            row.onClick {
                box.checked = !box.checked
                select(file, row, box.checked)
            }

            list.add(row)
        }
    }

    private fun select(file: EngineFile, row: HTMLElement, selected: Boolean) {
        if (selected) {
            selectedPaths.add(file.path)
            row.classList.add("selected")
        } else {
            selectedPaths.remove(file.path)
            row.classList.remove("selected")
        }

        updateTools()
    }

    private fun updateTools() {
        val selectedFiles = browserFiles.filter { it.path in selectedPaths }

        upButton?.disabled = browserPath == EngineFiles.ROOT
        deleteButton?.disabled = selectedFiles.isEmpty()
        // a folder cannot be downloaded as one file
        downloadButton?.disabled = selectedFiles.isEmpty() || selectedFiles.any { it.isDirectory }

        statusBar?.textContent = when {
            selectedFiles.isNotEmpty() -> "${selectedFiles.size} selected"
            browserFiles.size == 1 -> "1 item"
            else -> "${browserFiles.size} items"
        }
    }

    private fun downloadSelected() {
        val files = browserFiles.filter { it.path in selectedPaths && !it.isDirectory }
        val failed = files.filter { !EngineFiles.download(it.path) }

        if (failed.isNotEmpty()) {
            DialogHelper.showAlert("Download", "These files could not be read:\n" + failed.joinToString("\n") { it.name })
        }
    }

    private fun deleteSelected() = work("Delete") {
        val chosen = browserFiles.filter { it.path in selectedPaths }
        if (chosen.isEmpty()) return@work

        val what = if (chosen.size == 1) "\"${chosen.first().name}\"" else "${chosen.size} items"
        val folders = if (chosen.any { it.isDirectory }) " A folder is deleted with everything in it." else ""

        if (!DialogHelper.showYesNoAsync("Delete", "Delete $what?$folders This cannot be undone.")) return@work

        // an application whose files are deleted is closed first
        CSProEngineService.getInstance().let { if (it.isApplicationOpen()) it.endApplication() }

        val failed = chosen.filter { !EngineFiles.delete(it.path) }

        showFolder(browserPath)

        if (failed.isNotEmpty()) {
            DialogHelper.showAlertAsync("Delete", "These could not be deleted:\n" + failed.joinToString("\n") { it.name })
        }
    }

    private fun formatFileSize(bytes: Long): String = when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> "${tenths(bytes / 1024.0)} KB"
        bytes < 1024L * 1024 * 1024 -> "${tenths(bytes / (1024.0 * 1024.0))} MB"
        else -> "${tenths(bytes / (1024.0 * 1024.0 * 1024.0))} GB"
    }

    // one decimal
    private fun tenths(value: Double): String {
        val rounded = kotlin.math.round(value * 10).toLong()
        return "${rounded / 10}.${rounded % 10}"
    }

    // ------------------------------------------------------------------------------------------------
    // the activity
    // ------------------------------------------------------------------------------------------------

    /** Back closes the file browser when it is open, and leaves the screen otherwise. */
    override fun onBackPressed(): Boolean {
        if (busy) return false

        if (browser != null) {
            closeBrowser()
            return false
        }

        return true
    }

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

    override fun finish() {
        if (!busy) ActivityRouter.goBack()
    }

    companion object {
        private const val MENU_SHOW_HIDDEN_APPLICATIONS = "CSEntry.Menu.ShowHiddenApplications"
    }
}
