package gov.census.cspro.ui

import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.platform.EngineException
import gov.census.cspro.platform.EngineTarget
import gov.census.cspro.platform.asBoolean
import gov.census.cspro.platform.asInt
import gov.census.cspro.platform.asStringOrNull
import kotlinx.browser.window
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The questions and messages of the screens themselves.
 *
 * They are drawn by the page host (public/wasm/csentry-host.js, host.dialogs), in the same style as the
 * dialogs that it draws for the engine. Before the engine is loaded, and when it cannot be loaded, the
 * browser's own alert and confirm are used.
 */
object DialogHelper {

    private val scope = MainScope()

    /** Shows a message with an OK button and goes on without waiting for it. */
    fun showAlert(title: String, message: String) {
        scope.launch { showAlertAsync(title, message) }
    }

    /** Shows a message and waits until the user has closed it. */
    suspend fun showAlertAsync(title: String, message: String) {
        if (CSEntryRuntime.isReady) {
            try {
                CSEntryRuntime.call(EngineTarget.Dialogs, "alert", message, title)
                return
            } catch (e: EngineException) {
                // the page host could not show it; the browser's own dialog does
            }
        }

        window.alert(if (title.isEmpty()) message else "$title\n\n$message")
    }

    fun showError(title: String, message: String) = showAlert(title, message)

    fun showInfo(title: String, message: String) = showAlert(title, message)

    fun showSuccess(title: String, message: String) = showAlert(title, message)

    /** Asks with OK and Cancel. True when OK was chosen. */
    suspend fun showConfirmAsync(title: String, message: String): Boolean = ask(title, message, "OK", "Cancel")

    /** Asks with Yes and No. True when Yes was chosen; closing the dialog any other way is No. */
    suspend fun showYesNoAsync(title: String, message: String): Boolean = ask(title, message, "Yes", "No")

    private suspend fun ask(title: String, message: String, yes: String, no: String): Boolean {
        if (CSEntryRuntime.isReady) {
            try {
                return CSEntryRuntime.call(EngineTarget.Dialogs, "confirm", message, title, yes, no).asBoolean()
            } catch (e: EngineException) {
                // the page host could not ask; the browser's own dialog does
            }
        }

        return window.confirm(if (title.isEmpty()) message else "$title\n\n$message")
    }

    /** Lets the user choose one of the labels. Gives its place in the list, or -1 when none was chosen. */
    suspend fun choose(title: String, labels: List<String>): Int {
        if (!CSEntryRuntime.isReady) return -1
        return try {
            CSEntryRuntime.call(EngineTarget.Dialogs, "choose", title, labels).asInt(-1)
        } catch (e: EngineException) {
            -1
        }
    }

    /** Asks for a line of text. Gives null when the dialog was canceled. */
    suspend fun prompt(title: String, initialValue: String = "", description: String = "", password: Boolean = false): String? {
        if (!CSEntryRuntime.isReady) return window.prompt(title, initialValue)

        val options = buildJsonObject {
            put("description", description)
            put("password", password)
        }

        return try {
            CSEntryRuntime.call(EngineTarget.Dialogs, "prompt", title, initialValue, options).asStringOrNull()
        } catch (e: EngineException) {
            null
        }
    }

    /** Says what this program is, with the version of the engine that it runs. */
    fun showAbout() {
        val version = CSProEngineService.getVersionDetailedString()
        val released = CSProEngineService.getReleaseDateString()

        val engine = when {
            version.isEmpty() -> "The CSPro engine is not loaded."
            released.isEmpty() -> "CSPro engine $version"
            else -> "CSPro engine $version\nBuilt $released"
        }

        showAlert(
            "About CSEntry",
            "CSEntry Web\n$engine\n\nA Kotlin Multiplatform port of CSEntry for Android.\nGregoire VOLNY 2025-2026"
        )
    }
}
