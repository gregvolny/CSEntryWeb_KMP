package gov.census.cspro.ui

import gov.census.cspro.bridge.CNPifFile
import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.platform.EngineException
import gov.census.cspro.util.describeForLog
import kotlinx.browser.document
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.w3c.dom.HTMLElement

/**
 * Runs the application that a PFF describes, as the Android CSEntry's ApplicationsListActivity does: a data
 * entry application opens with its cases, and a tool that the engine can run from a PFF (comparing,
 * concatenating, indexing, packing, reformatting, sorting or viewing data) runs to its end on a screen of
 * its own.
 */
internal object ApplicationLauncher {

    /** Shows the screen that runs the application. Answers false, after telling the user why, when it cannot run. */
    fun launch(pffPath: String): Boolean {
        val pff = CNPifFile.load(pffPath)
        val name = pffPath.substringAfterLast('/')

        when {
            !pff.isValid ->
                DialogHelper.showAlert("Application Startup Error", "There was an error and CSEntry could not open $name.")

            pff.entryAppType -> {
                ActivityRouter.navigateTo(ActivityRouter.CASES, mapOf(EntryActivity.EXTRA_FILENAME to pffPath))
                return true
            }

            pff.canRun -> {
                ActivityRouter.navigateTo(ActivityRouter.NON_ENTRY_APPLICATION, mapOf(EntryActivity.EXTRA_FILENAME to pffPath))
                return true
            }

            else ->
                DialogHelper.showAlert("Application Startup Error", "CSEntry cannot run the kind of application that $name describes.")
        }

        return false
    }

    /**
     * What follows an application: the one that its logic asked to run next (execpff), or the list of
     * applications. One application runs at a time, so the one that logic names starts when the one that
     * named it has ended.
     */
    fun afterApplicationEnded() {
        val next = CSProEngineService.getInstance().takePendingPff()

        if (next == null || !launch(next)) ActivityRouter.navigateTo(ActivityRouter.APPLICATIONS)
    }
}

/**
 * The screen of an application that has no form: it says what is running until the engine has finished.
 * The engine shows what the application itself shows (its messages, its progress, its reports) through the
 * page host. This is the counterpart of the Android CSEntry's NonEntryApplicationActivity.
 */
class NonEntryApplicationActivity : BaseActivity() {

    private val scope = MainScope()
    private var running = false

    override fun onCreate() {
        super.onCreate()
        setContentView("non_entry_application_activity")
    }

    override fun setContentView(layoutId: String) {
        val app = document.getElementById("app") as? HTMLElement ?: return
        val pffPath = getStringExtra(EntryActivity.EXTRA_FILENAME) ?: ""
        val name = pffPath.substringAfterLast('/')

        setTitle("CSEntry")

        app.clear()
        app.add(
            div("activity non-entry-application-activity") {
                add(
                    div("toolbar") { add(span("toolbar-title", "CSEntry")) },
                    div("activity-content") {
                        add(div("app-loading") { add(div("loading-spinner"), span(text = "Running $name")) })
                    },
                )
            },
        )

        running = true

        scope.launch {
            val engine = CSProEngineService.getInstance()

            try {
                if (!engine.initialize()) throw EngineException(engine.lastError ?: "The CSPro engine could not be loaded.")

                // an application that another screen left open
                if (engine.isApplicationOpen()) engine.endApplication()

                engine.runNonEntryApplication(pffPath)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                println("[NonEntryApplicationActivity] $name did not run: ${e.describeForLog()}")
                DialogHelper.showAlertAsync("CSEntry", e.message ?: "There was an error and CSEntry could not run $name.")
            }

            running = false
            ApplicationLauncher.afterApplicationEnded()
        }
    }

    /** An application that is running cannot be left; it ends by itself. */
    override fun onBackPressed(): Boolean = !running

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
        if (!running) ActivityRouter.goBack()
    }
}
